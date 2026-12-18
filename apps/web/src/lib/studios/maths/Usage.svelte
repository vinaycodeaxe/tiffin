<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import { uiLabel, type TFile } from '@tiffin/core';

	import { CURRENCIES } from '@tiffin/tools/lib/money';
	import { decimal, type Rational } from '@tiffin/tools/lib/rational';
	import { electricityCost, fuelCost, MAX_COST_ROWS } from '@tiffin/tools/lib/usage-cost';
	import Button from '#lib/ui/Button.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles, mode }: { takeFiles: () => TFile[]; mode: 'electricity' | 'fuel' } = $props();
	const fuel = $derived(mode === 'fuel');
	const item = $derived(fuel ? uiLabel('Segment') : uiLabel('Appliance'));
	const unit = $derived(fuel ? 'L' : 'kWh');
	const blank = () => ({ name: '', watts: '', hours: '', km: '', kmPerLitre: '', price: '' });
	let items = $state([blank()]);
	let days = $state('30');
	let tariff = $state('');
	let fee = $state('0');
	let currency = $state('INR');
	const started = $derived(
		items.length > 1 ||
			Object.values(items[0]!).some(Boolean) ||
			tariff ||
			days !== '30' ||
			fee !== '0'
	);
	const answer = $derived(
		evaluate(() => (fuel ? fuelCost(items) : electricityCost(items, days, tariff, fee)))
	);
	const money = (value: Rational) => decimal(value, 2, true);
	function quantity(value: Rational) {
		const shown = decimal(value, 6);
		return value.n && shown === '0' ? '<0.000001' : shown;
	}

	async function add() {
		const next = blank();
		if (fuel) {
			const last = items.at(-1)!;
			next.price = last.price;
			next.kmPerLitre = last.kmPerLitre;
		}
		items.push(next);
		await tick();
		document.getElementById(`usage-${items.length}`)?.focus();
	}

	function reset() {
		items = [blank()];
		days = '30';
		tariff = '';
		fee = '0';
		currency = 'INR';
	}
</script>

<Desk
	{takeFiles}
	title={fuel ? tr('Trip segments') : tr('Billing period')}
	output={fuel ? tr('Trip budget') : tr('Cost comparison')}
	onreset={reset}
>
	<div class="fields">
		<label>
			{tr('Currency label')}
			<select class="input" bind:value={currency}>
				{#each CURRENCIES as cur (cur.code)}<option value={cur.code}>{cur.code}</option>{/each}
			</select>
		</label>
		{#if !fuel}
			<Entry label={tr('Days (1–3660)')} inputmode="numeric" bind:value={days} />
			<Entry label={tr('Tariff per kWh')} inputmode="decimal" bind:value={tariff} />
			<Entry label={tr('Fixed fee for period')} inputmode="decimal" bind:value={fee} />
		{/if}
	</div>
	<p class="muted hint">
		{tr(
			'Use a single currency, without grouping marks. No conversion. Up to 6 decimal places and {MAX_COST_ROWS} rows.',
			{ MAX_COST_ROWS }
		)}
	</p>
	{#each items as row, i (row)}
		<fieldset>
			<legend>{tr(item)} {i + 1}</legend>
			<div class="fields">
				<Entry label={tr('Name (optional)')} bind:value={row.name} />
				{#if fuel}
					<Entry
						id="usage-{i + 1}"
						label={tr('Distance (km)')}
						inputmode="decimal"
						bind:value={row.km}
					/>
					<Entry label={tr('Efficiency (km/L)')} inputmode="decimal" bind:value={row.kmPerLitre} />
					<Entry label={tr('Price per litre')} inputmode="decimal" bind:value={row.price} />
				{:else}
					<Entry
						id="usage-{i + 1}"
						label={tr('Power (W)')}
						inputmode="decimal"
						bind:value={row.watts}
					/>
					<Entry label={tr('Hours per day')} inputmode="decimal" bind:value={row.hours} />
				{/if}
			</div>
			{#if items.length > 1}
				<Button
					size="sm"
					variant="ghost"
					icon="trash"
					aria-label={tr('Remove {item} {index}', { item: tr(item).toLowerCase(), index: i + 1 })}
					onclick={() => items.splice(i, 1)}
				>
					{tr('Remove')}
				</Button>
			{/if}
		</fieldset>
	{/each}
	{#if fuel}<p class="muted hint">
			{tr(
				'New segments start with the previous efficiency and price. Edit each to match your trip.'
			)}
		</p>{/if}
	{#if started && answer.error}<p role="alert">{tr(answer.error)}</p>{/if}
	{#snippet actions()}
		<Button icon="plus" disabled={items.length >= MAX_COST_ROWS} onclick={add}>
			{tr('Add {item}', { item: tr(item).toLowerCase() })}
		</Button>
	{/snippet}
	{#snippet results()}
		{#if answer.result}
			{@const plan = answer.result}
			<p class="answer" role="status">{currency} {money(plan.total)}</p>
			<dl class="facts">
				{#if plan.distance}<div>
						<dt>{tr('Distance')}</dt>
						<dd>{quantity(plan.distance)} km</dd>
					</div>{/if}
				<div>
					<dt>{fuel ? tr('Fuel needed') : tr('Energy used')}</dt>
					<dd>{quantity(plan.usage)} {unit}</dd>
				</div>
				{#if plan.fixed}
					<div>
						<dt>{tr('Usage charges')}</dt>
						<dd>{currency} {money(plan.subtotal)}</dd>
					</div>
					<div>
						<dt>{tr('Fixed fee (once)')}</dt>
						<dd>{currency} {money(plan.fixed)}</dd>
					</div>
				{/if}
			</dl>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Cost details')} tabindex="0">
				<table aria-label={tr('{item} costs', { item: tr(item) })}>
					<thead>
						<tr>
							<th scope="col">{tr(item)}</th>
							<th scope="col" class="num">{unit}</th>
							<th scope="col" class="num">{tr('Cost ({currency})', { currency })}</th>
						</tr>
					</thead>
					<tbody>
						{#each plan.rows as row, i (i)}
							<tr>
								<th scope="row">
									{items[i]?.name.trim()
										? row.name
										: tr(fuel ? 'Segment {index}' : 'Appliance {index}', { index: i + 1 })}
								</th>
								<td class="num">{quantity(row.quantity)}</td>
								<td class="num">{money(row.cost)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="muted hint">
				{tr(
					'Totals use unrounded quantities and prices. Displayed costs are rounded to two places.'
				)}
			</p>
		{:else}
			<p>
				{fuel
					? tr('Enter the distance, fuel efficiency and price for each segment.')
					: tr('Enter a flat tariff and the wattage and daily run time of each appliance.')}
			</p>
		{/if}
	{/snippet}
</Desk>

<style>
	fieldset {
		min-width: 0;
		margin: 0;
		border-radius: var(--r-input);
		border: 1px solid var(--line);
		padding: var(--s-3);
	}
	legend {
		font-weight: 600;
	}
</style>
