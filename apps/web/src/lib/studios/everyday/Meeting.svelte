<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { untrack } from 'svelte';
	import { phrase, ToolError, type TFile } from '@tiffin/core';
	import { parseISODate, toISODate } from '@tiffin/tools/lib/dates';
	import { formatOffset, localZone, timeZones, wallTime } from '@tiffin/tools/lib/datetime';
	import {
		CITIES,
		findZone,
		localTime,
		MAX_PLACES,
		MIN_PLACES,
		planMeeting,
		zoneCity,
		type MeetingPlace
	} from '@tiffin/tools/lib/meeting';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Desk from '../business/Desk.svelte';
	import Rows from '../business/Rows.svelte';
	import { evaluate } from '../data/desk';

	interface Row {
		place: string;
		from: string;
		to: string;
	}
	const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240];
	const MINUTE = 60_000;
	const zones = timeZones();
	const here = zoneCity(localZone());
	const suggestions = [...Object.keys(CITIES), ...zones].sort();

	const row = (place = ''): Row => ({ place, from: '09:00', to: '17:00' });
	/** Two places usually share some working hours, so people see an answer first. */
	const start = () => [here, here === 'London' ? 'New York' : 'London'].map(row);
	const today = () => {
		const { year, month, day } = wallTime(Date.now(), localZone());
		return toISODate({ y: year, m: month, d: day });
	};

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let date = $state(today());
	let length = $state(30);
	let rows = $state(start());
	let chosen = $state<number | null>(null);

	const plan = $derived(
		evaluate(() => {
			const places = rows.map((r, i): MeetingPlace => {
				if (!r.place.trim())
					throw new ToolError(phrase('Place {index}: enter a city.', { index: i + 1 }));
				const found = findZone(r.place, zones);
				if (!found)
					throw new ToolError(
						phrase('“{place}” isn’t on the list. Try a larger city in the same time zone.', {
							place: r.place.trim()
						})
					);
				return { ...found, from: r.from, to: r.to };
			});
			return { places, day: planMeeting(date, places, length) };
		})
	);
	/** The chosen start while it's still on this date, otherwise the first that suits most places. */
	const at = $derived.by(() => {
		if (!plan.result) return 0;
		const { day } = plan.result;
		return chosen !== null && chosen >= day.start && chosen < day.end
			? chosen
			: (day.windows[0]?.start ?? day.best.starts[0]!.start);
	});

	/** The reader's own region when it matches the page language, so dates look as they do elsewhere. */
	const region = $derived(
		navigator.languages.find((l) => l.split('-')[0] === language.current) ?? language.current
	);
	const formats: Record<string, Intl.DateTimeFormatOptions> = {
		time: { hour: 'numeric', minute: '2-digit' },
		day: { weekday: 'short', day: 'numeric', month: 'short' },
		full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
	};
	const cache: Record<string, Intl.DateTimeFormat> = {};
	const format = (ms: number, zone: string, kind: 'time' | 'day' | 'full') =>
		(cache[`${region} ${zone} ${kind}`] ??= new Intl.DateTimeFormat(region, {
			...formats[kind],
			timeZone: zone
		})).format(ms);
	const range = (from: number, zone: string, minutes = length) =>
		`${format(from, zone, 'time')} – ${format(from + minutes * MINUTE, zone, 'time')}`;
	const utc = (offset: number) => `UTC${formatOffset(offset)}`;
	const duration = (minutes: number) => {
		const values = { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
		return !values.hours
			? tr('{minutes} min', values)
			: values.minutes
				? tr('{hours} h {minutes} min', values)
				: tr('{hours} h', values);
	};
	const planned = $derived(parseISODate(date)!);
	const moved = (shift: number) => (shift > 0 ? tr('next day') : shift < 0 ? tr('day before') : '');

	/** Every quarter hour. The clock shows some times twice when it goes back, so those name their offset. */
	const starts = $derived.by(() => {
		if (!plan.result) return [];
		const { places, day } = plan.result;
		const { zone } = places[0]!;
		const repeats = day.changes.some((c) => c.index === 0);
		const list: { ms: number; label: string }[] = [];
		for (let ms = day.start; ms < day.end; ms += 15 * MINUTE)
			list.push({
				ms,
				label:
					format(ms, zone, 'time') +
					(repeats ? ` (${utc(localTime(ms, places[0]!, planned).offset)})` : '')
			});
		return list;
	});
	const summary = $derived.by(() => {
		if (!plan.result) return '';
		const { places } = plan.result;
		return [
			`${format(at, places[0]!.zone, 'full')} · ${duration(length)}`,
			...places.map((place) => {
				const local = localTime(at, place, planned, length);
				return `${place.name}: ${format(at, place.zone, 'day')}, ${range(at, place.zone)} (${utc(local.offset)})`;
			})
		].join('\n');
	});

	let table = $state<HTMLElement>();
	// Show the suggested time first, not midnight, with a whole row under the headings.
	// Choosing another row doesn't move the table.
	$effect(() => {
		if (!plan.result || !table) return;
		const near = plan.result.day.hours.findLastIndex((ms) => ms <= untrack(() => at));
		const hours = [...table.querySelectorAll<HTMLElement>('tbody tr')];
		const suggested = hours[near];
		if (!suggested) return;
		const headings = hours[0]!.offsetTop;
		const middle = suggested.offsetTop - table.clientHeight / 2;
		const top = hours.findLast((hour) => hour.offsetTop - headings <= middle) ?? hours[0]!;
		table.scrollTop = top.offsetTop - headings;
	});

	function reset() {
		date = today();
		length = 30;
		rows = start();
		chosen = null;
	}
</script>

<datalist id="meeting-places">
	{#each suggestions as name (name)}<option value={name}></option>{/each}
</datalist>

<Desk
	{takeFiles}
	heading={tr('Who’s meeting?')}
	output={tr('Times that work')}
	error={plan.error}
	onreset={reset}
>
	{#snippet fields()}
		<div class="fields">
			<label>
				{tr('Date')}
				<input class="input" type="date" min="2000-01-01" max="2100-12-31" bind:value={date} />
			</label>
			<label>
				{tr('Meeting length')}
				<select class="input" bind:value={length}>
					{#each LENGTHS as minutes (minutes)}
						<option value={minutes}>{duration(minutes)}</option>
					{/each}
				</select>
			</label>
		</div>
		<p class="hint muted">
			{tr('The date is on the first place’s calendar. Type a city or time zone.')}
		</p>
		<Rows
			bind:items={rows}
			label={tr('Place')}
			min={MIN_PLACES}
			max={MAX_PLACES}
			create={() => row()}
		>
			{#snippet children(item: Row)}
				<label>
					{tr('City or time zone')}
					<input
						class="input"
						list="meeting-places"
						autocomplete="off"
						autocapitalize="words"
						spellcheck="false"
						maxlength="60"
						placeholder={tr('e.g. Mumbai')}
						bind:value={item.place}
					/>
				</label>
				<div class="fields">
					<label>
						{tr('Work starts')}
						<input class="input" type="time" bind:value={item.from} />
					</label>
					<label>
						{tr('Work ends')}
						<input class="input" type="time" bind:value={item.to} />
					</label>
				</div>
			{/snippet}
		</Rows>
	{/snippet}
	{#if plan.result}
		{@const { places, day } = plan.result}
		{@const base = places[0]!}
		<div role="status">
			{#if day.windows.length}
				<p class="answer">
					{day.windows
						.map((w) =>
							w.start === day.start && w.end >= day.end
								? tr('The whole day')
								: range(w.start, base.zone, (w.end - w.start) / MINUTE)
						)
						.join(', ')}
				</p>
				<p>
					{tr('Everyone is at work then. Times are for {place}.', { place: base.name })}
				</p>
			{:else}
				<p class="answer">{tr('No time suits everyone')}</p>
				<p>
					{tr('The most at work for a whole meeting is {count} of {total} places.', {
						count: day.best.count,
						total: places.length
					})}
				</p>
			{/if}
		</div>
		{#each day.changes as change (change.index)}
			<p class="notice">
				<Icon name="info" size={18} />
				{tr(
					'Clocks change in {place} on this date, from {before} to {after}. These times allow for it.',
					{
						place: places[change.index]!.name,
						before: utc(change.before),
						after: utc(change.after)
					}
				)}
			</p>
		{/each}

		<label class="no-print">
			{tr('Start, in {place}', { place: base.name })}
			<select class="input" value={at} onchange={(e) => (chosen = Number(e.currentTarget.value))}>
				{#each starts as option (option.ms)}
					<option value={option.ms}>{option.label}</option>
				{/each}
			</select>
		</label>
		<dl class="facts" aria-label={tr('Chosen time')}>
			{#each places as place, i (i)}
				{@const local = localTime(at, place, planned, length)}
				<div>
					<dt>{place.name} <span class="mono">{utc(local.offset)}</span></dt>
					<dd>
						{format(at, place.zone, 'day')}, {range(at, place.zone)}
						<span class="fit" class:yes={local.working}>
							<Icon name={local.working ? 'circle-check' : 'moon'} size={16} />
							{local.working ? tr('At work') : tr('Outside work')}
						</span>
					</dd>
				</div>
			{/each}
		</dl>
		<div class="actions no-print">
			<CopyButton text={plain(summary)} size="md" label={tr('Copy this time')} />
		</div>

		<h3>{tr('The whole day')}</h3>
		<p class="hint muted">
			{tr('Ticked times fit working hours for the whole meeting.')}
			{tr('Weekends and public holidays aren’t checked.')}
		</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			class="scroll"
			role="region"
			aria-label={tr('The whole day')}
			tabindex="0"
			bind:this={table}
		>
			<table>
				<thead>
					<tr>
						{#each places as place, i (i)}<th scope="col">{place.name}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each day.hours as ms (ms)}
						{@const cells = places.map((place) => localTime(ms, place, planned, length))}
						<tr class:chosen={ms === at} class:all={cells.every((c) => c.working)}>
							{#each cells as cell, i (i)}
								{@const label = format(ms, places[i]!.zone, 'time')}
								<svelte:element
									this={i ? 'td' : 'th'}
									scope={i ? undefined : 'row'}
									class:works={cell.working}
								>
									<span class="cell">
										{#if i}{label}{:else}
											<button type="button" aria-pressed={ms === at} onclick={() => (chosen = ms)}>
												{label}
											</button>
										{/if}
										{#if cell.working}<Icon name="check" size={14} label={tr('At work')} />{/if}
									</span>
									{#if cell.shift}<small>{moved(cell.shift)}</small>{/if}
								</svelte:element>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</Desk>

<style>
	.notice {
		display: flex;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.fit,
	.cell {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		white-space: nowrap;
	}
	/* As tall as the buttons in the first column, so times line up along each row. */
	.cell {
		min-height: 28px;
	}
	dd {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--s-2);
	}
	.fit {
		align-items: baseline;
		font-weight: 400;
		color: var(--muted);
	}
	.fit :global(svg) {
		translate: 0 2px;
	}
	.fit.yes,
	.works :global(svg) {
		color: var(--local);
	}
	.works {
		background: var(--local-soft);
	}
	.chosen {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	tbody th {
		font-weight: inherit;
	}
	small {
		display: block;
		color: var(--muted);
	}
	.cell button {
		min-width: 44px;
		min-height: 28px;
		padding: 0 var(--s-1);
		border: 0;
		border-radius: var(--r-input);
		background: none;
		color: var(--accent);
		font: inherit;
		text-align: start;
		text-decoration: underline;
		cursor: pointer;
	}
</style>
