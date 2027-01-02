<script lang="ts">
	import { uiLabel, type UiMessage } from '@tiffin/core';

	import type { LogOverview } from '@tiffin/tools/security/evtx/overview';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Findings from './Findings.svelte';
	import { behind, tellLog } from './log-findings.js';
	import type { LogDesk, LogRow } from './log-desk.svelte.js';
	import { reasonText, viaText } from './log-words.js';
	import Records from './Records.svelte';
	import Timeline from './Timeline.svelte';
	import { clock, day, moment } from './time.js';

	let { desk, overview }: { desk: LogDesk; overview: LogOverview } = $props();

	const told = $derived(overview.findings.map(tellLog));
	const most = $derived(Math.max(1, ...overview.timeline.all));
	const busiest = $derived(
		moment(overview.start + overview.timeline.all.indexOf(most) * overview.timeline.step)
	);
	/** The day says enough, unless it's the same one. */
	const edge = $derived(day(overview.start) === day(overview.end) ? clock : day);
	const counted = (count: number) => `× ${count.toLocaleString(language.intl)}`;
	const OFTEN = { value: 'count', label: uiLabel('Most often first'), down: true };
	const TIME = { value: 'time', label: uiLabel('In order of time'), down: false };
	const PARTS: [part: 'account' | 'program' | 'protection', title: UiMessage][] = [
		['account', uiLabel('Accounts and groups')],
		['program', uiLabel('New services and tasks')],
		['protection', uiLabel('Protection and logs')]
	];
</script>

{#snippet events(text: string, show: () => unknown)}
	<button type="button" class="main" onclick={show}>
		<bdi>{text}</bdi><span class="visually-hidden">: {tr('Log entries')}</span>
	</button>
{/snippet}

<Findings
	id="evtx-look"
	{told}
	unseen={overview.unseen}
	leads={uiLabel('Log entries')}
	onopen={(i: number) => desk.show(behind(overview.findings[i]!))}
/>

<div class="columns">
	<div>
		<section class="card pane" aria-labelledby="evtx-time">
			<h3 id="evtx-time">{tr('Log entries over time')}</h3>
			{#if overview.timeline.all.length > 1}
				<Timeline
					values={overview.timeline.all}
					marked={overview.timeline.bad}
					label={tr('Log entries over time. Most were at {time}: {count}.', {
						time: busiest,
						count: most.toLocaleString(language.intl)
					})}
					start={edge(overview.start)}
					most={most.toLocaleString(language.intl)}
					end={edge(overview.end)}
				/>
				{#if overview.timeline.bad.some(Boolean)}
					<p class="hint muted">
						<span class="key" aria-hidden="true"></span>
						{tr('Errors and failed checks')}
					</p>
				{/if}
			{/if}
		</section>
		<Records
			{...desk.records('kinds')}
			busy={desk.saving.busy}
			title={uiLabel('Most frequent log entries')}
			few={8}
			sorts={[OFTEN, { value: 'id', label: uiLabel('By number'), down: false }]}
		>
			{#snippet row(one: LogRow<'kinds'>)}
				{@render events(
					one.means ? `${one.id} · ${tr(one.means)}` : `${one.id} · ${one.source}`,
					() => desk.show({ ids: String(one.id), source: one.source })
				)}
				<span class="side"><bdi>{counted(one.count)}</bdi></span>
				{#if one.means}<span class="sub"><bdi>{one.source}</bdi></span>{/if}
			{/snippet}
		</Records>
	</div>
	<div>
		{#if overview.counts.signIns}
			<Records
				{...desk.records('signIns')}
				busy={desk.saving.busy}
				title={uiLabel('Who signed in')}
				few={8}
				sorts={[
					{ value: 'failed', label: uiLabel('Most failures first'), down: true },
					{ value: 'last', label: uiLabel('Newest first'), down: true }
				]}
			>
				{#snippet row(one: LogRow<'signIns'>)}
					{@render events(`${one.user} ← ${one.from || '–'}`, () =>
						desk.show(one.from ? { text: `"${one.user}" ${one.from}` } : { user: one.user })
					)}
					<span class="side">
						<bdi>
							{one.failed.toLocaleString(language.intl)} ✗ {one.worked.toLocaleString(
								language.intl
							)} ✓
						</bdi>
					</span>
					<span class="sub">
						{[...one.via.map(viaText), ...one.codes.map(reasonText)].filter(Boolean).join(' · ')}
					</span>
				{/snippet}
			</Records>
		{/if}
		{#each PARTS as [part, title] (part)}
			{#if overview.counts[part]}
				<Records {...desk.records(part)} busy={desk.saving.busy} {title} sorts={[TIME]}>
					{#snippet row(one: LogRow<'account'>)}
						{@render events(one.detail ? `${one.what} → ${one.detail}` : one.what || '–', () =>
							desk.show({ ids: String(one.id), text: one.what ? `"${one.what.slice(0, 80)}"` : '' })
						)}
						<span class="side"><bdi>{one.id}</bdi></span>
						<span class="sub">
							{tr(one.means)}<br />
							<bdi>{moment(one.time)}</bdi>{one.by ? ` · ${tr('by {user}', { user: one.by })}` : ''}
						</span>
					{/snippet}
				</Records>
			{/if}
		{/each}
	</div>
</div>

<style>
	.columns,
	.columns > div {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
		align-content: start;
	}
	@media (min-width: 900px) {
		.columns {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.key {
		display: inline-block;
		width: 0.7em;
		height: 0.7em;
		margin-inline-end: 0.3em;
		background: var(--warning);
	}
</style>
