<script lang="ts">
	import { language, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { phrase, type TFile, type UiMessage } from '@tiffin/core';
	import { LEVELS, type IcsReport } from '@tiffin/tools/lib/ics-check';
	import type { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { Task } from '../data/task.svelte.js';
	import TaskStatus from '../data/TaskStatus.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import { calendarSample } from './sample.js';
	import { clockWords, here, localWords, spanWords } from './times.js';

	let { worker, take }: { worker: StudioWorker<'calendar'>; take: () => TFile | undefined } =
		$props();

	const SHOWN = 100;
	const tones = { error: 'danger', warning: 'warning', note: 'neutral' } as const;
	const task = new Task();
	let name = $state('');
	let refused = $state<UiMessage>('');
	let report = $state.raw<IcsReport>();
	let all = $state(false);

	const serious = $derived(report?.problems.filter(({ level }) => level === 'error').length ?? 0);

	onMount(() => {
		const file = take();
		if (file) void open(file);
	});

	async function open(next: TFile) {
		refused = '';
		report = undefined;
		all = false;
		await task.run(phrase('Checking {name}…', { name: next.name }), async () => {
			report = await worker.run('check', { file: next });
			name = next.name;
		});
	}
</script>

<PrivateFile
	takeFiles={() => []}
	variant={report ? 'compact' : 'hero'}
	title={report ? tr('Check another file') : tr('Add an .ics file')}
	hint={report ? ltr(name) : tr('Shows its events, and what calendar apps may get wrong')}
	accept={['.ics', '.ical', '.ifb', 'text/calendar']}
	onfile={open}
	onreject={(message: string) => (refused = message)}
	onsample={report ? undefined : () => open(calendarSample())}
/>
{#if refused}<p role="alert">{tr(refused)}</p>{/if}
<TaskStatus {task} oncancel={() => worker.cancel()} />

{#if report}
	{@const { events, problems } = report}
	<div role="status">
		<h2><bdi>{report.name || name}</bdi></h2>
		<p>
			{events.length === 1
				? tr('One event.')
				: tr('{count} events.', { count: events.length.toLocaleString(language.intl) })}
			{#if report.others}
				{tr('{count} other entries, such as to-dos, aren’t shown.', {
					count: report.others.toLocaleString(language.intl)
				})}
			{/if}
		</p>
		{#if !problems.length}
			<p class="good">
				<Icon name="circle-check" size={18} />
				{tr('Nothing wrong was found.')}
			</p>
		{:else if !serious}
			<p>{tr('Calendar apps should open it. There are smaller things to know.')}</p>
		{/if}
	</div>
	{#if problems.length}
		<ul aria-label={tr('What was found')}>
			{#each all ? problems : problems.slice(0, SHOWN) as problem, i (i)}
				<li>
					<Chip tone={tones[problem.level]}>{tr(LEVELS[problem.level])}</Chip>
					<span>
						{tr(problem.message)}
						<span class="hint muted">
							{tr('Line {line}', { line: problem.line.toLocaleString(language.intl) })}
						</span>
					</span>
				</li>
			{/each}
		</ul>
		{#if problems.length > SHOWN && !all}
			<Button onclick={() => (all = true)}>
				{tr('Show all {count}', { count: problems.length.toLocaleString(language.intl) })}
			</Button>
		{/if}
	{/if}
	{#if events.length}
		<h3>{tr('Events')}</h3>
		<ul class="events">
			{#each events.slice(0, SHOWN) as event (event.line)}
				<li>
					<strong><bdi>{event.title || tr('No title')}</bdi></strong>
					<span>
						{event.start ? spanWords(event.start, event.end) : tr('No readable date')}
						{#if event.zone}<span class="muted">· <bdi>{event.zone}</bdi></span>{/if}
					</span>
					{#if event.from !== null && event.zone !== here}
						<span class="hint muted">
							{tr('Your time: {time}', { time: localWords(event.from, event.start) })}
						</span>
					{/if}
					{#if event.location}<span class="hint"><bdi>{event.location}</bdi></span>{/if}
					{#if event.repeats}
						<details>
							<summary>{tr(event.repeats)}</summary>
							{#if event.next.length}
								<ol>
									{#each event.next as next (next.start)}
										<li>
											{clockWords(next.start)}
											{#if next.from !== null && event.zone !== here}
												<span class="muted">
													({tr('Your time: {time}', { time: localWords(next.from, next.start) })})
												</span>
											{/if}
										</li>
									{/each}
								</ol>
							{:else}
								<p class="hint muted">{tr('This repeat is too complex to list its dates here.')}</p>
							{/if}
						</details>
					{/if}
				</li>
			{/each}
		</ul>
		{#if events.length > SHOWN}
			<p class="hint muted">
				{tr('The first {shown} of {count}.', {
					shown: SHOWN,
					count: events.length.toLocaleString(language.intl)
				})}
			</p>
		{/if}
	{/if}
{/if}

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	ul > li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: start;
		gap: var(--s-1) var(--s-3);
		padding: var(--s-3) 0;
		border-top: 1px solid var(--line);
	}
	.events > li {
		grid-template-columns: minmax(0, 1fr);
	}
	ol {
		margin: 0;
		padding-inline-start: 1.6em;
		font-size: var(--fs-14);
	}
	.good {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.good :global(svg) {
		color: var(--success);
	}
</style>
