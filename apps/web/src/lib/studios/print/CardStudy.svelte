<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { shuffled } from '@tiffin/tools/lib/draw';
	import type { Card } from '@tiffin/tools/lib/flashcards';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	let { cards, onknown }: { cards: Card[]; onknown: (card: Card, known: boolean) => void } =
		$props();
	/** Positions in the deck, in the order this round shows them. */
	let order = $state.raw<number[]>([]);
	let turn = $state(0);
	let flipped = $state(false);
	let shuffle = $state(false);
	let backFirst = $state(false);
	let face = $state<HTMLButtonElement>();
	let done = $state<HTMLElement>();

	const card = $derived(cards[order[turn] ?? -1]);
	const known = $derived(cards.filter((c) => c.known).length);
	const back = $derived(flipped !== backFirst);
	const shown = $derived(card ? (back ? card.back : card.front) : '');
	const size = $derived(shown.length < 24 ? 'large' : shown.length < 120 ? 'medium' : 'small');

	/** Everything, or only the cards that aren't known yet. */
	function begin(all: boolean) {
		const picked = [...cards.keys()].filter((i) => all || !cards[i]!.known);
		order = shuffle ? shuffled(picked) : picked;
		turn = 0;
		flipped = false;
	}

	async function restart(all: boolean) {
		begin(all);
		await tick();
		face?.focus();
	}

	async function answer(isKnown: boolean) {
		if (!card) return;
		const holding = document.activeElement === face;
		onknown(card, isKnown);
		turn++;
		flipped = false;
		await tick();
		// The next card is a new button, and the arrow keys only work with focus in here.
		if (turn === order.length) done?.focus();
		else if (holding) face?.focus();
	}

	function onkeydown(e: KeyboardEvent) {
		if (!card || e.altKey || e.ctrlKey || e.metaKey) return;
		if (e.target instanceof HTMLInputElement) return;
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			void answer(e.key === 'ArrowRight');
		}
	}

	onMount(async () => {
		// Pick up where an earlier session stopped, unless it was finished.
		begin(known === 0 || known === cards.length);
		await tick();
		// The arrow keys work from the card. Someone moving along the tabs by keyboard stays on them.
		if (!document.activeElement?.matches(':focus-visible')) face?.focus();
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the buttons do the same) -->
<section class="card panel" aria-label={tr('Study cards')} {onkeydown}>
	<p role="status">
		{#if card}
			<strong>
				{tr('Card {index} of {count}', { index: turn + 1, count: order.length })}
			</strong>
			·
		{/if}
		{tr('{known} of {count} known', { known, count: cards.length })}
	</p>
	<progress max={order.length || 1} value={turn} aria-label={tr('Cards done in this round')}
	></progress>
	{#if card}
		{#key `${turn}-${flipped}`}
			<button
				type="button"
				class="face {size}"
				bind:this={face}
				onclick={async () => {
					flipped = !flipped;
					await tick();
					face?.focus();
				}}
			>
				<span class="side">{back ? tr('Back') : tr('Front')}</span>
				<span class="words" dir="auto">{shown}</span>
				<span class="flip">{tr('Flip card')}</span>
			</button>
		{/key}
		<div class="answers">
			<Button size="lg" icon="rotate-ccw" onclick={() => answer(false)}>{tr('Not yet')}</Button>
			<Button size="lg" variant="primary" icon="check" onclick={() => answer(true)}>
				{tr('Know it')}
			</Button>
		</div>
		<p class="hint keys">
			{tr(
				'Keyboard: Enter flips the card, the left arrow is “Not yet” and the right arrow is “Know it”.'
			)}
		</p>
	{:else}
		<div class="tile end">
			<h2 bind:this={done} tabindex="-1">
				{known === cards.length
					? tr('You know every card')
					: tr('You know {known} of {count} cards', { known, count: cards.length })}
			</h2>
			<div class="row">
				{#if known < cards.length}
					<Button variant="primary" onclick={() => restart(false)}>
						{cards.length - known === 1
							? tr('Go over the 1 you don’t know yet')
							: tr('Go over the {count} you don’t know yet', { count: cards.length - known })}
					</Button>
				{/if}
				<Button icon="rotate-ccw" onclick={() => restart(true)}>
					{tr('Go through all again')}
				</Button>
			</div>
		</div>
	{/if}
	<div class="row options">
		<label class="check">
			<input
				type="checkbox"
				bind:checked={shuffle}
				onchange={() => {
					const rest = order.slice(turn);
					order = [
						...order.slice(0, turn),
						...(shuffle ? shuffled(rest) : rest.sort((a, b) => a - b))
					];
					flipped = false;
				}}
			/>
			{tr('Shuffle')}
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={backFirst} onchange={() => (flipped = false)} />
			{tr('Show the back first')}
		</label>
	</div>
	<span class="visually-hidden" aria-live="polite">
		{card ? `${back ? tr('Back') : tr('Front')}: ${shown}` : ''}
	</span>
</section>

<style>
	progress {
		width: 100%;
		height: 6px;
		border: 0;
		border-radius: 3px;
		overflow: hidden;
		background: var(--tile);
		accent-color: var(--accent);
	}
	progress::-webkit-progress-bar {
		background: var(--tile);
	}
	progress::-webkit-progress-value {
		background: var(--accent);
	}
	progress::-moz-progress-bar {
		background: var(--accent);
	}
	.face {
		display: grid;
		grid-template-rows: auto 1fr auto;
		justify-items: center;
		gap: var(--s-3);
		width: min(100%, 640px);
		min-height: clamp(240px, 42vh, 380px);
		margin: auto;
		padding: var(--s-4);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-tile);
		background: var(--tile);
		box-shadow: var(--shadow-2);
		cursor: pointer;
		animation: turn var(--t-state) var(--ease);
	}
	.face:hover {
		background: var(--tile-hover);
	}
	.side,
	.flip {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.words {
		align-self: center;
		max-width: 100%;
		overflow-wrap: anywhere;
		white-space: pre-line;
		text-wrap: balance;
		line-height: 1.35;
		font-weight: 600;
	}
	.large .words {
		font-size: clamp(var(--fs-24), 7vw, var(--fs-48));
	}
	.medium .words {
		font-size: clamp(var(--fs-20), 4vw, var(--fs-32));
	}
	.small .words {
		font-size: var(--fs-16);
		font-weight: 450;
	}
	@keyframes turn {
		from {
			transform: rotateX(28deg);
			opacity: 0.4;
		}
	}
	:global([data-calm='true']) .face {
		animation: none;
	}
	.answers {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-3);
		width: min(100%, 640px);
		margin: auto;
	}
	.answers :global(.btn) {
		padding-inline: var(--s-2);
		white-space: nowrap;
	}
	.keys {
		text-align: center;
	}
	div.options {
		justify-content: center;
		column-gap: var(--s-5);
	}
	@media (hover: none) {
		.keys {
			display: none;
		}
	}
	.end {
		display: grid;
		gap: var(--s-4);
		padding: var(--s-5);
	}
</style>
