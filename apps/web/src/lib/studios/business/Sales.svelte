<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

	import { campaign, revenueProjection, type Scenario } from '@tiffin/tools/lib/sales';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Facts from './Facts.svelte';
	import Field from './Field.svelte';
	import Rows from './Rows.svelte';
	import Table from './Table.svelte';
	import { figures } from './figures';

	let { mode, takeFiles }: { mode: 'campaign' | 'revenue'; takeFiles: () => TFile[] } = $props();
	const totals = () => ({
		spend: '',
		extra: '',
		revenue: '',
		impressions: '',
		clicks: '',
		conversions: '',
		customers: ''
	});
	const models = (): Scenario[] => [
		{ price: '', volume: '', growth: '0' },
		{ price: '', volume: '', growth: '5' }
	];
	let code = $state('INR');
	let input = $state(totals());
	let months = $state('12');
	let scenarios = $state(models());
	const fmt = $derived(figures(code));
	const metrics = $derived(evaluate(() => campaign(code, input, tr)));
	const forecast = $derived(evaluate(() => revenueProjection(code, months, scenarios)));
	const amount = (n: number | string) => (typeof n === 'string' ? n : fmt.amount(n));
	const percent = (n: number | string) => (typeof n === 'string' ? n : fmt.percent(n));

	function resetScenarios() {
		scenarios = models();
		months = '12';
	}
</script>

{#if mode === 'campaign'}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Campaign totals')}
		output={tr('Campaign performance')}
		error={metrics.error}
		onreset={() => (input = totals())}
	>
		{#snippet fields()}
			<p class="hint">
				{tr(
					'Enter totals for the same period by hand. Leave unknowns blank; enter 0 for a known zero. No ad accounts, pixels or tracking.'
				)}
			</p>
			<Field label={tr('Ad spend')} bind:value={input.spend} />
			<Field
				label={tr('Other campaign costs')}
				placeholder={tr('0 if none')}
				bind:value={input.extra}
			/>
			<Field label={tr('Attributed revenue')} bind:value={input.revenue} />
			<div class="fields">
				<Field label={tr('Impressions')} kind="numeric" bind:value={input.impressions} />
				<Field label={tr('Clicks')} kind="numeric" bind:value={input.clicks} />
				<Field label={tr('Conversions')} kind="numeric" bind:value={input.conversions} />
				<Field label={tr('New customers')} kind="numeric" bind:value={input.customers} />
			</div>
		{/snippet}
		{#if metrics.result}
			{@const r = metrics.result}
			<p role="status">
				{tr('Total cost:')}
				<strong>
					{r.cost === null ? tr('Enter spend and other costs') : fmt.amount(r.cost)}
				</strong>
				{#if r.net !== null}
					{tr('· Revenue less costs:')} <strong>{fmt.amount(r.net)}</strong>{/if}
			</p>
			<h3>{tr('Reach and acquisition')}</h3>
			<Facts
				items={[
					[uiLabel('Click-through rate (CTR)'), percent(r.ctr)],
					[uiLabel('Conversions per click'), percent(r.conversionRate)],
					[uiLabel('Cost per click (CPC)'), amount(r.cpc)],
					[uiLabel('Cost per 1,000 impressions (CPM)'), amount(r.cpm)],
					[uiLabel('Ad cost per conversion (CPA)'), amount(r.cpa)],
					[uiLabel('Customer acquisition cost (CAC)'), amount(r.cac)]
				]}
			/>
			<h3>{tr('Return')}</h3>
			<Facts
				items={[
					[
						uiLabel('Return on ad spend (ROAS)'),
						typeof r.roas === 'number' ? `${fmt.number(r.roas)}×` : r.roas
					],
					[uiLabel('Return on total cost (ROI)'), percent(r.roi)]
				]}
			/>
			<p class="hint muted">
				{tr(
					'CPC, CPM, CPA and ROAS use ad spend only. CAC divides total cost by new customers. ROI divides revenue less total cost by total cost. “No” indicates a zero divisor, not a zero result.'
				)}
			</p>
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Sales scenarios')}
		output={tr('Revenue comparison')}
		error={forecast.error}
		onreset={resetScenarios}
	>
		{#snippet fields()}
			<Field label={tr('Months (1–60)')} kind="numeric" bind:value={months} />
			<p class="hint">
				{tr(
					'Compare different starting sales, fixed prices and monthly growth rates. Enter a negative rate for declining sales.'
				)}
			</p>
			<Rows
				bind:items={scenarios}
				label={tr('Scenario')}
				min={2}
				max={4}
				addLabel={tr('Copy last scenario')}
				create={() => ({ ...scenarios.at(-1)! })}
			>
				{#snippet children(scenario: Scenario)}
					<Field label={tr('First month units')} kind="numeric" bind:value={scenario.volume} />
					<Field label={tr('Price per unit')} bind:value={scenario.price} />
					<Field label={tr('Monthly volume growth (%)')} kind="text" bind:value={scenario.growth} />
				{/snippet}
			</Rows>
		{/snippet}
		{#if forecast.result}
			{@const results = forecast.result}
			<p role="status">
				{tr('Projected gross sales over {months} {value}', {
					months,
					value: months === '1' ? tr('month') : tr('months')
				})}
			</p>
			<Facts
				items={results.map((r, i) => [
					tr('Scenario {index}', { index: i + 1 }),
					tr('{count} units at {price} · {rate} monthly growth', {
						count: fmt.number(r.rows[0]!.volume),
						price: fmt.amount(r.price),
						rate: fmt.percent(r.growth)
					})
				])}
			/>
			<Table
				{code}
				label={tr('Scenario totals')}
				columns={['Scenario', uiLabel('Units'), uiLabel('Revenue'), uiLabel('Versus first')]}
				rows={results.map((r, i) => [
					tr('Scenario {index}', { index: i + 1 }),
					fmt.number(r.sales),
					r.total,
					r.total - results[0]!.total
				])}
			/>
			<p class="hint muted">
				{tr(
					'Month 1 uses your starting units. Each later month compounds growth on the unrounded volume, then sells the nearest whole number of units. No returns, expenses or tax are deducted.'
				)}
			</p>
			<h3>{tr('Monthly breakdown')}</h3>
			<Table
				{code}
				label={tr('Monthly sales')}
				rowLabel={(index) =>
					tr('Scenario {index}', { index: Math.floor(index / Number(months)) + 1 })}
				columns={['Scenario', 'Month', uiLabel('Units'), uiLabel('Revenue'), uiLabel('To date')]}
				rows={results.flatMap((r) =>
					r.rows.map((row) => [
						r.name,
						String(row.month),
						String(row.volume),
						row.revenue,
						row.total
					])
				)}
				filename="revenue-projection.csv"
			/>
		{/if}
	</Desk>
{/if}
