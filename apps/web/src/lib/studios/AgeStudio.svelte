<script lang="ts">
	import { onMount } from 'svelte';
	import {
		age,
		eligibility,
		formatLongDate,
		parseISODate,
		toISODate,
		today,
		weekday,
		WEEKDAYS,
		type YMD
	} from '@tiffin/tools/lib/dates';
	import { formatNumber } from '@tiffin/tools/lib/money';
	import { readQuery, writeQuery } from '#lib/url-state.js';
	import CalcActions from './CalcActions.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const now = today();
	const todayIso = toISODate(now);

	let dob = $state('');
	let on = $state(todayIso);
	let minAge = $state('');
	let maxAge = $state('');
	let ready = $state(false);

	onMount(() => {
		const q = readQuery();
		dob = parseISODate(q.get('dob') ?? '') ? q.get('dob')! : '';
		on = parseISODate(q.get('on') ?? '') ? q.get('on')! : todayIso;
		minAge = /^\d{1,3}$/.test(q.get('min') ?? '') ? q.get('min')! : '';
		maxAge = /^\d{1,3}$/.test(q.get('max') ?? '') ? q.get('max')! : '';
		ready = true;
	});

	$effect(() => {
		const state = { dob, on: on === todayIso ? '' : on, min: minAge, max: maxAge };
		if (ready) writeQuery(state);
	});

	const limit = (s: string) => (/^\s*\d{1,3}\s*$/.test(s) ? Number(s) : null);
	const birth = $derived(parseISODate(dob));
	const cutoff = $derived(parseISODate(on));
	const result = $derived(birth && cutoff ? age(birth, cutoff) : null);
	const check = $derived(
		birth && cutoff ? eligibility(birth, cutoff, limit(minAge), limit(maxAge)) : null
	);
	const badLimits = $derived(
		(minAge.trim() !== '' && limit(minAge) === null) ||
			(maxAge.trim() !== '' && limit(maxAge) === null) ||
			(limit(minAge) !== null && limit(maxAge) !== null && limit(minAge)! > limit(maxAge)!)
	);

	const n = (v: number) => formatNumber(v, 'en-IN', 0);
	const plural = (v: number, word: string) => `${n(v)} ${word}${v === 1 ? '' : 's'}`;
	const long = (d: YMD) => `${WEEKDAYS[weekday(d)]}, ${formatLongDate(d)}`;

	const presets = [
		{ label: 'Today', value: todayIso },
		{ label: `1 Jan ${now.y}`, value: `${now.y}-01-01` },
		{ label: `1 Aug ${now.y}`, value: `${now.y}-08-01` }
	];

	function reset() {
		dob = '';
		on = todayIso;
		minAge = '';
		maxAge = '';
	}
</script>

