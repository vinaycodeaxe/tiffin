<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

	import {
		investment,
		PERIODS,
		purchasingPower,
		savingsGoal,
		type Plan,
		type SavingsInput
	} from '@tiffin/tools/lib/finance';
	import { MAX_YEARS } from '@tiffin/tools/lib/invest';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Facts from './Facts.svelte';
	import Field from './Field.svelte';
	import Table from './Table.svelte';
	import { figures } from './figures';

	let {
		mode,
		takeFiles
	}: {
		mode: 'returns' | 'savings' | 'purchasing-power';
		takeFiles: () => TFile[];
	} = $props();
	const blank = (): Plan => ({ initial: '', rate: '', period: 'month', timing: 'end' });
	let code = $state('INR');
	let plan = $state(blank());
	let periods = $state('12');
	let payment = $state('0');
	let actual = $state('');
	let goal = $state('');
	let solve = $state<SavingsInput['solve']>('payment');
	let cost = $state('');
	let start = $state('');
	let end = $state('');
	let inflation = $state('');
	const fmt = $derived(figures(code));
	const limit = $derived(MAX_YEARS * PERIODS[plan.period]);
	const periodLabel = $derived(plan.period.charAt(0).toUpperCase() + plan.period.slice(1));
	const periodsLabel = $derived(
		plan.period === 'month'
			? tr('months')
			: plan.period === 'quarter'
				? tr('quarters')
				: tr('years')
	);
	const timing = $derived(plan.timing === 'start' ? tr('start') : tr('end'));
	const returns = $derived(evaluate(() => investment(code, { ...plan, periods, payment, actual })));
	const saving = $derived(
		evaluate(() => savingsGoal(code, { ...plan, periods, payment, goal, solve }))
	);
	const power = $derived(evaluate(() => purchasingPower(code, cost, start, end, inflation)));

	function reset() {
		plan = blank();
		periods = '12';
		payment = '0';
		solve = 'payment';
		actual = goal = cost = start = end = inflation = '';
	}
</script>

