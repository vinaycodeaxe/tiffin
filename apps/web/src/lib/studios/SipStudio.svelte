<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { lumpsum, MAX_YEARS, presentValue, sip, type Growth } from '@tiffin/tools/lib/invest';
	import { compactIndian, formatMoney } from '@tiffin/tools/lib/money';
	import { queryChoice, queryNumber, readQuery, writeQuery } from '#lib/url-state.js';
	import CalcActions from './CalcActions.svelte';
	import CalcField from './CalcField.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';

	type Mode = 'sip' | 'step' | 'lump';
	const DEFAULTS = { monthly: 10_000, rate: 12, years: 10, step: 10, lump: 100_000, inflation: 6 };

	let mode = $state<Mode>('sip');
	let monthly = $state(DEFAULTS.monthly);
	let rate = $state(DEFAULTS.rate);
	let years = $state(DEFAULTS.years);
	let stepUp = $state(DEFAULTS.step);
	let lump = $state(DEFAULTS.lump);
	let adjust = $state(false);
	let inflation = $state(DEFAULTS.inflation);
	let ready = $state(false);

	onMount(() => {
		const q = readQuery();
		mode = queryChoice(q, 'mode', ['sip', 'step', 'lump'] as const, 'sip');
		monthly = queryNumber(q, 'p', DEFAULTS.monthly);
		rate = queryNumber(q, 'r', DEFAULTS.rate);
		years = queryNumber(q, 'y', DEFAULTS.years);
		stepUp = queryNumber(q, 's', DEFAULTS.step);
		lump = queryNumber(q, 'l', DEFAULTS.lump);
		adjust = q.has('inf');
		inflation = queryNumber(q, 'inf', DEFAULTS.inflation);
		ready = true;
	});

	$effect(() => {
		const state = {
			mode: mode === 'sip' ? '' : mode,
			p: mode === 'lump' ? '' : monthly,
			s: mode === 'step' ? stepUp : '',
			l: mode === 'lump' ? lump : '',
			r: rate,
			y: years,
			inf: adjust ? inflation : ''
		};
		if (ready) writeQuery(state);
	});

	const calc = $derived.by((): { g: Growth | null; error: string | null } => {
		const y = Math.round(years);
		try {
			if (mode === 'lump') {
				if (![lump, rate, years].every(Number.isFinite)) return { g: null, error: null };
				return { g: lumpsum(lump, rate, y), error: null };
			}
			if (![monthly, rate, years].every(Number.isFinite)) return { g: null, error: null };
			if (mode === 'step' && !Number.isFinite(stepUp)) return { g: null, error: null };
			return { g: sip(monthly, rate, y, mode === 'step' ? stepUp : 0), error: null };
		} catch (e) {
			return { g: null, error: (e as Error).message };
		}
	});
	const g = $derived(calc.g);
	const real = $derived(
		g && adjust && Number.isFinite(inflation)
			? presentValue(g.value, inflation, Math.round(years))
			: null
	);

	const money = (v: number) => formatMoney(v, 'INR', 0);
	const axis = (v: number) => {
		const a = Math.abs(v);
		if (a >= 1e7) return `₹${+(v / 1e7).toFixed(a >= 1e8 ? 0 : 1)} Cr`;
		if (a >= 1e5) return `₹${+(v / 1e5).toFixed(a >= 1e6 ? 0 : 1)} L`;
		if (a >= 1e3) return `₹${Math.round(v / 1e3)}k`;
		return `₹${Math.round(v)}`;
	};

	// Chart geometry (SVG user units; the SVG scales to its container).
	const W = 640;
	const H = 280;
	const PL = 64;
	const PR = 12;
	const PT = 12;
	const PB = 28;
	const chart = $derived.by(() => {
		if (!g) return null;
		const pts = g.yearly;
		const max = Math.max(...pts.map((p) => Math.max(p.value, p.invested)), 1);
		const nice = (() => {
			const mag = Math.pow(10, Math.floor(Math.log10(max)));
			return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= max) ?? max;
		})();
		const y = (v: number) => PT + (H - PT - PB) * (1 - v / nice);
		const band = (W - PL - PR) / pts.length;
		const bw = Math.max(2, band * 0.7);
		const every = Math.ceil(pts.length / 10);
		return {
			bars: pts.map((p, i) => {
				const lo = Math.min(p.invested, p.value);
				return {
					year: p.year,
					x: PL + i * band + (band - bw) / 2,
					w: bw,
					baseY: y(lo),
					baseH: y(0) - y(lo),
					topY: y(Math.max(p.invested, p.value)),
					topH: Math.abs(y(p.invested) - y(p.value)),
					loss: p.value < p.invested,
					label: i === pts.length - 1 || (i + 1) % every === 0
				};
			}),
			ticks: [0, 0.25, 0.5, 0.75, 1].map((f) => ({ v: nice * f, y: y(nice * f) })),
			bottom: y(0)
		};
	});

	function reset() {
		mode = 'sip';
		monthly = DEFAULTS.monthly;
		rate = DEFAULTS.rate;
		years = DEFAULTS.years;
		stepUp = DEFAULTS.step;
		lump = DEFAULTS.lump;
		adjust = false;
		inflation = DEFAULTS.inflation;
	}
