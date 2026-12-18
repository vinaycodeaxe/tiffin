<script lang="ts">
	import { messageDetail } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		DEFAULT_GST_RATE,
		GST_2_DATE,
		gst,
		gstRatesFor,
		invoice,
		isOutdatedRate,
		type InvoiceLine,
		type Supply
	} from '@tiffin/tools/lib/gst';
	import { formatLongDate, parseISODate, toISODate, today } from '@tiffin/tools/lib/dates';
	import { csvField, csvNumber, formatMoney } from '@tiffin/tools/lib/money';
	import { download } from '#lib/files.js';
	import { assetUrl } from '#lib/paths.js';
	import { queryChoice, queryNumber, readQuery, writeQuery } from '#lib/url-state.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import CalcActions from './CalcActions.svelte';
	import CalcField from './CalcField.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const todayIso = toISODate(today());

	let amount = $state(1000);
	let rate = $state(DEFAULT_GST_RATE);
	let date = $state(todayIso);
	let mode = $state<'add' | 'remove'>('add');
	let supply = $state<Supply>('intra');
	let items = $state<InvoiceLine[]>([]);
	let roundOff = $state(false);
	let ready = $state(false);

	onMount(() => {
		const q = readQuery();
		amount = queryNumber(q, 'a', 1000);
		rate = Math.max(0, Math.min(100, queryNumber(q, 'r', DEFAULT_GST_RATE)));
		date = parseISODate(q.get('d') ?? '') ? q.get('d')! : todayIso;
		mode = queryChoice(q, 'm', ['add', 'remove'] as const, 'add');
		supply = queryChoice(q, 's', ['intra', 'inter'] as const, 'intra');
		roundOff = q.get('ro') === '1';
		try {
			const raw = JSON.parse(q.get('i') ?? '[]') as unknown;
			if (Array.isArray(raw))
				items = raw
					.filter(
						(x): x is [string, number, number, number, number] => Array.isArray(x) && x.length === 5
					)
					.slice(0, 200)
					.map(([description, qty, price, r, inc]) => ({
						description: String(description).slice(0, 200),
						qty: Number(qty),
						price: Number(price),
						rate: Number(r),
						inclusive: inc === 1
					}));
		} catch {
			items = [];
		}
		ready = true;
	});

	$effect(() => {
		const state = {
			a: amount,
			r: rate,
			d: date === todayIso ? '' : date,
			m: mode === 'add' ? '' : mode,
			s: supply === 'intra' ? '' : supply,
			ro: roundOff,
			i: items.length
				? JSON.stringify(
						items.map((l) => [l.description, l.qty, l.price, l.rate, l.inclusive ? 1 : 0])
					)
				: ''
		};
		if (ready) writeQuery(state);
	});

	/** Slabs in force on the invoice date (12%/28% before 22 Sep 2025, 40% after). */
	const RATES = $derived(gstRatesFor(parseISODate(date) ? date : todayIso));
	const outdated = $derived(
		Number.isFinite(rate) && isOutdatedRate(rate, parseISODate(date) ? date : todayIso)
	);

	const quick = $derived.by(() => {
		if (!Number.isFinite(amount) || !Number.isFinite(rate) || rate < 0) return null;
		try {
			return gst(amount, rate, mode, supply);
		} catch {
			return null;
		}
	});
	const inv = $derived(items.length ? invoice(items, supply, roundOff) : null);

	const money = (v: number) => formatMoney(v, 'INR', 2, true);
	const pct = (r: number) => `${r}%`;
	const half = (r: number) => `${r / 2}%`;

	function lineTotal(l: InvoiceLine): string {
		if (![l.qty, l.price, l.rate].every(Number.isFinite) || l.rate < 0) return '—';
		return money(gst(l.qty * l.price, l.rate, l.inclusive ? 'remove' : 'add', supply).total);
	}

	function addItem() {
		items = [
			...items,
			{
				description: '',
				qty: 1,
				price: Number.isFinite(amount) ? amount : 0,
				rate,
				inclusive: mode === 'remove'
			}
		];
	}

	function reset() {
		amount = 1000;
		rate = DEFAULT_GST_RATE;
		date = todayIso;
		mode = 'add';
		supply = 'intra';
		items = [];
		roundOff = false;
	}

	const summaryText = $derived(
		quick
			? [
					`${mode === 'add' ? 'Amount before GST' : 'Taxable value'}: ${money(quick.base)}`,
					supply === 'intra'
						? `CGST ${half(rate)}: ${money(quick.cgst)}, SGST ${half(rate)}: ${money(quick.sgst)}`
						: `IGST ${pct(rate)}: ${money(quick.igst)}`,
					`GST ${pct(rate)}: ${money(quick.tax)}`,
					`Total: ${money(quick.total)}`
				].join('\n')
			: ''
	);

	function csv(): string {
		if (!inv) return '';
		const head = [
			'Item',
			'Qty',
			'Unit price',
			'Price includes GST',
			'GST rate %',
			'Taxable value',
			supply === 'intra' ? 'CGST' : 'IGST',
			...(supply === 'intra' ? ['SGST'] : []),
			'Total'
		];
		const lines = inv.lines.map((l) =>
			[
				l.line.description,
				String(l.line.qty),
				csvNumber(l.line.price),
				l.line.inclusive ? 'yes' : 'no',
				String(l.line.rate),
				csvNumber(l.base),
				csvNumber(supply === 'intra' ? l.cgst : l.igst),
				...(supply === 'intra' ? [csvNumber(l.sgst)] : []),
				csvNumber(l.total)
			]
				.map(csvField)
				.join(',')
		);
		const total = [
			'Total',
			'',
			'',
			'',
			'',
			csvNumber(inv.totals.base),
			csvNumber(supply === 'intra' ? inv.totals.cgst : inv.totals.igst),
			...(supply === 'intra' ? [csvNumber(inv.totals.sgst)] : []),
			csvNumber(inv.totals.total)
		]
			.map(csvField)
			.join(',');
		return [head.map(csvField).join(','), ...lines, total].join('\n') + '\n';
	}

	function saveCsv() {
		download({
			name: 'gst-summary.csv',
			type: 'text/csv',
			blob: new Blob([csv()], { type: 'text/csv' })
		});
	}

	let pdfBusy = $state(false);
	async function savePdf() {
		if (!inv) return;
		pdfBusy = true;
		try {
			const { tablePdf } = await import('@tiffin/tools/lib/report-pdf');
			const bytes = await tablePdf(
				{
					title: 'GST summary',
					subtitle:
						supply === 'intra'
							? 'Supply within the state (CGST + SGST)'
							: 'Inter-state supply (IGST)',
					summary: [
						['Taxable value', money(inv.totals.base)],
						...(supply === 'intra'
							? ([
									['CGST', money(inv.totals.cgst)],
									['SGST / UTGST', money(inv.totals.sgst)]
								] as [string, string][])
							: ([['IGST', money(inv.totals.igst)]] as [string, string][])),
						['Total GST', money(inv.totals.tax)],
						...(roundOff ? ([['Round off', money(inv.roundOff)]] as [string, string][]) : []),
						['Amount payable', money(inv.payable)]
					],
					columns: ['Item', 'Qty', 'Rate', 'GST', 'Taxable value', 'Tax', 'Total'],
					widths: [2.6, 0.6, 1.1, 0.7, 1.3, 1.1, 1.3],
					rows: inv.lines.map((l) => [
						l.line.description || '—',
						String(l.line.qty),
						money(l.line.price) + (l.line.inclusive ? ' incl.' : ''),
						pct(l.line.rate),
						money(l.base),
						money(l.tax),
						money(l.total)
					])
				},
				{ assetUrl }
			);
			download({
				name: 'gst-summary.pdf',
				type: 'application/pdf',
				blob: new Blob([bytes as BlobPart], { type: 'application/pdf' })
			});
		} catch (e) {
			toasts.show({ kind: 'error', title: "Couldn't make the PDF", body: messageDetail(e) });
		} finally {
			pdfBusy = false;
		}
	}
