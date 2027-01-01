<script lang="ts">
	import { onMount } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import ProgressRibbon from '#lib/ui/ProgressRibbon.svelte';
	import { setBell } from './bell.js';
	import { clock, headline, parts } from './texts.js';

	/**
	 * What a tool or recipe does right now. Waits feel shorter when they are explained, when their end is known and when
	 * there is something real to look at (Maister 1985, Buell and Norton 2011).
	 */
	let { run, onanother }: { run: RunState; onanother?: () => void } = $props();

	const several = $derived(run.steps.length > 1);
	/** Steps that take turns have no number of their own. */
	const step = $derived(run.at.length === 1 ? run.at[0]! : undefined);
	const now = $derived(parts(run.message));
	const next = $derived(run.steps[(run.at.at(-1) ?? 0) + 1]);
	const first = $derived(run.preparing !== null);
	const share = $derived(first ? run.preparing! : run.percent / 100);
	const says = $derived(tr(headline(run)));
	const what = $derived(tr(now.what) || (step === undefined ? '' : tr(run.steps[step]?.title)));
	const number = $derived(
		several && step !== undefined
			? tr('Step {step} of {count}', { step: step + 1, count: run.steps.length })
			: ''
	);
	const bars = $derived.by(() => {
		if (first) return;
		const all = run.steps.map(({ share, phase }) => {
			return { share, active: phase === 'running', size: 1 };
		});
		// Steps that take turns are one part: it says how far they are together.
		if (run.at.length > 1)
			all.splice(run.at[0]!, run.at.length, { share, active: true, size: run.at.length });
		return all;
	});
	/** The size and the place of burned-in subtitles are what people most often want to change. */
	const subtitles = $derived(step !== undefined && run.steps[step]?.tool === 'media.subtitles');

	let card: HTMLElement;
	/** It was there before a refresh, too, so it doesn't appear now. */
	const back = !document.documentElement.dataset.ready;
	onMount(() => {
		// It comes where the files and settings have made way, which moves the page. The button for it can be far off, too.
		const { top } = card.getBoundingClientRect();
		if (top < 130 || innerHeight - top < 560)
			card.scrollIntoView({ block: 'start', behavior: 'instant' });
	});

	/** Shows a picture. Its owner closes it once there is a newer one. */
	const drawn = (picture: ImageBitmap) => (canvas: HTMLCanvasElement) => {
		canvas.width = picture.width;
		canvas.height = picture.height;
		canvas.getContext('2d')?.drawImage(picture, 0, 0);
	};
</script>

<section
	class="card work"
	class:back
	aria-label={tr('Work in progress')}
	tabindex="-1"
	data-task
	bind:this={card}
