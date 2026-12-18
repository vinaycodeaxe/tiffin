<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { untrack } from 'svelte';
	import {
		resolveParams,
		ToolError,
		type Params,
		type ParamSpec,
		type TFile,
		type UiMessage
	} from '@tiffin/core';

	import { faviconSet } from '@tiffin/tools/image/favicon.run';
	import { graphemes } from '@tiffin/tools/lib/wrap';
	import { fontFor } from '@tiffin/tools/lib/watermark';
	import { context, problem } from '#lib/studios/publishing/stills.svelte.js';
	import Workspace from '#lib/studios/publishing/Workspace.svelte';
	import PrivateDownload from '#lib/studios/PrivateDownload.svelte';
	import Button from '#lib/ui/Button.svelte';
	import ParamsForm from '#lib/ui/ParamsForm.svelte';

	let { specs, params }: { specs: ParamSpec[]; params: Params } = $props();
	let options = $state<Params>(untrack(() => resolveParams(specs, params)));
	let text = $state('Aa');
	let ink = $state('#4338ca');
	let canvas = $state<HTMLCanvasElement>();
	let results = $state.raw<TFile[]>([]);
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let exportError = $state<UiMessage>('');
	const mark = $derived(text.trim());

	function cancel() {
		job?.abort();
		job = undefined;
	}

	$effect(() => {
		const target = canvas;
		if (!target) return;
		void options;
		results = [];
		exportError = error = '';
		try {
			const g = context(target, 1024, 1024);
			if (!mark || graphemes(mark).length > 3)
				throw new ToolError('Use one to three characters or an emoji.');
			g.textRendering = 'geometricPrecision';
			g.font = fontFor('sans-bold', 768);
			const m = g.measureText(mark);
			const w = m.actualBoundingBoxRight + m.actualBoundingBoxLeft;
			const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
			if (!w || !h) throw new ToolError('Choose a visible character available on this device.');
			const scale = 840 / Math.max(w, h);
			g.translate(512, 512);
			g.scale(scale, scale);
			g.fillStyle = ink;
			g.fillText(mark, m.actualBoundingBoxLeft - w / 2, m.actualBoundingBoxAscent - h / 2);
		} catch (e) {
			error = problem(e, 'This browser could not draw the mark.');
		}
		return () => {
			cancel();
			target.width = target.height = 0;
		};
	});

	async function generate() {
		if (!canvas || error || job) return;
		const { signal } = (job = new AbortController());
		exportError = '';
		try {
			const files = await faviconSet(
				{ source: canvas, width: canvas.width, height: canvas.height, vector: false },
				resolveParams(specs, options),
				{ signal }
			);
			if (!signal.aborted) results = files;
		} catch (e) {
			if (!signal.aborted) exportError = problem(e, 'Could not generate icons on this device.');
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<Workspace>
	<div class="split">
		<section class="card panel" aria-label={tr('Icon artwork')}>
			<h2>{tr('Initials or emoji')}</h2>
			<div class="pair">
				<label>
					{tr('Icon text')}<input
						class="input"
						maxlength="48"
						autocomplete="off"
						bind:value={text}
					/>
				</label>
				<label>{tr('Letter colour')}<input class="input" type="color" bind:value={ink} /></label>
			</div>
			<div class="stage">
				<canvas
					bind:this={canvas}
					aria-label={tr('Icon artwork before padding')}
					style:background={String(options.background)}
				></canvas>
			</div>
			<p class="hint">
				{tr(
					'Artwork on the launcher background, before padding. Emoji use your device’s fonts and may keep their own colours. Check the preview for missing characters. Nothing goes to the shelf.'
				)}
			</p>
			{#if error || exportError}<p role="alert">{tr(error || exportError)}</p>{/if}
			{#if job}
				<Button onclick={cancel}>{tr('Cancel')}</Button>
			{:else if results.length}
				{#each results as file (file.name)}
					<PrivateDownload {file} label={tr('Download {name}', { name: file.name })} />
				{/each}
			{:else}
				<Button variant="primary" disabled={!canvas || !!error} onclick={generate}>
					{tr('Generate icons')}
				</Button>
			{/if}
		</section>
		<section class="card panel" aria-label={tr('Icon options')}>
			<ParamsForm {specs} bind:values={options} idPrefix="initials" />
		</section>
	</div>
</Workspace>

<style>
	canvas {
		width: min(100%, 220px);
	}
</style>
