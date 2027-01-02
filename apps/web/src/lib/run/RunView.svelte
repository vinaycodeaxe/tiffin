<script lang="ts">
	import { phrase, type TFile } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import BatchQueue from '#lib/ui/BatchQueue.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import RunNotes from './RunNotes.svelte';
	import RunStopped from './RunStopped.svelte';
	import { took } from './texts.js';
	import WorkCard from './WorkCard.svelte';

	interface Props {
		run: RunState;
		inputs: TFile[];
		/** The titles of the steps. */
		steps: string[];
		ongoon?: () => void;
		onagain: () => void;
		/** Frees the page for another task, while this one goes on. */
		onanother?: () => void;
	}
	/** A run while it works, and what is left to say about it afterwards. The result has its own card (Results.svelte). */
	let { run, inputs, steps, ongoon, onagain, onanother }: Props = $props();
</script>

{#snippet warnings()}
	{#each Object.entries(run.warnings) as [id, warning] (id)}
		<p><Icon name="info" size={16} /> {tr(warning)}</p>
	{/each}
{/snippet}

{#if run.running}
	{#if run.shown && !run.waiting}<WorkCard {run} {onanother} />{/if}
	{#if run.shown}{@render warnings()}{/if}
{:else if run.status === 'done'}
	<!-- With a result, its card says them. -->
	{#if !run.results.length}{@render warnings()}{/if}
	<section class="card" aria-label={tr('What happened')}>
		<RunNotes
			title={tr('Finished in {time}. Nothing was uploaded.', {
				time: phrase(took(run.durationMs))
			})}
			notes={run.notes}
			result
		/>
	</section>
{:else}
	<RunStopped {run} {inputs} {ongoon} {onagain} />
	{@render warnings()}
{/if}
{#if run.items.length > 1 && (run.shown || !run.running)}
	<BatchQueue items={run.items} {steps} />
{/if}

<style>
	section {
		padding: var(--s-1) var(--s-5);
	}
	p {
		display: flex;
		gap: var(--s-2);
		align-items: center;
		color: var(--warning);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	p > :global(svg) {
		flex: none;
	}
	@media (width < 600px) {
		section {
			padding-inline: var(--s-4);
		}
	}
</style>