>
	<div>
		<p class="where">
			{#if first && !run.queued}
				<b>{what}</b> · {tr('only this once')}
			{:else}
				{#if number}{number} ·{/if}
				{#if run.files > 1}
					<b>{tr('{done} of {count} files done', { done: run.through, count: run.files })}</b>
				{:else}
					<b>{what}</b>
				{/if}
			{/if}
		</p>
		<p class="left">
			<strong>{says}</strong>
			{#if !run.queued}<span>{Math.floor(share * 100)}%</span>{/if}
		</p>
	</div>
	{#if run.queued}
		<p class="under">{tr('It starts by itself when another task is done.')}</p>
	{:else}
		<ProgressRibbon
			value={share}
			parts={bars}
			{first}
			label={number || tr('Progress')}
			text="{Math.floor(share * 100)}% · {says}"
		/>
	{/if}
	{#if !run.queued && !first && (now.where || several)}
		<p class="under">
			<span>{run.files > 1 ? '' : tr(now.where)}</span>
			{#if several}
				<span>{next ? tr('Next: {title}', { title: tr(next.title) }) : tr('Last step')}</span>
			{/if}
		</p>
	{/if}

	{#if run.again}
		<p class="again">
			<Icon name="info" size={16} />
			{tr('The page was refreshed, so this step started again.')}
		</p>
	{/if}

	{#if run.look?.kind === 'words'}
		<ol class="words">
			{#each run.look.lines as { at, text }, i (i)}
				<li>
					<time>{clock(at * 1000)}</time>
					<span dir="auto">{text}</span>
				</li>
			{/each}
		</ol>
	{:else if run.look}
		<div class="picture">
			<canvas {@attach drawn(run.look.picture)} aria-hidden="true"></canvas>
			<p>
				<b>{tr('This is how it will look')}</b>
				{subtitles
					? tr('Not right? Stop, and choose another size or place.')
					: tr('Not right? Stop, and choose other settings.')}
			</p>
		</div>
	{/if}

	<footer>
		<p>
			<Icon name="shield-check" size={16} />
			<span class="with-mouse">
				{tr('This runs on your device, so keep this tab open. You can use other tabs.')}
			</span>
			<span class="with-touch">
				{tr('This runs on your device, so keep Tiffin open and the screen on.')}
			</span>
		</p>
		{#if onanother || run.bell === 'offered'}
			<div class="offers">
				{#if run.bell === 'offered'}
					<Button size="sm" icon="bell" onclick={() => setBell(run)}>
						{tr('Tell me when it’s done')}
					</Button>
				{/if}
				{#if onanother}
					<Button size="sm" icon="plus" onclick={onanother}>{tr('Start another task')}</Button>
				{/if}
			</div>
		{/if}
		{#if run.bell && run.bell !== 'offered'}
			<p role="status">
				<Icon name={run.bell === 'on' ? 'check' : 'info'} size={16} />
				{run.bell === 'on'
					? tr('You’ll get a message when it’s done.')
					: tr('This browser doesn’t allow messages from Tiffin.')}
			</p>
		{/if}
	</footer>
</section>

<style>
	.work {
		--bar: 12px;
		display: grid;
		gap: var(--s-4);
		padding: 20px var(--s-5) var(--s-4);
		/* The line with the files stays in view above it. */
		scroll-margin-block-start: 80px;
		animation: appear 240ms var(--ease) both;
	}
	.back {
		animation: none;
	}
	/* Work that ends soon after this appears doesn't flash up. */
	@keyframes appear {
		from {
			opacity: 0;
		}
	}
	.where,
	.under,
	footer {
		color: var(--muted);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.35);
	}
	b {
		font-weight: 600;
	}
	.where b {
		color: var(--text);
	}
	.left {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--s-4);
		margin-block-start: 4px;
		line-height: var(--lines, 1.15);
	}
	.left strong {
		font-size: var(--fs-32);
		font-weight: 650;
		letter-spacing: -0.02em;
	}
	.left span {
		flex: none;
		font-size: var(--fs-20);
		color: var(--muted);
	}
	.left span,
	.under,
	time {
		font-variant-numeric: tabular-nums;
	}
	.under {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px var(--s-4);
		margin-block-start: calc(-1 * var(--s-2));
	}
	.again {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.35);
	}
	.again > :global(svg) {
		flex: none;
		color: var(--local);
	}
	.words,
	.picture {
		border-radius: 12px;
		background: var(--tile);
		overflow: hidden;
	}
	/* The newest line is at the end, and older ones move out at the top, so nothing around them moves. */
	.words {
		--line: calc(var(--fs-16) * var(--lines, 1.4));
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		gap: 6px;
		box-sizing: content-box;
		block-size: calc(3 * var(--line) + 12px);
		margin: 0;
		padding: var(--s-3) var(--s-4);
		list-style: none;
		color: var(--muted);
		line-height: var(--line);
	}
	.words::before {
		content: '';
		position: absolute;
		inset: 0 0 auto;
		block-size: var(--s-5);
		background: linear-gradient(var(--tile), transparent);
	}
	.words li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 14px;
		flex: none;
	}
	.words li:last-child span {
		color: var(--text);
	}
	time {
		font-size: var(--fs-14);
	}
	.picture {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 20px;
		padding-inline-end: 20px;
	}
	canvas {
		max-inline-size: 288px;
		max-block-size: 200px;
	}
	.picture p {
		color: var(--muted);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.45);
	}
	.picture b {
		display: block;
		color: var(--text);
	}
	footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2) 20px;
		padding-block-start: var(--s-3);
		border-block-start: 1px solid var(--line);
	}
	footer p {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.offers {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	footer p > :global(svg) {
		flex: none;
		color: var(--local);
	}
	@media (width < 600px) {
		.work {
			padding: var(--s-4);
		}
		.left strong {
			font-size: 1.625rem;
		}
		.left span {
			font-size: 1.125rem;
		}
		/* A line often takes two rows here. */
		.words {
			block-size: calc(5 * var(--line) + 12px);
		}
		.picture {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
			padding: 0;
		}
		canvas {
			justify-self: center;
			max-inline-size: 100%;
			max-block-size: 45vh;
		}
		.picture p {
			padding: 10px 14px 12px;
		}
	}
</style>
