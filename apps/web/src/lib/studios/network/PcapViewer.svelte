<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		formatBytes,
		formatDuration,
		phrase,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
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
	import { CaptureDesk, type View } from './capture-desk.svelte.js';
	import CaptureOverview from './CaptureOverview.svelte';
	import CapturePackets from './CapturePackets.svelte';
	import CaptureTalks from './CaptureTalks.svelte';
	import { summary } from './summary.js';
	import { moment } from './time.js';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const desk = new CaptureDesk();
	let refused = $state<UiMessage>('');

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
	});
	onDestroy(() => desk.close());

	async function open(files: TFile[]) {
		refused = '';
		if (files.length > 1) return void (refused = uiLabel('Choose just one file at a time.'));
		await desk.open(files[0]!);
	}
	async function close() {
		desk.close();
		await focusOn('pcap-file');
	}
	const overview = $derived(desk.overview);
	/** What the file itself is like. */
	const notes = $derived.by((): UiMessage[] => {
		if (!overview) return [];
		const { cut, damaged, dropped, snapped, more } = overview.file;
		const list: UiMessage[] = [];
		if (more)
			list.push(
				phrase(
					'This recording is longer than this page can show at once. These are its first {count} packets.',
					{ count: overview.packets.toLocaleString(language.intl) }
				)
			);
		if (cut)
			list.push(
				uiLabel('The file ends in the middle of a packet. Everything before that is here.')
			);
		if (damaged)
			list.push(
				phrase('Damaged places were skipped: {count}. Everything else is here.', {
					count: damaged.toLocaleString(language.intl)
				})
			);
		if (dropped)
			list.push(
				phrase('The program that recorded this couldn’t keep up and lost {count} packets.', {
					count: dropped.toLocaleString(language.intl)
				})
			);
		if (snapped)
			list.push(
				phrase(
					'Only the start of {count} packets was recorded, so some of what was said is missing.',
					{ count: snapped.toLocaleString(language.intl) }
				)
			);
		return list;
	});
	let shown = $state<View>('overview');
	$effect(() => {
		// "Show packets" in one view leads to another, and the keyboard goes there too.
		if (desk.view === shown) return;
		shown = desk.view;
		void focusOn({ overview: 'pcap-look', talks: 'pcap-talk', packets: 'pcap-packets' }[shown]);
	});
</script>

<DataDesk single>
	<section class="card pane" aria-labelledby="pcap-file">
		<h2 id="pcap-file" tabindex="-1">
			{#if desk.file}<bdi>{desk.file.name}</bdi>{:else}{tr('Network recording')}{/if}
		</h2>
		{#if overview && desk.file}
			<dl class="glance">
				<div>
					<dt>{tr('Recording period')}</dt>
					<dd>{moment(overview.start)} – {moment(overview.start + overview.length)}</dd>
				</div>
				<div>
					<dt>{tr('Duration')}</dt>
					<dd><bdi>{formatDuration(overview.length)}</bdi></dd>
				</div>
				<div>
					<dt>{tr('Data packets')}</dt>
					<dd>
						{overview.packets.toLocaleString(language.intl)} ·
						<bdi>{formatBytes(overview.bytes)}</bdi>
					</dd>
				</div>
				<div>
					<dt>{tr('Network conversations')}</dt>
					<dd>{overview.talks.toLocaleString(language.intl)}</dd>
				</div>
				{#if overview.links.length || overview.made.length}
					<div>
						<dt>{tr('Made with')}</dt>
						<dd><bdi>{[...overview.made, ...overview.links].join(' · ')}</bdi></dd>
					</div>
				{/if}
			</dl>
			{#each notes as note, i (i)}
				<p class="hint warning">{tr(note)}</p>
			{/each}
		{/if}
		<DropZone
			paste
			multiple={false}
			variant={overview ? 'compact' : 'hero'}
			title={overview ? tr('Open another file') : tr('Add a .pcap or .pcapng file')}
			hint={overview ? undefined : tr('From Wireshark, tcpdump or a router.')}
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
							if (next === 'packets' && !desk.rows.length) void desk.show(desk.text);
						}
					}
					options={[
						{ value: 'overview', label: uiLabel('Overview'), icon: 'layout-dashboard' },
						{ value: 'talks', label: uiLabel('Network conversations'), icon: 'messages-square' },
						{ value: 'packets', label: uiLabel('Data packets'), icon: 'list' }
					]}
				/>
				<CopyButton
					variant="ghost"
					label={uiLabel('Copy summary')}
					text={() => plain(summary(desk.file!.name, overview))}
				/>
				<Button variant="ghost" size="sm" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
	</section>
	{#if overview}
		<TaskStatus task={desk.saving} oncancel={desk.stop} />
		{#if desk.view === 'overview'}
			<CaptureOverview {desk} {overview} />
		{:else if desk.view === 'talks'}
			<CaptureTalks {desk} />
		{:else}
			<CapturePackets {desk} {overview} />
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
</style>
