<script lang="ts">
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import DropZone from '#lib/ui/DropZone.svelte';

	let {
		takeFiles,
		title,
		hint,
		accept,
		onfile,
		onreject
	}: {
		takeFiles: () => TFile[];
		title: string;
		hint?: string;
		accept?: string[];
		onfile: (file: TFile) => void;
		onreject: (message: string) => void;
	} = $props();

	onMount(() => {
		const files = takeFiles();
		if (files.length > 1) onreject('Choose just one file at a time.');
		else if (files[0]) onfile(files[0]);
	});
</script>

<DropZone
	{title}
	{hint}
	{accept}
	{onreject}
	paste
	multiple={false}
	onfiles={([blob]: File[]) => {
		if (blob) onfile({ name: blob.name, type: blob.type, blob });
	}}
/>
