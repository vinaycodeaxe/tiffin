<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';
	import { formatLongDate, parseISODate, today, toISODate } from '@tiffin/tools/lib/dates';
	import {
		fixedDeposit,
		recurringDeposit,
		type Compounding,
		type FixedInput,
		type Payout
	} from '@tiffin/tools/lib/deposits';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Desk from '../business/Desk.svelte';
	import Facts from '../business/Facts.svelte';
	import Field from '../business/Field.svelte';
	import { figures } from '../business/figures';
	import Table from '../business/Table.svelte';
	import { evaluate } from '../data/desk';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const blank = () => ({
		amount: '',
		rate: '',
		years: '',
		months: '',
		days: '',
		instalments: '',
		start: toISODate(today())
	});
	let code = $state('INR');
	let kind = $state<'fixed' | 'recurring'>('fixed');
	let entry = $state(blank());
	let interest = $state<FixedInput['interest']>('reinvest');
	let compounding = $state<Compounding>('quarter');
	let payout = $state<Payout>('quarter');
	const fixed = $derived(kind === 'fixed');
	const fmt = $derived(figures(code));
	const deposit = $derived(
		evaluate(() =>
			fixed
				? fixedDeposit(code, { ...entry, interest, compounding, payout })
				: recurringDeposit(code, { ...entry, months: entry.instalments })
		)
	);
	const paysOut = $derived(fixed && interest === 'payout');
	const parts = { month: 12, quarter: 4, half: 2 };

	function reset() {
		kind = 'fixed';
		entry = blank();
		interest = 'reinvest';
		compounding = payout = 'quarter';
	}

	function example() {
		entry = {
			...blank(),
			amount: fixed ? '100000' : '5000',
			rate: '7',
			years: '1',
			months: '3',
			instalments: '24'
		};
	}

	const long = (iso: string) => formatLongDate(parseISODate(iso)!, tr);
</script>

<Desk
	{takeFiles}
	bind:code
	heading={tr('Your deposit')}
	output={tr('Maturity and interest')}
	error={deposit.error}
	onreset={reset}
