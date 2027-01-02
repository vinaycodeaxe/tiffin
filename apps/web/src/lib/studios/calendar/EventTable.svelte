<script lang="ts">
	import { language, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { CalendarEvent } from '@tiffin/tools/lib/ics';
	import {
		eventFields,
		sampleEventsCsv,
		type DateOrder,
		type EventField,
		type TableEvents
	} from '@tiffin/tools/lib/ics-table';
	import { makeFile } from '@tiffin/tools/lib/util';
	import type { EventColumn } from '#lib/engine/jobs/calendar.js';
	import type { SheetInfo } from '#lib/engine/jobs/sheets.js';
	import type { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { sheetLimits } from '../data/limits';
	import SheetChoice from '../data/SheetChoice.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import { here, zones } from './times.js';

	let {
		worker,
		take,
		main,
		onadd,
		ontemplate
	}: {
		worker: StudioWorker<'calendar'>;
		/** A file that was already chosen, such as on the home page. */
		take: () => TFile | undefined;
		/** Whether adding a table is the page's main step. */
		main: boolean;
		onadd: (events: CalendarEvent[]) => void;
		ontemplate: (file: TFile) => void;
	} = $props();

	const id = $props.id();
	const names = zones();
	const task = new Task();
	let name = $state('');
	let refused = $state<UiMessage>('');
	let sheets = $state.raw<SheetInfo[]>([]);
	let sheet = $state(0);
	let columns = $state.raw<EventColumn[]>([]);
	let fields = $state.raw<(EventField | null)[]>([]);
	let found = $state.raw<DateOrder | 'clear' | 'unclear' | 'mixed'>('clear');
	let order = $state<DateOrder>('dmy');
	let zone = $state(here);
	let made = $state.raw<TableEvents>();

	onMount(() => {
		const file = take();
		if (file) void open(file);
	});

	async function open(next: TFile) {
		refused = '';
		clear();
		const done = await task.run(phrase('Reading {name}…', { name: next.name }), async () => {
			const opened = await worker.run(
				'open',
				{ id: 0, file: next, limits: sheetLimits() },
				{ keep: 'table' }
			);
			name = next.name;
			sheets = opened;
			await pick(
				Math.max(
					0,
					opened.findIndex((info) => !info.hidden && info.rows > 0)
				)
			);
		});
		if (done) await convert();
	}

	function clear() {
		task.clear();
		name = '';
		sheets = columns = fields = [];
		made = undefined;
	}

	const ref = () => ({ book: 0, sheet, header: sheets[sheet]!.header });

	async function pick(next: number) {
		sheet = next;
		columns = await worker.run('columns', ref());
		fields = columns.map(({ field }) => field);
	}

	async function pickHeader(next: number, header: number) {
		const done = await task.run(uiLabel('Reading…'), async () => {
			const info = await worker.run('look', { book: 0, sheet: next, header });
			sheets = sheets.map((old, i) => (i === next ? info : old));
			await pick(next);
		});
		if (done) await convert();
	}

	function setField(index: number, value: string) {
		const field = (value || null) as EventField | null;
		// Each detail comes from one column.
		fields = fields.map((old, i) => (i === index ? field : old === field ? null : old));
		void convert();
	}

	async function convert() {
		made = undefined;
		await task.run(uiLabel('Reading events…'), async () => {
			found = await worker.run('order', { ref: ref(), fields });
			if (found === 'mixed') return;
			if (found === 'dmy' || found === 'mdy') order = found;
			made = await worker.run('fromTable', { ref: ref(), fields, order, zone: zone.trim() });
		});
	}

	const template = () => makeFile('events-template.csv', 'text/csv', `\uFEFF${sampleEventsCsv}`);
</script>

<PrivateFile
	takeFiles={() => []}
	variant={name ? 'compact' : 'hero'}
	main={main && !name}
	title={name ? tr('Choose another table') : tr('Add a CSV or Excel table')}
	hint={name ? ltr(name) : tr('One row for each event')}
	accept={['.csv', '.tsv', '.xlsx', '.xls', '.xlsm', '.ods']}
	onfile={open}
	onreject={(message: string) => (refused = message)}
	onsample={name
		? undefined
		: () => open(makeFile('example-events.csv', 'text/csv', sampleEventsCsv))}
/>
<div class="actions">
	<Button variant="ghost" icon="download" onclick={() => ontemplate(template())}>
		{tr('Save a template')}
	</Button>
</div>
{#if refused}<p role="alert">{tr(refused)}</p>{/if}

{#if columns.length}
	<SheetChoice {sheets} {sheet} onpick={pickHeader} />
	<h3 id="{id}-columns">{tr('What each column holds')}</h3>
	<ul aria-labelledby="{id}-columns">
		{#each columns as column, i (i)}
			<li>
				<label>
					<span><bdi>{column.name}</bdi></span>
					<span class="hint muted"><bdi>{column.example || tr('Blank in every row')}</bdi></span>
					<select
						class="input"
						value={fields[i] ?? ''}
						onchange={(e) => setField(i, e.currentTarget.value)}
					>
						<option value="">{tr('Leave out')}</option>
						{#each eventFields as { value, label } (value)}
							<option {value}>{tr(label)}</option>
						{/each}
					</select>
				</label>
			</li>
		{/each}
	</ul>
	<label>
		{tr('Time zone for rows without one')}
		<input
			class="input"
			dir="ltr"
			list="{id}-zones"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			bind:value={zone}
			onchange={convert}
		/>
	</label>
	<datalist id="{id}-zones">
		{#each names as option (option)}<option value={option}></option>{/each}
	</datalist>
	{#if found === 'mixed'}
		<p role="alert">
			{tr(
				'Some dates put the day first and others the month. Make them all the same, such as 2026-03-31, and choose the table again.'
			)}
		</p>
	{:else if found === 'unclear'}
		<div class="ask">
			<p>{tr('The table has dates such as 03/04/2026. Which comes first?')}</p>
			<Segmented
				label={tr('Order in dates')}
				bind:value={
					() => order,
					(next) => {
						order = next;
						void convert();
					}
				}
				options={[
					{ value: 'dmy', label: uiLabel('Day: 3 April') },
					{ value: 'mdy', label: uiLabel('Month: 4 March') }
				]}
			/>
		</div>
	{/if}
{/if}
<TaskStatus {task} oncancel={() => worker.cancel()} />
{#if made}
	{@const { events, problems } = made}
	{#if problems.length}
		<div class="ask" role="status">
			<p>
				{problems.length === 1
					? tr('One row can’t be used:')
					: tr('{count} rows can’t be used:', {
							count: problems.length.toLocaleString(language.intl)
						})}
			</p>
			<ul>
				{#each problems.slice(0, 20) as { row, message } (row)}
					<li class="hint">{tr('Row {row}: {problem}', { row, problem: tr(message) })}</li>
				{/each}
			</ul>
			{#if problems.length > 20}
				<p class="hint muted">{tr('And {count} more.', { count: problems.length - 20 })}</p>
			{/if}
		</div>
	{/if}
	<div class="actions">
		<Button
			variant="primary"
			icon="plus"
			disabled={!events.length}
			onclick={() => {
				onadd(events);
				clear();
			}}
		>
			{events.length === 1
				? tr('Add one event to the list')
				: tr('Add {count} events to the list', {
						count: events.length.toLocaleString(language.intl)
					})}
		</Button>
	</div>
{/if}

<style>
	ul {
		display: grid;
		gap: var(--s-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li .hint {
		overflow: hidden;
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ask {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
		border-radius: var(--r-input);
	}
	.ask ul {
		gap: var(--s-1);
	}
</style>
