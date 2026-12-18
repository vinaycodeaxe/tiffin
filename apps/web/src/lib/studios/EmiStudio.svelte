<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		amortize,
		byYear,
		instalmentDate,
		MAX_MONTHS,
		scheduleCsv,
		type LoanResult,
		type Prepayment
	} from '@tiffin/tools/lib/loan';
	import { CURRENCIES, formatMoney } from '@tiffin/tools/lib/money';
	import { MONTHS } from '@tiffin/tools/lib/dates';
	import { download } from '#lib/files.js';
	import { assetUrl } from '#lib/paths.js';
	import { queryChoice, queryNumber, readQuery, writeQuery } from '#lib/url-state.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import CalcActions from './CalcActions.svelte';
	import CalcField from './CalcField.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const DEFAULTS = { amount: 2_500_000, rate: 8.5, tenure: 20 };
	const now = new Date();
	const nextMonth = () => {
		const i = now.getFullYear() * 12 + now.getMonth() + 1;
		return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
	};

	let amount = $state(DEFAULTS.amount);
	let rate = $state(DEFAULTS.rate);
	let tenure = $state(DEFAULTS.tenure);
	let unit = $state<'y' | 'm'>('y');
	let code = $state('INR');
	let start = $state(nextMonth());
	let extra = $state(Number.NaN);
	let lumps = $state<{ month: number; amount: number }[]>([]);
	let reduce = $state<'tenure' | 'emi'>('tenure');
	let view = $state<'year' | 'month'>('year');
	let ready = $state(false);

	onMount(() => {
		const q = readQuery();
		amount = queryNumber(q, 'a', DEFAULTS.amount);
		rate = queryNumber(q, 'r', DEFAULTS.rate);
		unit = queryChoice(q, 'u', ['y', 'm'] as const, 'y');
		tenure = queryNumber(q, 't', unit === 'y' ? DEFAULTS.tenure : DEFAULTS.tenure * 12);
		code = queryChoice(
			q,
			'c',
			CURRENCIES.map((c) => c.code),
			'INR'
		);
		start = /^\d{4}-\d{2}$/.test(q.get('s') ?? '') ? q.get('s')! : nextMonth();
		extra = queryNumber(q, 'x', Number.NaN);
		lumps = (q.get('p') ?? '')
			.split(',')
			.map((part) => part.split(':').map(Number))
			.filter(([m, a]) => Number.isInteger(m) && m! > 0 && Number.isFinite(a) && a! > 0)
			.map(([m, a]) => ({ month: m!, amount: a! }));
		reduce = queryChoice(q, 'm', ['tenure', 'emi'] as const, 'tenure');
		ready = true;
	});

	$effect(() => {
		const state = {
			a: amount,
			r: rate,
			t: tenure,
			u: unit === 'm' ? 'm' : '',
			c: code === 'INR' ? '' : code,
			s: start === nextMonth() ? '' : start,
			x: extra,
			p: lumps
				.filter((l) => l.month > 0 && l.amount > 0)
				.map((l) => `${l.month}:${l.amount}`)
				.join(','),
			m: reduce === 'emi' ? 'emi' : ''
		};
		if (ready) writeQuery(state);
	});

	const months = $derived(unit === 'y' ? Math.round(tenure * 12) : Math.round(tenure));
	const startDate = $derived.by(() => {
		const m = /^(\d{4})-(\d{2})$/.exec(start);
		return m ? { year: Number(m[1]), month: Math.min(12, Math.max(1, Number(m[2]))) } : undefined;
	});

	const calc = $derived.by((): { result: LoanResult | null; error: string | null } => {
		if (!Number.isFinite(amount) || !Number.isFinite(rate) || !Number.isFinite(tenure))
			return { result: null, error: null };
		try {
			const prepayments: Prepayment[] = lumps.filter((l) => l.month > 0 && l.amount > 0);
			return {
				result: amortize({
					principal: amount,
					annualRate: rate,
					months,
					extraMonthly: Number.isFinite(extra) ? extra : 0,
					prepayments,
					reduce
				}),
				error: null
			};
		} catch (e) {
			return { result: null, error: (e as Error).message };
		}
	});
	const r = $derived(calc.result);

	const money = (v: number) => formatMoney(v, code, 0);
	const label = (n: number, local = false) => {
		if (!startDate) return `EMI ${n}`;
		const d = instalmentDate(n, startDate);
		if (local && language.current !== 'en') return `${tr(MONTHS[d.month - 1])} ${d.year}`;
		return `${MONTHS[d.month - 1]!.slice(0, 3)} ${d.year}`;
	};
	const duration = (m: number, local = false) => {
		const y = Math.floor(m / 12);
		const rest = m % 12;
		if (local && language.current !== 'en')
			return [
				y && tr(y === 1 ? '{count} year' : '{count} years', { count: y }),
				(rest || !y) && tr(rest === 1 ? '{count} month' : '{count} months', { count: rest })
			]
				.filter(Boolean)
				.join(' ');
		return (
			[y ? `${y} yr${y === 1 ? '' : 's'}` : '', rest ? `${rest} mo` : '']
				.filter(Boolean)
				.join(' ') || '0 mo'
		);
	};
	const interestShare = $derived(r ? r.totalInterest / (r.totalInterest + amount) : 0);
	const years = $derived(r ? byYear(r.rows, amount, startDate) : []);
	const hasPrepay = $derived(!!r && r.rows.some((row) => row.prepayment > 0));

	function addLump() {
		const last = lumps.at(-1)?.month ?? 0;
		lumps = [...lumps, { month: Math.min(months, last + 12 || 12), amount: 100_000 }];
	}

	function reset() {
		amount = DEFAULTS.amount;
		rate = DEFAULTS.rate;
		tenure = DEFAULTS.tenure;
		unit = 'y';
		start = nextMonth();
		extra = Number.NaN;
		lumps = [];
		reduce = 'tenure';
	}

	function saveCsv() {
		if (!r) return;
		download({
			name: 'emi-schedule.csv',
			type: 'text/csv',
			blob: new Blob([scheduleCsv(r.rows, startDate)], { type: 'text/csv' })
		});
	}

	let pdfBusy = $state(false);
	async function savePdf() {
		if (!r) return;
		pdfBusy = true;
		try {
			const { tablePdf } = await import('@tiffin/tools/lib/report-pdf');
			const rows =
				view === 'year'
					? years.map((y) => [
							startDate ? String(y.year) : `Year ${y.year}`,
							money(y.emi),
							money(y.principal),
							money(y.interest),
							money(y.prepayment),
							money(y.closing),
							`${Math.round(y.paidShare * 100)}%`
						])
					: r.rows.map((row) => [
							`${row.month} · ${label(row.month)}`,
							money(row.emi),
							money(row.principal),
							money(row.interest),
							money(row.prepayment),
							money(row.closing),
							`${Math.round((1 - row.closing / amount) * 100)}%`
						]);
			const bytes = await tablePdf(
				{
					title: 'Loan EMI schedule',
					subtitle: `${money(amount)} at ${rate}% a year for ${duration(months)}${startDate ? `, first EMI ${label(1)}` : ''}`,
					summary: [
						['Monthly EMI', money(r.emi)],
						['Total interest', money(r.totalInterest)],
						['Total payable', money(r.totalPaid)],
						['Loan closes', `${label(r.months)} (${duration(r.months)})`],
						...(hasPrepay
							? ([
									['Interest saved by prepaying', money(r.interestSaved)],
									['Time saved', duration(r.monthsSaved)]
								] as [string, string][])
							: [])
					],
					columns: [
						view === 'year' ? 'Year' : 'Month',
						'EMI paid',
						'Principal',
						'Interest',
						'Prepaid',
						'Balance',
						'Repaid'
					],
					widths: [1.5, 1.2, 1.2, 1.2, 1.1, 1.3, 0.8],
					rows
				},
				{ assetUrl }
			);
			download({
				name: 'emi-schedule.pdf',
				type: 'application/pdf',
				blob: new Blob([bytes as BlobPart], { type: 'application/pdf' })
			});
		} catch (e) {
			toasts.show({ kind: 'error', title: "Couldn't make the PDF", body: (e as Error).message });
		} finally {
			pdfBusy = false;
		}
	}