</script>

<div class="calc">
	<section class="card pane" aria-labelledby="gst-in-h">
		<h2 id="gst-in-h" class="h">{tr('Amount')}</h2>
		<CalcField
			id="gst-amount"
			label={tr('Amount (₹)')}
			bind:value={amount}
			prefix="₹"
			min={0}
			lakh
		/>
		<div class="field">
			<span class="label" id="gst-rate-l">{tr('GST rate')}</span>
			<div class="rates" role="group" aria-labelledby="gst-rate-l">
				{#each RATES as r (r.rate)}
					<button
						type="button"
						class="rate"
						aria-pressed={rate === r.rate}
						title={tr(r.note)}
						onclick={() => (rate = r.rate)}
					>
						{tr(r.label)}
					</button>
				{/each}
			</div>
			<CalcField
				id="gst-rate"
				label={tr('Custom rate (%)')}
				bind:value={rate}
				suffix="%"
				min={0}
				max={100}
				decimals={3}
			/>
			{#if outdated}
				<p class="warn" role="status">
					<Icon name="triangle-exclamation-point" size={14} />
					{tr(
						"{rate}% isn't a GST slab on {parseISODate} — the 12% and 28% slabs were merged on {parseISODate2}.",
						{
							rate,
							parseISODate: formatLongDate(parseISODate(date) ?? today(), tr),
							parseISODate2: formatLongDate(parseISODate(GST_2_DATE)!, tr)
						}
					)}
				</p>
			{/if}
		</div>
		<label class="field">
			<span class="label">{tr('Invoice date')}</span>
			<input class="input" type="date" bind:value={date} />
		</label>
		<Segmented
			label={tr('The amount')}
			bind:value={mode}
			options={[
				{ value: 'add', label: 'Excludes GST (add)' },
				{ value: 'remove', label: 'Includes GST (remove)' }
			]}
		/>
		<Segmented
			label={tr('Supply')}
			size="sm"
			bind:value={supply}
			options={[
				{ value: 'intra', label: 'Within state (CGST + SGST)' },
				{ value: 'inter', label: 'Other state (IGST)' }
			]}
		/>
		<CalcActions onreset={reset} />
	</section>

	<section class="card pane result" aria-labelledby="gst-out-h">
		<h2 id="gst-out-h" class="h">
			{mode === 'add' ? tr('Price with GST') : tr('GST inside the price')}
		</h2>
		<div aria-live="polite">
			{#if !quick}
				<p class="muted">{tr('Enter an amount and a rate.')}</p>
			{:else}
				<p class="big mono" data-testid="gst-total">
					{mode === 'add' ? money(quick.total) : money(quick.base)}
				</p>
				<p class="muted">
					{tr('{value} GST at {value2}', {
						value: mode === 'add' ? tr('total including') : tr('taxable value, excluding'),
						value2: pct(rate)
					})}
				</p>
			{/if}
		</div>
		{#if quick}
			<dl class="facts">
				<div>
					<dt>{mode === 'add' ? tr('Amount before GST') : tr('Taxable value')}</dt>
					<dd class="mono">{money(quick.base)}</dd>
				</div>
				{#if supply === 'intra'}
					<div>
						<dt>{tr('CGST ({value})', { value: half(rate) })}</dt>
						<dd class="mono" data-testid="gst-cgst">{money(quick.cgst)}</dd>
					</div>
					<div>
						<dt>{tr('SGST / UTGST ({value})', { value: half(rate) })}</dt>
						<dd class="mono">{money(quick.sgst)}</dd>
					</div>
				{:else}
					<div>
						<dt>{tr('IGST ({value})', { value: pct(rate) })}</dt>
						<dd class="mono" data-testid="gst-igst">{money(quick.igst)}</dd>
					</div>
				{/if}
				<div>
					<dt>{tr('Total GST')}</dt>
					<dd class="mono" data-testid="gst-tax">{money(quick.tax)}</dd>
				</div>
				<div class="total">
					<dt>{tr('Total')}</dt>
					<dd class="mono">{money(quick.total)}</dd>
				</div>
			</dl>
			<div class="no-print"><CopyButton text={summaryText} label={tr('Copy breakdown')} /></div>
		{/if}
		<p class="muted small">
			<Icon name="info" size={14} />
			{tr(
				'Since 22 September 2025 the main GST slabs are 5%, 18% and 40% (12% and 28% were merged); 3% and 0.25% still apply to gold, silver and diamonds.'
			)}
		</p>
	</section>

	<section class="card pane wide" aria-labelledby="gst-items-h">
		<div class="row">
			<h2 id="gst-items-h" class="h">{tr('Several items')}</h2>
			<div class="actions no-print">
				<Button size="sm" icon="plus" onclick={addItem}>{tr('Add an item')}</Button>
				{#if inv}
					<Button size="sm" icon="download" onclick={saveCsv}>CSV</Button>
					<Button size="sm" icon="file-down" onclick={savePdf} busy={pdfBusy}>PDF</Button>
				{/if}
			</div>
		</div>
		{#if !items.length}
			<p class="muted">
				{tr(
					'Add items with different rates for an invoice-style tax summary — the same supply type ({value}) applies to every item.',
					{ value: supply === 'intra' ? 'CGST + SGST' : 'IGST' }
				)}
			</p>
		{:else}
			<ul class="items">
				{#each items as item, i (i)}
					<li class="item">
						<label class="field desc">
							<span class="sub">{tr('Item')}</span>
							<input class="input" bind:value={item.description} placeholder={tr('Description')} />
						</label>
						<label class="field">
							<span class="sub">{tr('Qty')}</span>
							<input class="input mono" type="number" min="0" step="any" bind:value={item.qty} />
						</label>
						<label class="field">
							<span class="sub">{tr('Unit price (₹)')}</span>
							<input class="input mono" type="number" min="0" step="any" bind:value={item.price} />
						</label>
						<div class="field">
							<label class="sub" for="gst-item-rate-{i}">GST</label>
							<select id="gst-item-rate-{i}" class="input" bind:value={item.rate}>
								{#each RATES as r (r.rate)}<option value={r.rate}>{tr(r.label)}</option>{/each}
								{#if !RATES.some((r) => r.rate === item.rate)}<option value={item.rate}>
										{item.rate}%
									</option>{/if}
							</select>
						</div>
						<label class="check">
							<input type="checkbox" bind:checked={item.inclusive} />
							{tr('Price includes GST')}
						</label>
						<p class="line-total mono">{lineTotal(item)}</p>
						<Button
							variant="ghost"
							size="sm"
							icon="trash"
							aria-label={tr('Remove item {index}', { index: i + 1 })}
							onclick={() => (items = items.filter((_, j) => j !== i))}
						></Button>
					</li>
				{/each}
			</ul>
			{#if inv}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="table-wrap" role="region" aria-label={tr('GST summary by rate')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">{tr('GST rate')}</th>
								<th scope="col">{tr('Taxable value')}</th>
								{#if supply === 'intra'}
									<th scope="col">CGST</th>
									<th scope="col">SGST</th>
								{:else}
									<th scope="col">IGST</th>
								{/if}
								<th scope="col">{tr('Total GST')}</th>
								<th scope="col">{tr('Total')}</th>
							</tr>
						</thead>
						<tbody>
							{#each inv.byRate as r (r.rate)}
								<tr>
									<th scope="row">{pct(r.rate)}</th>
									<td>{money(r.base)}</td>
									{#if supply === 'intra'}
										<td>{money(r.cgst)}</td>
										<td>{money(r.sgst)}</td>
									{:else}
										<td>{money(r.igst)}</td>
									{/if}
									<td>{money(r.tax)}</td>
									<td>{money(r.total)}</td>
								</tr>
							{/each}
						</tbody>
						<tfoot>
							<tr>
								<th scope="row">{tr('Total')}</th>
								<td>{money(inv.totals.base)}</td>
								{#if supply === 'intra'}
									<td>{money(inv.totals.cgst)}</td>
									<td>{money(inv.totals.sgst)}</td>
								{:else}
									<td>{money(inv.totals.igst)}</td>
								{/if}
								<td>{money(inv.totals.tax)}</td>
								<td data-testid="gst-invoice-total">{money(inv.totals.total)}</td>
							</tr>
						</tfoot>
					</table>
				</div>
				<div class="row">
					<label class="check">
						<input type="checkbox" bind:checked={roundOff} />
						{tr('Round the total to the nearest rupee')}
					</label>
					<p class="payable">
						{#if roundOff}<span class="muted small">
								{tr('Round off {value} ·', { value: money(inv.roundOff) })}
							</span>{/if}
						{tr('Payable')} <strong class="mono">{money(inv.payable)}</strong>
					</p>
				</div>
			{/if}
		{/if}
	</section>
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
	.sub {
		font-size: var(--fs-12);
		color: var(--muted);
		font-weight: 600;
	}
	.rates {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.rate {
		min-height: 36px;
		min-width: 52px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font-weight: 600;
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.rate[aria-pressed='true'] {
		background: var(--primary);
		color: var(--on-primary);
		border-color: transparent;
	}
	.warn {
		display: flex;
		gap: 6px;
		align-items: flex-start;
		color: var(--warning);
		font-size: var(--fs-12);
	}
	.big {
		font-size: clamp(2rem, 6vw, 2.75rem);
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--accent);
	}
	.facts {
		margin: 0;
	}
	.facts div {
		display: flex;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	.facts .total {
		font-weight: 700;
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.total dt {
		color: var(--text);
	}
	dd {
		margin: 0;
		font-weight: 600;
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.item {
		display: grid;
		grid-template-columns:
			minmax(0, 2fr) minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 0.9fr)
			auto auto auto;
		gap: var(--s-2) var(--s-3);
		align-items: end;
		padding-bottom: var(--s-3);
		border-bottom: 1px solid var(--line);
	}
	@media (max-width: 760px) {
		.item {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
		.desc {
			grid-column: 1 / -1;
		}
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
		accent-color: var(--primary);
	}
	.line-total {
		min-height: 44px;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		font-weight: 600;
	}
	.table-wrap {
		overflow-x: auto;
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
		background: var(--tile);
		font-size: var(--fs-12);
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	tfoot th,
	tfoot td {
		font-weight: 700;
		border-bottom: 0;
	}
	.payable strong {
		font-size: var(--fs-20);
	}
	.small {
		font-size: var(--fs-12);
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		.rate {
			min-height: 44px;
		}
	}
</style>
