<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads.js';
	import { problem } from '../publishing/stills.svelte.js';

	let {
		label,
		build
	}: {
		label: string;
		build: (signal: AbortSignal, progress: (message: string) => void) => Promise<TFile>;
	} = $props();
	const downloads = studioDownloads();
	let job = $state.raw<AbortController>();
	let status = $state('');
	let error = $state('');

	function cancel() {
		job?.abort();
		job = undefined;
		status = 'Cancelled. No file saved.';
	}
	onDestroy(cancel);

	async function save() {
		if (job) return;
		const { signal } = (job = new AbortController());
		status = 'Preparing…';
		error = '';
		try {
			const file = await build(signal, (text) => {
				if (!signal.aborted) status = text;
			});
			if (!signal.aborted) {
				downloads.save(file);
				status = `Download started: ${file.name}`;
			}
		} catch (e) {
			if (!signal.aborted) {
				status = '';
				error = problem(e, 'Could not create the download. Try fewer or smaller images.');
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<div class="row">
	<Button variant="primary" icon="download" disabled={!!job} onclick={save}>{label}</Button>
	{#if job}<Button onclick={cancel}>Cancel</Button>{/if}
	<span role="status" class="hint">{status}</span>
</div>
{#if error}<p role="alert">{error}</p>{/if}
