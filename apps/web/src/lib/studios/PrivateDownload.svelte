<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { download } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';

	let { file, label }: { file: TFile; label: string } = $props();
	const lifetime = new AbortController();
	onDestroy(() => lifetime.abort());
	let failed = $state(false);

	function save() {
		try {
			download(file, lifetime.signal);
			failed = false;
		} catch {
			failed = true;
		}
	}
</script>

<div class="task-actions">
	<Button icon="download" variant="primary" onclick={save}>{label}</Button>
	{#if failed}<p role="alert">
			Could not start the download. Check the browser’s download settings.
		</p>{/if}
</div>
