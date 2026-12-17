<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import Button from '#lib/ui/Button.svelte';
	import type { Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';

	let {
		takeFiles,
		reset,
		children
	}: Pick<Intake, 'takeFiles'> & {
		reset: () => void;
		children: Snippet;
	} = $props();
	let unexpected = $state(false);
	let revision = $state(0);

	onMount(() => {
		unexpected = takeFiles().length > 0;
	});
</script>

<Workspace>
	<div class="row between">
		<p class="hint">Local preview · Your design isn’t saved when you leave.</p>
		<Button
			size="sm"
			icon="rotate-ccw"
			onclick={() => {
				reset();
				revision++;
				unexpected = false;
			}}
		>
			Reset design
		</Button>
	</div>
	{#if unexpected}<p role="alert">This tool creates a design without input files.</p>{/if}
	{#key revision}{@render children()}{/key}
</Workspace>