</script>

<div class="calc">
	<section class="card pane" aria-labelledby="emi-in-h">
		<div class="row">
			<h2 id="emi-in-h" class="h">{tr('Loan')}</h2>
			<label class="cur no-print">
				<span class="visually-hidden">{tr('Currency')}</span>
				<select class="input" bind:value={code}>
					{#each CURRENCIES as c (c.code)}<option value={c.code}>{tr(c.label)}</option>{/each}
				</select>
			</label>
		</div>
		<CalcField
			id="emi-amount"
			label={tr('Loan amount')}
			bind:value={amount}
			min={1}
			max={1e12}
			slider
			sliderMin={100_000}
			sliderMax={50_000_000}
			step={50_000}
			decimals={2}
			lakh={code === 'INR'}
		/>
		<CalcField
			id="emi-rate"
			label={tr('Interest rate (% a year)')}
			bind:value={rate}
			suffix="%"
			min={0}
			max={100}
			slider
			sliderMin={1}
			sliderMax={24}
			step={0.05}
			decimals={3}
		/>
		<div class="tenure">
			<CalcField
				id="emi-tenure"
				label={tr('Tenure')}
				bind:value={tenure}
				suffix={unit === 'y' ? tr('years') : tr('months')}
				min={unit === 'y' ? 1 / 12 : 1}
				max={unit === 'y' ? MAX_MONTHS / 12 : MAX_MONTHS}
				slider
				sliderMin={1}
				sliderMax={unit === 'y' ? 30 : 360}
				step={1}
				decimals={2}
			/>
			<Segmented
				label={tr('Tenure in')}
				size="sm"
				bind:value={
					() => unit,
					(u: 'y' | 'm') => {
						if (u !== unit)
							tenure = u === 'm' ? Math.round(tenure * 12) : Math.round((tenure / 12) * 100) / 100;
						unit = u;
					}
				}
				options={[
					{ value: 'y', label: 'Years' },
					{ value: 'm', label: 'Months' }
				]}
			/>
		</div>
		<label class="field">
			<span class="label">{tr('First EMI month')}</span>
			<input class="input" type="month" bind:value={start} />
		</label>

		<details class="prepay" open={hasPrepay || lumps.length > 0 || Number.isFinite(extra)}>
			<summary>{tr('Prepayments (optional)')}</summary>
			<CalcField
				id="emi-extra"
				label={tr('Extra paid every month')}
				bind:value={extra}
				min={0}
				help={tr('Added to every EMI from the first month.')}
			/>
			{#each lumps as lump, i (i)}
				<div class="lump">
					<label class="field">
						<span class="label">{tr('With EMI no.')}</span>
						<input class="input mono" type="number" min="1" max={months} bind:value={lump.month} />
						<span class="muted small">{label(lump.month || 1, true)}</span>
					</label>
					<CalcField
						id="emi-lump-{i}"
						label={tr('Part-payment')}
						bind:value={lump.amount}
						min={0}
					/>
					<Button
						variant="ghost"
						size="sm"
						icon="trash"
						aria-label={tr('Remove part-payment {index}', { index: i + 1 })}
						onclick={() => (lumps = lumps.filter((_, j) => j !== i))}
					></Button>
				</div>
			{/each}
			<div class="actions">
				<Button size="sm" icon="plus" onclick={addLump}>{tr('Add a part-payment')}</Button>
			</div>
			<Segmented
				label={tr('A prepayment lowers')}
				size="sm"
				bind:value={reduce}
				options={[
					{ value: 'tenure', label: 'Lower tenure (saves more)' },
					{ value: 'emi', label: 'Lower EMI' }
				]}
			/>
		</details>
		<CalcActions onreset={reset}>
			<Button icon="download" onclick={saveCsv} disabled={!r}>CSV</Button>
			<Button icon="file-down" onclick={savePdf} disabled={!r} busy={pdfBusy}>PDF</Button>
		</CalcActions>
	</section>

	<section class="card pane result" aria-labelledby="emi-out-h">
		<h2 id="emi-out-h" class="h">{tr('Monthly EMI')}</h2>
		<div aria-live="polite">
			{#if calc.error}
				<p class="err">{tr(calc.error)}</p>
			{:else if !r}
				<p class="muted">{tr('Enter the loan amount, rate and tenure.')}</p>
			{:else}
				<p class="big mono" data-testid="emi">{money(r.emi)}</p>
				<p class="muted">
					{tr('for {value} at {rate}% a year{value2}', {
						value: duration(months, true),
						rate,
						value2: hasPrepay
							? ' ' + tr('· closes in {value}', { value: duration(r.months, true) })
							: ''
					})}
				</p>
			{/if}
		</div>
		{#if r}
			<div
				class="split"
				role="img"
				aria-label={tr('Principal {value}%, interest {interestShare}% of the total payable', {
					value: Math.round((1 - interestShare) * 100),
					interestShare: Math.round(interestShare * 100)
				})}
			>
				<span class="p" style:width="{(1 - interestShare) * 100}%"></span>
				<span class="i" style:width="{interestShare * 100}%"></span>
			</div>
			<dl class="facts">
				<div>
					<dt><span class="dot p" aria-hidden="true"></span>{tr('Principal')}</dt>
					<dd class="mono">{money(amount)}</dd>
				</div>
				<div>
					<dt><span class="dot i" aria-hidden="true"></span>{tr('Total interest')}</dt>
					<dd class="mono" data-testid="emi-interest">{money(r.totalInterest)}</dd>
				</div>
				<div>
					<dt>{tr('Total payable')}</dt>
					<dd class="mono">{money(r.totalPaid)}</dd>
				</div>
				<div>
					<dt>{tr('Last EMI')}</dt>
					<dd>{label(r.months, true)}</dd>
				</div>
				{#if hasPrepay}
					<div class="saved">
						<dt>{tr('Saved by prepaying')}</dt>
						<dd>
							<strong class="mono" data-testid="emi-saved">{money(r.interestSaved)}</strong>
							{tr('interest{value}', {
								value: r.monthsSaved
									? ' ' + tr('· {value} sooner', { value: duration(r.monthsSaved, true) })
									: ''
							})}
						</dd>
					</div>
				{/if}
			</dl>
		{/if}
	</section>

	{#if r}
		<section class="card pane wide" aria-labelledby="emi-sched-h">
			<div class="row">
				<h2 id="emi-sched-h" class="h">{tr('Amortisation schedule')}</h2>
				<Segmented
					label={tr('Schedule view')}
					size="sm"
					bind:value={view}
					options={[
						{ value: 'year', label: 'Yearly' },
						{ value: 'month', label: 'Monthly' }
					]}
				/>
			</div>
			<!-- Scrollable regions must be keyboard-focusable (WCAG 2.1.1). -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				class="table-wrap"
				role="region"
				aria-label={tr('Amortisation schedule table')}
				tabindex="0"
			>
				<table>
					<caption class="visually-hidden">
						{tr('{value} loan repayment schedule', {
							value: view === 'year' ? tr('Yearly') : tr('Monthly')
						})}
					</caption>
					<thead>
						<tr>
							<th scope="col">{view === 'year' ? tr('Year') : tr('Month')}</th>
							<th scope="col">{tr('EMI paid')}</th>
							<th scope="col">{tr('Principal')}</th>
							<th scope="col">{tr('Interest')}</th>
							{#if hasPrepay}<th scope="col">{tr('Prepaid')}</th>{/if}
							<th scope="col">{tr('Balance')}</th>
							<th scope="col">{tr('Repaid')}</th>
						</tr>
					</thead>
					<tbody>
						{#if view === 'year'}
							{#each years as y (y.year)}
								<tr>
									<th scope="row">{startDate ? y.year : tr('Year {year}', { year: y.year })}</th>
									<td>{money(y.emi)}</td>
									<td>{money(y.principal)}</td>
									<td>{money(y.interest)}</td>
									{#if hasPrepay}<td>{money(y.prepayment)}</td>{/if}
									<td>{money(y.closing)}</td>
									<td>{Math.round(y.paidShare * 100)}%</td>
								</tr>
							{/each}
						{:else}
							{#each r.rows as row (row.month)}
								<tr>
									<th scope="row">
										{row.month} <span class="muted">· {label(row.month, true)}</span>
									</th>
									<td>{money(row.emi)}</td>
									<td>{money(row.principal)}</td>
									<td>{money(row.interest)}</td>
									{#if hasPrepay}<td>{money(row.prepayment)}</td>{/if}
									<td>{money(row.closing)}</td>
									<td>{Math.round((1 - row.closing / amount) * 100)}%</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
			<p class="muted small">
				<Icon name="info" size={14} />
				{tr(
					"Reducing-balance method: interest is charged monthly on what you still owe. Your bank's rounding can differ by a few rupees."
				)}
			</p>
		</section>
	{/if}
</div>

<style>
	.calc {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 900px) {
		.calc {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
		.wide {
			grid-column: 1 / -1;
		}
	}
	.pane {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		min-width: 0;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		flex-wrap: wrap;
	}
	.h {
		font-size: var(--fs-16);
	}
	.cur select {
		min-height: 36px;
		padding: 4px 8px;
		font-size: var(--fs-14);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.tenure {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.prepay {
		border-top: 1px solid var(--line);
		padding-top: var(--s-3);
	}
	.prepay summary {
		cursor: pointer;
		font-weight: 600;
		min-height: 32px;
	}
	.prepay[open] {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.lump {
		display: grid;
		grid-template-columns: 8em minmax(0, 1fr) auto;
		gap: var(--s-2);
		align-items: start;
	}
	.lump :global(.btn) {
		margin-top: 28px;
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.big {
		font-size: clamp(2rem, 6vw, 2.75rem);
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--accent);
	}
	.split {
		display: flex;
		height: 14px;
		border-radius: 999px;
		overflow: hidden;
		background: var(--tile);
	}
	.split .p,
	.dot.p {
		background: var(--local);
	}
	.split .i,
	.dot.i {
		background: var(--warning);
	}
	.dot {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		margin-inline-end: 8px;
	}
	.facts {
		margin: 0;
		display: grid;
		gap: 0;
	}
	.facts div {
		display: flex;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
		flex-wrap: wrap;
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
		display: inline-flex;
		align-items: center;
	}
	dd {
		margin: 0;
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.saved dd strong {
		color: var(--success);
	}
	.table-wrap {
		overflow: auto;
		max-height: 520px;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
		font-variant-numeric: tabular-nums;
	}
	th,
	td {
		padding: 8px 12px;
		text-align: end;
		white-space: nowrap;
		border-bottom: 1px solid var(--line);
	}
	th[scope='row'],
	thead th:first-child {
		text-align: start;
	}
	thead th {
		position: sticky;
		top: 0;
		background: var(--tile);
		font-size: var(--fs-12);
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.err {
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
	@media print {
		.table-wrap {
			max-height: none;
			overflow: visible;
		}
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		.cur select {
			min-height: 44px;
		}
		.prepay summary {
			min-height: 44px;
			line-height: 44px;
		}
	}
</style>
