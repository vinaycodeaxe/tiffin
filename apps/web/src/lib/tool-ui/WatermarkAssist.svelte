<script lang="ts">
	import { phrase, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { drawWatermark, watermarkOptions } from '@tiffin/tools/lib/watermark';
	import type { AssistProps } from './assist';
	import Button from '#lib/ui/Button.svelte';

	let { files, params, onparams }: AssistProps = $props();

	const PREVIEW = 900;
	const LOGO_MAX = 1024;

	let canvas: HTMLCanvasElement | undefined = $state();
	let picker: HTMLInputElement | undefined = $state();
	let source = $state.raw<HTMLCanvasElement | null>(null);
	let logo = $state.raw<ImageBitmap | null>(null);
	let logoUrl = $state<string | null>(null);
	let previewError = $state<string | null>(null);
	let logoError = $state<UiMessage | null>(null);

	const isLogo = $derived(params.type === 'logo');
	const logoData = $derived(typeof params.logo === 'string' ? params.logo : '');

	// A downscaled copy of the first image to preview on.
	$effect(() => {
		const f = files[0];
		if (!f) return;
		let stale = false;
		previewError = null;
		void createImageBitmap(f.blob, { imageOrientation: 'from-image' })
			.then((bmp) => {
				if (stale) return bmp.close();
				const k = Math.min(1, PREVIEW / Math.max(bmp.width, bmp.height));
				const c = document.createElement('canvas');
				c.width = Math.max(1, Math.round(bmp.width * k));
				c.height = Math.max(1, Math.round(bmp.height * k));
				const g = c.getContext('2d')!;
				g.imageSmoothingQuality = 'high';
				g.drawImage(bmp, 0, 0, c.width, c.height);
				bmp.close();
				source = c;
			})
			.catch(() => {
				if (!stale)
					previewError =
						'This browser can’t preview this image, but the watermark will still be added.';
			});
		return () => {
			stale = true;
		};
	});

	// Decode the stored logo (a data URL) without involving the network or the CSP.
	$effect(() => {
		const data = logoData;
		let stale = false;
		const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(data);
		if (!m) {
			setLogo(null, null);
			return;
		}
		const blob = new Blob([Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0))], { type: m[1] });
		void createImageBitmap(blob).then((bmp) => {
			if (stale) return bmp.close();
			setLogo(bmp, URL.createObjectURL(blob));
		});
		return () => {
			stale = true;
		};
	});

	function setLogo(bmp: ImageBitmap | null, url: string | null) {
		logo?.close();
		if (logoUrl) URL.revokeObjectURL(logoUrl);
		logo = bmp;
		logoUrl = url;
	}

	$effect(() => {
		const p = $state.snapshot(params);
		const img = source;
		const mark = logo;
		if (!canvas || !img) return;
		canvas.width = img.width;
		canvas.height = img.height;
		const g = canvas.getContext('2d')!;
		g.drawImage(img, 0, 0);
		drawWatermark(g, img.width, img.height, watermarkOptions(p), p.type === 'logo' ? mark : null);
	});

	async function pick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		logoError = null;
		try {
			const bmp = await createImageBitmap(f);
			const k = Math.min(1, LOGO_MAX / Math.max(bmp.width, bmp.height));
			const c = document.createElement('canvas');
			c.width = Math.max(1, Math.round(bmp.width * k));
			c.height = Math.max(1, Math.round(bmp.height * k));
			const g = c.getContext('2d')!;
			g.imageSmoothingQuality = 'high';
			g.drawImage(bmp, 0, 0, c.width, c.height);
			bmp.close();
			onparams({ ...params, type: 'logo', logo: c.toDataURL('image/png') });
		} catch {
			logoError = phrase('Couldn’t open “{name}” as an image — try a PNG or JPG.', {
				name: f.name
			});
		}
	}

	onDestroy(() => setLogo(null, null));
</script>

<section class="assist" aria-label={tr('Watermark preview')}>
	{#if isLogo}
		<div class="logo-row">
			{#if logoUrl}<img class="logo" src={logoUrl} alt={tr('Chosen logo')} />{/if}
			<input
				bind:this={picker}
				type="file"
				accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
				hidden
				onchange={pick}
			/>
			<Button size="sm" variant="secondary" icon="image-plus" onclick={() => picker?.click()}>
				{logoUrl ? tr('Change logo') : tr('Choose logo')}
			</Button>
			{#if logoUrl}
				<Button
					size="sm"
					variant="ghost"
					icon="trash"
					onclick={() => onparams({ ...params, logo: '' })}
				>
					{tr('Remove')}
				</Button>
			{:else}
				<span class="muted">{tr('A PNG with a transparent background works best.')}</span>
			{/if}
		</div>
		{#if logoError}<p class="error" role="alert">{tr(logoError)}</p>{/if}
	{/if}
	{#if previewError}
		<p class="muted">{tr(previewError)}</p>
	{:else if source}
		<div
			class="frame"
			role="img"
			aria-label={tr('Preview of {value} with the watermark', { value: files[0]?.name })}
		>
			<canvas bind:this={canvas} class="preview" aria-hidden="true"></canvas>
		</div>
		{#if files.length > 1}<p class="muted small">
				{tr('Preview of the first image — the watermark is sized to each photo.')}
			</p>{/if}
	{/if}
</section>

<style>
	.assist {
		display: grid;
		gap: var(--s-3);
	}
	.logo-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.logo {
		width: 48px;
		height: 48px;
		object-fit: contain;
		border-radius: var(--r-input);
		background: repeating-conic-gradient(var(--tile) 0 25%, var(--surface) 0 50%) 50% / 12px 12px;
		border: 1px solid var(--line);
	}
	.frame {
		display: grid;
	}
	.preview {
		width: 100%;
		max-height: 60vh;
		object-fit: contain;
		border-radius: var(--r-tile);
		border: 1px solid var(--line);
		background: var(--tile);
	}
	.error {
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
