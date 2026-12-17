<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { freelanceRate, grossPay, PAY_PERIODS, type PayInput } from '@tiffin/tools/lib/earnings';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Facts from './Facts.svelte';
	import Field from './Field.svelte';
	import Table from './Table.svelte';
	import { figures } from './figures';

	let { mode, takeFiles }: { mode: 'pay' | 'freelance'; takeFiles: () => TFile[] } = $props();
	const basePay = (): PayInput => ({
		base: '',
		period: 'Year',
		hours: '40',
		weeks: '52',
		commission: 'none',
		rate: '',
		sales: '',
		threshold: '',
		fee: '',
		count: ''
	});
	const independent = () => ({
		income: '',
		overhead: '0',
		expenses: '0',
		hours: '40',
		weeks: '48',
		nonBillable: '10'
	});
	let pay = $state(basePay());
	let work = $state(independent());
	let code = $state('INR');
	const fmt = $derived(figures(code));
	const employee = $derived(evaluate(() => grossPay(code, pay)));
	const freelance = $derived(evaluate(() => freelanceRate(code, work)));
</script>

{#if mode === 'pay'}
	<Desk
		{takeFiles}
		bind:code
		heading="Pay arrangement"
		output="Gross pay"
		error={employee.error}
		onreset={() => (pay = basePay())}
	>
		{#snippet fields()}
			<div class="fields">
				<Field label="Base pay" bind:value={pay.base} />
				<label>
					Pay per
					<select class="input" bind:value={pay.period}>
						{#each PAY_PERIODS as period (period)}<option>{period}</option>{/each}
					</select>
				</label>
				<Field label="Paid hours per week" bind:value={pay.hours} />
				<Field label="Paid weeks per year" kind="numeric" bind:value={pay.weeks} />
			</div>
			<p class="hint muted">
				For commission only, enter 0 base pay. A month is one twelfth of a year; a fortnight is two
				paid weeks.
			</p>
			<label>
				Commission
				<select class="input" bind:value={pay.commission}>
					<option value="none">None</option>
					<option value="sales">Percentage of all sales</option>
					<option value="above">Percentage above a threshold</option>
					<option value="flat">Fixed amount per sale</option>
				</select>
			</label>
			{#if pay.commission === 'flat'}
				<Field label="Annual sales count" kind="numeric" bind:value={pay.count} />
				<Field label="Commission per sale" bind:value={pay.fee} />
			{:else if pay.commission !== 'none'}
				<Field label="Annual sales amount" bind:value={pay.sales} />
				{#if pay.commission === 'above'}
					<Field label="Annual threshold" bind:value={pay.threshold} />
				{/if}
				<Field label="Commission rate (%)" bind:value={pay.rate} />
			{/if}
		{/snippet}
		{#if employee.result}
			{@const r = employee.result}
			<p class="answer" role="status">{fmt.amount(r.gross)} per year</p>
			<p>
				{fmt.number(r.hours)} paid hours over {pay.weeks} weeks. Gross pay is base plus commission, before
				any deductions.
			</p>
			<Table
				{code}
				label="Gross pay by period"
				columns={['Period', 'Base', 'Commission', 'Gross']}
				rows={r.rows.map((row) => [row.period, row.salary, row.commission, row.gross])}
			/>
			<p class="hint muted">
				These are averages, rounded separately from the yearly amounts. No tax, overtime or benefit
				rules are applied.
			</p>
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading="Income and time"
		output="Minimum billable rate"
		error={freelance.error}
		onreset={() => (work = independent())}
	>
		{#snippet fields()}
			<Field label="Annual income target before tax" bind:value={work.income} />
			<Field label="Monthly overhead" bind:value={work.overhead} />
			<Field label="Other annual expenses" bind:value={work.expenses} />
			<p class="hint muted">Exclude overhead from annual expenses to avoid counting it twice.</p>
			<div class="fields">
				<Field label="Working weeks per year" kind="numeric" bind:value={work.weeks} />
				<Field label="Total hours per week" bind:value={work.hours} />
			</div>
			<Field label="Non-billable hours per week" bind:value={work.nonBillable} />
			<p class="hint muted">Include admin, proposals and other time clients do not pay for.</p>
		{/snippet}
		{#if freelance.result}
			{@const r = freelance.result}
			<p class="answer" role="status">{fmt.amount(r.hourly)} per billable hour</p>
			<Facts
				items={[
					['Billable hours per year', fmt.number(r.hours)],
					['Annual overhead and expenses', fmt.amount(r.costs)],
					['Required annual billing', fmt.amount(r.revenue)],
					['Average billing per month', fmt.amount(r.monthly)],
					['Billing per working week', fmt.amount(r.weekly)],
					['Annual income at this rate, after costs', fmt.amount(r.afterCosts)]
				]}
			/>
			<p class="hint muted">
				The hourly rate rounds up to cover income and costs if all billable hours are sold and paid.
				It does not include taxes.
			</p>
		{/if}
	</Desk>
{/if}
