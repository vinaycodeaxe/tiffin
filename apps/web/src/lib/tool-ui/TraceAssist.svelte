<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { messageDescription, resolveParams, type TFile, type UiMessage } from '@tiffin/core';
	import { decodeImage, resizeTo } from '@tiffin/tools/lib/image';
	import { photoNote } from '@tiffin/tools/lib/trace-limits';
	import { executor, getDevice } from '#lib/engine/executor.js';
	import { isPreviewableImage } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import type { AssistProps } from './assist';

	let { files, params, onparams, tool }: AssistProps = $props();

	let original = $state('');
	let traced = $state('');
	let summary = $state.raw<UiMessage | null>(null);
	let notes = $state.raw<UiMessage[]>([]);
	let error = $state.raw<UiMessage | null>(null);
	let busy = $state(false);
	let zoom = $state<'1' | '3' | '8'>('1');
	let left = $state<HTMLElement>();
	let right = $state<HTMLElement>();
	const file = $derived(files[0]);

	/** Browsers other than Safari can't show a HEIC photo directly. */
	async function viewable(f: TFile): Promise<Blob> {
		if (isPreviewableImage(f.type)) return f.blob;
		const bitmap = await decodeImage(f, getDevice());
		const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
		try {
			return await resizeTo(bitmap, bitmap.width * scale, bitmap.height * scale).convertToBlob();
		} finally {
			bitmap.close();
		}
	}

	$effect(() => {
		const f = file;
		if (!f) return;
		let url = '';
		let stale = false;
		zoom = '1';
		void viewable(f)
			.then((blob) => {
				if (!stale) original = url = URL.createObjectURL(blob);
			})
			.catch(() => {});
		return () => {
			stale = true;
			original = '';
			if (url) URL.revokeObjectURL(url);
		};
	});

	// The same run as the button's, so what is compared here is what gets saved.
	$effect(() => {
		const f = file;
		const settings = $state.snapshot(params);
		if (!f || !tool) return;
		const { name, type, blob } = f;
		const runner = tool;
		const controller = new AbortController();
		const { signal } = controller;
		const log: UiMessage[] = [];
		let photo = false;
		busy = true;
		const timer = setTimeout(() => {
			void executor
				.run(runner, [{ name, type, blob }], resolveParams(runner.params, settings), {
					signal,
					onProgress: () => {},
					onLog: (message) => {
						if (message !== photoNote) return void log.push(message);
						// Said while a photo is still being traced, which can take a while.
						photo = true;
						if (!signal.aborted) notes = [photoNote];
					}
				})
				.then(([out]) => {
					if (signal.aborted || !out) return;
					traced = URL.createObjectURL(out.blob);
					[summary = null, ...notes] = photo ? [...log, photoNote] : log;
					error = null;
				})
				.catch((e: unknown) => {
					if (signal.aborted) return;
					clear();
					error = messageDescription(e);
				})
				.finally(() => {
					if (!signal.aborted) busy = false;
				});
		}, 350);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	function clear() {
		traced = '';
		summary = null;
		notes = [];
	}

	// Release each tracing once another replaces it.
	$effect(() => {
		const url = traced;
		return () => {
			if (url) URL.revokeObjectURL(url);
		};
	});

	function follow(from?: HTMLElement, to?: HTMLElement) {
		if (!from || !to) return;
		if (to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
		if (to.scrollTop !== from.scrollTop) to.scrollTop = from.scrollTop;
	}
</script>

<section class="card assist" aria-label={tr('Tracing preview')}>
	<header>
		<h2 class="eyebrow">{tr('Compare the tracing')}</h2>
		<Segmented
			label={tr('Zoom')}
			size="sm"
			bind:value={zoom}
			options={[
				{ value: '1', label: 'Fit' },
				{ value: '3', label: '3×' },
				{ value: '8', label: '8×' }
			]}
		/>
	</header>
	<div class="pair">
		<figure>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard panning when zoomed) -->
			<div
				class="view"
				role="region"
				aria-label={tr('Original picture')}
				tabindex={zoom === '1' ? undefined : 0}
				bind:this={left}
				onscroll={() => follow(left, right)}
			>
				{#if original}<img
						src={original}
						style:width="{zoom}00%"
						alt={tr('Original picture')}
					/>{/if}
			</div>
			<figcaption>{tr('Original')}</figcaption>
		</figure>
		<figure>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard panning when zoomed) -->
			<div
				class="view"
				class:busy
				role="region"
				aria-label={tr('SVG tracing')}
				aria-busy={busy}
				tabindex={zoom === '1' ? undefined : 0}
				bind:this={right}
				onscroll={() => follow(right, left)}
			>
				{#if traced}<img src={traced} style:width="{zoom}00%" alt={tr('SVG tracing')} />{/if}
			</div>
			<figcaption>{tr('SVG tracing')}</figcaption>
		</figure>
	</div>
	<p class="hint" role="status">
		{#if busy}{tr('Tracing…')}{:else if summary}{tr(summary)}{/if}
	</p>
	{#if error}<p class="err" role="alert">{tr(error)}</p>{/if}
	{#each notes as note, i (i)}
		<div class="note">
			<Icon name="info" size={16} />
			<p>{tr(note)}</p>
			{#if note === photoNote && params.style === 'logo'}
				<Button size="sm" onclick={() => onparams({ ...params, style: 'photo' })}>
					{tr('Use the photo setting')}
				</Button>
			{/if}
		</div>
	{/each}
	{#if files.length > 1}
		<p class="hint">{tr('Preview of the first picture. The same settings apply to all.')}</p>
	{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
		gap: var(--s-3);
	}
	figure {
		margin: 0;
		min-width: 0;
		display: grid;
		gap: var(--s-1);
	}
	figcaption {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.view {
		height: clamp(200px, 42vh, 380px);
		overflow: auto;
		display: grid;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: repeating-conic-gradient(var(--tile) 0 25%, var(--surface) 0 50%) 0 / 24px 24px;
	}
	.view img {
		max-width: none;
		margin: auto;
	}
	.view:not([tabindex]) {
		overflow: hidden;
	}
	.view:not([tabindex]) img {
		height: 100%;
		min-height: 0;
		object-fit: contain;
	}
	.busy img {
		opacity: 0.45;
	}
	.hint {
		font-size: var(--fs-14);
		color: var(--muted);
		min-height: 1.5em;
	}
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.note p {
		flex: 1 1 14rem;
	}
	.err {
		color: var(--danger);
	}
</style>
