<script lang="ts">
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { MAX_PEOPLE, splitBill } from '@tiffin/tools/lib/daily-money';
	import { CURRENCIES, formatAmount } from '@tiffin/tools/lib/invoice';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from './data/desk';
	import DataDesk from './DataDesk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let currency = $state('INR');
	let base = $state('');
	let tax = $state('0');
	let tip = $state('0');
	let people = $state(3);
	let mode = $state<'equal' | 'custom'>('equal');
	let shares = $state(Array<string>(MAX_PEOPLE).fill('1'));
	let error = $state('');
	const count = $derived(Number(people));
	const custom = $derived(
		mode === 'custom' && Number.isInteger(count) && count >= 2 && count <= MAX_PEOPLE
	);
	const bill = $derived(
		evaluate(() => splitBill(currency, base, tax, tip, custom ? shares.slice(0, count) : count))
	);

	onMount(() => {
		if (takeFiles().length)
			error = 'This calculator only accepts amounts entered below, not files.';
	});

	function reset() {
		currency = 'INR';
		base = error = '';
		tax = tip = '0';
		people = 3;
		mode = 'equal';
		shares.fill('1');
	}
</script>

<DataDesk>
	<section class="card pane no-print" aria-labelledby="bill-heading">
		<h2 id="bill-heading">Bill details</h2>
		<div class="fields">
			<label>
				Currency
				<select class="input" bind:value={currency}>
					{#each CURRENCIES as cur (cur.code)}<option value={cur.code}>{cur.code}</option>{/each}
				</select>
			</label>
			<label>
				People (2–{MAX_PEOPLE})
				<input
					class="input"
					type="number"
					min="2"
					max={MAX_PEOPLE}
					inputmode="numeric"
					autocomplete="off"
					bind:value={people}
				/>
			</label>
		</div>
		<label>
			Subtotal before tax and tip
			<input
				class="input mono"
				inputmode="decimal"
				autocomplete="off"
				spellcheck="false"
				placeholder={currency === 'JPY' ? '100' : '100.00'}
				bind:value={base}
			/>
		</label>
		<div class="fields">
			<label>
				Tax amount
				<input
					class="input mono"
					inputmode="decimal"
					autocomplete="off"
					spellcheck="false"
					bind:value={tax}
				/>
			</label>
			<label>
				Tip amount
				<input
					class="input mono"
					inputmode="decimal"
					autocomplete="off"
					spellcheck="false"
					bind:value={tip}
				/>
			</label>
		</div>
		<p class="muted hint">
			Use {currency === 'JPY' ? 'whole yen' : 'up to two decimal places'}, without thousands
			separators. Tax and tip are amounts, not percentages.
		</p>
		<div class="actions">
			<Segmented
				label="Split method"
				bind:value={mode}
				options={[
					{ value: 'equal', label: 'Equal' },
					{ value: 'custom', label: 'Custom shares' }
				]}
			/>
		</div>
		{#if custom}
			<p class="hint">
				A share of 2 pays twice as much as a share of 1. Use up to three decimal places. A share of
				zero pays nothing.
			</p>
			<div class="fields">
				{#each shares.slice(0, count) as _, i (i)}
					<label>
						Person {i + 1} share
						<input
							class="input mono"
							inputmode="decimal"
							autocomplete="off"
							spellcheck="false"
							bind:value={shares[i]}
						/>
					</label>
				{/each}
			</div>
		{/if}
		{#if error}<p role="alert">{error}</p>{/if}
		<div class="actions">
			<Button variant="ghost" icon="rotate-ccw" onclick={reset}>Reset</Button>
		</div>
	</section>
	<section class="card pane" aria-labelledby="split-heading">
		<h2 id="split-heading">Who pays what</h2>
		{#if bill.result}
			{@const result = bill.result}
			{@const amount = (n: number) => formatAmount(n, result.currency)}
			<p class="answer" role="status">
				{currency}
				{amount(result.totals.total)} for {count} people
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label="Split details" tabindex="0">
				<table aria-label="Shares in {currency}">
					<thead>
						<tr>
							<th scope="col">Person</th>
							<th scope="col" class="num">To pay</th>
							<th scope="col" class="num">Subtotal</th>
							<th scope="col" class="num">Tax</th>
							<th scope="col" class="num">Tip</th>
						</tr>
					</thead>
					<tbody>
						{#each result.rows as row, i (i)}
							<tr>
								<th scope="row">{i + 1}</th>
								<td class="num"><strong>{amount(row.total)}</strong></td>
								<td class="num">{amount(row.subtotal)}</td>
								<td class="num">{amount(row.tax)}</td>
								<td class="num">{amount(row.tip)}</td>
							</tr>
						{/each}
					</tbody>
					<tfoot>
						<tr>
							<th scope="row">Total</th>
							<td class="num">{amount(result.totals.total)}</td>
							<td class="num">{amount(result.totals.subtotal)}</td>
							<td class="num">{amount(result.totals.tax)}</td>
							<td class="num">{amount(result.totals.tip)}</td>
						</tr>
					</tfoot>
				</table>
			</div>
		{:else if base || tax !== '0' || tip !== '0' || people !== 3}
			<p role="alert">{bill.error}</p>
		{:else}
			<p>
				Enter the subtotal to see each person's share. The bill stays on this page only. No names
				are needed.
			</p>
		{/if}
		<p class="muted hint">
			Final shares are rounded in the smallest currency unit first. The subtotal and tax are divided
			against the remaining balances, leaving the tip. Spare units go to the largest remainders,
			with ties in person order.
		</p>
	</section>
</DataDesk>

<style>
	th {
		white-space: nowrap;
	}
</style>
