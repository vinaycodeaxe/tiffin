<script lang="ts">
	import { onDestroy } from 'svelte';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { download } from '#lib/files.js';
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
	let error = $state('');
	let job = 0;

	function cancel() {
		job++;
		saving = false;
		error = '';
	}
	onDestroy(cancel);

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
			if (id !== job || !target.isConnected) return;
			if (blob.type !== type) {
				error = 'This browser cannot save that format. Try PNG.';
				return;
			}
			download({ name: filename, type, blob });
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
	Download {format.toUpperCase()}
</Button>
{#if saving}<Button onclick={cancel}>Cancel</Button>{/if}
{#if error}<p role="alert">{error}</p>{/if}
