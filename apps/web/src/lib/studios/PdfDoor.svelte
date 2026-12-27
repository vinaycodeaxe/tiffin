<script lang="ts">
	import { onMount, setContext, untrack } from 'svelte';
	import type { TFile, ToolMeta, UiMessage } from '@tiffin/core';
	import { loadAhead } from '#lib/ahead.js';
	import { fileError } from '#lib/files.js';
	import { firstButton } from '#lib/focus.js';
	import type { StudioComponent } from './loaders';
	import { EXAMPLE, pdfTools } from './pdf-tools';
	import PdfPicker from './PdfPicker.svelte';

	/**
	 * All that a PDF tool shows before there's a PDF: where to add one. The tool itself comes with a PDF engine of more
	 * than 200 KB, so it loads with the first file, or ahead of it where the connection has room.
	 */
	let { tool, takeFiles }: { tool: ToolMeta; takeFiles: () => TFile[] } = $props();
	const { load, pair, limits, example } = untrack(() => pdfTools[tool.ui!]!);

	let Tool = $state.raw<StudioComponent>();
	let opening = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let files: TFile[] = [];
	let withExample = false;
	setContext(EXAMPLE, () => withExample);

	async function open(chosen: TFile[]) {
		opening?.abort();
		const { signal } = (opening = new AbortController());
		error = '';
		try {
			const found = await load();
			if (signal.aborted) return;
			files = chosen;
			withExample = !chosen.length;
			Tool = found.default;
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		}
		if (!signal.aborted) opening = undefined;
	}

	function cancel() {
		opening?.abort();
		opening = undefined;
		error = 'Cancelled. No files changed.';
	}

	onMount(() => {
		const given = takeFiles();
		if (given.length) void open(given);
		const stop = loadAhead(load);
		return () => {
			stop();
			opening?.abort();
		};
	});
</script>

{#if Tool}
	<Tool takeFiles={() => files.splice(0)} />
{:else}
	<PdfPicker
		{pair}
		{limits}
		opening={!!opening}
		{error}
		onfiles={open}
		oncancel={cancel}
		onsample={example ? () => void open([]) : undefined}
		next={() => firstButton(document.querySelector('main .drop'))}
	/>
{/if}
