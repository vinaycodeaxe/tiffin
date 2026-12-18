<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { type TFile, type UiMessage } from '@tiffin/core';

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
	let error = $state<UiMessage>('');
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
		<h2 id="bill-heading">{tr('Bill details')}</h2>
		<div class="fields">
			<label>
				{tr('Currency')}
				<select class="input" bind:value={currency}>
					{#each CURRENCIES as cur (cur.code)}<option value={cur.code}>{cur.code}</option>{/each}
				</select>
			</label>
			<label>
				{tr('People (2–{MAX_PEOPLE})', { MAX_PEOPLE })}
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
			{tr('Subtotal before tax and tip')}
			<input
				dir="ltr"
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
				{tr('Tax amount')}
				<input
					dir="ltr"
					class="input mono"
					inputmode="decimal"
					autocomplete="off"
					spellcheck="false"
					bind:value={tax}
				/>
			</label>
			<label>
				{tr('Tip amount')}
				<input
					dir="ltr"
					class="input mono"
					inputmode="decimal"
					autocomplete="off"
					spellcheck="false"
					bind:value={tip}
				/>
			</label>
		</div>
		<p class="muted hint">
			{tr('Use {value}, without thousands separators. Tax and tip are amounts, not percentages.', {
				value: currency === 'JPY' ? tr('whole yen') : tr('up to two decimal places')
			})}
		</p>
		<div class="actions">
			<Segmented
				label={tr('Split method')}
				bind:value={mode}
				options={[
					{ value: 'equal', label: 'Equal' },
					{ value: 'custom', label: 'Custom shares' }
				]}
			/>
		</div>
		{#if custom}
			<p class="hint">
				{tr(
					'A share of 2 pays twice as much as a share of 1. Use up to three decimal places. A share of zero pays nothing.'
				)}
			</p>
			<div class="fields">
				{#each shares.slice(0, count) as _, i (i)}
					<label>
						{tr('Person {index} share', { index: i + 1 })}
						<input
							dir="ltr"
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
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<div class="actions">
			<Button variant="ghost" icon="rotate-ccw" onclick={reset}>{tr('Reset')}</Button>
		</div>
	</section>
	<section class="card pane" aria-labelledby="split-heading">
		<h2 id="split-heading">{tr('Who pays what')}</h2>
		{#if bill.result}
			{@const result = bill.result}
			{@const amount = (n: number) => formatAmount(n, result.currency)}
			<p class="answer" role="status">
				{tr('{currency} {value} for {count} people', {
					currency,
					value: amount(result.totals.total),
					count
				})}
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Split details')} tabindex="0">
				<table aria-label={tr('Shares in {currency}', { currency })}>
					<thead>
						<tr>
							<th scope="col">{tr('Person')}</th>
							<th scope="col" class="num">{tr('To pay')}</th>
							<th scope="col" class="num">{tr('Subtotal')}</th>
							<th scope="col" class="num">{tr('Tax')}</th>
							<th scope="col" class="num">{tr('Tip')}</th>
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
							<th scope="row">{tr('Total')}</th>
							<td class="num">{amount(result.totals.total)}</td>
							<td class="num">{amount(result.totals.subtotal)}</td>
							<td class="num">{amount(result.totals.tax)}</td>
							<td class="num">{amount(result.totals.tip)}</td>
						</tr>
					</tfoot>
				</table>
			</div>
		{:else if base || tax !== '0' || tip !== '0' || people !== 3}
			<p role="alert">{tr(bill.error)}</p>
		{:else}
			<p>
				{tr(
					"Enter the subtotal to see each person's share. The bill stays on this page only. No names are needed."
				)}
			</p>
		{/if}
		<p class="muted hint">
			{tr(
				'Final shares are rounded in the smallest currency unit first. The subtotal and tax are divided against the remaining balances, leaving the tip. Spare units go to the largest remainders, with ties in person order.'
			)}
		</p>
	</section>
</DataDesk>

<style>
	th {
		white-space: nowrap;
	}
</style>
