<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, tick } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import {
		chance,
		MAX_ENTRIES,
		MAX_NAME,
		MAX_WEIGHT,
		pickEntry,
		sliceLabel,
		slicePath,
		stopAngle,
		wheelEntries,
		wheelSlices,
		type Entry
	} from '@tiffin/tools/lib/wheel';
	import { link } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const EXAMPLE = 'Asha\nBen\nChitra\nDiego\nElif\nFarid\nGrace\nHiro';
	let text = $state(EXAMPLE);
	let weighted = $state(false);
	let weights = $state<Record<string, string>>({});
	let takeOff = $state(false);
	/** Entries taken off the wheel, by key. */
	let gone = $state.raw<string[]>([]);
	let winners = $state.raw<string[]>([]);
	let winner = $state.raw<Entry>();
	let spinning = $state(false);
	let turn = $state(0);
	let failure = $state.raw<ReturnType<typeof evaluate>['error']>('');
	/** The entries this round was drawn from: the winner stays in sight until the next one. */
	let drawn = $state.raw<Entry[]>([]);
	let disc = $state<SVGSVGElement>();
	let animation: Animation | undefined;

	let dialog = $state<HTMLDialogElement>();
	let screen = $state<HTMLDivElement>();
	let large = $state(false);
	let windowed = $state(false);

	const parsed = $derived(wheelEntries(text, weighted ? weights : {}));
	const pool = $derived(parsed.entries.filter((e) => !gone.includes(e.key)));
	const slices = $derived(wheelSlices(spinning || winner ? drawn : pool));
	const error = $derived(parsed.error || failure);

	async function spin() {
		if (spinning) {
			animation?.finish();
			return;
		}
		// The winner is settled here, before anything moves.
		const pick = evaluate(() => pickEntry(pool));
		failure = pick.error;
		if (pick.result === null) return;
		drawn = pool;
		winner = undefined;
		spinning = true;
		const won = drawn[pick.result]!;
		const from = turn;
		turn = stopAngle(wheelSlices(drawn)[pick.result]!, from, 5, Math.random());
		await tick();
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (disc && !still) {
			animation = disc.animate(
				[{ transform: `rotate(${from}deg)` }, { transform: `rotate(${turn}deg)` }],
				{ duration: 5000, easing: 'cubic-bezier(0.12, 0.75, 0.12, 1)' }
			);
			try {
				await animation.finished;
			} catch {
				return; // Reset, or left the page.
			}
		}
		animation = undefined;
		spinning = false;
		turn %= 360;
		winner = won;
		winners = [...winners, won.name];
		if (takeOff) remove(won);
	}

	function remove(entry: Entry) {
		if (!gone.includes(entry.key)) gone = [...gone, entry.key];
	}

	function stop() {
		const running = animation;
		animation = undefined;
		running?.cancel();
		spinning = false;
	}

	/** Editing the entries starts from the wheel as it now stands. */
	function edited() {
		stop();
		winner = undefined;
		failure = '';
	}

	/** The winners so far stay listed: a class can go round more than once. */
	function putBack() {
		edited();
		gone = [];
	}

	function clearWinners() {
		edited();
		winners = [];
	}

	function startOver() {
		putBack();
		clearWinners();
	}

	function reset() {
		closeLarge();
		startOver();
		text = EXAMPLE;
		weights = {};
		weighted = takeOff = false;
		turn = 0;
	}

	async function openLarge() {
		if (!dialog || spinning) return;
		large = true;
		// The dialog gives focus to what is in it when it opens.
		await tick();
		dialog.showModal();
		windowed = !document.fullscreenEnabled || !!document.fullscreenElement;
		if (windowed || !screen) return;
		try {
			await screen.requestFullscreen();
			if (!large) void document.exitFullscreen().catch(() => {});
		} catch {
			windowed = true;
		}
	}

	function closeLarge() {
		if (!large) return;
		large = false;
		// Moving the wheel back to the page would cut its turn short.
		if (spinning) animation?.finish();
		if (document.fullscreenElement === screen) void document.exitFullscreen().catch(() => {});
		if (dialog?.open) dialog.close();
	}

	onDestroy(stop);
</script>

<svelte:document
	onfullscreenchange={() => {
		if (large && !windowed && !document.fullscreenElement) closeLarge();
	}}
/>

