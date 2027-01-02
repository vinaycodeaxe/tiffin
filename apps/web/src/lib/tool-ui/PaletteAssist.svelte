<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Params, TFile } from '@tiffin/core';
	import { readableOn, toHslString, toRgbString } from '@tiffin/tools/lib/color';
	import { decodeImage, samplePixels } from '@tiffin/tools/lib/image';
	import { extractPalette, paletteCss, toRgba, type Swatch } from '@tiffin/tools/lib/palette';
	import { getDevice } from '#lib/engine/executor.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let { files, params }: { files: TFile[]; params: Params } = $props();

	let pixels = $state.raw<ImageData | null>(null);
	let error = $state('');
	const file = $derived(files[0]);
	const count = $derived(Math.max(2, Math.min(16, Number(params.count ?? 6))));
	const swatches = $derived<Swatch[]>(pixels ? extractPalette(pixels.data, count) : []);

	$effect(() => {
		const f = file;
		if (!f) return;
		let cancelled = false;
		error = '';
		void decodeImage(f, getDevice())
			.then((bmp) => {
				const data = samplePixels(bmp);
				bmp.close();
				if (!cancelled) pixels = data;
			})
			.catch((e: Error) => {
				if (!cancelled) error = e.message;
			});
		return () => {
			cancelled = true;
		};
	});
</script>

<section class="card assist" aria-label={tr('Colour palette')}>
	<header>
		<h2 class="eyebrow">
			{tr('Palette{value}', { value: files.length > 1 ? ` · ${file?.name}` : '' })}
		</h2>
		{#if swatches.length}
			<div class="copy-all">
				<CopyButton
					text={() => swatches.map((s) => s.hex).join(', ')}
					label={tr('Copy HEX list')}
				/>
				<CopyButton text={() => paletteCss(swatches)} label={tr('Copy CSS')} />
			</div>
		{/if}
	</header>
	{#if error}<p class="err" role="alert">{tr(error)}</p>{/if}
	{#if !pixels && !error}<p class="muted">{tr('Finding colours…')}</p>{/if}
	{#if pixels && !swatches.length}
		<p class="muted">{tr('This image is fully transparent — there are no colours to pick.')}</p>
	{/if}
	<ul class="swatches" aria-label={tr('Dominant colours')}>
		{#each swatches as s (s.hex)}
			{@const c = toRgba(s.rgb)}
			<li>
				<span class="chip" style:background={s.hex} style:color={readableOn(c)}>
					<span class="share mono">{Math.round(s.share * 100)}%</span>
				</span>
				<dl>
					<dt class="visually-hidden">HEX</dt>
					<dd class="mono hex"><bdi dir="ltr">{s.hex}</bdi></dd>
					<dt class="visually-hidden">RGB</dt>
					<dd class="mono">{toRgbString(c)}</dd>
					<dt class="visually-hidden">HSL</dt>
					<dd class="mono">{toHslString(c)}</dd>
				</dl>
				<div class="copies">
					<CopyButton
						text={s.hex}
						label="HEX"
						variant="ghost"
						ariaLabel={tr('Copy HEX {hex}', { hex: s.hex })}
					/>
					<CopyButton
						text={toRgbString(c)}
						label="RGB"
						variant="ghost"
						ariaLabel={tr('Copy RGB {value}', { value: toRgbString(c) })}
					/>
					<CopyButton
						text={toHslString(c)}
						label="HSL"
						variant="ghost"
						ariaLabel={tr('Copy HSL {value}', { value: toHslString(c) })}
					/>
				</div>
			</li>
		{/each}
	</ul>
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 12px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.copy-all {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.err {
		color: var(--danger);
	}
	.swatches {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
	}
	li {
		display: grid;
		gap: 6px;
		padding: 8px;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--tile);
	}
	.chip {
		display: flex;
		align-items: flex-end;
		justify-content: flex-end;
		height: 76px;
		padding: 6px 8px;
		border-radius: 10px;
		box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.08);
	}
	.share {
		font-size: var(--fs-12);
		font-weight: 600;
	}
	dl {
		margin: 0;
		display: grid;
		gap: 1px;
		font-size: var(--fs-12);
		color: var(--muted);
		min-width: 0;
	}
	dd {
		margin: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.hex {
		color: var(--text);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.copies {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
	}
	.copies :global(.btn) {
		--h: 32px;
		padding: 0 8px;
		font-size: var(--fs-12);
	}
</style>
