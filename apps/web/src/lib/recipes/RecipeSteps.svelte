<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { StepState } from '#lib/engine/run.svelte.js';
	import type { RecipeInfo } from '#lib/registry.js';
	import { clock } from '#lib/run/texts.js';
	import Icon from '#lib/ui/Icon.svelte';

	interface Props {
		steps: RecipeInfo['steps'];
		/** How far a run is, if there is one. */
		states?: StepState[];
		/** Something has to come first, such as a download. */
		preparing?: boolean;
		/** Another task has its turn first. */
		queued?: boolean;
		/** What can be chosen for a step, below its name. */
		choices?: Snippet<[index: number]>;
	}
	let { steps, states: all = [], preparing = false, queued = false, choices }: Props = $props();
	const states = $derived(
		all.map((step) =>
			queued && step.phase === 'running' ? { ...step, phase: 'waiting' as const } : step
		)
	);
	const next = $derived(
		queued || states.some(({ phase }) => phase === 'running')
			? states.findIndex(({ phase }) => phase === 'waiting')
			: -1
	);

	function says(i: number): string {
		const { phase, ms = 0 } = states[i] ?? {};
		if (phase === 'done') return ms < 1000 ? tr('Done') : tr('Done in {time}', { time: clock(ms) });
		if (phase === 'running') return preparing ? tr('Preparing…') : tr('Now');
		if (phase === 'skipped') return tr('Skipped');
		if (phase === 'failed') return tr('Didn’t finish');
		if (phase === 'stopped') return tr('Stopped');
		return i === next ? tr('Up next') : '';
	}
</script>

<ol class="chain" aria-label={tr('Recipe steps')}>
	{#each steps as s, i (i)}
		{@const phase = states[i]?.phase}
		{@const chosen = !!choices && s.choices.length > 0}
		<li class={phase} data-cat={s.category} aria-current={phase === 'running' ? 'step' : undefined}>
			<span class="n" aria-hidden="true">
				{#if phase === 'done'}<Icon name="check" size={14} stroke={3} />{:else}{i + 1}{/if}
			</span>
			<span class="symbol"><Icon name={s.icon} size={18} /></span>
			<span class="txt">
				{#if s.href}<a href={s.href}>{tr(s.title)}</a>{:else}<span class="missing">
						{tr('Unknown tool “{title}”', { title: s.title })}
					</span>{/if}
				{#if says(i)}<span class="says">{says(i)}</span>
				{:else if s.options.length && !chosen}<span class="muted p">
						{s.options.map((option) => tr(option)).join(' · ')}
					</span>{/if}
				{#each s.warnings as warning, k (k)}<span class="warning">
						<Icon name="triangle-exclamation-point" size={14} />
						{tr(warning)}
					</span>{/each}
			</span>
			{#if chosen}<div class="choices">{@render choices?.(i)}</div>{/if}
		</li>
	{/each}
</ol>

<style>
	.chain {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0;
		counter-reset: step;
	}
	li {
		position: relative;
		display: grid;
		grid-template-columns: auto auto minmax(0, 1fr);
		align-items: start;
		gap: var(--s-3);
		padding: var(--s-2) 0;
	}
	/* From one number to the next, along long names and choices. */
	li:not(:last-child)::after {
		content: '';
		position: absolute;
		inset-inline-start: 11px;
		inset-block: 42px -10px;
		border-inline-start: 2px dashed var(--line-strong);
	}
	li.done:not(:last-child)::after {
		border-inline-start: 2px solid var(--accent);
	}
	.n {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		margin-block-start: 6px;
		border-radius: 50%;
		background: var(--tile);
		border: 1px solid var(--line-strong);
		font-size: var(--fs-12);
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	.running .n {
		border: 2px solid var(--accent);
		color: var(--text);
		box-shadow: 0 0 0 4px var(--primary-soft);
	}
	.done .n {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.failed .n {
		background: var(--danger-soft);
		border-color: var(--danger);
		color: var(--danger);
	}
	.symbol {
		inline-size: 36px;
		block-size: 36px;
		border-radius: 10px;
	}
	.txt {
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-width: 0;
		min-block-size: 36px;
	}
	.txt a {
		color: var(--text);
		font-weight: 600;
	}
	.says {
		color: var(--muted);
		font-size: var(--fs-14);
		font-variant-numeric: tabular-nums;
	}
	.p {
		font-size: var(--fs-12);
		font-family: var(--font-mono);
	}
	.choices {
		grid-column: 2 / -1;
		padding-block-end: var(--s-2);
	}
	.missing {
		color: var(--danger);
	}
	.warning {
		display: flex;
		gap: var(--s-1);
		align-items: baseline;
		font-size: var(--fs-14);
		color: var(--warning);
	}
	.warning :global(svg) {
		flex: none;
		translate: 0 2px;
	}
	/* The step names are links: a 44 px tall target for fingers, without moving anything. */
	@media (pointer: coarse) {
		.chain a {
			display: inline-block;
			padding-block: 10px;
			margin-block: -10px;
		}
	}
</style>
