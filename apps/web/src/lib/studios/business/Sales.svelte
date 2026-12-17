<script lang="ts">
	import type { TFile } from '@tiffin/core';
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
	const metrics = $derived(evaluate(() => campaign(code, input)));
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
		heading="Campaign totals"
		output="Campaign performance"
		error={metrics.error}
		onreset={() => (input = totals())}
	>
		{#snippet fields()}
			<p class="hint">
				Enter totals for the same period by hand. Leave unknowns blank; enter 0 for a known zero. No
				ad accounts, pixels or tracking.
			</p>
			<Field label="Ad spend" bind:value={input.spend} />
			<Field label="Other campaign costs" placeholder="0 if none" bind:value={input.extra} />
			<Field label="Attributed revenue" bind:value={input.revenue} />
			<div class="fields">
				<Field label="Impressions" kind="numeric" bind:value={input.impressions} />
				<Field label="Clicks" kind="numeric" bind:value={input.clicks} />
				<Field label="Conversions" kind="numeric" bind:value={input.conversions} />
				<Field label="New customers" kind="numeric" bind:value={input.customers} />
			</div>
		{/snippet}
		{#if metrics.result}
			{@const r = metrics.result}
			<p role="status">
				Total cost: <strong>
					{r.cost === null ? 'Enter spend and other costs' : fmt.amount(r.cost)}
				</strong>
				{#if r.net !== null}
					· Revenue less costs: <strong>{fmt.amount(r.net)}</strong>{/if}
			</p>
			<h3>Reach and acquisition</h3>
			<Facts
				items={[
					['Click-through rate (CTR)', percent(r.ctr)],
					['Conversions per click', percent(r.conversionRate)],
					['Cost per click (CPC)', amount(r.cpc)],
					['Cost per 1,000 impressions (CPM)', amount(r.cpm)],
					['Ad cost per conversion (CPA)', amount(r.cpa)],
					['Customer acquisition cost (CAC)', amount(r.cac)]
				]}
			/>
			<h3>Return</h3>
			<Facts
				items={[
					[
						'Return on ad spend (ROAS)',
						typeof r.roas === 'number' ? `${fmt.number(r.roas)}×` : r.roas
					],
					['Return on total cost (ROI)', percent(r.roi)]
				]}
			/>
			<p class="hint muted">
				CPC, CPM, CPA and ROAS use ad spend only. CAC divides total cost by new customers. ROI
				divides revenue less total cost by total cost. “No” indicates a zero divisor, not a zero
				result.
			</p>
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading="Sales scenarios"
		output="Revenue comparison"
		error={forecast.error}
		onreset={resetScenarios}
	>
		{#snippet fields()}
			<Field label="Months (1–60)" kind="numeric" bind:value={months} />
			<p class="hint">
				Compare different starting sales, fixed prices and monthly growth rates. Enter a negative
				rate for declining sales.
			</p>
			<Rows
				bind:items={scenarios}
				label="Scenario"
				min={2}
				max={4}
				addLabel="Copy last scenario"
				create={() => ({ ...scenarios.at(-1)! })}
			>
				{#snippet children(scenario: Scenario)}
					<Field label="First month units" kind="numeric" bind:value={scenario.volume} />
					<Field label="Price per unit" bind:value={scenario.price} />
					<Field label="Monthly volume growth (%)" kind="text" bind:value={scenario.growth} />
				{/snippet}
			</Rows>
		{/snippet}
		{#if forecast.result}
			{@const results = forecast.result}
			<p role="status">Projected gross sales over {months} {months === '1' ? 'month' : 'months'}</p>
			<Facts
				items={results.map((r) => [
					r.name,
					`${fmt.number(r.rows[0]!.volume)} units at ${fmt.amount(r.price)} · ${fmt.percent(r.growth)} monthly growth`
				])}
			/>
			<Table
				{code}
				label="Scenario totals"
				columns={['Scenario', 'Units', 'Revenue', 'Versus first']}
				rows={results.map((r) => [
					r.name,
					fmt.number(r.sales),
					r.total,
					r.total - results[0]!.total
				])}
			/>
			<p class="hint muted">
				Month 1 uses your starting units. Each later month compounds growth on the unrounded volume,
				then sells the nearest whole number of units. No returns, expenses or tax are deducted.
			</p>
			<h3>Monthly breakdown</h3>
			<Table
				{code}
				label="Monthly sales"
				columns={['Scenario', 'Month', 'Units', 'Revenue', 'To date']}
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