{#snippet wheel()}
	<div class="wheel" class:decided={!!winner} aria-hidden="true">
		<svg
			class="disc"
			viewBox="-101 -101 202 202"
			bind:this={disc}
			style:transform="rotate({turn}deg)"
		>
			{#each slices as slice (slice.key)}
				{@const label = sliceLabel(slice)}
				<path
					class="t{slice.tint}"
					class:won={slice.key === winner?.key}
					d={slicePath(slice, 100)}
				/>
				{#if label}
					<text
						transform="rotate({(slice.from + slice.to) * 180 - 90}) translate(95 0)"
						font-size={label.size}
						class:lost={winner && slice.key !== winner.key}
					>
						{label.text}
					</text>
				{/if}
			{/each}
			<circle r="9" class="hub" />
		</svg>
		<svg class="pointer" viewBox="0 0 20 18"><path d="M1 1h18L10 17Z" /></svg>
	</div>
{/snippet}

{#snippet stage()}
	{#if slices.length}{@render wheel()}{/if}
	<div class="result" role="status">
		{#if spinning}
			<p class="round">{tr('Spinning…')}</p>
		{:else if winner}
			<p class="round">{tr('Round {round}', { round: winners.length })}</p>
			<p class="name"><bdi>{winner.name}</bdi></p>
		{:else if !pool.length && winners.length}
			<p class="round">{tr('Everyone has been picked.')}</p>
		{:else if pool.length}
			<p class="round">{tr('Press Spin to pick a winner.')}</p>
		{/if}
	</div>
	<div class="actions">
		<Button
			variant="primary"
			size="lg"
			icon="loader-pinwheel"
			autofocus={large}
			disabled={(!pool.length || !!parsed.error) && !spinning}
			onclick={spin}
		>
			{spinning ? tr('Show the result') : winner ? tr('Spin again') : tr('Spin')}
		</Button>
		{#if winner && !gone.includes(winner.key)}
			<Button onclick={() => winner && remove(winner)}>
				{tr('Take {name} off the wheel', { name: winner.name })}
			</Button>
		{/if}
		{#if gone.length}
			<Button variant="ghost" icon="undo-2" disabled={spinning} onclick={putBack}>
				{tr('Put everyone back')}
			</Button>
		{/if}
	</div>
{/snippet}

<Desk {takeFiles} title={tr('Entries')} output={tr('Wheel')} onreset={reset}>
	<label>
		{tr('Entries (one per line)')}
		<textarea
			dir="auto"
			class="input"
			rows="8"
			autocomplete="off"
			spellcheck="false"
			oninput={edited}
			bind:value={text}></textarea>
	</label>
	<p class="hint muted">
		{tr('Up to {entries} entries of {letters} characters. Repeat a line to add it twice.', {
			entries: MAX_ENTRIES,
			letters: MAX_NAME
		})}
	</p>
	<div class="options">
		<label class="check">
			<input type="checkbox" bind:checked={takeOff} />
			{tr('Take each winner off the wheel')}
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={weighted} onchange={edited} />
			{tr('Give some entries more chances')}
		</label>
	</div>
	{#if weighted && parsed.entries.length}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="scroll" role="region" aria-label={tr('Chances')} tabindex="0">
			<table>
				<thead>
					<tr>
						<th scope="col">{tr('Entry')}</th>
						<th scope="col">{tr('Chances')}</th>
						<th scope="col" class="num">{tr('Odds')}</th>
					</tr>
				</thead>
				<tbody>
					{#each parsed.entries as entry (entry.key)}
						<tr class:gone={gone.includes(entry.key)}>
							<th scope="row"><bdi>{entry.name}</bdi></th>
							<td>
								<input
									class="input"
									type="number"
									min="1"
									max={MAX_WEIGHT}
									placeholder="1"
									aria-label={tr('Chances for {name}', { name: entry.name })}
									oninput={edited}
									bind:value={
										() => weights[entry.key] ?? '', (v) => (weights[entry.key] = `${v ?? ''}`)
									}
								/>
							</td>
							<td class="num">{gone.includes(entry.key) ? '–' : chance(entry, pool)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#snippet actions()}
		<Button
			variant="ghost"
			icon="trash"
			disabled={!text}
			onclick={() => {
				startOver();
				text = '';
				weights = {};
			}}
		>
			{tr('Clear entries')}
		</Button>
	{/snippet}
	{#snippet results()}
		<div class="stage">
			{#if !large}{@render stage()}{/if}
			{#if !pool.length && !winners.length && !error}<p>{tr('Add at least one entry.')}</p>{/if}
		</div>
		<div class="actions">
			<span class="muted hint">
				{tr('{left} of {total} on the wheel', {
					left: pool.length,
					total: parsed.entries.length
				})}
			</span>
			<Button size="sm" icon="maximize" disabled={spinning || !slices.length} onclick={openLarge}>
				{tr('Large view')}
			</Button>
		</div>
		{#if winners.length}
			<details open>
				<summary>{tr('Winners so far')}</summary>
				<ol class="winners">
					{#each winners as name, i (i)}<li><bdi>{name}</bdi></li>{/each}
				</ol>
				<div class="actions">
					<CopyButton label={tr('Copy winners')} text={winners.join('\n')} />
					<Button size="sm" variant="ghost" icon="trash" onclick={clearWinners}>
						{tr('Clear winners')}
					</Button>
				</div>
			</details>
		{/if}
		<p class="hint muted">
			{tr(
				'The winner is drawn with your browser’s secure random numbers before the wheel turns, and the wheel then stops there. A slice is as wide as its chance.'
			)}
		</p>
		<p class="hint">
			<a href={link('/tools/random-draw')}>
				{tr('For numbers, dice, a coin or several picks at once, open Random draw')}
			</a>
		</p>
		<dialog aria-label={tr('Wheel, large view')} bind:this={dialog} onclose={closeLarge}>
			<div class="screen" bind:this={screen}>
				{#if large}
					{@render stage()}
					<div class="exit">
						<Button size="sm" icon="x" onclick={closeLarge}>{tr('Close large view')}</Button>
						{#if windowed}<span>{tr('In-window view · full screen unavailable')}</span>{/if}
					</div>
				{/if}
			</div>
		</dialog>
	{/snippet}
</Desk>

<style>
	.options label.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 44px;
		cursor: pointer;
	}
	.check input {
		width: 24px;
		height: 24px;
		flex: none;
	}
	th[scope='row'] {
		font-weight: 500;
	}
	td .input {
		width: 6.5rem;
	}
	.gone {
		color: var(--muted);
		text-decoration: line-through;
	}
	.stage {
		--wheel: min(100%, 26rem);
		display: grid;
		justify-items: center;
		gap: var(--s-4);
		text-align: center;
	}
	.stage .actions,
	.screen .actions {
		justify-content: center;
	}
	.wheel {
		position: relative;
		width: var(--wheel);
		aspect-ratio: 1;
		padding-top: 10px;
		/* The turning square's corners reach outside the circle, and would widen the page. */
		overflow: hidden;
	}
	.disc {
		width: 100%;
		height: 100%;
		/* A turning layer of its own keeps many slices smooth on phones. */
		will-change: transform;
	}
	.disc path {
		stroke: var(--line-strong);
		stroke-width: 0.5;
	}
	.t0 {
		fill: color-mix(in oklab, var(--accent) 42%, var(--surface));
	}
	.t1 {
		fill: color-mix(in oklab, var(--local) 44%, var(--surface));
	}
	.t2 {
		fill: var(--tile-hover);
	}
	.t3 {
		fill: color-mix(in oklab, var(--warning) 42%, var(--surface));
	}
	.t4 {
		fill: color-mix(in oklab, var(--danger) 42%, var(--surface));
	}
	.decided .disc path:not(.won) {
		fill-opacity: 0.4;
	}
	.disc .won {
		stroke: var(--accent);
		stroke-width: 2.5;
		stroke-linejoin: round;
	}
	text {
		fill: var(--text);
		font-weight: 600;
		/* "end" would be the other side in a right-to-left page, and names would run off the wheel. */
		direction: ltr;
		text-anchor: end;
		dominant-baseline: central;
	}
	.lost {
		fill: var(--muted);
	}
	.hub {
		fill: var(--surface);
		stroke: var(--line-strong);
		stroke-width: 0.8;
	}
	.pointer {
		position: absolute;
		top: 0;
		left: 50%;
		width: 26px;
		translate: -50% 0;
		fill: var(--accent);
		stroke: var(--surface);
		stroke-width: 1.5;
		overflow: visible;
	}
	.result {
		min-height: 5.5rem;
		display: grid;
		align-content: center;
		gap: var(--s-1);
		min-width: 0;
		max-width: 100%;
	}
	.round {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.name {
		font-size: clamp(var(--fs-24), 6vw, var(--fs-40));
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: -0.02em;
		overflow-wrap: anywhere;
	}
	.winners {
		margin: 0 0 var(--s-3);
		padding-inline-start: 2em;
		max-height: 14rem;
		overflow: auto;
	}
	dialog[open] {
		width: 100%;
		max-width: none;
		height: 100dvh;
		max-height: none;
		padding: 0;
		border: none;
	}
	.screen {
		--wheel: min(86vw, 62dvh);
		height: 100%;
		overflow: auto;
		display: grid;
		align-content: center;
		justify-items: center;
		gap: var(--s-3);
		padding: var(--s-3);
		background: var(--bg);
		color: var(--text);
		text-align: center;
	}
	.screen .name {
		font-size: clamp(var(--fs-40), 9vw, 7rem);
	}
	.screen .round {
		font-size: var(--fs-20);
	}
	.exit {
		position: absolute;
		inset-block-start: var(--s-3);
		inset-inline-end: var(--s-3);
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-12);
	}
	@media (orientation: landscape) and (min-width: 900px) {
		.screen {
			--wheel: min(56vw, 88dvh);
			grid-template: auto auto / auto minmax(0, 1fr);
			justify-content: center;
			column-gap: var(--s-6);
		}
		.screen .wheel {
			grid-row: span 2;
		}
		.screen .result {
			align-self: end;
		}
		.screen .actions {
			align-self: start;
		}
	}
</style>
