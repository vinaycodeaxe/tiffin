<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { studioDownloads } from '#lib/studios/downloads.js';
	import Button from '#lib/ui/Button.svelte';
	import { problem } from './stills.svelte.js';

	let {
		canvas,
		name,
		format = 'png',
		disabled = false
	}: {
		canvas: HTMLCanvasElement | undefined;
		name: string;
		format?: 'png' | 'jpeg';
		disabled?: boolean;
	} = $props();
	let saving = $state(false);
	let error = $state<UiMessage>('');
	let job = 0;
	const downloads = studioDownloads();

	function cancel() {
		job++;
		downloads.reset();
		saving = false;
		error = '';
	}

	// A cleared or redrawn preview can leave its download button mounted.
	$effect(() => {
		if (canvas && !disabled) return cancel;
	});

	async function save() {
		if (!canvas || disabled || saving) return;
		const id = ++job;
		const target = canvas;
		const type = `image/${format}`;
		const filename = `${name}.${format === 'jpeg' ? 'jpg' : 'png'}`;
		saving = true;
		error = '';
		try {
			const blob = await canvasToBlob(target, type, 0.94);
			if (id !== job || target !== canvas || !target.isConnected || disabled) return;
			if (blob.type !== type) {
				error = 'This browser cannot save that format. Try PNG.';
				return;
			}
			downloads.save({ name: filename, type, blob });
		} catch (e) {
			if (id === job) error = problem(e, 'Could not save this image. Try again.');
		} finally {
			if (id === job) saving = false;
		}
	}
</script>

<Button
	variant="primary"
	icon="download"
	busy={saving}
	disabled={!canvas || disabled || saving}
	onclick={save}
>
	{tr('Download {format}', { format: format.toUpperCase() })}
</Button>
{#if saving}<Button onclick={cancel}>{tr('Cancel')}</Button>{/if}
{#if error}<p role="alert">{tr(error)}</p>{/if}
