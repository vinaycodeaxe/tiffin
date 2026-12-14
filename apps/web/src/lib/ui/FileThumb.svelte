<script lang="ts">
	import { kindOf, type TFile } from '@tiffin/core';
	import { isPreviewableImage } from '#lib/files.js';
	import Icon from './Icon.svelte';

	let { file, size = 44 }: { file: TFile; size?: number } = $props();

	const KIND_ICON: Record<string, string> = {
		pdf: 'file-text',
		image: 'file-image',
		audio: 'file-music',
		video: 'file-play',
		data: 'table',
		document: 'file-text',
		text: 'file-text',
		archive: 'file-archive',
		other: 'file'
	};

	let url = $state<string | null>(null);
	$effect(() => {
		if (!isPreviewableImage(file.type) || file.blob.size > 25 * 1024 * 1024) {
			url = null;
			return;
		}
		const u = URL.createObjectURL(file.blob);
		url = u;
		return () => URL.revokeObjectURL(u);
	});
	const kind = $derived(kindOf(file.type));
</script>

<span class="thumb {kind}" style:width="{size}px" style:height="{size}px">
	{#if url}
		<img src={url} alt="" loading="lazy" decoding="async" />
	{:else}
		<Icon name={KIND_ICON[kind] ?? 'file'} size={Math.round(size * 0.45)} />
		{#if kind === 'pdf'}<span class="tag">PDF</span>{/if}
	{/if}
</span>

<style>
	.thumb {
		position: relative;
		display: grid;
		place-items: center;
		flex: none;
		overflow: hidden;
		border-radius: 10px;
		background: var(--tile);
		border: 1px solid var(--line);
		color: var(--muted);
	}
	.thumb.pdf {
		color: var(--danger);
	}
	.thumb.image {
		background-image:
			linear-gradient(45deg, var(--line) 25%, transparent 25%),
			linear-gradient(-45deg, var(--line) 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, var(--line) 75%),
			linear-gradient(-45deg, transparent 75%, var(--line) 75%);
		background-size: 10px 10px;
		background-position:
			0 0,
			0 5px,
			5px -5px,
			-5px 0;
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.tag {
		position: absolute;
		bottom: 3px;
		font-family: var(--font-mono);
		font-size: 9px;
		font-weight: 700;
		letter-spacing: 0.04em;
	}
</style>
