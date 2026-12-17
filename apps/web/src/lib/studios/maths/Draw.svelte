<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { DICE, draw, type Draw } from '@tiffin/tools/lib/draw';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let mode = $state<Draw['mode']>('numbers');
	let min = $state('1');
	let max = $state('100');
	let places = $state(0);
	let padding = $state(1);
	let list = $state('');
	let count = $state('1');
	let sides = $state(6);
	let unique = $state(false);
	let error = $state('');
	let values = $state<string[]>([]);
	const lines = $derived(values.join('\n'));

	function request(): Draw {
		switch (mode) {
			case 'numbers':
				return { mode, min, max, places, padding };
			case 'list':
			case 'shuffle':
				return { mode, text: list };
			case 'dice':
				return { mode, sides };
			case 'coin':
				return { mode };
		}
	}

	function pick() {
		const answer = evaluate(() => draw(request(), count, unique));
		values = answer.result ?? [];
		error = answer.error;
	}

	function discard() {
		values = [];
		error = '';
	}

	function range(from: string, to: string, decimals: number, width: number) {
		discard();
		min = from;
		max = to;
		places = decimals;
		padding = width;
	}

	function reset() {
		range('1', '100', 0, 1);
		mode = 'numbers';
		list = '';
		count = '1';
		unique = false;
		sides = 6;
	}
</script>

<Desk {takeFiles} title="Draw settings" output="Draw result" onreset={reset}>
	<div class="options" oninput={discard}>
		<label>
			Draw from
			<select class="input" bind:value={mode}>
				<option value="numbers">Numbers</option>
				<option value="list">List</option>
				<option value="shuffle">Shuffle a list</option>
				<option value="dice">Dice</option>
				<option value="coin">Coin</option>
			</select>
		</label>
		{#if mode === 'numbers'}
			<div class="actions" role="group" aria-label="Number presets">
				<Button size="sm" onclick={() => range('1', '100', 0, 1)}>1–100</Button>
				<Button size="sm" onclick={() => range('0', '1', 2, 1)}>0.00–1.00</Button>
				<Button size="sm" onclick={() => range('1', '999', 0, 3)}>001–999</Button>
			</div>
			<div class="fields">
				<Entry label="Minimum" bind:value={min} />
				<Entry label="Maximum" bind:value={max} />
				<label>
					Decimal places
					<select class="input" bind:value={places}>
						{#each [0, 1, 2, 3, 4] as n (n)}<option value={n}>{n}</option>{/each}
					</select>
				</label>
				<label>
					Minimum whole digits
					<select class="input" bind:value={padding}>
						{#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as n (n)}<option value={n}>{n}</option>{/each}
					</select>
				</label>
			</div>
			<p class="muted hint">
				Both ends are included in steps of {(10 ** -places).toFixed(places)}. Use up to 9 whole
				digits. Extra places before the decimal are filled with zeros.
			</p>
		{:else if mode === 'list' || mode === 'shuffle'}
			<label>
				Entries (one per line)
				<textarea class="input" rows="6" autocomplete="off" spellcheck="false" bind:value={list}
				></textarea>
			</label>
			<p class="muted hint">
				Up to 1000 lines of 200 characters each, 50000 in total. Blank lines and outer spaces are
				ignored.
				{mode === 'shuffle'
					? 'Shuffling keeps duplicate lines.'
					: 'Without replacement, identical lines count as one choice. Otherwise each line gets a chance.'}
			</p>
		{:else if mode === 'dice'}
			<label>
				Sides per die
				<select class="input" bind:value={sides}>
					{#each DICE as n (n)}<option value={n}>{n}</option>{/each}
				</select>
			</label>
		{/if}
		{#if mode !== 'shuffle'}
			<Entry label="Count (1–1000)" inputmode="numeric" bind:value={count} />
		{/if}
		{#if mode === 'numbers' || mode === 'list'}
			<label class="check">
				<input type="checkbox" bind:checked={unique} />
				Without replacement
			</label>
		{/if}
	</div>
	{#if error}<p role="alert">{error}</p>{/if}
	{#snippet actions()}
		<Button variant="primary" onclick={pick}>
			{mode === 'shuffle'
				? 'Shuffle'
				: mode === 'dice'
					? 'Roll'
					: mode === 'coin'
						? 'Flip'
						: 'Draw'}
		</Button>
	{/snippet}
	{#snippet results()}
		{#if values.length}
			<p role="status">
				{values.length}
				{values.length === 1 ? 'result' : 'results'}
				{#if values.length <= 3}<span class="visually-hidden">{values.join(', ')}</span>{/if}
			</p>
			<label>
				Results
				<textarea
					class="input"
					readonly
					autocomplete="off"
					spellcheck="false"
					value={lines}
					rows={Math.min(12, values.length + 1)}></textarea>
			</label>
			<div class="actions"><CopyButton label="Copy results" text={lines} /></div>
		{:else}
			<p>A fresh result appears only when you make a draw.</p>
		{/if}
		<p class="hint muted">Draws and lists stay in this tab. Reset or leave to clear them.</p>
	{/snippet}
</Desk>

<style>
	.options {
		display: grid;
		min-width: 0;
		gap: var(--s-3);
	}
	.options label.check {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
	}
	.check input {
		width: 24px;
		height: 24px;
	}
</style>
