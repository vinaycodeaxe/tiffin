<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from './downloads';

	let { file, label, disabled }: { file: TFile; label: string; disabled?: boolean } = $props();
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
	<Button icon="download" variant="primary" {disabled} onclick={save}>{label}</Button>
	{#if failed}<p role="alert">
			{tr('Could not start the download. Check the browser’s download settings.')}
		</p>{/if}
</div>
