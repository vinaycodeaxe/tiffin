<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { formatBytes, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { picked } from '../file-selection';
	import { focusOn } from '../data/focus';
	import TaskStatus from '../data/TaskStatus.svelte';
	import EventOverview from './EventOverview.svelte';
	import EventTable from './EventTable.svelte';
	import { LogDesk } from './log-desk.svelte.js';
	import { tellLog } from './log-findings.js';
	import { moment } from './time.js';
	import { endOf } from './told.js';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const desk = new LogDesk();
	let refused = $state<UiMessage>('');

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
	});
	onDestroy(() => desk.close());

	async function open(files: TFile[]) {
		refused = '';
		await desk.open(files);
	}
	async function close() {
		desk.close();
		await focusOn('evtx-files');
	}
	const overview = $derived(desk.overview);
	/** What the files themselves are like. */
	const notes = $derived.by((): UiMessage[] => {
		if (!overview) return [];
		const damaged = overview.files.reduce((sum, file) => sum + file.damaged, 0);
		return [
			...desk.left,
			...(overview.files.some(({ more }) => more)
				? [
						phrase(
							'These logs have more events than this page can show at once. These are the first {count}.',
							{ count: overview.events.toLocaleString(language.intl) }
						)
					]
				: []),
			...(damaged
				? [
						phrase('Damaged places were skipped: {count}. Everything else is here.', {
							count: damaged.toLocaleString(language.intl)
						})
					]
				: [])
		];
	});
	let shown = $state<'overview' | 'events'>('overview');
	$effect(() => {
		if (desk.view === shown) return;
		shown = desk.view;
		void focusOn(shown === 'overview' ? 'evtx-look' : 'evtx-events');
	});

	/** The overview as text, for a ticket or an email. */
	function summary(): string {
		const { files, start, end, events, findings, computers, unseen } = overview!;
		return [
			files.map(({ name }) => name).join(', '),
			`${moment(start)} – ${moment(end)}`,
			tr('Log entries: {count}', { count: events.toLocaleString(language.intl) }),
			...(computers.length ? [`${tr('Computer')}: ${computers.slice(0, 10).join(', ')}`] : []),
			'',
			tr('Worth a look'),
			...findings.map((one) => {
				const { title, evidence } = tellLog(one);
				return `- ${[tr(title), ...evidence].join('\n  ')}`;
			}),
			...(unseen || !findings.length ? [tr(endOf(unseen))] : [])
		].join('\n');
	}
</script>

<DataDesk single>
	<section class="card pane" aria-labelledby="evtx-files">
		<h2 id="evtx-files" tabindex="-1">
			{#if overview}<bdi>{overview.files.map(({ name }) => name).join(', ')}</bdi>{:else}
				{tr('Windows event logs')}
			{/if}
		</h2>
		{#if overview}
			<dl class="glance">
				<div>
					<dt>{tr('Recording period')}</dt>
					<dd>{moment(overview.start)} – {moment(overview.end)}</dd>
				</div>
				<div>
					<dt>{tr('Log entries')}</dt>
					<dd>
						{overview.events.toLocaleString(language.intl)} ·
						<bdi>{formatBytes(overview.files.reduce((sum, { size }) => sum + size, 0))}</bdi>
					</dd>
				</div>
				{#if overview.computers.length}
					<div>
						<dt>{tr('Computer')}</dt>
						<dd>
							<bdi>{overview.computers.slice(0, 3).join(', ')}</bdi>
							{#if overview.computers.length > 3}<bdi dir="ltr">
									+{overview.computers.length - 3}
								</bdi>{/if}
						</dd>
					</div>
				{/if}
			</dl>
			{#each notes as note, i (i)}
				<p class="hint warning">{tr(note)}</p>
			{/each}
		{/if}
		<DropZone
			paste
			variant={overview ? 'compact' : 'hero'}
			title={overview ? tr('Add more files') : tr('Add .evtx files')}
			hint={overview
				? undefined
				: tr('From C:\\Windows\\System32\\winevt\\Logs or the Event Viewer.')}
			onreject={(message: string) => (refused = message)}
			onfiles={(files: File[]) => open(files.map(picked))}
			onsample={overview ? undefined : () => desk.sample()}
		/>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={desk.opening} oncancel={() => desk.close()} />
		{#if overview}
			<div class="actions">
				<Segmented
					label={tr('View')}
					bind:value={
						() => desk.view,
						(next) => {
							shown = desk.view = next;
							if (next === 'events' && !desk.rows.length) void desk.find();
						}
					}
					options={[
						{ value: 'overview', label: uiLabel('Overview'), icon: 'layout-dashboard' },
						{ value: 'events', label: uiLabel('Log entries'), icon: 'list' }
					]}
				/>
				<CopyButton variant="ghost" label={uiLabel('Copy summary')} text={() => plain(summary())} />
				<Button variant="ghost" size="sm" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
	</section>
	{#if overview}
		<TaskStatus task={desk.saving} oncancel={desk.stop} />
		{#if desk.view === 'overview'}
			<EventOverview {desk} {overview} />
		{:else}
			<EventTable {desk} {overview} />
		{/if}
	{/if}
</DataDesk>

<style>
	.glance {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), auto));
		gap: var(--s-2) var(--s-5);
		margin: 0;
	}
	h2 {
		overflow-wrap: anywhere;
	}
</style>
