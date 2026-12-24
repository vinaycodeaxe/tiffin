<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { untrack } from 'svelte';
	import { uiLabel } from '@tiffin/core';
	import { parseISODate, weekday, WEEKDAYS } from '@tiffin/tools/lib/dates';
	import { eventProblem, occurrences, type CalendarEvent } from '@tiffin/tools/lib/ics';
	import Button from '#lib/ui/Button.svelte';
	import {
		blank,
		moveEnd,
		reminders,
		reminderWords,
		repeatChoices,
		toDraft,
		toEvent,
		type Draft
	} from './draft.js';
	import { clockWords, here, localWords, zones } from './times.js';

	let {
		from,
		changing,
		onsave,
		oncancel
	}: {
		/** The event to start from. Without one, the form is blank. */
		from?: CalendarEvent;
		/** It's in the list already. */
		changing: boolean;
		onsave: (event: CalendarEvent) => void;
		oncancel: () => void;
	} = $props();

	const MOST_REMINDERS = 3;
	const id = $props.id();
	const names = zones();
	// Each event gets a new form, so `from` never changes.
	let draft = $state<Draft>(untrack(() => (from ? toDraft(from) : blank())));
	let tried = $state(false);
	let titled: HTMLInputElement | undefined = $state();

	const event = $derived(toEvent(draft));
	const problem = $derived(eventProblem(event));
	/** The dates can be shown before the event has a name. */
	const dates = $derived(
		eventProblem({ ...event, title: 'x', url: '' })
			? []
			: occurrences(event, draft.every === 'never' ? 1 : 5)
	);
	const first = $derived(parseISODate(draft.startDate));
	const choices = $derived(repeatChoices(draft));
	const away = $derived(!!event.zone && event.zone !== here);

	const repeats: { value: Draft['every']; label: string }[] = [
		{ value: 'never', label: uiLabel('Doesn’t repeat') },
		{ value: 'day', label: uiLabel('Every day') },
		{ value: 'week', label: uiLabel('Every week') },
		{ value: 'month', label: uiLabel('Every month') },
		{ value: 'year', label: uiLabel('Every year') }
	];
	const units = {
		day: uiLabel('Every how many days'),
		week: uiLabel('Every how many weeks'),
		month: uiLabel('Every how many months'),
		year: uiLabel('Every how many years')
	};

	function move(to: Partial<Pick<Draft, 'startDate' | 'startTime'>>) {
		Object.assign(draft, moveEnd(draft, to), to);
	}

	function save(submit: SubmitEvent) {
		submit.preventDefault();
		tried = true;
		if (problem) return;
		onsave(event);
		tried = false;
		draft = { ...blank(), zone: draft.zone, startDate: draft.startDate, endDate: draft.startDate };
		titled?.focus();
	}
</script>

