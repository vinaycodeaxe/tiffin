<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { SHARE_CACHE } from '#lib/cache-names.js';
	import { pageTitle } from '#lib/site.js';
	import MagicDrop from '#lib/home/MagicDrop.svelte';

	interface LaunchParams {
		files: FileSystemFileHandle[];
	}

	/** The part of MagicDrop's instance API this page uses. */
	type DropApi = { take(list: File[]): Promise<void> };
	let drop: DropApi | undefined = $state();
	let note = $state<string | null>(null);

	async function sharedFiles(): Promise<File[]> {
		if (!new URLSearchParams(location.search).has('shared') || !('caches' in window)) return [];
		const cache = await caches.open(SHARE_CACHE);
		const files: File[] = [];
		for (const req of await cache.keys()) {
			const res = await cache.match(req);
			if (!res) continue;
			const name = decodeURIComponent(res.headers.get('X-File-Name') ?? 'shared-file');
			files.push(
				new File([await res.blob()], name, { type: res.headers.get('Content-Type') ?? '' })
			);
		}
		await caches.delete(SHARE_CACHE);
		if (!files.length)
			note = uiLabel(
				'Nothing arrived from the share sheet. Share the file again, or choose it below.'
			);
		return files;
	}

	onMount(() => {
		// Desktop "Open with Tiffin" (File Handling API).
		const queue = (
			window as unknown as { launchQueue?: { setConsumer(cb: (p: LaunchParams) => void): void } }
		).launchQueue;
		queue?.setConsumer((p) => {
			void Promise.all(p.files.map((h) => h.getFile())).then((list) => drop?.take(list));
		});
		// Android/ChromeOS share sheet (Web Share Target, received by the service worker).
		void sharedFiles().then((list) => drop?.take(list));
	});
</script>

<svelte:head>
	<title>{pageTitle(tr('Open files'))}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="container page">
	<h1>{tr('Open with Tiffin')}</h1>
	<p class="muted">{tr('Your files are here on your device. Pick what to do with them.')}</p>
	{#if note}<p class="note" role="status">{tr(note)}</p>{/if}
	<MagicDrop bind:this={drop} />
</div>

<style>
	.page {
		padding-top: var(--s-6);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		max-width: 900px;
	}
	h1 {
		font-size: var(--fs-40);
	}
	.note {
		color: var(--warning);
	}
</style>
