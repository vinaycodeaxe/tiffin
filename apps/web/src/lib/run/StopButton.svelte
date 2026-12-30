<script lang="ts">
	import { tick } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import { parts, timeLeftText } from './texts.js';

	/** Takes the place of the button that started the run. On phones it also says how far the work is. */
	let { run }: { run: RunState } = $props();

	let box = $state<HTMLElement>();
	let asking = $state(false);
	/** The second tap of a double tap lands on what appeared in between, so nothing here counts until that's over. */
	let ready = $state(false);
	$effect(() => {
		void asking;
		const timer = setTimeout(() => (ready = true), 500);
		return () => {
			clearTimeout(timer);
			ready = false;
		};
	});

	const step = $derived(run.at.length === 1 ? run.at[0]! + 1 : undefined);
	const kept = $derived(!!run.kept);
	const lost = $derived(
		!kept
			? ''
			: run.files > 1 && run.through
				? tr('{done} of {count} files done', { done: run.through, count: run.files }) + '.'
				: step
					? tr('Step {step} isn’t finished.', { step })
					: ''
	);

	async function ask(on: boolean) {
		if (!ready) return;
		asking = on;
		await tick();
		// That's “Keep going” while asking, so holding Enter doesn't stop it by accident.
		box?.querySelector('button')?.focus();
	}
	function press() {
		if (run.precious) void ask(true);
		else if (ready) run.cancel();
	}
</script>

<div class:asking class:bar={!asking && !run.waiting} bind:this={box}>
	{#if asking}
		<p id="stop-now">
			<strong>{tr('Stop now?')}</strong>
			{lost}
			{kept ? tr('What’s done is kept.') : tr('What’s done so far would be lost.')}
		</p>
		<div class="answers" role="group" aria-labelledby="stop-now">
			<Button variant="primary" onclick={() => ask(false)}>{tr('Keep going')}</Button>
			<Button disabled={!ready} onclick={() => run.cancel()}>{tr('Stop')}</Button>
		</div>
	{:else}
		<p class="now">
			<strong>
				{run.preparing !== null
					? tr(parts(run.message).where) || tr('Preparing…')
					: run.minutes === null
						? tr('Working…')
						: tr(timeLeftText(run.minutes))}
			</strong>
			<span>
				{#if run.preparing === null && run.steps.length > 1 && step}
					{tr('Step {step} of {count}', { step, count: run.steps.length })} ·
				{/if}
				<bdi>{Math.floor(run.preparing === null ? run.percent : run.preparing * 100)}%</bdi>
			</span>
		</p>
		<Button size="lg" full onclick={press}>
			<span class="square" aria-hidden="true"></span>
			{tr('Stop')}
		</Button>
	{/if}
</div>

<style>
	/* All border, which high-contrast modes keep. */
	.square {
		border: 6px solid;
		border-radius: 2px;
	}
	.now {
		display: none;
	}
	p {
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	.asking {
		display: grid;
		gap: 10px;
	}
	.answers {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--s-2);
	}
	@media (width >= 960px) {
		.asking {
			padding: 14px;
			border: 1px solid var(--line);
			border-radius: 14px;
			background: var(--tile);
		}
	}
	@media (width < 960px) {
		.bar {
			display: flex;
			align-items: center;
			gap: var(--s-3);
		}
		.bar .now {
			display: block;
			flex: 1;
			min-inline-size: 0;
			font-variant-numeric: tabular-nums;
		}
		.now strong,
		.now span {
			display: block;
		}
		.now span {
			color: var(--muted);
		}
		.bar > :global(.btn) {
			--h: 44px;
			inline-size: auto;
			min-inline-size: 88px;
			padding-inline: var(--s-4);
			font-size: var(--fs-14);
		}
	}
</style>