{#snippet assumptions()}
	<Field label={tr('Starting balance')} bind:value={plan.initial} />
	<label>
		{tr('Period')}
		<select class="input" bind:value={plan.period}>
			<option value="month">{tr('Month')}</option>
			<option value="quarter">{tr('Quarter')}</option>
			<option value="year">{tr('Year')}</option>
		</select>
	</label>
	<Field
		label={tr('Rate per {period} (%)', { period: tr(plan.period) })}
		kind="text"
		bind:value={plan.rate}
	/>
	<p class="hint muted">
		{tr(
			'Use the rate for one {period}, from −100% to 100%. It applies once per {period2}. No fees or taxes.',
			{ period: tr(plan.period), period2: tr(plan.period) }
		)}
	</p>
	{#if mode === 'returns' || solve === 'payment'}
		<Field
			label={tr('Number of {periods} (1–{limit})', { periods: periodsLabel, limit })}
			kind="numeric"
			bind:value={periods}
		/>
	{/if}
	{#if mode === 'returns' || solve === 'time'}
		<Field label={tr('Deposit per {period}', { period: tr(plan.period) })} bind:value={payment} />
	{/if}
	<label>
		{tr('Deposit timing')}
		<select class="input" bind:value={plan.timing}>
			<option value="end">
				{tr('End of each {period}, after interest', { period: tr(plan.period) })}
			</option>
			<option value="start">
				{tr('Start of each {period}, before interest', { period: tr(plan.period) })}
			</option>
		</select>
	</label>
{/snippet}

{#if mode === 'returns'}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Investment assumptions')}
		output={tr('Return comparison')}
		error={returns.error}
		onreset={reset}
	>
		{#snippet fields()}
			{@render assumptions()}
			<Field label={tr('Actual ending value (optional)')} bind:value={actual} />
		{/snippet}
		{#if returns.result}
			{@const r = returns.result}
			{@const alternatives = [
				{ label: 'Simple', ...r.simple },
				{ label: 'Compound', ...r.compound },
				...(r.actual ? [{ label: 'Actual', ...r.actual }] : [])
			]}
			<p class="answer" role="status">
				{tr('Compound: {value}', { value: fmt.amount(r.compound.value) })}
			</p>
			<p>
				{tr(
					'{value} contributed over {periods} {period}, at {rate}% per {period2} with {timing}-of-period deposits. This is a comparison, not a prediction of actual performance.',
					{
						value: fmt.amount(r.paid),
						periods,
						period: r.rows.length === 1 ? tr(plan.period) : periodsLabel,
						rate: plan.rate,
						period2: tr(plan.period),
						timing
					}
				)}
			</p>
			<Table
				{code}
				label={tr('Returns')}
				columns={[
					uiLabel('Method'),
					uiLabel('Ending value'),
					uiLabel('Gain or loss'),
					'ROI',
					uiLabel('Annualised change')
				]}
				rows={alternatives.map((row) => [
					tr(row.label),
					row.value,
					row.gain,
					fmt.percent(row.roi),
					fmt.percent(row.annual)
				])}
			/>
			<p class="hint muted">
				{tr(
					'ROI divides gain by all contributions. Annualised change uses the equivalent compound rate for the same cash flows. It needs money held for some time and a final value at least as large as any last-day deposit.'
				)}
			</p>
			<p class="hint muted">
				{tr(
					'Simple interest applies only to contributed money. Compound interest also earns interest. A negative simple balance shows a linear loss beyond the amount contributed.'
				)}
			</p>
			<h3>{tr('At each {period} end', { period: tr(plan.period) })}</h3>
			<Table
				{code}
				label={tr('Investment schedule')}
				columns={[periodLabel, uiLabel('Contributed'), 'Simple', 'Compound']}
				rows={r.rows.map((row) => [String(row.period), row.paid, row.simple, row.compound])}
				filename="investment-returns.csv"
			/>
		{/if}
	</Desk>
{:else if mode === 'savings'}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Savings target')}
		output={tr('Savings plan')}
		error={saving.error}
		onreset={reset}
	>
		{#snippet fields()}
			<label>
				{tr('Solve for')}
				<select class="input" bind:value={solve}>
					<option value="payment">{tr('Deposit required')}</option>
					<option value="time">{tr('Time to goal')}</option>
				</select>
			</label>
			<Field label={tr('Savings goal')} bind:value={goal} />
			{@render assumptions()}
			<p class="hint muted">
				{tr(
					'We check closing balances after interest and any deposit, up to {MAX_YEARS} years. Interest compounds without intermediate rounding.',
					{ MAX_YEARS }
				)}
			</p>
		{/snippet}
		{#if saving.result}
			{@const r = saving.result}
			<p class="answer" role="status">
				{#if solve === 'payment'}
					{tr('{value} per {period}', { value: fmt.amount(r.payment), period: tr(plan.period) })}
				{:else if r.count === 0}
					{tr('Goal already reached')}
				{:else}
					{r.count} {r.count === 1 ? tr(plan.period) : periodsLabel}
				{/if}
			</p>
			{#if solve === 'payment'}
				<p>
					{r.payment === 0
						? tr('No further deposit is needed under these assumptions.')
						: tr('Deposits round up to the smallest currency unit that meets the goal.')}
				</p>
			{/if}
			<p>
				{tr(
					'Assumes {rate}% per {period} and deposits of {value} at the {timing} of each {period2}.',
					{
						rate: plan.rate,
						period: tr(plan.period),
						value: fmt.amount(r.payment),
						timing,
						period2: tr(plan.period)
					}
				)}
			</p>
			<Facts
				items={[
					['Savings goal', fmt.amount(r.goal)],
					[uiLabel('Starting balance and deposits'), fmt.amount(r.paid)],
					[uiLabel('Compound interest'), fmt.amount(r.interest)],
					[uiLabel('Closing balance'), fmt.amount(r.value)],
					[uiLabel('Above goal'), fmt.amount(r.value - r.goal)]
				]}
			/>
			{#if r.count}
				<Table
					{code}
					label={tr('Savings schedule')}
					columns={[periodLabel, uiLabel('Contributed'), uiLabel('Interest to date'), 'Balance']}
					rows={r.rows.map((row) => [
						String(row.period),
						row.paid,
						row.compound - row.paid,
						row.compound
					])}
					filename="savings-goal.csv"
				/>
			{/if}
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Cost and dates')}
		output={tr('Purchasing power')}
		error={power.error}
		onreset={reset}
	>
		{#snippet fields()}
			<Field label={tr('Original cost')} bind:value={cost} />
			<Field label={tr('Original date')} kind="date" bind:value={start} />
			<Field label={tr('Comparison date')} kind="date" bind:value={end} />
			<Field label={tr('Annual inflation (%)')} kind="text" bind:value={inflation} />
			<p class="hint muted">
				{tr(
					'Enter your own annual rate. Use a negative rate for deflation. No index or market data is fetched.'
				)}
			</p>
		{/snippet}
		{#if power.result}
			{@const r = power.result}
			<p class="answer" role="status">
				{tr('Equivalent cost: {value}', { value: fmt.amount(r.equivalent) })}
			</p>
			<p>{tr('From {start} to {end} at {inflation}% per year.', { start, end, inflation })}</p>
			<Facts
				items={[
					['Original cost', fmt.amount(r.amount)],
					[uiLabel('Change in cost'), fmt.amount(r.difference)],
					[uiLabel('Cumulative price change'), fmt.percent(r.change)],
					[
						uiLabel('Original sum on the comparison date, in original-date money'),
						fmt.amount(r.power)
					]
				]}
			/>
			<p class="hint muted">
				{tr(
					'The rate compounds on calendar anniversaries. Partial years use actual days between anniversaries. Earlier comparison dates reverse the change.'
				)}
			</p>
		{/if}
	</Desk>
{/if}