<div class="calc">
	<section class="card pane" aria-labelledby="age-in-h">
		<h2 id="age-in-h" class="h">Dates</h2>
		<label class="field">
			<span class="label">Date of birth</span>
			<input class="input" type="date" bind:value={dob} max="9999-12-31" />
		</label>
		<div class="field">
			<label class="label" for="age-on">Age on</label>
			<input id="age-on" class="input" type="date" bind:value={on} />
			<div class="presets no-print" role="group" aria-label="Quick dates">
				{#each presets as p (p.label)}
					<button
						type="button"
						class="preset"
						aria-pressed={on === p.value}
						onclick={() => (on = p.value)}
					>
						{p.label}
					</button>
				{/each}
			</div>
		</div>
		<fieldset class="limits">
			<legend class="label">Age limit (optional)</legend>
			<div class="two">
				<label class="field">
					<span class="sub">Minimum age</span>
					<input
						class="input mono"
						type="text"
						inputmode="numeric"
						bind:value={minAge}
						placeholder="e.g. 21"
						autocomplete="off"
					/>
				</label>
				<label class="field">
					<span class="sub">Maximum age</span>
					<input
						class="input mono"
						type="text"
						inputmode="numeric"
						bind:value={maxAge}
						placeholder="e.g. 32"
						autocomplete="off"
					/>
				</label>
			</div>
			{#if badLimits}
				<p class="err" role="alert">Use whole years, with the minimum below the maximum.</p>
			{:else}
				<p class="muted small">
					In completed years on the “age on” date — as written in exam and job notices.
				</p>
			{/if}
		</fieldset>
		<CalcActions onreset={reset} />
	</section>

	<section class="card pane result" aria-labelledby="age-out-h">
		<h2 id="age-out-h" class="h">Age</h2>
		<div aria-live="polite">
			{#if !birth}
				<p class="muted">Enter a date of birth to see the exact age.</p>
			{:else if !cutoff}
				<p class="muted">Pick the date to calculate the age on.</p>
			{:else if !result}
				<p class="err">The date of birth is after {formatLongDate(cutoff)}.</p>
			{:else}
				<p class="big" data-testid="age-result">
					<span><strong>{result.years}</strong> {result.years === 1 ? 'year' : 'years'}</span>
					<span><strong>{result.months}</strong> {result.months === 1 ? 'month' : 'months'}</span>
					<span><strong>{result.days}</strong> {result.days === 1 ? 'day' : 'days'}</span>
				</p>
				<p class="muted">on {long(cutoff)}</p>
			{/if}
		</div>
		{#if result && cutoff}
			<dl class="facts">
				<div>
					<dt>In months</dt>
					<dd>{plural(result.totalMonths, 'month')} and {plural(result.days, 'day')}</dd>
				</div>
				<div>
					<dt>In weeks</dt>
					<dd>{plural(result.totalWeeks, 'week')} and {plural(result.weekDays, 'day')}</dd>
				</div>
				<div>
					<dt>In days</dt>
					<dd>{plural(result.totalDays, 'day')}</dd>
				</div>
				<div>
					<dt>Born on a</dt>
					<dd>{WEEKDAYS[result.birthWeekday]}</dd>
				</div>
				<div>
					<dt>Next birthday</dt>
					<dd>
						{#if result.isBirthday}
							Today — happy birthday! 🎂
						{:else}
							{long(result.nextBirthday)} · in {plural(result.daysToBirthday, 'day')} (turning {result.turning})
						{/if}
					</dd>
				</div>
			</dl>
		{/if}

		{#if check && cutoff && !badLimits}
			<div class="verdict" class:ok={check.eligible}>
				<p>
					{#if check.eligible}
						<Chip tone="local" icon="circle-check">Within the age limit</Chip>
					{:else}
						<Chip tone="danger" icon="triangle-exclamation-point">Outside the age limit</Chip>
					{/if}
				</p>
				{#if check.tooYoung}
					<p>
						Reaches the minimum age in {plural(check.daysShort, 'day')}.
					</p>
				{:else if check.tooOld}
					<p>Above the maximum age on {formatLongDate(cutoff)}.</p>
				{/if}
				<p class="muted small">
					{#if check.bornOnOrAfter && check.bornOnOrBefore}
						Qualifying dates of birth: {formatLongDate(check.bornOnOrAfter)} to {formatLongDate(
							check.bornOnOrBefore
						)} (both included).
					{:else if check.bornOnOrBefore}
						Born on or before {formatLongDate(check.bornOnOrBefore)}.
					{:else if check.bornOnOrAfter}
						Born on or after {formatLongDate(check.bornOnOrAfter)}.
					{/if}
				</p>
			</div>
		{/if}
		<p class="muted small note">
			<Icon name="info" size={14} /> Born on 29 February? Your birthday counts as 28 February in other
			years.
		</p>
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
	.two {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--s-3);
	}
	.limits {
		border: 0;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.presets {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.preset {
		min-height: 32px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-12);
		font-weight: 600;
		cursor: pointer;
	}
	.preset[aria-pressed='true'] {
		color: var(--text);
		border-color: var(--line-strong);
		background: var(--surface);
	}
	.big {
		display: flex;
		flex-wrap: wrap;
		gap: 4px var(--s-4);
		font-size: clamp(1.25rem, 3.4vw, 1.75rem);
		line-height: 1.2;
	}
	.big strong {
		font-size: 1.5em;
		color: var(--accent);
	}
	.facts {
		margin: 0;
		display: grid;
		gap: var(--s-2);
	}
	.facts div {
		display: grid;
		grid-template-columns: 9.5em minmax(0, 1fr);
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	dt {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	dd {
		margin: 0;
		font-size: var(--fs-14);
	}
	.verdict {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		padding: var(--s-4);
		border-radius: var(--r-input);
		border: 1px solid color-mix(in srgb, var(--danger) 40%, var(--line));
		background: var(--danger-soft);
	}
	.verdict.ok {
		border-color: color-mix(in srgb, var(--local) 40%, var(--line));
		background: var(--local-soft);
	}
	.err {
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
	.note {
		display: flex;
		gap: 6px;
		align-items: flex-start;
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		.preset {
			min-height: 44px;
		}
	}
</style>
