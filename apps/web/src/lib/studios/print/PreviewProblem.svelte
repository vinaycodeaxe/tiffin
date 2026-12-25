<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import type { PreviewProblem } from './preview-problem.js';

	let {
		problem = $bindable(),
		onretry
	}: { problem: PreviewProblem | undefined; onretry: () => void } = $props();
</script>

{#if problem?.retry}
	<LoadFailed bind:error={() => problem?.text ?? null, () => (problem = undefined)} {onretry} />
{:else if problem}
	<p role="alert">{tr(problem.text)}</p>
{/if}
