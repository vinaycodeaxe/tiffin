<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from './downloads';

	/** `focus`: it takes the place of the button that was just pressed, so the keyboard continues here. */
	let { file, label, focus = false }: { file: TFile; label: string; focus?: boolean } = $props();
	const downloads = studioDownloads();
	let failed = $state(false);

	function save() {
		try {
			downloads.save(file);
			failed = false;
		} catch {
			failed = true;
		}
	}
</script>

<div class="task-actions">
	<Button icon="download" variant="primary" autofocus={focus} onclick={save}>{label}</Button>
	{#if failed}<p role="alert">
			{tr('Could not start the download. Check the browser’s download settings.')}
		</p>{/if}
</div>
