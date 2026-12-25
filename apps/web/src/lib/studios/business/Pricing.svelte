<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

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
		heading={tr('Price a unit')}
		output={tr('Unit economics')}
		error={rates.error}
		onreset={reset}
	>
		{#snippet fields()}
			<label>
				{tr('Solve for')}
				<select class="input" bind:value={input.solve}>
					<option value="rates">{tr('Margin and markup')}</option>
					<option value="price">{tr('Minimum selling price')}</option>
					<option value="cost">{tr('Maximum cost')}</option>
				</select>
			</label>
			{#if input.solve !== 'cost'}<Field label={tr('Cost per unit')} bind:value={input.cost} />{/if}
			{#if input.solve !== 'price'}<Field
					label={tr('Selling price')}
					bind:value={input.price}
				/>{/if}
			{#if input.solve !== 'rates'}
				<label>
					{tr('Target basis')}
					<select class="input" bind:value={input.basis}>
						<option value="margin">{tr('Margin on selling price')}</option>
						<option value="markup">{tr('Markup on cost')}</option>
					</select>
				</label>
				<Field
					label={tr('Target {basis} (%)', { basis: input.basis })}
					kind="text"
					bind:value={input.target}
				/>
				<p class="hint muted">
					{tr(
						'A minimum price rounds up; a maximum cost rounds down. The resulting percentages may slightly exceed your target.'
					)}
				</p>
			{/if}
		{/snippet}
		{#if rates.result}
			{@const r = rates.result}
			<p class="answer" role="status">
				{#if input.solve === 'price'}{tr('Minimum price: {value}', { value: fmt.amount(r.price) })}
				{:else if input.solve === 'cost'}{tr('Maximum cost: {value}', {
						value: fmt.amount(r.cost)
					})}
				{:else}{r.profit < 0 ? tr('Loss') : tr('Profit')}: {fmt.amount(Math.abs(r.profit))}{/if}
			</p>
			<Facts
				items={[
					['Cost per unit', fmt.amount(r.cost)],
					['Selling price', fmt.amount(r.price)],
					[uiLabel('Profit per unit'), fmt.amount(r.profit)],
					[uiLabel('Profit margin'), fmt.percent(r.margin, uiLabel('Undefined: zero price'))],
					[uiLabel('Markup'), fmt.percent(r.markup, uiLabel('Undefined: zero cost'))]
				]}
			/>
			<p class="hint muted">
				{tr(
					'Profit is selling price minus cost. Profit margin divides profit by selling price; markup divides it by cost.'
				)}
			</p>
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Costs and sales')}
		output={tr('Break-even point')}
		error={plan.error}
		onreset={reset}
	>
		{#snippet fields()}
			<Field label={tr('Fixed costs')} bind:value={fixed} />
			<Field label={tr('Selling price per unit')} bind:value={input.price} />
			<Field label={tr('Variable cost per unit')} bind:value={input.cost} />
			<Field label={tr('Planned sales in units (optional)')} kind="numeric" bind:value={planned} />
			<p class="hint muted">
				{tr(
					'Use one period for fixed costs and planned sales. Include only costs that vary with each sale in variable cost.'
				)}
			</p>
		{/snippet}
		{#if plan.result}
			{@const r = plan.result}
			<p class="answer" role="status">
				{r.required === null
					? tr('No finite break-even point')
					: `${fmt.number(r.required)} ${r.required === 1 ? tr('unit') : tr('units')}`}
			</p>
			<Facts
				items={[
					[uiLabel('Contribution per unit'), fmt.amount(r.contribution)],
					[uiLabel('Contribution margin'), fmt.percent(r.ratio, uiLabel('Undefined: zero price'))]
				]}
			/>
			{#if r.required === 0}
				<p>{tr('There are no fixed costs to recover. Zero sales already break even.')}</p>
			{/if}
			{#if r.contribution <= 0}
				<p>
					{tr('{value} Raise the selling price above the variable cost to earn a contribution.', {
						value:
							r.contribution === 0
								? tr('Each sale contributes zero toward fixed costs.')
								: tr('Each sale increases the loss.')
					})}
				</p>
			{:else}
				<p class="hint muted">
					{tr(
						'Divide fixed costs by the contribution from one sale, then round up to the next whole unit.'
					)}
				</p>
			{/if}
			{#if r.revenue !== null && r.profit !== null}
				<Facts
					items={[
						[uiLabel('Sales revenue at this volume'), fmt.amount(r.revenue)],
						[uiLabel('Profit at this volume'), fmt.amount(r.profit)]
					]}
				/>
			{/if}
			{#if r.plannedProfit !== null}
				<Facts
					items={[
						[tr('Profit at {planned} planned units', { planned }), fmt.amount(r.plannedProfit)]
					]}
				/>
			{/if}
		{/if}
	</Desk>
{/if}
