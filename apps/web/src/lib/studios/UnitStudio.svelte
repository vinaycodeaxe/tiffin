<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		belowAbsoluteZero,
		CATEGORIES,
		category,
		convert,
		formatValue
	} from '@tiffin/tools/lib/units';
	import {
		convertScale,
		inOnes,
		rupeesInWords,
		SCALES_TABLE,
		withDecimals,
		wordsIndian,
		wordsInternational
	} from '@tiffin/tools/lib/numwords';
	import { formatNumber } from '@tiffin/tools/lib/money';
	import { cancelQueryWrite, readQuery, writeQuery } from '#lib/url-state.js';
	import CalcActions from './CalcActions.svelte';
	import CalcField from './CalcField.svelte';
	import Numerals from './maths/Numerals.svelte';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	const PAIRS: Record<string, [string, string]> = {
		length: ['m', 'ft'],
		mass: ['kg', 'lb'],
		temperature: ['c', 'f'],
		area: ['acre', 'ft2'],
		volume: ['l', 'gal'],
		speed: ['kmh', 'mph'],
		data: ['GB', 'GiB'],
		time: ['h', 'min'],
		energy: ['kWh', 'kcal'],
		pressure: ['bar', 'psi'],
		numbers: ['crore', 'million']
	};
	const TABS = [
		...CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
		{ id: 'numbers', label: 'Numbers (lakh/crore)' }
	];

	let cat = $state('length');
	let numerals = $state(false);
	let value = $state(1);
	let from = $state('m');
	let to = $state('ft');
	let ready = $state(false);

	const unitsOf = (c: string) =>
		c === 'numbers'
			? SCALES_TABLE.map((s) => ({ id: s.id, label: tr(s.label) }))
			: (category(c)?.units ?? []).map((u) => ({
					id: u.id,
					label: `${tr(u.label)} (${u.symbol})`
				}));

	onMount(() => {
		const q = readQuery();
		const c = q.get('c') ?? 'length';
		cat = Object.hasOwn(PAIRS, c) ? c : 'length';
		const ids = unitsOf(cat).map((u) => u.id);
		from = ids.includes(q.get('f') ?? '') ? q.get('f')! : PAIRS[cat]![0];
		to = ids.includes(q.get('t') ?? '') ? q.get('t')! : PAIRS[cat]![1];
		const v = Number(q.get('v'));
		value = q.has('v') && Number.isFinite(v) ? v : 1;
		ready = true;
	});

	$effect(() => {
		if (numerals) {
			cancelQueryWrite();
			return;
		}
		const state = { c: cat === 'length' ? '' : cat, v: value, f: from, t: to };
		if (ready) writeQuery(state);
	});

	function pick(c: string) {
		numerals = false;
		if (c === cat) return;
		cat = c;
		[from, to] = PAIRS[c]!;
	}

	function swap() {
		[from, to] = [to, from];
	}

	const units = $derived(unitsOf(cat));
	const unitLabel = (id: string) => units.find((u) => u.id === id)?.label ?? id;
	const symbol = (id: string) =>
		cat === 'numbers'
			? (SCALES_TABLE.find((s) => s.id === id)
					?.label.split(' ')[0]
					?.toLowerCase() ?? id)
			: (category(cat)?.units.find((u) => u.id === id)?.symbol ?? id);

	const result = $derived.by(() => {
		if (!Number.isFinite(value)) return null;
		if (cat === 'numbers') return convertScale(value, from, to);
		return convert(value, cat, from, to);
	});
	const invalidTemp = $derived(
		cat === 'temperature' && Number.isFinite(value) && belowAbsoluteZero(value, from)
	);

	const all = $derived.by(() => {
		if (!Number.isFinite(value)) return [];
		if (cat === 'numbers') {
			return SCALES_TABLE.map((s) => ({
				id: s.id,
				label: tr(s.label),
				text: formatValue(convertScale(value, from, s.id))
			}));
		}
		return (category(cat)?.units ?? []).map((u) => ({
			id: u.id,
			label: `${tr(u.label)} (${u.symbol})`,
			text: formatValue(convert(value, cat, from, u.id))
		}));
	});

	// Numbers mode: the whole amount in ones.
	const amount = $derived(cat === 'numbers' && Number.isFinite(value) ? inOnes(value, from) : null);
	const spell = (f: (n: number) => string, n: number) => {
		try {
			return withDecimals(Math.round(n * 1e4) / 1e4, f);
		} catch {
			return tr('Too large to spell out.');
		}
	};
	const rupees = (n: number) => {
		try {
			return rupeesInWords(n);
		} catch {
			return tr('Too large to spell out.');
		}
	};

	const sentence = $derived(
		result === null
			? ''
			: `${formatValue(value)} ${symbol(from)} = ${formatValue(result)} ${symbol(to)}`
	);

	function reset() {
		cat = 'length';
		value = 1;
		[from, to] = PAIRS.length!;
	}
</script>