>
	{#snippet fields()}
		<div>
			<Segmented
				label={tr('Kind of deposit')}
				bind:value={kind}
				options={[
					{ value: 'fixed', label: 'Fixed (FD)' },
					{ value: 'recurring', label: 'Recurring (RD)' }
				]}
			/>
		</div>
		<div class="actions">
			<Button icon="sparkles" size="sm" onclick={example}>{tr('Try a sample')}</Button>
		</div>
		<Field
			label={fixed ? tr('Deposit amount') : tr('Monthly instalment')}
			bind:value={entry.amount}
		/>
		<Field label={tr('Yearly interest rate (%)')} bind:value={entry.rate} />
		{#if fixed}
			<fieldset>
				<legend>{tr('Deposit period')}</legend>
				<div class="span">
					<Field label={tr('Years')} kind="numeric" bind:value={entry.years} />
					<Field label={tr('Months')} kind="numeric" bind:value={entry.months} />
					<Field label={tr('Days')} kind="numeric" bind:value={entry.days} />
				</div>
			</fieldset>
		{:else}
			<Field
				label={tr('Number of monthly instalments')}
				kind="numeric"
				bind:value={entry.instalments}
			/>
		{/if}
		<Field
			label={fixed ? tr('Start date') : tr('Date of the first instalment')}
			kind="date"
			bind:value={entry.start}
		/>
		{#if fixed}
			<!-- Not a drop-down: on a narrow phone it would cut the first choice off. -->
			<div class="choice">
				<span aria-hidden="true">{tr('What happens to the interest')}</span>
				<Segmented
					label={tr('What happens to the interest')}
					bind:value={interest}
					options={[
						{ value: 'reinvest', label: 'Added to the deposit until maturity' },
						{ value: 'payout', label: 'Paid out to you regularly' }
					]}
				/>
			</div>
			{#if paysOut}
				<label>
					{tr('How often it is paid out')}
					<select class="input" bind:value={payout}>
						<option value="month">{tr('Every month')}</option>
						<option value="quarter">{tr('Every quarter')}</option>
					</select>
				</label>
			{:else}
				<label>
					{tr('How often it compounds')}
					<select class="input" bind:value={compounding}>
						<option value="month">{tr('Every month')}</option>
						<option value="quarter">{tr('Every quarter')}</option>
						<option value="half">{tr('Every half year')}</option>
						<option value="year">{tr('Every year')}</option>
						<option value="none">{tr('Not at all (simple interest)')}</option>
					</select>
				</label>
				<p class="hint muted">
					{tr(
						'Most banks in India compound every quarter, and often pay simple interest on deposits under six months.'
					)}
				</p>
			{/if}
		{:else}
			<p class="hint muted">{tr('Interest is compounded every quarter.')}</p>
		{/if}
	{/snippet}
	{#if deposit.result}
		{@const r = deposit.result}
		<div role="status">
			<p class="answer">
				{r.payout !== null && payout === 'month'
					? tr('{value} every month', { value: fmt.amount(r.payout) })
					: r.payout !== null
						? tr('{value} every quarter', { value: fmt.amount(r.payout) })
						: fmt.amount(r.maturity)}
			</p>
			<p>
				{r.payout !== null
					? tr('You also get {value} back on {date}.', {
							value: fmt.amount(r.maturity),
							date: long(r.end)
						})
					: tr('Maturity amount on {date}.', { date: long(r.end) })}
			</p>
		</div>
		<Facts
			items={[
				[
					fixed ? uiLabel('Deposit amount') : uiLabel('Total of your instalments'),
					fmt.amount(r.paid)
				],
				[uiLabel('Interest earned'), fmt.amount(r.interest)],
				[uiLabel('Maturity date'), long(r.end)],
				...(r.effective
					? [[uiLabel('Yearly rate with compounding'), `${r.effective}%`] as [string, string]]
					: [])
			]}
		/>
		<div class="basis">
			<h3>{tr('How this is worked out')}</h3>
			{#if !fixed}
				<p>
					{tr(
						'Each instalment grows to instalment × (1 + rate ÷ 400)^(months held ÷ 3). The maturity amount is all of them added up.'
					)}
				</p>
			{:else if paysOut && r.payout !== null}
				<p>
					{payout === 'quarter'
						? tr('Each completed quarter pays the deposit × rate ÷ 4.')
						: tr(
								'Each month pays slightly less than the deposit × rate ÷ 12, because the money arrives before the quarter ends. Three payouts, reinvested, equal one quarterly payout.'
							)}
				</p>
			{:else if !paysOut && compounding !== 'none' && r.rows.length > (r.extraDays ? 1 : 0)}
				<p>
					{compounding === 'year'
						? tr(
								'Each completed year adds interest at the yearly rate, which then earns interest too.'
							)
						: tr(
								'Each completed period adds interest at the yearly rate ÷ {parts}, which then earns interest too.',
								{ parts: parts[compounding] }
							)}
				</p>
			{/if}
			{#if r.extraDays}
				<p>
					{tr(
						r.extraDays === 1
							? 'The last day earns simple interest, as 1/365 of a year, or 1/366 in a leap year.'
							: 'The last {count} days earn simple interest, each as 1/365 of a year, or 1/366 in a leap year.',
						{ count: r.extraDays }
					)}
				</p>
			{/if}
			<p class="muted">
				{tr(
					'Tax is not included. Banks may round each period or pay to the nearest rupee, so check your deposit receipt.'
				)}
			</p>
		</div>
		<h3>{tr('Schedule')}</h3>
		<Table
			{code}
			label={tr('Deposit schedule')}
			columns={fixed
				? [
						uiLabel('Date'),
						paysOut ? uiLabel('Interest paid') : uiLabel('Interest added'),
						'Balance'
					]
				: [uiLabel('Date'), uiLabel('Paid in'), uiLabel('Interest added'), 'Balance']}
			rows={r.rows.map((row) =>
				fixed
					? [row.date, row.interest, row.balance]
					: [row.date, row.paid ?? 0, row.interest, row.balance]
			)}
			filename={fixed ? 'fixed-deposit.csv' : 'recurring-deposit.csv'}
		/>
	{/if}
</Desk>

<style>
	.span {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--s-2);
	}
	.choice {
		display: grid;
		justify-items: start;
		gap: var(--s-1);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.basis {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
</style>
