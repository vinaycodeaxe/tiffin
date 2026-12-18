<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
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
		<p class="hint">{tr('Local preview · Your design isn’t saved when you leave.')}</p>
		<Button
			size="sm"
			icon="rotate-ccw"
			onclick={() => {
				reset();
				revision++;
				unexpected = false;
			}}
		>
			{tr('Reset design')}
		</Button>
	</div>
	{#if unexpected}<p role="alert">{tr('This tool creates a design without input files.')}</p>{/if}
	{#key revision}{@render children()}{/key}
</Workspace>
