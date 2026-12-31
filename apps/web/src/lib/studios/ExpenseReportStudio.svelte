<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { phrase, ToolError, messageDetail, type UiMessage, type TFile } from '@tiffin/core';

	import {
		expenseCsv,
		expenseReport,
		MAX_EXPENSES,
		type Expense
	} from '@tiffin/tools/lib/daily-money';
	import { today, toISODate } from '@tiffin/tools/lib/dates';
	import { CURRENCIES } from '@tiffin/tools/lib/invoice';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import { evaluate } from './data/desk';
	import { studioDownloads } from './downloads';
	import DataDesk from './DataDesk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const downloads = studioDownloads();
	const blank = (last?: Expense): Expense => ({
		date: last?.date ?? toISODate(today()),
		category: '',
		amount: '',
		currency: last?.currency ?? 'INR'
	});
	let items = $state([blank()]);
	let error = $state<UiMessage>('');
	let status = $state('');
	let saving = $state(false);
	let generation = 0;
	const report = $derived(evaluate(() => expenseReport(items)));
	const started = $derived(items.length > 1 || !!items[0]?.category || !!items[0]?.amount);

	onMount(() => {
		if (takeFiles().length)
			error = 'Enter expenses directly. This report does not read receipt files.';
		return () => {
			generation++;
		};
	});

	async function add() {
		items.push(blank(items.at(-1)));
		await tick();
		document.getElementById(`expense-category-${items.length}`)?.focus();
	}

	function cancel() {
		generation++;
		saving = false;
		status = 'PDF cancelled.';
	}

	function reset() {
		cancel();
		downloads.reset();
		items = [blank()];
		error = status = '';
	}

	async function save(format: 'csv' | 'pdf') {
		const current = report.result;
		if (!current) return;
		const id = ++generation;
		error = status = '';
		try {
			if (format === 'csv') {
				downloads.save(makeFile('expense-report.csv', 'text/csv', expenseCsv(current)));
				return;
			}
			saving = true;
			const { tablePdf } = await import('@tiffin/tools/lib/report-pdf');
			if (id !== generation) return;
			const bytes = await tablePdf(current, { assetUrl });
			if (id === generation)
				downloads.save(makeFile('expense-report.pdf', 'application/pdf', u8Part(bytes)));
		} catch (e) {
			if (id === generation)
				error =
					e instanceof ToolError
						? messageDetail(e)
						: phrase('Could not save the {format}. Try again or use the other format.', {
								format: format.toUpperCase()
							});
		} finally {
			if (id === generation) saving = false;
		}
	}
</script>

<DataDesk>
	<section class="card pane no-print" aria-labelledby="expense-editor">
		<h2 id="expense-editor">{tr('Expenses')}</h2>
		<p class="hint muted">
			{tr(
				'Enter amounts with a decimal point and no grouping marks. Use whole yen for JPY. No receipts or drafts are saved.'
			)}
		</p>
		{#each items as item, i (item)}
			<fieldset disabled={saving}>
				<legend>{tr('Expense {index}', { index: i + 1 })}</legend>
				<div class="fields">
					<label>
						{tr('Date')}
						<input class="input" type="date" autocomplete="off" bind:value={item.date} />
					</label>
					<label>
						{tr('Category')}
						<input
							id="expense-category-{i + 1}"
							class="input"
							autocomplete="off"
							spellcheck="false"
							placeholder={tr('e.g. Travel')}
							bind:value={item.category}
						/>
					</label>
					<label>
						{tr('Currency')}
						<select class="input" bind:value={item.currency}>
							{#each CURRENCIES as cur (cur.code)}<option value={cur.code}>
									{cur.code}
								</option>{/each}
						</select>
					</label>
					<label>
						{tr('Amount')}
						<input
							dir="ltr"
							class="input mono"
							autocomplete="off"
							inputmode="decimal"
							spellcheck="false"
							placeholder={item.currency === 'JPY' ? '0' : '0.00'}
							bind:value={item.amount}
						/>
					</label>
				</div>
				{#if items.length > 1}
					<Button
						size="sm"
						variant="ghost"
						icon="trash"
						aria-label="{tr('Remove')}: {tr('Expense {index}', { index: i + 1 })}"
						onclick={() => items.splice(i, 1)}
					>
						{tr('Remove')}
					</Button>
				{/if}
			</fieldset>
		{/each}
		{#if started && report.error}<p role="alert">{tr(report.error)}</p>{/if}
		<div class="actions">
			<Button
				icon="plus"
				disabled={saving || !report.result || items.length >= MAX_EXPENSES}
				onclick={add}
			>
				{tr('Add expense')}
			</Button>
			<Button variant="ghost" icon="rotate-ccw" onclick={reset}>{tr('Reset')}</Button>
		</div>
		<p class="hint muted">
			{tr('{count} of {MAX_EXPENSES} available lines', { count: items.length, MAX_EXPENSES })}
		</p>
	</section>
	<section class="card pane" aria-labelledby="expense-totals">
		<h2 id="expense-totals">{tr('Totals by currency')}</h2>
		{#if report.result}
			{@const result = report.result}
			<div role="status">
				{#each result.summary as [code, amount] (code)}
					<p class="answer">{code} {amount}</p>
				{/each}
			</div>
			<p class="muted hint">
				{tr(
					'Day and category totals are two views of the same expenses. No exchange rates are applied.'
				)}
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Report details')} tabindex="0">
				<table aria-label={tr('Expenses and subtotals')}>
					<thead>
						<tr>
							{#each result.columns as column, i (column)}
								<th scope="col" class:num={i === 4} class:wide={i === 1 || i === 2}>
									{tr(column)}
								</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each result.rows as row, i (i)}
							<tr class:total={row[0] === 'Total'}>
								<th scope="row">
									{tr(row[0])}
									<span class="compact muted">{[row[1], row[2]].filter(Boolean).join(' · ')}</span>
								</th>
								<td class="wide">{row[1]}</td><td class="wide">{row[2]}</td>
								<td>{row[3]}</td><td class="num">{row[4]}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<div class="actions no-print">
				<Button icon="download" variant="primary" disabled={saving} onclick={() => save('csv')}>
					{tr('Download CSV')}
				</Button>
				{#if saving}
					<Button onclick={cancel}>{tr('Cancel PDF')}</Button>
				{:else}
					<Button icon="download" onclick={() => save('pdf')}>{tr('Download PDF')}</Button>
				{/if}
			</div>
			<p class="muted hint">
				{tr(
					'The PDF may shorten long categories to fit. CSV keeps the full text and prefixes formula-like cells with an apostrophe.'
				)}
			</p>
		{:else}
			<p>
				{tr(
					'Complete every expense to see the report. Each currency has its own total, daily breakdown and category breakdown.'
				)}
			</p>
		{/if}
		{#if saving || status}<p role="status">{saving ? tr('Preparing PDF…') : tr(status)}</p>{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
	</section>
</DataDesk>

<style>
	fieldset {
		border: 0;
		border-top: 1px solid var(--line);
		padding: var(--s-3) 0 0;
		margin: 0;
		min-width: 0;
	}
	legend {
		font-weight: 650;
		padding-inline-end: var(--s-2);
	}
	.compact {
		display: none;
	}
	thead th,
	.wide {
		white-space: nowrap;
	}
	@media screen and (max-width: 600px) {
		.wide {
			display: none;
		}
		.compact {
			display: block;
			font-weight: 400;
		}
	}
</style>
