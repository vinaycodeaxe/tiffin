<script lang="ts">
	import { onMount, type ComponentProps } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import DropZone from '#lib/ui/DropZone.svelte';

	let {
		takeFiles,
		onfile,
		onreject,
		...zone
	}: {
		takeFiles: () => TFile[];
		onfile: (file: TFile) => void;
		onreject: (message: string) => void;
	} & Pick<
		ComponentProps<typeof DropZone>,
		'title' | 'hint' | 'accept' | 'variant' | 'main' | 'onsample' | 'alternate' | 'next'
	> = $props();

	onMount(() => {
		const files = takeFiles();
		if (files.length > 1) onreject('Choose just one file at a time.');
		else if (files[0]) onfile(files[0]);
	});
</script>

<DropZone
	{...zone}
	{onreject}
	paste
	multiple={false}
	onfiles={([blob]: File[]) => {
		if (blob) onfile({ name: blob.name, type: blob.type, blob });
	}}
/>
