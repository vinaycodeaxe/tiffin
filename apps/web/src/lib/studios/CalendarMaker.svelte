<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { parseISODate } from '@tiffin/tools/lib/dates';
	import { MAX_EVENTS, repeatText, writeCalendar, type CalendarEvent } from '@tiffin/tools/lib/ics';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CalendarCheck from './calendar/CalendarCheck.svelte';
	import EventForm from './calendar/EventForm.svelte';
	import EventTable from './calendar/EventTable.svelte';
	import { reminderWords } from './calendar/draft.js';
	import { spanWords } from './calendar/times.js';
	import { evaluate } from './data/desk';
	import { focusOn } from './data/focus';
	import DataDesk from './DataDesk.svelte';
	import { studioDownloads } from './downloads';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const SHOWN = 100;
	const worker = new StudioWorker('calendar');
	const downloads = studioDownloads();
	let mode = $state<'form' | 'table' | 'check'>('form');
	/** From the home page, for whichever tab it belongs to. */
	let given: TFile | undefined;
	let events = $state.raw<CalendarEvent[]>([]);
	/** What the form starts from: an event in the list, or a copy that isn't in it yet. */
	let loaded = $state.raw<{ event: CalendarEvent; copy: boolean }>();
	const changing = $derived(loaded && !loaded.copy ? loaded.event : undefined);
	let all = $state(false);
	let error = $state<UiMessage>('');
	let said = $state<UiMessage>('');

	onMount(() => {
		const files = takeFiles();
		if (files.length > 1) error = uiLabel('Choose just one file at a time.');
		else if (files[0]) {
			given = files[0];
			mode = /\.(?:csv|tsv|xlsx?|xlsm|ods)$/i.test(files[0].name) ? 'table' : 'check';
		}
	});
	onDestroy(() => worker.close());

	function take() {
		const file = given;
		given = undefined;
		return file;
	}

	function add(list: CalendarEvent[]) {
		downloads.reset();
		error = said = '';
		if (events.length + list.length > MAX_EVENTS)
			return void (error = phrase('A file here can hold up to {count} events.', {
				count: MAX_EVENTS.toLocaleString('en-US')
			}));
		// The other ways in should work offline too, once one of them has been used.
		if (!events.length) void worker.run('ready', undefined).catch(() => undefined);
		events = [...events, ...list];
		said =
			list.length === 1
				? phrase('Added “{title}”.', { title: list[0]!.title })
				: phrase('Added {count} events.', { count: list.length.toLocaleString('en-US') });
	}

	async function keep(event: CalendarEvent) {
		if (changing) {
			downloads.reset();
			error = '';
			events = events.map((old) => (old.uid === event.uid ? event : old));
			said = phrase('Changed “{title}”.', { title: event.title });
		} else add([event]);
		if (!loaded) return;
		loaded = undefined;
		await focusOn('calendar-form');
	}

	async function load(event: CalendarEvent, copy: boolean) {
		mode = 'form';
		loaded = { event: copy ? { ...event, uid: crypto.randomUUID() } : event, copy };
		await focusOn('calendar-form');
	}

	async function remove(event: CalendarEvent) {
		downloads.reset();
		events = events.filter((other) => other !== event);
		if (changing === event) loaded = undefined;
		await focusOn('calendar-list');
	}

	function save() {
		downloads.reset();
		const { result, error: wrong } = evaluate(() => writeCalendar(events));
		error = wrong;
		if (result) downloads.save(makeFile('events.ics', 'text/calendar', result));
	}

	const when = (event: CalendarEvent) =>
		event.allDay
			? spanWords(event.startDate, event.endDate)
			: spanWords(`${event.startDate} ${event.startTime}`, `${event.endDate} ${event.endTime}`);
</script>

