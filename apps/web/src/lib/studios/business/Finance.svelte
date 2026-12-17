<script lang="ts">
	import type { TFile } from '@tiffin/core';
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
	<Field label="Starting balance" bind:value={plan.initial} />
	<label>
		Period
		<select class="input" bind:value={plan.period}>
			<option value="month">Month</option>
			<option value="quarter">Quarter</option>
			<option value="year">Year</option>
		</select>
	</label>
	<Field label="Rate per {plan.period} (%)" kind="text" bind:value={plan.rate} />
	<p class="hint muted">
		Use the rate for one {plan.period}, from −100% to 100%. It applies once per {plan.period}. No
		fees or taxes.
	</p>
	{#if mode === 'returns' || solve === 'payment'}
		<Field label="Number of {plan.period}s (1–{limit})" kind="numeric" bind:value={periods} />
	{/if}
	{#if mode === 'returns' || solve === 'time'}
		<Field label="Deposit per {plan.period}" bind:value={payment} />
	{/if}
	<label>
		Deposit timing
		<select class="input" bind:value={plan.timing}>
			<option value="end">End of each {plan.period}, after interest</option>
			<option value="start">Start of each {plan.period}, before interest</option>
		</select>
	</label>
{/snippet}

{#if mode === 'returns'}
	<Desk
		{takeFiles}
		bind:code
		heading="Investment assumptions"
		output="Return comparison"
		error={returns.error}
		onreset={reset}
	>
		{#snippet fields()}
			{@render assumptions()}
			<Field label="Actual ending value (optional)" bind:value={actual} />
		{/snippet}
		{#if returns.result}
			{@const r = returns.result}
			{@const alternatives = [
				{ label: 'Simple', ...r.simple },
				{ label: 'Compound', ...r.compound },
				...(r.actual ? [{ label: 'Actual', ...r.actual }] : [])
			]}
			<p class="answer" role="status">Compound: {fmt.amount(r.compound.value)}</p>
			<p>
				{fmt.amount(r.paid)} contributed over {periods}
				{plan.period}{r.rows.length === 1 ? '' : 's'}, at {plan.rate}% per {plan.period} with {plan.timing}-of-period
				deposits. This is a comparison, not a prediction of actual performance.
			</p>
			<Table
				{code}
				label="Returns"
				columns={['Method', 'Ending value', 'Gain or loss', 'ROI', 'Annualised change']}
				rows={alternatives.map((row) => [
					row.label,
					row.value,
					row.gain,
					fmt.percent(row.roi),
					fmt.percent(row.annual)
				])}
			/>
			<p class="hint muted">
				ROI divides gain by all contributions. Annualised change uses the equivalent compound rate
				for the same cash flows. It needs money held for some time and a final value at least as
				large as any last-day deposit.
			</p>
			<p class="hint muted">
				Simple interest applies only to contributed money. Compound interest also earns interest. A
				negative simple balance shows a linear loss beyond the amount contributed.
			</p>
			<h3>At each {plan.period} end</h3>
			<Table
				{code}
				label="Investment schedule"
				columns={[periodLabel, 'Contributed', 'Simple', 'Compound']}
				rows={r.rows.map((row) => [String(row.period), row.paid, row.simple, row.compound])}
				filename="investment-returns.csv"
			/>
		{/if}
	</Desk>
{:else if mode === 'savings'}
	<Desk
		{takeFiles}
		bind:code
		heading="Savings target"
		output="Savings plan"
		error={saving.error}
		onreset={reset}
	>
		{#snippet fields()}
			<label>
				Solve for
				<select class="input" bind:value={solve}>
					<option value="payment">Deposit required</option>
					<option value="time">Time to goal</option>
				</select>
			</label>
			<Field label="Savings goal" bind:value={goal} />
			{@render assumptions()}
			<p class="hint muted">
				We check closing balances after interest and any deposit, up to {MAX_YEARS} years. Interest compounds
				without intermediate rounding.
			</p>
		{/snippet}
		{#if saving.result}
			{@const r = saving.result}
			<p class="answer" role="status">
				{#if solve === 'payment'}
					{fmt.amount(r.payment)} per {plan.period}
				{:else if r.count === 0}
					Goal already reached
				{:else}
					{r.count} {plan.period}{r.count === 1 ? '' : 's'}
				{/if}
			</p>
			{#if solve === 'payment'}
				<p>
					{r.payment === 0
						? 'No further deposit is needed under these assumptions.'
						: 'Deposits round up to the smallest currency unit that meets the goal.'}
				</p>
			{/if}
			<p>
				Assumes {plan.rate}% per {plan.period} and deposits of {fmt.amount(r.payment)} at the {plan.timing}
				of each {plan.period}.
			</p>
			<Facts
				items={[
					['Savings goal', fmt.amount(r.goal)],
					['Starting balance and deposits', fmt.amount(r.paid)],
					['Compound interest', fmt.amount(r.interest)],
					['Closing balance', fmt.amount(r.value)],
					['Above goal', fmt.amount(r.value - r.goal)]
				]}
			/>
			{#if r.count}
				<Table
					{code}
					label="Savings schedule"
					columns={[periodLabel, 'Contributed', 'Interest to date', 'Balance']}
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
		heading="Cost and dates"
		output="Purchasing power"
		error={power.error}
		onreset={reset}
	>
		{#snippet fields()}
			<Field label="Original cost" bind:value={cost} />
			<Field label="Original date" kind="date" bind:value={start} />
			<Field label="Comparison date" kind="date" bind:value={end} />
			<Field label="Annual inflation (%)" kind="text" bind:value={inflation} />
			<p class="hint muted">
				Enter your own annual rate. Use a negative rate for deflation. No index or market data is
				fetched.
			</p>
		{/snippet}
		{#if power.result}
			{@const r = power.result}
			<p class="answer" role="status">Equivalent cost: {fmt.amount(r.equivalent)}</p>
			<p>From {start} to {end} at {inflation}% per year.</p>
			<Facts
				items={[
					['Original cost', fmt.amount(r.amount)],
					['Change in cost', fmt.amount(r.difference)],
					['Cumulative price change', fmt.percent(r.change)],
					['Original sum on the comparison date, in original-date money', fmt.amount(r.power)]
				]}
			/>
			<p class="hint muted">
				The rate compounds on calendar anniversaries. Partial years use actual days between
				anniversaries. Earlier comparison dates reverse the change.
			</p>
		{/if}
	</Desk>
{/if}
