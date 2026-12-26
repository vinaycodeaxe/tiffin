<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { studioDownloads } from '#lib/studios/downloads.js';
	import Button from '#lib/ui/Button.svelte';
	import { problem } from './stills.svelte.js';

	let {
		canvas,
		whole,
		name,
		format = 'png',
		disabled = false
	}: {
		canvas: HTMLCanvasElement | undefined;
		/** Draws what's saved, where it has more pixels than the preview in `canvas`. */
		whole?: (signal: AbortSignal) => Promise<HTMLCanvasElement>;
		name: string;
		format?: 'png' | 'jpeg';
		disabled?: boolean;
	} = $props();
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	const downloads = studioDownloads();

	function cancel() {
		job?.abort();
		job = undefined;
		downloads.reset();
		error = '';
	}

	// A cleared or redrawn preview can leave its download button mounted.
	$effect(() => {
		if (canvas && !disabled) return cancel;
	});

	async function save() {
		if (!canvas || disabled || job) return;
		const { signal } = (job = new AbortController());
		const target = canvas;
		const type = `image/${format}`;
		const filename = `${name}.${format === 'jpeg' ? 'jpg' : 'png'}`;
		error = '';
		let large: HTMLCanvasElement | undefined;
		try {
			large = await whole?.(signal);
			const blob = await canvasToBlob(large ?? target, type, 0.94);
			if (signal.aborted || target !== canvas || !target.isConnected || disabled) return;
			if (blob.type !== type) {
				error = 'This browser cannot save that format. Try PNG.';
				return;
			}
			downloads.save({ name: filename, type, blob });
		} catch (e) {
			if (!signal.aborted) error = problem(e, 'Could not save this image. Try again.');
		} finally {
			if (large) large.width = large.height = 0;
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<Button
	variant="primary"
	icon="download"
	busy={!!job}
	disabled={!canvas || disabled || !!job}
	onclick={save}
>
	{tr('Download {format}', { format: format.toUpperCase() })}
</Button>
{#if job}<Button onclick={cancel}>{tr('Cancel')}</Button>{/if}
{#if error}<p role="alert">{tr(error)}</p>{/if}
