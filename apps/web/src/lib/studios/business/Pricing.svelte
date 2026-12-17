<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { breakEven, pricing, type PriceInput } from '@tiffin/tools/lib/trade';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Facts from './Facts.svelte';
	import Field from './Field.svelte';
	import { figures } from './figures';

	let { mode, takeFiles }: { mode: 'pricing' | 'break-even'; takeFiles: () => TFile[] } = $props();
	const blank = (): PriceInput => ({
		solve: 'rates',
		basis: 'margin',
		cost: '',
		price: '',
		target: ''
	});
	let input = $state(blank());
	let fixed = $state('');
	let planned = $state('');
	let code = $state('INR');
	const fmt = $derived(figures(code));
	const rates = $derived(evaluate(() => pricing(code, input)));
	const plan = $derived(evaluate(() => breakEven(code, fixed, input.price, input.cost, planned)));

	function reset() {
		input = blank();
		fixed = planned = '';
	}
</script>

{#if mode === 'pricing'}
	<Desk
		{takeFiles}
		bind:code
		heading="Price a unit"
		output="Unit economics"
		error={rates.error}
		onreset={reset}
	>
		{#snippet fields()}
			<label>
				Solve for
				<select class="input" bind:value={input.solve}>
					<option value="rates">Margin and markup</option>
					<option value="price">Minimum selling price</option>
					<option value="cost">Maximum cost</option>
				</select>
			</label>
			{#if input.solve !== 'cost'}<Field label="Cost per unit" bind:value={input.cost} />{/if}
			{#if input.solve !== 'price'}<Field label="Selling price" bind:value={input.price} />{/if}
			{#if input.solve !== 'rates'}
				<label>
					Target basis
					<select class="input" bind:value={input.basis}>
						<option value="margin">Margin on selling price</option>
						<option value="markup">Markup on cost</option>
					</select>
				</label>
				<Field label="Target {input.basis} (%)" kind="text" bind:value={input.target} />
				<p class="hint muted">
					A minimum price rounds up; a maximum cost rounds down. The resulting percentages may
					slightly exceed your target.
				</p>
			{/if}
		{/snippet}
		{#if rates.result}
			{@const r = rates.result}
			<p class="answer" role="status">
				{#if input.solve === 'price'}Minimum price: {fmt.amount(r.price)}
				{:else if input.solve === 'cost'}Maximum cost: {fmt.amount(r.cost)}
				{:else}{r.profit < 0 ? 'Loss' : 'Profit'}: {fmt.amount(Math.abs(r.profit))}{/if}
			</p>
			<Facts
				items={[
					['Cost per unit', fmt.amount(r.cost)],
					['Selling price', fmt.amount(r.price)],
					['Profit per unit', fmt.amount(r.profit)],
					['Margin', fmt.percent(r.margin, 'Undefined: zero price')],
					['Markup', fmt.percent(r.markup, 'Undefined: zero cost')]
				]}
			/>
			<p class="hint muted">
				Profit is selling price minus cost. Margin divides profit by selling price; markup divides
				it by cost.
			</p>
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading="Costs and sales"
		output="Break-even point"
		error={plan.error}
		onreset={reset}
	>
		{#snippet fields()}
			<Field label="Fixed costs" bind:value={fixed} />
			<Field label="Selling price per unit" bind:value={input.price} />
			<Field label="Variable cost per unit" bind:value={input.cost} />
			<Field label="Planned sales in units (optional)" kind="numeric" bind:value={planned} />
			<p class="hint muted">
				Use one period for fixed costs and planned sales. Include only costs that vary with each
				sale in variable cost.
			</p>
		{/snippet}
		{#if plan.result}
			{@const r = plan.result}
			<p class="answer" role="status">
				{r.required === null
					? 'No finite break-even point'
					: `${fmt.number(r.required)} ${r.required === 1 ? 'unit' : 'units'}`}
			</p>
			<Facts
				items={[
					['Contribution per unit', fmt.amount(r.contribution)],
					['Contribution margin', fmt.percent(r.ratio, 'Undefined: zero price')]
				]}
			/>
			{#if r.required === 0}
				<p>There are no fixed costs to recover. Zero sales already break even.</p>
			{/if}
			{#if r.contribution <= 0}
				<p>
					{r.contribution === 0
						? 'Each sale contributes zero toward fixed costs.'
						: 'Each sale increases the loss.'} Raise the selling price above the variable cost to earn
					a contribution.
				</p>
			{:else}
				<p class="hint muted">
					Divide fixed costs by the contribution from one sale, then round up to the next whole
					unit.
				</p>
			{/if}
			{#if r.revenue !== null && r.profit !== null}
				<Facts
					items={[
						['Sales revenue at this volume', fmt.amount(r.revenue)],
						['Profit at this volume', fmt.amount(r.profit)]
					]}
				/>
			{/if}
			{#if r.plannedProfit !== null}
				<Facts items={[[`Profit at ${planned} planned units`, fmt.amount(r.plannedProfit)]]} />
			{/if}
		{/if}
	</Desk>
{/if}
