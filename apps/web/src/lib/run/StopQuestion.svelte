<script lang="ts">
	import { onMount } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	/** Asks before work of some length is stopped, and says what of it is lost. */
	let { run, onstay, onstop }: { run: RunState; onstay: () => void; onstop: () => void } = $props();
	const id = $props.id();

	/** The second tap of a double tap lands on what appeared in between, so nothing here counts until that's over. */
	let ready = $state(false);
	onMount(() => {
		const timer = setTimeout(() => (ready = true), 500);
		return () => clearTimeout(timer);
	});

	const step = $derived(run.steps.length > 1 && run.at.length === 1 ? run.at[0]! + 1 : undefined);
	const kept = $derived(!!run.kept);
	const lost = $derived(
		!kept
			? ''
			: run.files > 1 && run.through
				? tr('{done} of {count} files done.', { done: run.through, count: run.files })
				: step
					? tr('Step {step} isn’t finished.', { step })
					: ''
	);
</script>

<p {id}>
	<strong>{tr('Stop now?')}</strong>
	{lost}
	{kept ? tr('What’s done is kept.') : tr('What’s done so far would be lost.')}
</p>
<div role="group" aria-labelledby={id}>
	<Button variant="primary" onclick={() => ready && onstay()}>{tr('Keep going')}</Button>
	<Button disabled={!ready} onclick={onstop}>{tr('Stop')}</Button>
</div>

<style>
	p {
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	/* Below each other where long words don't fit side by side. */
	div {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	div > :global(.btn) {
		flex: 1 1 40%;
	}
</style>
