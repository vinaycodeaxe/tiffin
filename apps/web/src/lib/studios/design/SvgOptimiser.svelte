<script lang="ts">
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, type TFile, type UiMessage } from '@tiffin/core';

	import { optimiseGeometry, svgBytes } from '@tiffin/tools/lib/static-svg';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { makeFile, throwIfAborted } from '@tiffin/tools/lib/util';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import { previewUrl } from '../applicants/pdf.js';
	import PrivateDownload from '../PrivateDownload.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import { context, problem, type Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const mime = 'image/svg+xml';
	type Comparison = ReturnType<typeof optimiseGeometry> & {
		original: Blob;
		candidate: Blob;
		same: boolean;
	};
	let text = $state('');
	/** A file or a comparison has been here, so adding a file is no longer what to do first. */
	let started = $state(false);
	let comparison = $state.raw<Comparison>();
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');

	function reset(value = '', issue = '') {
		job?.abort();
		job = undefined;
		comparison = undefined;
		text = value;
		error = issue;
	}
	onDestroy(reset);

	// Only validated geometry reaches the image decoder. UI previews are the actual compared bitmaps.
	async function render(svg: string, w: number, h: number, signal: AbortSignal) {
		throwIfAborted(signal);
		const url = URL.createObjectURL(new Blob([svg], { type: mime }));
		const image = new Image();
		const canvas = document.createElement('canvas');
		const release = () => URL.revokeObjectURL(url);
		signal.addEventListener('abort', release, { once: true });
		try {
			image.src = url;
			await image.decode();
			throwIfAborted(signal);
			const g = context(canvas, w, h);
			g.drawImage(image, 0, 0, w, h);
			const pixels = g.getImageData(0, 0, w, h).data;
			const png = await canvasToBlob(canvas, 'image/png');
			return { pixels, png };
		} finally {
			signal.removeEventListener('abort', release);
			release();
			canvas.width = canvas.height = 0;
		}
	}

	async function compare(file?: TFile) {
		reset(file ? '' : text);
		started = true;
		const { signal } = (job = new AbortController());
		try {
			if (file) {
				if (!file.blob.size || file.blob.size > svgBytes)
					throw new ToolError('Use a non-empty UTF-8 SVG up to 512 KB.');
				const data = await file.blob.arrayBuffer();
				throwIfAborted(signal);
				try {
					text = new TextDecoder('utf-8', { fatal: true }).decode(data);
				} catch {
					throw new ToolError('Use UTF-8 SVG text, not a compressed or binary file.');
				}
			}
			const plan = optimiseGeometry(text);
			const { previewWidth: w, previewHeight: h } = plan;
			const before = await render(text, w, h, signal);
			const after = await render(plan.output, w, h, signal);
			throwIfAborted(signal);
			const same = before.pixels.every((value, i) => value === after.pixels[i]);
			comparison = { ...plan, original: before.png, candidate: after.png, same };
		} catch (e) {
			if (!signal.aborted)
				error = problem(
					e,
					'The SVG could not be parsed or rendered here. Try a smaller, well-formed static SVG.'
				);
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<Workspace>
	<PrivateFile
		{takeFiles}
		{accept}
		variant={started ? 'compact' : 'hero'}
		main={!text.trim()}
		title={started ? tr('Choose another file') : tr('Choose a static SVG')}
		hint={tr('Use a non-empty UTF-8 SVG up to 512 KB.')}
		onfile={compare}
		onreject={(message: string) => reset('', message)}
	/>
	<section class="card panel" aria-label={tr('Static SVG input')}>
		<label>
			{tr('SVG source')}
			<textarea
				dir="ltr"
				class="input mono"
				rows="5"
				autocomplete="off"
				spellcheck="false"
				value={text}
				oninput={(e) => reset(e.currentTarget.value)}
				placeholder={tr('Paste static SVG geometry')}></textarea>
		</label>
		<p class="hint">
			{tr(
				'Use standalone SVG with a namespace, simple shapes, paths and groups. No CSS, external references, animation, scripts or embedded images. This is an optimiser, not a security check.'
			)}
		</p>
		<div class="row">
			{#if job}
				<span role="status">{tr('Comparing renders…')}</span>
				<Button onclick={() => reset(text)}>{tr('Cancel')}</Button>
			{:else}
				<Button
					variant={comparison ? 'secondary' : 'primary'}
					disabled={!text.trim()}
					onclick={() => compare()}
				>
					{tr('Optimise and compare')}
				</Button>
			{/if}
			{#if text || started || error}
				<Button
					icon="trash"
					onclick={() => {
						reset();
						started = false;
						void focusFile();
					}}
				>
					{tr('Clear SVG')}
				</Button>
			{/if}
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
	</section>
	{#if comparison}
		{@const result = comparison}
		<section class="card panel" aria-label={tr('Rendering comparison')}>
			<h2>
				{ltr(`${result.width} × ${result.height}`)}
				{result.hasSize ? 'px' : tr('viewBox units')} · {result.shapes}
				{result.shapes === 1 ? tr('shape') : tr('shapes')}
			</h2>
			{#if result.viewBox}<p class="hint mono">
					{tr('viewBox: {viewBox}', { viewBox: result.viewBox })}
				</p>{/if}
			<div class="pair">
				{#each [result.original, result.candidate] as png, i (png)}
					<div class="fields">
						<strong>
							{tr('{value} · {value2} bytes', {
								value: i ? tr('After') : tr('Before'),
								value2: i ? result.after : result.bytes
							})}
						</strong>
						<div class="stage checker">
							<img
								{@attach previewUrl(png)}
								alt={i ? tr('After simplification') : tr('Original rendering')}
							/>
						</div>
					</div>
				{/each}
			</div>
			<p class="hint">
				{tr(
					'Compared at {previewWidth} × {previewHeight} px in this browser. Comments, redundant spacing, bare groups and redundant digits can be removed. Other scales are not checked.',
					{ previewWidth: result.previewWidth, previewHeight: result.previewHeight }
				)}
			</p>
			{#if !result.same || result.after >= result.bytes}
				<p role="status">
					{tr('No safe savings. {value} Keep the original.', {
						value: result.same ? tr('The result isn’t smaller.') : tr('The rendered pixels differ.')
					})}
				</p>
			{:else}
				<p role="status">
					{tr('Preview pixels match · {value} bytes saved', { value: result.bytes - result.after })}
				</p>
				<PrivateDownload
					file={makeFile('optimised.svg', mime, result.output)}
					label={tr('Download optimised SVG')}
				/>
				<details>
					<summary>{tr('View simplified geometry')}</summary>
					<textarea
						dir="ltr"
						aria-label={tr('Optimised SVG')}
						class="input mono"
						readonly
						rows="5"
						value={result.output}></textarea>
				</details>
			{/if}
		</section>
	{/if}
</Workspace>

<style>
	summary {
		cursor: pointer;
	}
</style>