<DataDesk single={mode === 'check'}>
	<section class="card pane" aria-labelledby="calendar-form">
		<h2 id="calendar-form" tabindex="-1">
			{changing
				? tr('Change “{title}”', { title: changing.title })
				: mode === 'check'
					? tr('Check a calendar file')
					: tr('Add events')}
		</h2>
		{#if !loaded}
			<Segmented
				label={tr('What to do')}
				bind:value={mode}
				options={[
					{ value: 'form', label: uiLabel('One event') },
					{ value: 'table', label: uiLabel('From a table') },
					{ value: 'check', label: uiLabel('Check a file') }
				]}
			/>
		{/if}
		{#if mode === 'form'}
			{#key loaded}
				<EventForm
					from={loaded?.event}
					changing={!!changing}
					onsave={keep}
					oncancel={() => (loaded = undefined)}
				/>
			{/key}
		{:else if mode === 'table'}
			<EventTable
				{worker}
				{take}
				main={!events.length}
				onadd={(list: CalendarEvent[]) => add(list)}
				ontemplate={(template: TFile) => downloads.save(template)}
			/>
		{:else}
			<CalendarCheck {worker} {take} />
		{/if}
	</section>

	{#if mode !== 'check'}
		<section class="card pane" aria-labelledby="calendar-list">
			<h2 id="calendar-list" tabindex="-1">
				{events.length === 1
					? tr('One event')
					: events.length
						? tr('{count} events', { count: events.length.toLocaleString(language.intl) })
						: tr('Events')}
			</h2>
			{#if said}<p class="hint" role="status">{tr(said)}</p>{/if}
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			{#if events.length}
				<div class="actions">
					<Button variant="primary" icon="download" onclick={save}>{tr('Save .ics file')}</Button>
				</div>
				<p class="hint muted">
					{tr(
						'Open the file on your phone or computer to add the events. In Google Calendar on the web, use Settings, then Import.'
					)}
				</p>
				<ul>
					{#each all ? events : events.slice(0, SHOWN) as event (event.uid)}
						{@const start = parseISODate(event.startDate)}
						<li>
							<strong><bdi>{event.title}</bdi></strong>
							<div>
								<span>{when(event)}</span>
								{#if event.zone && !event.allDay}
									<span class="hint muted">{event.zone}</span>
								{/if}
								{#if event.repeat && start}
									<span class="hint">{tr(repeatText(event.repeat, start))}</span>
								{/if}
								{#if event.reminders.length}
									<span class="hint muted">
										{tr('Reminder: {when}', {
											when: event.reminders
												.map((minutes) => tr(reminderWords(minutes, event.allDay)))
												.join(', ')
										})}
									</span>
								{/if}
								{#if event.location}<span class="hint"><bdi>{event.location}</bdi></span>{/if}
							</div>
							<span class="actions">
								<Button
									size="sm"
									variant="ghost"
									icon="pencil"
									aria-label={tr('Change {name}', { name: event.title })}
									onclick={() => load(event, false)}
								/>
								<Button
									size="sm"
									variant="ghost"
									icon="copy"
									aria-label={tr('Copy {name}', { name: event.title })}
									onclick={() => load(event, true)}
								/>
								<Button
									size="sm"
									variant="ghost"
									icon="trash"
									aria-label={tr('Remove {name}', { name: event.title })}
									onclick={() => remove(event)}
								/>
							</span>
						</li>
					{/each}
				</ul>
				{#if events.length > SHOWN && !all}
					<Button onclick={() => (all = true)}>
						{tr('Show all {count}', { count: events.length.toLocaleString(language.intl) })}
					</Button>
				{/if}
			{:else}
				<p>{tr('Events you add show here, ready to save as one .ics file.')}</p>
			{/if}
		</section>
	{/if}
</DataDesk>

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template: 'title actions' auto 'details actions' 1fr / minmax(0, 1fr) auto;
		align-items: start;
		column-gap: var(--s-2);
		padding: var(--s-3) 0;
		border-top: 1px solid var(--line);
	}
	strong {
		grid-area: title;
	}
	li > div {
		display: grid;
		grid-area: details;
	}
	li .actions {
		grid-area: actions;
		flex-wrap: nowrap;
		gap: 0;
	}
	@media (max-width: 480px) {
		li {
			grid-template-areas: 'title actions' 'details details';
			align-items: center;
		}
	}
</style>
