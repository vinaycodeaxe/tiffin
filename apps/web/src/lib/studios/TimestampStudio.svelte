<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		addDuration,
		dayOfYear,
		difference,
		excelSerial,
		isoWeek,
		isValidZone,
		localZone,
		nsToEpoch,
		nsToMs,
		parseInstant,
		relative,
		timeZones,
		toHuman,
		toIso,
		toRfc2822,
		wallTime,
		type DurationUnit,
		type EpochUnit
	} from '@tiffin/tools/lib/datetime';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Calendar from './maths/Calendar.svelte';

	type Tab = 'convert' | 'diff' | 'add' | 'calendar';
	let tab = $state<Tab>('convert');
	const here = localZone();
	const zones = timeZones();
	let now = $state(Date.now());

	onMount(() => {
		const h = location.hash.slice(1);
		if (h === 'diff' || h === 'add') tab = h;
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	// ── Convert ──
	let input = $state('');
	let unit = $state<EpochUnit | 'auto'>('auto');
	let zoneIn = $state(here);
	const zoneOk = $derived(isValidZone(zoneIn));
	const parsed = $derived(
		parseInstant(
			input,
			{
				unit,
				zone: zoneOk ? zoneIn : 'UTC',
				now: input.trim() ? undefined : now
			},
			tr
		)
	);
	const ms = $derived(parsed ? nsToMs(parsed.ns) : 0);
	const wall = $derived(parsed ? wallTime(ms, 'UTC') : null);
	const outputs = $derived.by(() => {
		if (!parsed || !wall) return [];
		const [wy, wk, wd] = isoWeek(wall.year, wall.month, wall.day);
		return [
			{ label: 'Unix seconds', value: nsToEpoch(parsed.ns, 's') },
			{ label: 'Unix milliseconds', value: nsToEpoch(parsed.ns, 'ms') },
			{ label: 'Unix microseconds', value: nsToEpoch(parsed.ns, 'us') },
			{ label: 'Unix nanoseconds', value: nsToEpoch(parsed.ns, 'ns') },
			{ label: 'ISO 8601 (UTC)', value: toIso(parsed.ns, 'UTC') },
			...(zoneOk && zoneIn !== 'UTC'
				? [{ label: tr('ISO 8601 ({zoneIn})', { zoneIn }), value: toIso(parsed.ns, zoneIn) }]
				: []),
			{ label: 'RFC 2822', value: toRfc2822(ms, zoneOk ? zoneIn : 'UTC') },
			{ label: 'HTTP date', value: new Date(ms).toUTCString() },
			{ label: 'ISO week (UTC)', value: `${wy}-W${String(wk).padStart(2, '0')}-${wd}` },
			{ label: 'Day of year (UTC)', value: String(dayOfYear(wall.year, wall.month, wall.day)) },
			{
				label: 'Excel / Sheets serial (UTC)',
				value: excelSerial(ms)
					.toFixed(6)
					.replace(/\.?0+$/, '')
			},
			{ label: 'Relative', value: relative(ms, now, language.intl) }
		];
	});

	let shown = $state<string[]>(
		[here, 'UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London', 'Asia/Tokyo'].filter(
			(z, i, a) => a.indexOf(z) === i
		)
	);
	let newZone = $state('');
	function addZone() {
		const z = newZone.trim();
		if (isValidZone(z) && !shown.includes(z)) shown = [...shown, z];
		newZone = '';
	}

	// ── Difference ──
	let fromText = $state('');
	let toText = $state('');
	const fromP = $derived(parseInstant(fromText, { zone: zoneOk ? zoneIn : 'UTC', now }));
	const toP = $derived(parseInstant(toText, { zone: zoneOk ? zoneIn : 'UTC', now }));
	const diff = $derived(
		fromP && toP ? difference(nsToMs(fromP.ns), nsToMs(toP.ns), zoneOk ? zoneIn : 'UTC') : null
	);
	const fmt = (n: number, d = 2) => n.toLocaleString(language.intl, { maximumFractionDigits: d });

	// ── Add / subtract ──
	let baseText = $state('');
	let amount = $state(30);
	let addUnit = $state<DurationUnit>('days');
	let sign = $state<'add' | 'sub'>('add');
	const baseP = $derived(parseInstant(baseText, { zone: zoneOk ? zoneIn : 'UTC', now }));
	const added = $derived(
		baseP && Number.isFinite(amount)
			? addDuration(
					nsToMs(baseP.ns),
					(sign === 'add' ? 1 : -1) * amount,
					addUnit,
					zoneOk ? zoneIn : 'UTC'
				)
			: null
	);
</script>

<datalist id="tz-list">
	{#each zones as z (z)}<option value={z}></option>{/each}
</datalist>

<div class="studio">
	<div class="top">
		<Segmented
			label={tr('Mode')}
			bind:value={tab}
			options={[
				{ value: 'convert', label: 'Convert' },
				{ value: 'diff', label: 'Difference' },
				{ value: 'add', label: 'Add / subtract' },
				{ value: 'calendar', label: 'Weeks & working days' }
			]}
		/>
		{#if tab !== 'calendar'}
			<label class="zone">
				<span class="label">{tr('Time zone for dates without an offset')}</span>
				<input
					dir="ltr"
					class="input mono"
					list="tz-list"
					bind:value={zoneIn}
					aria-invalid={!zoneOk}
					spellcheck="false"
				/>
			</label>
		{/if}
	</div>
	{#if tab !== 'calendar' && !zoneOk}<p class="err" role="alert">
			{tr('Unknown time zone “{zoneIn}” — using UTC.', { zoneIn })}
		</p>{/if}

	{#if tab === 'calendar'}
		<Calendar />
	{:else if tab === 'convert'}
		<section class="card pane" aria-label={tr('Convert a timestamp')}>
			<div class="row">
				<label class="field grow">
					<span class="label">{tr('Timestamp or date')}</span>
					<input
						dir="ltr"
						id="ts-input"
						class="input mono"
						bind:value={input}
						placeholder={tr('{now} · 2025-03-14 09:30 · 2025-03-14T04:00:00Z', {
							now: Math.floor(now / 1000)
						})}
						spellcheck="false"
						autocomplete="off"
					/>
				</label>
				<label class="field">
					<span class="label">{tr('Unit')}</span>
					<select class="input" bind:value={unit}>
						<option value="auto">{tr('Auto-detect')}</option>
						<option value="s">{tr('Seconds')}</option>
						<option value="ms">{tr('Milliseconds')}</option>
						<option value="us">{tr('Microseconds')}</option>
						<option value="ns">{tr('Nanoseconds')}</option>
					</select>
				</label>
				<Button icon="clock" onclick={() => (input = String(Math.floor(Date.now() / 1000)))}>
					{tr('Now')}
				</Button>
			</div>
			{#if parsed}
				<p class="muted small" aria-live="polite">
					{tr('Read as')} <strong>{tr(parsed.as)}</strong>{parsed.gap
						? ' ' + tr('— that time is skipped by a clock change, shown just after it')
						: ''}.
					{#if !input.trim()}{tr('Showing the current time.')}{/if}
				</p>
				<dl class="kv">
					{#each outputs as o (o.label)}
						<div>
							<dt>{tr(o.label)}</dt>
							<dd>
								<code dir="auto">{o.value}</code>
								<CopyButton
									text={o.value}
									variant="ghost"
									ariaLabel={tr('Copy {label}', { label: tr(o.label) })}
								/>
							</dd>
						</div>
					{/each}
				</dl>
			{:else}
				<p class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					{tr(
						"Couldn't read that as a time. Try seconds, milliseconds or a date like 2025-03-14 09:30."
					)}
				</p>
			{/if}
		</section>

		{#if parsed}
			<section class="card pane" aria-labelledby="zones-h">
				<h2 id="zones-h" class="h">{tr('Around the world')}</h2>
				<ul class="zones">
					{#each shown as z (z)}
						<li>
							<span class="zname">{z}{z === here ? ' ' + tr('(you)') : ''}</span>
							<span class="ztime">{toHuman(ms, z, language.intl)}</span>
							<code class="muted">{toIso(parsed.ns, z)}</code>
							<Button
								size="sm"
								variant="ghost"
								icon="x"
								aria-label={tr('Remove {z}', { z })}
								onclick={() => (shown = shown.filter((x) => x !== z))}
							></Button>
						</li>
					{/each}
				</ul>
				<div class="row">
					<label class="field grow">
						<span class="label">{tr('Add a time zone')}</span>
						<input
							dir="ltr"
							class="input mono"
							list="tz-list"
							bind:value={newZone}
							placeholder={tr('e.g. Europe/Berlin')}
							spellcheck="false"
							onkeydown={(e) => e.key === 'Enter' && addZone()}
						/>
					</label>
					<Button icon="plus" onclick={addZone} disabled={!isValidZone(newZone.trim())}>
						{tr('Add')}
					</Button>
				</div>
			</section>
		{/if}
	{:else if tab === 'diff'}
		<section class="card pane" aria-label={tr('Difference between two dates')}>
			<div class="two">
				<label class="field">
					<span class="label">{tr('Start date')}</span>
					<input
						dir="ltr"
						id="diff-from"
						class="input mono"
						bind:value={fromText}
						placeholder={tr('2025-01-01 or a timestamp')}
						spellcheck="false"
					/>
				</label>
				<label class="field">
					<span class="label">{tr('End date')}</span>
					<input
						dir="ltr"
						id="diff-to"
						class="input mono"
						bind:value={toText}
						placeholder={tr('now')}
						spellcheck="false"
					/>
				</label>
			</div>
			<p class="muted small">
				{tr(
					'Weekdays include the earlier date and exclude the later date. Use Weeks & working days to deduct holidays.'
				)}
			</p>
			{#if diff}
				<p class="big" aria-live="polite">
					{tr(
						'{value}{years} years, {months} months, {days} days, {hours} h {minutes} min {seconds} s',
						{
							value: diff.sign < 0 ? '−' : '',
							years: diff.years,
							months: diff.months,
							days: diff.days,
							hours: diff.hours,
							minutes: diff.minutes,
							seconds: diff.seconds
						}
					)}
				</p>
				<dl class="kv">
					<div>
						<dt>{tr('Total days')}</dt>
						<dd><code>{fmt(diff.totalDays)}</code></dd>
					</div>
					<div>
						<dt>{tr('Weeks')}</dt>
						<dd><code>{fmt(diff.totalDays / 7)}</code></dd>
					</div>
					<div>
						<dt>{tr('Weekdays (Mon–Fri)')}</dt>
						<dd><code>{diff.weekdays}</code></dd>
					</div>
					<div>
						<dt>{tr('Total hours')}</dt>
						<dd><code>{fmt(diff.totalHours)}</code></dd>
					</div>
					<div>
						<dt>{tr('Total minutes')}</dt>
						<dd><code>{fmt(diff.totalMinutes, 0)}</code></dd>
					</div>
					<div>
						<dt>{tr('Total seconds')}</dt>
						<dd><code>{fmt(diff.totalSeconds, 3)}</code></dd>
					</div>
				</dl>
			{:else}
				<p class="muted">{tr('Enter two dates or timestamps (empty means now).')}</p>
			{/if}
		</section>
	{:else}
		<section class="card pane" aria-label={tr('Add or subtract time')}>
			<label class="field">
				<span class="label">{tr('Start date')}</span>
				<input
					dir="ltr"
					id="add-base"
					class="input mono"
					bind:value={baseText}
					placeholder={tr('now')}
					spellcheck="false"
				/>
			</label>
			<div class="row">
				<Segmented
					label={tr('Operation')}
					size="sm"
					bind:value={sign}
					options={[
						{ value: 'add', label: 'Add' },
						{ value: 'sub', label: 'Subtract' }
					]}
				/>
				<label class="field">
					<span class="label">{tr('How many')}</span>
					<input id="add-amount" class="input mono" type="number" bind:value={amount} />
				</label>
				<label class="field">
					<span class="label">{tr('Unit')}</span>
					<select class="input" bind:value={addUnit}>
						{#each [uiLabel('seconds'), uiLabel('minutes'), uiLabel('hours'), 'days', uiLabel('weeks'), 'months', 'years'] as u (u)}
							<option value={u}>{tr(u)}</option>
						{/each}
					</select>
				</label>
			</div>
			{#if added !== null}
				<dl class="kv" aria-live="polite">
					<div>
						<dt>{tr('Result ({value})', { value: zoneOk ? zoneIn : 'UTC' })}</dt>
						<dd>{toHuman(added, zoneOk ? zoneIn : 'UTC', language.intl)}</dd>
					</div>
					<div>
						<dt>ISO 8601</dt>
						<dd>
							<code>{toIso(BigInt(added) * 1_000_000n, zoneOk ? zoneIn : 'UTC')}</code>
							<CopyButton
								text={toIso(BigInt(added) * 1_000_000n, zoneOk ? zoneIn : 'UTC')}
								variant="ghost"
								ariaLabel={tr('Copy {label}', { label: 'ISO 8601' })}
							/>
						</dd>
					</div>
					<div>
						<dt>{tr('Unix seconds')}</dt>
						<dd>
							<code>{Math.floor(added / 1000)}</code>
							<CopyButton
								text={String(Math.floor(added / 1000))}
								variant="ghost"
								ariaLabel={tr('Copy {label}', { label: tr('Unix seconds') })}
							/>
						</dd>
					</div>
				</dl>
			{:else}
				<p class="err" role="alert">{tr('Enter a valid start date and amount.')}</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: space-between;
		gap: var(--s-3);
	}
	.zone {
		display: grid;
		gap: 6px;
		min-width: min(100%, 300px);
	}
	.pane {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
		min-width: 0;
	}
	.h {
		font-size: var(--fs-16);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--s-2);
	}
	.two {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
	}
	.field {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.grow {
		flex: 1;
		min-width: min(100%, 260px);
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	.small {
		font-size: var(--fs-12);
	}
	.err {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.kv {
		margin: 0;
		display: grid;
		gap: 4px;
	}
	.kv div {
		display: grid;
		grid-template-columns: minmax(8rem, 14rem) minmax(0, 1fr);
		align-items: center;
		gap: 8px;
		padding: 4px 8px;
		border-radius: 10px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.kv dt {
		font-size: var(--fs-12);
		color: var(--muted);
		font-weight: 600;
	}
	.kv dd {
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		min-width: 0;
		font-size: var(--fs-14);
	}
	.kv code {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	@media (max-width: 560px) {
		.kv div {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.zones {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.zones li {
		display: grid;
		grid-template-columns: minmax(0, 12rem) minmax(0, 1fr) auto;
		grid-template-areas: 'name time remove' 'name iso remove';
		gap: 2px 10px;
		align-items: center;
		padding: 6px 8px;
		border-radius: 10px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.zname {
		grid-area: name;
		font-weight: 600;
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.ztime {
		grid-area: time;
		font-size: var(--fs-14);
	}
	.zones code {
		grid-area: iso;
		font-size: var(--fs-12);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.zones li :global(.btn) {
		grid-area: remove;
	}
	@media (max-width: 560px) {
		.zones li {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: 'name remove' 'time remove' 'iso remove';
		}
	}
	.big {
		font-size: var(--fs-20);
		font-weight: 650;
	}
</style>