<div class="calc">
	<nav class="tabs no-print" aria-label={tr('Kind of unit')}>
		{#each TABS as t (t.id)}
			<button type="button" aria-pressed={!numerals && cat === t.id} onclick={() => pick(t.id)}>
				{tr(t.label)}
			</button>
		{/each}
		<button type="button" aria-pressed={numerals} onclick={() => (numerals = true)}>
			{tr('Roman & ordinals')}
		</button>
	</nav>

	{#if numerals}
		<Numerals />
	{:else}
		<section class="card pane" aria-labelledby="unit-h">
			<h2 id="unit-h" class="h">{tr(TABS.find((t) => t.id === cat)?.label)}</h2>
			<div class="row3">
				<CalcField id="unit-value" label={tr('Value')} bind:value decimals={10} />
				<label class="field">
					<span class="label">{tr('From')}</span>
					<select class="input" bind:value={from}>
						{#each units as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
					</select>
				</label>
				<Button variant="ghost" icon="arrow-left-right" aria-label={tr('Swap units')} onclick={swap}
				></Button>
				<label class="field">
					<span class="label">{tr('To')}</span>
					<select class="input" bind:value={to}>
						{#each units as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
					</select>
				</label>
			</div>
			<div class="answer" aria-live="polite">
				{#if invalidTemp}
					<p class="err">{tr("That's below absolute zero (−273.15 °C).")}</p>
				{:else if result !== null}
					<p class="big mono" data-testid="unit-result">{formatValue(result)}</p>
					<p class="muted">{unitLabel(to)} · <span class="mono">{sentence}</span></p>
				{:else}
					<p class="muted">{tr('Type a number to convert.')}</p>
				{/if}
			</div>
			{#if result !== null && !invalidTemp}
				<div class="no-print"><CopyButton text={sentence} label={tr('Copy result')} /></div>
			{/if}
			<CalcActions onreset={reset} />
		</section>
	{/if}

	{#if !numerals && amount !== null}
		<section class="card pane" aria-labelledby="words-h">
			<h2 id="words-h" class="h">{tr('In figures and words')}</h2>
			<dl class="facts">
				<div>
					<dt>{tr('Indian system')}</dt>
					<dd class="mono" data-testid="num-indian">{formatNumber(amount, 'en-IN', 4)}</dd>
				</div>
				<div>
					<dt>{tr('International system')}</dt>
					<dd class="mono">{formatNumber(amount, 'en-US', 4)}</dd>
				</div>
				<div>
					<dt>{tr('In words (Indian)')}</dt>
					<dd data-testid="num-words">{spell(wordsIndian, amount)}</dd>
				</div>
				<div>
					<dt>{tr('In words (international)')}</dt>
					<dd>{spell(wordsInternational, amount)}</dd>
				</div>
				<div>
					<dt>{tr('On a cheque')}</dt>
					<dd>{rupees(amount)}</dd>
				</div>
			</dl>
		</section>
	{/if}

	{#if !numerals && all.length && !invalidTemp}
		<section class="card pane" aria-labelledby="all-h">
			<h2 id="all-h" class="h">
				{tr('{value} {value2} in every unit', { value: formatValue(value), value2: symbol(from) })}
			</h2>
			<ul class="all">
				{#each all as row (row.id)}
					<li class:on={row.id === to}>
						<span class="muted">{row.label}</span><span class="mono">{row.text}</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<style>
	.calc {
		display: grid;
		gap: var(--s-4);
	}
	.tabs {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.tabs button {
		min-height: 36px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		font-weight: 600;
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.tabs button[aria-pressed='true'] {
		background: var(--primary);
		color: var(--on-primary);
		border-color: transparent;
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
	.row3 {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: start;
	}
	.row3 > :global(.btn) {
		margin-top: 28px;
	}
	@media (max-width: 720px) {
		.row3 {
			grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		}
		.row3 > :global(.field:first-child) {
			grid-column: 1 / -1;
		}
	}
	/* Side by side, a phone has no room for a unit's name. */
	@media (width < 480px) {
		.row3 {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.row3 > :global(.btn) {
			grid-area: 2 / 2 / 4 / 3;
			align-self: center;
			margin: 0;
			rotate: 90deg;
		}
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
	.big {
		font-size: clamp(1.75rem, 5vw, 2.5rem);
		font-weight: 700;
		color: var(--accent);
		word-break: break-all;
	}
	.facts {
		margin: 0;
	}
	.facts div {
		display: grid;
		grid-template-columns: 12em minmax(0, 1fr);
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	@media (max-width: 560px) {
		.facts div {
			grid-template-columns: minmax(0, 1fr);
			gap: 2px;
		}
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.all {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
		gap: 0 var(--s-5);
	}
	.all li {
		display: flex;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
		font-size: var(--fs-14);
	}
	.all li.on .mono {
		color: var(--accent);
		font-weight: 700;
	}
	.all .mono {
		text-align: end;
		overflow-wrap: anywhere;
	}
	.err {
		color: var(--danger);
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		.tabs button {
			min-height: 44px;
		}
	}
</style>
