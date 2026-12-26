<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Snippet } from 'svelte';
	import type { TFile, UiMessage } from '@tiffin/core';
	import { releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked } from '../file-selection';

	/** Choosing, replacing and playing one video or sound file. */
	let {
		kind,
		title,
		first = false,
		main,
		choose,
		replace,
		remove,
		hint,
		file,
		facts = '',
		accept,
		error = '',
		disabled = false,
		player = $bindable(),
		onfile,
		onremove,
		ontime,
		onlength,
		overlay,
		tools
	}: {
		kind: 'video' | 'audio';
		/** What this is, as a heading and as the name of the drop area and the player. */
		title: string;
		/** Adding it is a step of the tool, not something extra: until then, this is a big drop area. */
		first?: boolean;
		main?: boolean;
		choose: string;
		replace: string;
		remove?: string;
		hint: string;
		file: TFile | undefined;
		facts?: string;
		accept: string[];
		/** What is wrong with the last file chosen here. */
		error?: UiMessage;
		disabled?: boolean;
		player?: HTMLMediaElement;
		onfile: (file: TFile) => void;
		onremove?: () => void;
		ontime?: () => void;
		onlength?: (seconds: number) => void;
		/** Drawn over the picture. */
		overlay?: Snippet;
		/** Controls shown once there is a file. */
		tools?: Snippet;
	} = $props();

	let url = $state('');
	let unplayable = $state(false);
	let rejected = $state('');

	$effect(() => {
		unplayable = false;
		if (!file) return;
		const made = URL.createObjectURL(file.blob);
		url = made;
		return () => {
			releaseMedia(player, made);
			url = '';
		};
	});
</script>

{#snippet row(pick: () => void)}
	<div class="row pick">
		<Button icon="folder-open" {disabled} onclick={pick}>{file ? replace : choose}</Button>
		<span class="hint">
			{#if file}
				<strong dir="auto">{file.name}</strong>{facts ? ` · ${facts}` : ''}
			{:else}
				{hint}
			{/if}
		</span>
		{#if file && onremove && remove}
			<Button icon="x" variant="ghost" {disabled} onclick={onremove}>{remove}</Button>
		{/if}
	</div>
{/snippet}

<div class="card panel">
	{#if file || !first}<h2>{title}</h2>{/if}
	{#if file && url && !unplayable}
		{#if kind === 'video'}
			<div class="screen">
				<!-- Large local videos stall in WebKitGTK unless only their details are preloaded. -->
				<video
					bind:this={player}
					src={url}
					controls
					playsinline
					preload="metadata"
					aria-label={title}
					onloadedmetadata={(e) => onlength?.(e.currentTarget.duration)}
					ontimeupdate={ontime}
					onseeking={ontime}
					onerror={() => (unplayable = true)}
				>
					<track kind="captions" />
				</video>
				{@render overlay?.()}
			</div>
		{:else}
			<audio
				bind:this={player}
				src={url}
				controls
				preload="metadata"
				aria-label={title}
				onloadedmetadata={(e) => onlength?.(e.currentTarget.duration)}
				ontimeupdate={ontime}
				onerror={() => (unplayable = true)}
			></audio>
		{/if}
	{:else if file && unplayable}
		<p class="tile" role="status">
			{tr('This browser can’t play “{name}” here. You can still use it.', { name: file.name })}
		</p>
	{/if}
	<DropZone
		{accept}
		multiple={false}
		variant={first && !file ? 'hero' : 'compact'}
		{title}
		{hint}
		{main}
		action={choose}
		children={first && !file ? undefined : row}
		onfiles={(files: File[]) => {
			if (disabled) return;
			rejected = '';
			onfile(picked(files[0]!));
		}}
		onreject={(message: string) => (rejected = message)}
	/>
	{#if rejected || error}<p role="alert">{tr(rejected || error)}</p>{/if}
	{#if file}{@render tools?.()}{/if}
</div>

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span {
		flex: 1 1 10rem;
		min-width: 0;
	}
	.screen {
		position: relative;
		display: grid;
		border-radius: var(--r-input);
		overflow: hidden;
		background: #000;
	}
	video,
	audio {
		display: block;
		width: 100%;
	}
	video {
		max-height: 50vh;
	}
</style>
