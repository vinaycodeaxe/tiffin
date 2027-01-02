<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatBytes } from '@tiffin/core';
	import { keepFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';

	interface Props {
		value: string;
		placeholder?: string;
		accept: string[];
		onfiles: (files: File[]) => void;
	}

	let {
		value = $bindable(),
		placeholder = 'Type or paste text…',
		accept,
		onfiles
	}: Props = $props();

	let box = $state<HTMLTextAreaElement>();
	const formats = '.txt · .md · .csv';
	const bytes = $derived(new TextEncoder().encode(value).length);

	function clear(e: MouseEvent) {
		value = '';
		// Only from a keyboard: on a phone, a tap would open the one on the screen.
		if (!e.detail) void keepFocus(() => box);
	}
</script>

<section class="card paste" aria-label={tr('Text input')}>
	<header>
		<label class="label" for="paste-text">
			<span class="step-n" aria-hidden="true">1</span>{tr('Your text')}
		</label>
		{#if value}
			<span class="meta">
				<span class="mono muted"><bdi>{formatBytes(bytes)}</bdi></span>
				<Button size="sm" variant="ghost" icon="trash" onclick={clear}>
					{tr('Clear')}
				</Button>
			</span>
		{/if}
	</header>
	<textarea
		dir="auto"
		id="paste-text"
		class="input"
		bind:this={box}
		bind:value
		{placeholder}
		rows="10"></textarea>
	<DropZone {onfiles} {accept} title={tr('Or open a text file')} hint={formats} />
</section>

<style>
	.paste {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		min-height: 36px;
	}
	.label {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-weight: 600;
		font-size: var(--fs-14);
	}
	.meta {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-12);
	}
	textarea {
		min-height: 220px;
		resize: vertical;
		font-size: var(--fs-16);
		line-height: 1.5;
	}
</style>
