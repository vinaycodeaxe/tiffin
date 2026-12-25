<script lang="ts">
	import { phrase, ToolError, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';

	import { isLoadFailure, loadError } from '#lib/offline.js';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads.js';

	let {
		label,
		variant = 'primary',
		build
	}: {
		label: string;
		variant?: 'primary' | 'secondary';
		build: (signal: AbortSignal, progress: (message: UiMessage) => void) => Promise<TFile>;
	} = $props();
	const downloads = studioDownloads();
	let job = $state.raw<AbortController>();
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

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
				status = phrase('Download started: {name}', { name: file.name });
			}
		} catch (e) {
			if (!signal.aborted) {
				status = '';
				error =
					e instanceof ToolError || isLoadFailure(String(e))
						? loadError(e)
						: 'Could not create the download. Try fewer or smaller images.';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<div class="row">
	<Button {variant} icon="download" disabled={!!job} onclick={save}>{label}</Button>
	{#if job}<Button onclick={cancel}>{tr('Cancel')}</Button>{/if}
	<span role="status" class="hint">{tr(status)}</span>
</div>
{#if error}<p role="alert">{tr(error)}</p>{/if}