<form onsubmit={save} novalidate>
	<label>
		{tr('Title')}
		<input
			class="input"
			autocomplete="off"
			maxlength="300"
			placeholder={tr('e.g. Team call')}
			bind:this={titled}
			bind:value={draft.title}
		/>
	</label>
	<label class="check">
		<input
			type="checkbox"
			checked={draft.allDay}
			onchange={(e) => {
				draft.allDay = e.currentTarget.checked;
				draft.reminders = [];
			}}
		/>
		{tr('All day')}
	</label>
	<div class="fields">
		<label>
			{draft.allDay ? tr('First day') : tr('Starts')}
			<input
				class="input"
				type="date"
				autocomplete="off"
				value={draft.startDate}
				onchange={(e) => move({ startDate: e.currentTarget.value })}
			/>
		</label>
		{#if !draft.allDay}
			<label>
				{tr('Start time')}
				<input
					class="input"
					type="time"
					autocomplete="off"
					value={draft.startTime}
					onchange={(e) => move({ startTime: e.currentTarget.value })}
				/>
			</label>
		{/if}
		<label>
			{draft.allDay ? tr('Last day') : tr('Ends')}
			<input class="input" type="date" autocomplete="off" bind:value={draft.endDate} />
		</label>
		{#if !draft.allDay}
			<label>
				{tr('End time')}
				<input class="input" type="time" autocomplete="off" bind:value={draft.endTime} />
			</label>
		{/if}
	</div>
	{#if !draft.allDay}
		{#if !draft.anywhere}
			<label>
				{tr('Time zone where it happens')}
				<input
					class="input"
					dir="ltr"
					list="{id}-zones"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					bind:value={draft.zone}
				/>
			</label>
			<datalist id="{id}-zones">
				{#each names as name (name)}<option value={name}></option>{/each}
			</datalist>
		{/if}
		<label class="check">
			<input type="checkbox" bind:checked={draft.anywhere} />
			{tr('Same clock time everywhere, such as a medicine reminder')}
		</label>
	{/if}

	<div class="fields">
		<label>
			{tr('Repeats')}
			<select class="input" bind:value={draft.every}>
				{#each repeats as { value, label } (value)}<option {value}>{tr(label)}</option>{/each}
			</select>
		</label>
		{#if draft.every !== 'never'}
			<label>
				{tr(units[draft.every])}
				<input
					class="input"
					type="number"
					min="1"
					max="999"
					step="1"
					inputmode="numeric"
					bind:value={draft.interval}
				/>
			</label>
		{/if}
	</div>
	{#if draft.every === 'week' && first}
		<fieldset>
			<legend>{tr('On')}</legend>
			{#each [1, 2, 3, 4, 5, 6, 0] as day (day)}
				<label class="check">
					<input
						type="checkbox"
						checked={draft.days.includes(day) || day === weekday(first)}
						disabled={day === weekday(first)}
						onchange={(e) =>
							(draft.days = e.currentTarget.checked
								? [...draft.days, day]
								: draft.days.filter((other) => other !== day))}
					/>
					{tr(WEEKDAYS[day])}
				</label>
			{/each}
		</fieldset>
	{:else if choices.length > 1}
		<label>
			{tr('Which day')}
			<select
				class="input"
				value={event.repeat?.on}
				onchange={(e) => (draft.on = e.currentTarget.value as Draft['on'])}
			>
				{#each choices as { on, label } (on)}<option value={on}>{tr(label)}</option>{/each}
			</select>
		</label>
	{/if}
	{#if draft.every !== 'never'}
		<div class="fields">
			<label>
				{tr('Stops')}
				<select class="input" bind:value={draft.ends}>
					<option value="never">{tr('Never')}</option>
					<option value="until">{tr('After a date')}</option>
					<option value="count">{tr('After a number of times')}</option>
				</select>
			</label>
			{#if draft.ends === 'until'}
				<label>
					{tr('Last possible date')}
					<input class="input" type="date" autocomplete="off" bind:value={draft.until} />
				</label>
			{:else if draft.ends === 'count'}
				<label>
					{tr('Times in all')}
					<input
						class="input"
						type="number"
						min="1"
						max="9999"
						step="1"
						inputmode="numeric"
						bind:value={draft.count}
					/>
				</label>
			{/if}
		</div>
	{/if}

	{#each draft.reminders as minutes, i (i)}
		{@const list = reminders[draft.allDay ? 'allDay' : 'timed']}
		<div class="reminder">
			<label>
				{tr('Reminder {index}', { index: i + 1 })}
				<select
					class="input"
					value={String(minutes)}
					onchange={(e) => (draft.reminders[i] = Number(e.currentTarget.value))}
				>
					{#if !list.some((choice) => choice.minutes === minutes)}
						<option value={String(minutes)}>{tr(reminderWords(minutes, draft.allDay))}</option>
					{/if}
					{#each list as choice (choice.minutes)}
						<option value={String(choice.minutes)}>{tr(choice.label)}</option>
					{/each}
				</select>
			</label>
			<Button
				variant="ghost"
				icon="x"
				aria-label={tr('Remove reminder {index}', { index: i + 1 })}
				onclick={() => (draft.reminders = draft.reminders.filter((_, at) => at !== i))}
			/>
		</div>
	{/each}
	{#if draft.reminders.length < MOST_REMINDERS}
		<div>
			<Button
				size="sm"
				icon="bell"
				onclick={() => (draft.reminders = [...draft.reminders, draft.allDay ? -540 : 15])}
			>
				{tr('Add a reminder')}
			</Button>
		</div>
	{/if}

	<details open={!!(draft.location || draft.description || draft.url)}>
		<summary>{tr('Place, link and notes')}</summary>
		<div class="more">
			<label>
				{tr('Place')}
				<input class="input" autocomplete="off" maxlength="500" bind:value={draft.location} />
			</label>
			<label>
				{tr('Link')}
				<input
					class="input"
					dir="ltr"
					type="url"
					inputmode="url"
					autocomplete="off"
					placeholder="https://"
					bind:value={draft.url}
				/>
			</label>
			<label>
				{tr('Notes')}
				<textarea class="input" rows="3" maxlength="8000" bind:value={draft.description}></textarea>
			</label>
		</div>
	</details>

	{#if dates.length}
		<section class="dates" aria-label={tr('When it happens')}>
			<h3>{draft.every === 'never' ? tr('When it happens') : tr('The first dates')}</h3>
			<ul>
				{#each dates as date (date.start)}
					<li>
						<span>{clockWords(date.start)}</span>
						{#if away && date.from !== null}
							<span class="hint muted">
								{tr('Your time: {time}', { time: localWords(date.from, date.start) })}
							</span>
						{/if}
						{#if date.skipped}
							<span class="hint warning">
								{tr('The clocks skip this time that day. Calendars move it an hour later.')}
							</span>
						{:else if date.twice}
							<span class="hint warning">
								{tr('This time comes twice that day. Calendars use the first.')}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if tried && problem}<p role="alert">{tr(problem)}</p>{/if}
	<div class="actions">
		<Button type="submit" variant="primary" icon={changing ? 'check' : 'plus'}>
			{changing ? tr('Save changes') : tr('Add to the list')}
		</Button>
		{#if from}<Button onclick={oncancel}>{tr('Cancel')}</Button>{/if}
	</div>
</form>

<style>
	form,
	.more {
		display: grid;
		gap: var(--s-4);
		min-width: 0;
	}
	fieldset {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
		gap: 0 var(--s-3);
		min-width: 0;
		margin: 0;
		padding: var(--s-1) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	legend {
		padding: 0 var(--s-1);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.reminder {
		display: flex;
		align-items: end;
		gap: var(--s-2);
	}
	.reminder label {
		flex: 1;
	}
	.dates {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		font-variant-numeric: tabular-nums;
	}
</style>
