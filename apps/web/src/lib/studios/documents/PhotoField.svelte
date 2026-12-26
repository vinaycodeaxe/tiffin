<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import type { UiMessage } from '@tiffin/core';
	import { decodeImage } from '@tiffin/tools/lib/image';
	import { pictureTypes } from '@tiffin/tools/lib/print-limits';
	import { getDevice } from '#lib/engine/executor.js';
	import { fileError } from '#lib/files.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { picked } from '../file-selection.js';
	import { settle } from '../print/settle.js';
	import { cutPhoto, wholePhoto } from './photo.js';
	import { bitmap } from './sheets.svelte.js';

	/** A photo cut to the size documents take. The original stays here, for choosing another part of it. */
	let { photo = $bindable() }: { photo: string } = $props();
	let input: HTMLInputElement;
	let crop = $state(wholePhoto());
	let opening = $state(false);
	let error = $state<UiMessage>('');
	let source: ImageBitmap | undefined;
	/** The last photo cut here. Another one came from a sample, a file or Undo. */
	let made = '';
	let turn = 0;

	function drop() {
		source?.close();
		source = undefined;
		turn++;
	}
	onDestroy(drop);

	$effect(() => {
		if (photo === made) return;
		drop();
		made = photo;
		crop = { zoom: 1, x: 50, y: 50 };
	});

	async function open(file: File | undefined) {
		if (!file) return;
		const mine = ++turn;
		opening = true;
		error = '';
		try {
			const opened = await decodeImage(picked(file), getDevice());
			if (mine !== turn) return opened.close();
			source?.close();
			source = opened;
			crop = wholePhoto();
			photo = made = await cutPhoto(opened, crop);
		} catch (e) {
			if (mine === turn) error = fileError(e);
		} finally {
			if (mine === turn) opening = false;
		}
	}

	let stop: (() => void) | undefined;
	/** Cuts it again where the sliders are. */
	function recut() {
		stop?.();
		const from = photo;
		const mine = turn;
		stop = settle(async (current) => {
			source ??= await bitmap(from);
			const next = await cutPhoto(source, crop);
			if (current() && mine === turn) photo = made = next;
		}, 40);
	}
	onDestroy(() => stop?.());

	async function clear() {
		drop();
		photo = made = '';
		await tick();
		input.parentElement?.querySelector('button')?.focus();
	}
</script>

<div class="photo">
	{#if photo}
		<img src={photo} alt={tr('Photo preview')} />
	{:else}
		<span class="blank"><Icon name="user-round" size={32} /></span>
	{/if}
	<div class="tools">
		<div class="row">
			<Button icon="image-plus" onclick={() => input.click()}>
				{photo ? tr('Replace photo') : tr('Add photo')}
			</Button>
			<input
				class="visually-hidden"
				type="file"
				tabindex="-1"
				aria-hidden="true"
				accept={pictureTypes.join(',')}
				bind:this={input}
				onchange={(e) => {
					void open(e.currentTarget.files?.[0]);
					e.currentTarget.value = '';
				}}
			/>
			{#if photo}
				<Button variant="ghost" icon="x" onclick={clear}>{tr('Clear photo')}</Button>
			{/if}
		</div>
		{#if opening}<p class="hint" role="status">{tr('Opening…')}</p>{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		{#if photo}
			<div class="sliders">
				<label>
					{tr('Zoom')}
					<input type="range" min="1" max="3" step="0.05" bind:value={crop.zoom} oninput={recut} />
				</label>
				<label>
					{tr('Horizontal')}
					<input type="range" min="0" max="100" bind:value={crop.x} oninput={recut} />
				</label>
				<label>
					{tr('Vertical')}
					<input type="range" min="0" max="100" bind:value={crop.y} oninput={recut} />
				</label>
			</div>
		{/if}
	</div>
</div>

<style>
	.photo {
		display: grid;
		grid-template-columns: 84px minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
	}
	img,
	.blank {
		inline-size: 84px;
		aspect-ratio: 7 / 9;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--tile);
		object-fit: cover;
	}
	.blank {
		display: grid;
		place-items: center;
		color: var(--muted);
		border-style: dashed;
	}
	.tools,
	.sliders {
		display: grid;
		gap: var(--s-2);
	}
	.sliders label {
		grid-template-columns: minmax(72px, max-content) minmax(0, 1fr);
		align-items: center;
		gap: var(--s-3);
		font-size: var(--fs-14);
	}
</style>
