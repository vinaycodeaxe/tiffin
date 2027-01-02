<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { ServiceRow } from '@tiffin/tools/security/nmap/open';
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
	import Findings from './Findings.svelte';
	import Records from './Records.svelte';
	import ScanChanges from './ScanChanges.svelte';
	import { ScanDesk, type View } from './scan-desk.svelte.js';
	import { tellScan } from './scan-findings.js';
	import ScanHosts from './ScanHosts.svelte';
	import ScanReport from './ScanReport.svelte';
	import { factsOf, KINDS } from './scan-words.js';
	import { endOf } from './told.js';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const desk = new ScanDesk();
	let refused = $state<UiMessage>('');

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
	});
	onDestroy(() => desk.close());

	/** Two files are compared, and the page shows the later one. */
	async function open(files: TFile[]) {
		refused = '';
		if (files.length > 2) return void (refused = uiLabel('Choose one scan, or two to compare.'));
		await desk.open(files[0]!);
		if (files[1] && desk.overview) await desk.add(files[1]);
	}
	async function close() {
		desk.close();
		await focusOn('scan-file');
	}
	const overview = $derived(desk.overview);
	let shown = $state<View>('overview');
	$effect(() => {
		if (desk.view === shown) return;
		shown = desk.view;
		void focusOn(
			{
				overview: 'scan-look',
				hosts: 'scan-host',
				services: 'scan-file',
				changes: 'scan-changes',
				report: 'scan-report'
			}[shown]
		);
	});

	/** The overview as text, for a ticket or an email. */
	function summary(): string {
		const { name, findings, unseen } = overview!;
		const counts = Object.entries(desk.changes?.counts ?? {});
		return [
			name,
			...factsOf(overview!).map(([key, value]) => `${key}: ${value}`),
			'',
			tr('Worth a look'),
			...findings.map((one) => {
				const { title, evidence } = tellScan(one);
				return `- ${[tr(title), ...evidence].join('\n  ')}`;
			}),
			...(unseen || !findings.length ? [tr(endOf(unseen))] : []),
			...(counts.length
				? [
						'',
						tr('Changes'),
						...counts.map(([kind, n]) => `- ${tr(KINDS[kind as keyof typeof KINDS])}: ${n}`)
					]
				: [])
		].join('\n');
	}
</script>

<DataDesk single>
	<section class="card pane" aria-labelledby="scan-file">
		<h2 id="scan-file" tabindex="-1">
			{#if overview}<bdi>{overview.name}</bdi>{:else}{tr('Scan by Nmap')}{/if}
		</h2>
		{#if overview}
			<dl>
				{#each factsOf(overview) as [name, value] (name)}
					<div class:long={value === overview.command}>
						<dt>{name}</dt>
						<dd><bdi dir={value === overview.command ? 'ltr' : undefined}>{value}</bdi></dd>
					</div>
				{/each}
			</dl>
			{#if !overview.complete}
				<p class="hint warning">
					{tr('This scan was stopped before its end. What it found until then is here.')}
				</p>
			{/if}
		{/if}
		<DropZone
			paste
			variant={overview ? 'compact' : 'hero'}
			title={overview ? tr('Open another file') : tr('Add a scan as XML')}
			hint={overview
				? undefined
				: tr(
						'From nmap -oX scan.xml. This page only reads scans and never makes one. Scan only networks that are yours, or where you’re allowed to.'
					)}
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
					bind:value={() => desk.view, (next) => (shown = desk.view = next)}
					options={[
						{ value: 'overview', label: uiLabel('Overview'), icon: 'layout-dashboard' },
						{ value: 'hosts', label: uiLabel('Hosts'), icon: 'monitor' },
						{ value: 'services', label: uiLabel('Network services'), icon: 'list' },
						{ value: 'changes', label: uiLabel('Compare'), icon: 'git-compare' },
						{ value: 'report', label: uiLabel('Scan report'), icon: 'file-text' }
					]}
				/>
				<CopyButton variant="ghost" label={uiLabel('Copy summary')} text={() => plain(summary())} />
				<Button variant="ghost" size="sm" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
	</section>
	{#if overview}
		<TaskStatus task={desk.saving} />
		{#if desk.view === 'overview'}
			<Findings
				id="scan-look"
				told={overview.findings.map(tellScan)}
				unseen={overview.unseen}
				leads={uiLabel('Host')}
				icon="monitor"
				onopen={(i: number) => void desk.place(overview.findings[i]!.list[0]!.host)}
			/>
			{#if desk.changes}
				<section class="card pane" aria-labelledby="scan-news">
					<h3 id="scan-news">{tr('Changes')}</h3>
					<ul>
						{#each Object.entries(desk.changes.counts) as [kind, count] (kind)}
							<li>
								{tr(KINDS[kind as keyof typeof KINDS])}: {count.toLocaleString(language.intl)}
							</li>
						{:else}
							<li>{tr('Nothing has changed.')}</li>
						{/each}
					</ul>
					<div class="actions">
						<Button size="sm" icon="git-compare" onclick={() => (desk.view = 'changes')}>
							{tr('Compare')}
						</Button>
					</div>
				</section>
			{/if}
		{:else if desk.view === 'hosts'}
			<ScanHosts {desk} />
		{:else if desk.view === 'services'}
			<Records
				{...desk.records('services')}
				busy={desk.saving.busy}
				few={0}
				title={uiLabel('Network services')}
				hint={uiLabel('Choose one to see all hosts with it. Old versions stand out here.')}
				sorts={[
					{ value: 'hosts', label: uiLabel('Most often first'), down: true },
					{ value: 'name', label: uiLabel('By name'), down: false }
				]}
			>
				{#snippet row(one: ServiceRow)}
					<button
						type="button"
						class="main"
						onclick={() => desk.find(`${one.service} ${one.software}`.trim())}
					>
						<bdi dir="ltr">{one.service}{one.software ? ` · ${one.software}` : ''}</bdi>
					</button>
					<span class="side"><bdi>× {one.hosts.toLocaleString(language.intl)}</bdi></span>
					<span class="sub">
						<bdi dir="ltr">
							{one.ports.join(', ')} · {one.where.join(', ')}{one.hosts > one.where.length
								? ' …'
								: ''}
						</bdi>
					</span>
				{/snippet}
			</Records>
		{:else if desk.view === 'changes'}
			<ScanChanges {desk} />
		{:else}
			<ScanReport {desk} {overview} />
		{/if}
	{/if}
</DataDesk>

<style>
	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), auto));
		gap: var(--s-2) var(--s-5);
		margin: 0;
	}
	.long {
		grid-column: 1 / -1;
	}
	.long dd {
		font-family: var(--font-mono);
		font-size: var(--fs-14);
		font-weight: 400;
	}
	dd {
		overflow-wrap: anywhere;
	}
	h2 {
		overflow-wrap: anywhere;
	}
	ul {
		margin: 0;
		padding-inline-start: 1.2rem;
		font-size: var(--fs-14);
	}
</style>
