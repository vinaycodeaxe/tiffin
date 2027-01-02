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
	import BlockList from './BlockList.svelte';
	import { ServerDesk, type View } from './server-desk.svelte.js';
	import { span, tellServer } from './server-findings.js';
	import ServerLines from './ServerLines.svelte';
	import ServerOverview from './ServerOverview.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const desk = new ServerDesk();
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
		await focusOn('log-files');
	}
	const overview = $derived(desk.overview);
	const strange = $derived(overview?.files.reduce((sum, file) => sum + file.strange, 0) ?? 0);
	let shown = $state<View>('overview');
	$effect(() => {
		if (desk.view === shown) return;
		shown = desk.view;
		void focusOn({ overview: 'log-look', lines: 'log-lines', block: 'log-block' }[shown]);
	});

	/** The overview as text, for a ticket or an email. */
	function summary(): string {
		const { files, start, end, findings, web, ssh } = overview!;
		return [
			files.map(({ name, format }) => `${name} (${format})`).join(', '),
			span(start, end),
			...(web
				? [tr('Web requests: {count}', { count: web.count.toLocaleString(language.intl) })]
				: []),
			...(ssh
				? [tr('Failed sign-ins: {count}', { count: ssh.failed.toLocaleString(language.intl) })]
				: []),
			'',
			tr('Worth a look'),
			...findings.map((one) => {
				const { title, evidence } = tellServer(one);
				return `- ${[tr(title), ...evidence].join('\n  ')}`;
			}),
			...(findings.length
				? []
				: [tr('No warning signs found. That doesn’t prove that everything is fine.')])
		].join('\n');
	}
</script>

<DataDesk single>
	<section class="card pane" aria-labelledby="log-files">
		<h2 id="log-files" tabindex="-1">
			{#if overview}<bdi>{overview.files.map(({ name }) => name).join(', ')}</bdi>{:else}
				{tr('Server logs')}
			{/if}
		</h2>
		{#if overview}
			<dl class="glance">
				<div>
					<dt>{tr('Recording period')}</dt>
					<dd><bdi dir="ltr">{span(overview.start, overview.end)}</bdi></dd>
				</div>
				<div>
					<dt>{tr('Log lines')}</dt>
					<dd>
						{overview.files
							.reduce((sum, { lines }) => sum + lines, 0)
							.toLocaleString(language.intl)} ·
						<bdi>{formatBytes(overview.files.reduce((sum, { size }) => sum + size, 0))}</bdi>
					</dd>
				</div>
				{#if overview.web}
					<div>
						<dt>{tr('Web requests')}</dt>
						<dd>{overview.web.count.toLocaleString(language.intl)}</dd>
					</div>
					<div>
						<dt>{tr('Visitors')}</dt>
						<dd>
							{overview.web.rough ? '> ' : ''}{overview.web.visitors.toLocaleString(language.intl)}
						</dd>
					</div>
				{/if}
				{#if overview.ssh}
					<div>
						<dt>{tr('Failed sign-ins')}</dt>
						<dd>{overview.ssh.failed.toLocaleString(language.intl)}</dd>
					</div>
				{/if}
				<div>
					<dt>{tr('Format')}</dt>
					<dd>
						<bdi>{[...new Set(overview.files.map(({ format }) => format))].join(', ')}</bdi>
					</dd>
				</div>
			</dl>
			{#each desk.left as note, i (i)}<p class="hint warning">{tr(note)}</p>{/each}
			<p class="hint muted">
				{tr('Times are as the server wrote them.')}
				{#if strange}
					<button type="button" class="link" onclick={() => desk.show('', 'strange')}>
						{tr(
							phrase('Lines that weren’t understood: {count}', {
								count: strange.toLocaleString(language.intl)
							})
						)}
					</button>
				{/if}
			</p>
		{/if}
		<DropZone
			paste
			variant={overview ? 'compact' : 'hero'}
			title={overview ? tr('Add more files') : tr('Add log files')}
			hint={overview ? undefined : tr('Such as access.log, auth.log or secure, also as .gz.')}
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
							if (next === 'lines' && !desk.lines) void desk.find();
						}
					}
					options={[
						{ value: 'overview', label: uiLabel('Overview'), icon: 'layout-dashboard' },
						{ value: 'lines', label: uiLabel('Log lines'), icon: 'list' },
						{ value: 'block', label: uiLabel('Block list'), icon: 'shield' }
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
			<ServerOverview {desk} {overview} />
		{:else if desk.view === 'lines'}
			<ServerLines {desk} {overview} />
		{:else}
			<BlockList {desk} {overview} />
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
	.link {
		min-height: 24px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: start;
		text-decoration: underline;
		cursor: pointer;
	}
</style>
