<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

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
		heading={tr('Pay arrangement')}
		output={tr('Gross pay')}
		error={employee.error}
		onreset={() => (pay = basePay())}
	>
		{#snippet fields()}
			<div class="fields">
				<Field label={tr('Base pay')} bind:value={pay.base} />
				<label>
					{tr('Pay per')}
					<select class="input" bind:value={pay.period}>
						{#each PAY_PERIODS as period (period)}<option value={period}>
								{tr(period)}
							</option>{/each}
					</select>
				</label>
				<Field label={tr('Paid hours per week')} bind:value={pay.hours} />
				<Field label={tr('Paid weeks per year')} kind="numeric" bind:value={pay.weeks} />
			</div>
			<p class="hint muted">
				{tr(
					'For commission only, enter 0 base pay. A month is one twelfth of a year; a fortnight is two paid weeks.'
				)}
			</p>
			<label>
				{tr('Commission')}
				<select class="input" bind:value={pay.commission}>
					<option value="none">{tr('None')}</option>
					<option value="sales">{tr('Percentage of all sales')}</option>
					<option value="above">{tr('Percentage above a threshold')}</option>
					<option value="flat">{tr('Fixed amount per sale')}</option>
				</select>
			</label>
			{#if pay.commission === 'flat'}
				<Field label={tr('Annual sales count')} kind="numeric" bind:value={pay.count} />
				<Field label={tr('Commission per sale')} bind:value={pay.fee} />
			{:else if pay.commission !== 'none'}
				<Field label={tr('Annual sales amount')} bind:value={pay.sales} />
				{#if pay.commission === 'above'}
					<Field label={tr('Annual threshold')} bind:value={pay.threshold} />
				{/if}
				<Field label={tr('Commission rate (%)')} bind:value={pay.rate} />
			{/if}
		{/snippet}
		{#if employee.result}
			{@const r = employee.result}
			<p class="answer" role="status">{tr('{value} per year', { value: fmt.amount(r.gross) })}</p>
			<p>
				{tr(
					'{value} paid hours over {weeks} weeks. Gross pay is base plus commission, before any deductions.',
					{ value: fmt.number(r.hours), weeks: pay.weeks }
				)}
			</p>
			<Table
				{code}
				label={tr('Gross pay by period')}
				columns={['Period', uiLabel('Base pay'), 'Commission', uiLabel('Gross')]}
				rows={r.rows.map((row) => [row.period, row.salary, row.commission, row.gross])}
			/>
			<p class="hint muted">
				{tr(
					'These are averages, rounded separately from the yearly amounts. No tax, overtime or benefit rules are applied.'
				)}
			</p>
		{/if}
	</Desk>
{:else}
	<Desk
		{takeFiles}
		bind:code
		heading={tr('Income and time')}
		output={tr('Minimum billable rate')}
		error={freelance.error}
		onreset={() => (work = independent())}
	>
		{#snippet fields()}
			<Field label={tr('Annual income target before tax')} bind:value={work.income} />
			<Field label={tr('Monthly overhead')} bind:value={work.overhead} />
			<Field label={tr('Other annual expenses')} bind:value={work.expenses} />
			<p class="hint muted">
				{tr('Exclude overhead from annual expenses to avoid counting it twice.')}
			</p>
			<div class="fields">
				<Field label={tr('Working weeks per year')} kind="numeric" bind:value={work.weeks} />
				<Field label={tr('Total hours per week')} bind:value={work.hours} />
			</div>
			<Field label={tr('Non-billable hours per week')} bind:value={work.nonBillable} />
			<p class="hint muted">
				{tr('Include admin, proposals and other time clients do not pay for.')}
			</p>
		{/snippet}
		{#if freelance.result}
			{@const r = freelance.result}
			<p class="answer" role="status">
				{tr('{value} per billable hour', { value: fmt.amount(r.hourly) })}
			</p>
			<Facts
				items={[
					[uiLabel('Billable hours per year'), fmt.number(r.hours)],
					[uiLabel('Annual overhead and expenses'), fmt.amount(r.costs)],
					[uiLabel('Required annual billing'), fmt.amount(r.revenue)],
					[uiLabel('Average billing per month'), fmt.amount(r.monthly)],
					[uiLabel('Billing per working week'), fmt.amount(r.weekly)],
					[uiLabel('Annual income at this rate, after costs'), fmt.amount(r.afterCosts)]
				]}
			/>
			<p class="hint muted">
				{tr(
					'The hourly rate rounds up to cover income and costs if all billable hours are sold and paid. It does not include taxes.'
				)}
			</p>
		{/if}
	</Desk>
{/if}
