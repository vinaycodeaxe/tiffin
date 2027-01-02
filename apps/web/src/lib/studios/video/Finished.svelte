<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Snippet } from 'svelte';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { releaseMedia } from '#lib/files.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import Button from '#lib/ui/Button.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';

	/** A new video to watch and download. It takes the focus, because the button that made it is gone. */
	let {
		file,
		facts = '',
		size,
		onback,
		children
	}: {
		file: TFile;
		facts?: string;
		/** Keeps its place on the page until the video has loaded, so that the buttons below don't move. */
		size?: { width: number; height: number } | null;
		onback: () => void;
		children?: Snippet;
	} = $props();

	let section: HTMLElement;
	let heading: HTMLHeadingElement;
	let player = $state<HTMLVideoElement>();
	let url = $state('');
	let unplayable = $state(false);

	$effect(() => holdFiles([file]));
	$effect(() => {
		const made = URL.createObjectURL(file.blob);
		url = made;
		unplayable = false;
		return () => releaseMedia(player, made);
	});
	$effect(() => {
		void file;
		heading.focus({ preventScroll: true });
		section.scrollIntoView({ block: 'start', behavior: 'instant' });
	});
</script>

<section class="card panel" aria-label={tr('Your video')} bind:this={section}>
	<h2 bind:this={heading} tabindex="-1">{tr('Your video is ready')}</h2>
	{#if unplayable}
		<p class="tile" role="status">
			{tr('This browser can’t play the new video here, but you can download it.')}
		</p>
	{:else if url}
		<video
			bind:this={player}
			src={url}
			style:aspect-ratio={size ? `auto ${size.width} / ${size.height}` : undefined}
			controls
			playsinline
			preload="metadata"
			aria-label={tr('Your video')}
			onerror={() => (unplayable = true)}
		>
			<track kind="captions" />
		</video>
	{/if}
	<p class="hint">
		<strong dir="auto">{file.name}</strong> · <bdi>{formatBytes(file.blob.size)}</bdi>{facts
			? ` · ${facts}`
			: ''}
	</p>
	{@render children?.()}
	<div class="row">
		<PrivateDownload {file} label={tr('Download video')} />
		<Button icon="pencil" onclick={onback}>{tr('Change settings')}</Button>
	</div>
</section>

<style>
	h2:focus {
		outline: none;
	}
	video {
		width: 100%;
		max-height: 60vh;
		background: #000;
		border-radius: var(--r-input);
	}
</style>
