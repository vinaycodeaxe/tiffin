<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { weekRange, workingDays } from '@tiffin/tools/lib/datetime';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk';
	import DataDesk from '../DataDesk.svelte';
	import Entry from './Entry.svelte';

	let mode = $state<'week' | 'custom'>('week');
	let when = $state('');
	let from = $state('');
	let to = $state('');
	let inclusive = $state(true);
	let holidays = $state('');
	const started = $derived(mode === 'week' ? when : from || to);
	const answer = $derived(
		evaluate(() => {
			const range =
				mode === 'week' ? weekRange(when) : { start: from.trim(), end: to.trim(), week: '' };
			const includeEnd = mode === 'week' || inclusive;
			const days = workingDays(range.start, range.end, includeEnd, holidays);
			return { ...range, ...days, includeEnd };
		})
	);

	function clear() {
		when = from = to = holidays = '';
		inclusive = true;
	}
</script>

<DataDesk>
	<section class="card pane" aria-labelledby="calendar-title">
		<h2 id="calendar-title">{tr('Calendar dates')}</h2>
		<Segmented
			label={tr('Dates to count')}
			bind:value={mode}
			options={[
				{ value: 'week', label: 'ISO week' },
				{ value: 'custom', label: 'Custom dates' }
			]}
		/>
		{#if mode === 'week'}
			<Entry
				label={tr('Date or ISO week')}
				placeholder={tr('2021-01-01 or 2020-W53')}
				bind:value={when}
			/>
			<p class="hint muted">
				{tr('A full ISO week runs from Monday through Sunday, both included.')}
			</p>
		{:else}
			<div class="fields">
				<Entry label={tr('Start date (inclusive)')} placeholder="YYYY-MM-DD" bind:value={from} />
				<Entry label={tr('End date')} placeholder="YYYY-MM-DD" bind:value={to} />
			</div>
			<label>
				{tr('Last day')}
				<select class="input" bind:value={inclusive}>
					<option value={true}>{tr('Include the end date')}</option>
					<option value={false}>{tr('Exclude the end date')}</option>
				</select>
			</label>
		{/if}
		<label>
			{tr('Holidays to exclude (optional)')}
			<textarea
				dir="auto"
				class="input"
				autocomplete="off"
				spellcheck="false"
				rows="4"
				bind:value={holidays}
				placeholder={tr('YYYY-MM-DD, one per line')}></textarea>
		</label>
		<p class="hint muted">
			{tr(
				'No holidays are assumed. Enter up to 1000 dates, separated by commas or new lines. Duplicates, weekends and dates outside the range do not reduce the count.'
			)}
		</p>
		<div class="actions">
			<Button icon="rotate-ccw" variant="ghost" onclick={clear}>{tr('Reset')}</Button>
		</div>
	</section>
	<section class="card pane" aria-labelledby="working-title">
		<h2 id="working-title">{tr('Working days')}</h2>
		{#if answer.result}
			{@const result = answer.result}
			{@const range = `${result.start} to ${result.end}`}
			<div role="status">
				{#if result.week}<strong>{result.week}</strong>{/if}
				<p>
					{tr('{range} (end {value})', {
						range,
						value: result.includeEnd ? tr('included') : tr('excluded')
					})}
				</p>
				<p class="answer">
					{tr('{working} working {value}', {
						working: result.working,
						value: result.working === 1 ? tr('day') : tr('days')
					})}
				</p>
			</div>
			<dl class="facts">
				<div>
					<dt>{tr('Monday to Friday')}</dt>
					<dd>{result.weekdays}</dd>
				</div>
				<div>
					<dt>{tr('Holidays deducted')}</dt>
					<dd>{result.excluded}</dd>
				</div>
			</dl>
			{#if result.week}
				<div class="actions">
					<CopyButton text="{result.week}: {range}" label={tr('Copy week range')} />
				</div>
			{/if}
		{:else if started || holidays}
			<p role="alert">{tr(answer.error)}</p>
		{:else}
			<p>{tr('Enter a week or a date range to count Monday to Friday.')}</p>
		{/if}
		<p class="hint muted">
			{tr('Calendar dates only. Time zones and changes to the clock do not affect the count.')}
		</p>
	</section>
</DataDesk>