</script>

<div class="calc">
	<section class="card pane" aria-labelledby="sip-in-h">
		<h2 id="sip-in-h" class="h">{tr('Investment')}</h2>
		<Segmented
			label={tr('Investment type')}
			bind:value={mode}
			options={[
				{ value: 'sip', label: 'SIP' },
				{ value: 'step', label: 'Step-up SIP' },
				{ value: 'lump', label: 'Lump sum' }
			]}
		/>
		{#if mode === 'lump'}
			<CalcField
				id="sip-lump"
				label={tr('One-time investment (₹)')}
				prefix="₹"
				bind:value={lump}
				min={0}
				slider
				sliderMin={1000}
				sliderMax={10_000_000}
				step={1000}
				lakh
			/>
		{:else}
			<CalcField
				id="sip-monthly"
				label={tr('Monthly investment (₹)')}
				prefix="₹"
				bind:value={monthly}
				min={0}
				slider
				sliderMin={500}
				sliderMax={200_000}
				step={500}
				lakh
			/>
		{/if}
		{#if mode === 'step'}
			<CalcField
				id="sip-step"
				label={tr('Increase every year (%)')}
				suffix="%"
				bind:value={stepUp}
				min={0}
				max={100}
				slider
				sliderMin={0}
				sliderMax={50}
				step={1}
				help={tr('For example, 10% raises ₹10,000 to ₹11,000 a month in year two.')}
			/>
		{/if}
		<CalcField
			id="sip-rate"
			label={tr('Expected return (% a year)')}
			suffix="%"
			bind:value={rate}
			min={-50}
			max={100}
			slider
			sliderMin={1}
			sliderMax={30}
			step={0.5}
		/>
		<CalcField
			id="sip-years"
			label={tr('Time period (years)')}
			suffix={tr('years')}
			bind:value={years}
			min={1}
			max={MAX_YEARS}
			slider
			sliderMin={1}
			sliderMax={40}
			step={1}
			decimals={0}
		/>
		<label class="check">
			<input type="checkbox" bind:checked={adjust} />
			{tr("Show the value in today's money")}
		</label>
		{#if adjust}
			<CalcField
				id="sip-inflation"
				label={tr('Inflation (% a year)')}
				suffix="%"
				bind:value={inflation}
				min={0}
				max={50}
			/>
		{/if}
		<CalcActions onreset={reset} />
	</section>

	<section class="card pane result" aria-labelledby="sip-out-h">
		<h2 id="sip-out-h" class="h">{tr('Estimated value')}</h2>
		<div aria-live="polite">
			{#if calc.error}
				<p class="err">{tr(calc.error)}</p>
			{:else if !g}
				<p class="muted">{tr('Enter an amount, a return and a period.')}</p>
			{:else}
				<p class="big mono" data-testid="sip-value">{money(g.value)}</p>
				<p class="muted">
					{tr('after {years} years · {value}', {
						years: Math.round(years),
						value: compactIndian(g.value, 2, tr)
					})}
				</p>
			{/if}
		</div>
		{#if g}
			<dl class="facts">
				<div>
					<dt><span class="dot inv" aria-hidden="true"></span>{tr('Invested')}</dt>
					<dd class="mono" data-testid="sip-invested">{money(g.invested)}</dd>
				</div>
				<div>
					<dt><span class="dot gain" aria-hidden="true"></span>{tr('Estimated returns')}</dt>
					<dd class="mono">{money(g.gains)}</dd>
				</div>
				<div>
					<dt>{tr('Total value')}</dt>
					<dd class="mono">{money(g.value)}</dd>
				</div>
				{#if real !== null}
					<div>
						<dt>{tr("In today's money ({inflation}% inflation)", { inflation })}</dt>
						<dd class="mono">{money(real)}</dd>
					</div>
				{/if}
			</dl>
		{/if}
	</section>

	{#if g && chart}
		<section class="card pane wide" aria-labelledby="sip-chart-h">
			<h2 id="sip-chart-h" class="h">{tr('Year by year')}</h2>
			<svg class="chart" viewBox="0 0 {W} {H}" role="img" aria-labelledby="sip-chart-t sip-chart-d">
				<title id="sip-chart-t">
					{tr('Growth of the investment over {count} years', { count: g.yearly.length })}
				</title>
				<desc id="sip-chart-d">
					{tr(
						'Bars show the amount invested and the estimated value at the end of each year, rising from {value} after year 1 to {value2} after year {count}. The table below lists every year.',
						{ value: money(g.yearly[0]!.value), value2: money(g.value), count: g.yearly.length }
					)}
				</desc>
				{#each chart.ticks as t (t.v)}
					<line class="grid" x1={PL} x2={W - PR} y1={t.y} y2={t.y} />
					<text class="tick" x={PL - 8} y={t.y} text-anchor="end" dominant-baseline="middle">
						{axis(t.v)}
					</text>
				{/each}
				{#each chart.bars as b (b.year)}
					<rect class="inv" x={b.x} y={b.baseY} width={b.w} height={Math.max(0, b.baseH)} />
					{#if b.topH > 0.5}
						<rect class={b.loss ? 'loss' : 'gain'} x={b.x} y={b.topY} width={b.w} height={b.topH} />
					{/if}
					{#if b.label}
						<text class="tick" x={b.x + b.w / 2} y={chart.bottom + 18} text-anchor="middle">
							{b.year}
						</text>
					{/if}
				{/each}
			</svg>
			<p class="legend muted small">
				<span><span class="dot inv" aria-hidden="true"></span>{tr('Invested')}</span>
				<span><span class="dot gain" aria-hidden="true"></span>{tr('Estimated returns')}</span>
				<span>{tr('Year →')}</span>
			</p>
			<details class="table" open>
				<summary>{tr('Table')}</summary>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="table-wrap" role="region" aria-label={tr('Year-by-year values')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">{tr('Year')}</th>
								<th scope="col">{tr('Invested')}</th>
								<th scope="col">{tr('Value')}</th>
								<th scope="col">{tr('Returns')}</th>
							</tr>
						</thead>
						<tbody>
							{#each g.yearly as p (p.year)}
								<tr>
									<th scope="row">{p.year}</th>
									<td>{money(p.invested)}</td>
									<td>{money(p.value)}</td>
									<td>{money(p.value - p.invested)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</details>
			<p class="muted small">
				{tr('{value} Returns are assumed constant; real returns vary and are not guaranteed.', {
					value:
						mode === 'lump'
							? tr('Compounded once a year.')
							: tr('Instalments are invested at the start of each month and compounded monthly.')
				})}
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
	.h {
		font-size: var(--fs-16);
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
		font-weight: 600;
	}
	.dot {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		margin-inline-end: 8px;
	}
	.dot.inv {
		background: var(--local);
	}
	.dot.gain {
		background: var(--accent);
	}
	.chart {
		width: 100%;
		height: auto;
		overflow: visible;
	}
	.chart .grid {
		stroke: var(--line);
		stroke-width: 1;
	}
	.chart .tick {
		fill: var(--muted);
		font-size: 11px;
		font-family: var(--font-mono);
	}
	.chart .inv {
		fill: var(--local);
	}
	.chart .gain {
		fill: var(--accent);
	}
	.chart .loss {
		fill: var(--danger);
		opacity: 0.5;
	}
	.legend {
		display: flex;
		gap: var(--s-4);
		flex-wrap: wrap;
	}
	.legend > span {
		display: inline-flex;
		align-items: center;
	}
	.table summary {
		cursor: pointer;
		font-weight: 600;
		min-height: 32px;
	}
	.table-wrap {
		overflow: auto;
		max-height: 420px;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		margin-top: var(--s-2);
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
		.table summary {
			min-height: 44px;
			line-height: 44px;
		}
	}
</style>
