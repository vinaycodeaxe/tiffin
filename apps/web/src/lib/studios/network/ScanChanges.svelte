<script lang="ts">
	import { uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { Change } from '@tiffin/tools/security/nmap/compare';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import TaskStatus from '../data/TaskStatus.svelte';
	import { picked } from '../file-selection';
	import Records from './Records.svelte';
	import type { ScanDesk } from './scan-desk.svelte.js';
	import { KINDS } from './scan-words.js';
	import { moment } from './time.js';

	let { desk }: { desk: ScanDesk } = $props();
	let refused = $state<UiMessage>('');
	const changes = $derived(desk.changes);

	async function add(files: TFile[]) {
		refused = '';
		if (files.length > 1) return void (refused = uiLabel('Choose just one file at a time.'));
		await desk.add(files[0]!);
	}
	const when = (i: 0 | 1) => (changes!.start[i] ? ` (${moment(changes!.start[i])})` : '');
</script>

<section class="card pane" aria-labelledby="scan-changes">
	<h2 id="scan-changes" tabindex="-1">{tr('Compare two scans')}</h2>
	{#if changes}
		<p>
			{tr('Earlier scan')}: <bdi dir="ltr">{changes.older}</bdi>{when(0)}<br />
			{tr('Later scan')}: <bdi dir="ltr">{changes.newer}</bdi>{when(1)}
		</p>
		{#if changes.other}
			<p class="hint warning">
				{tr(
					'The two scans were run with different commands, so some differences can come from that.'
				)}
			</p>
		{/if}
		{#if changes.unsure}
			<p class="hint">
				{tr('Ports that only one of both scans looked at aren’t in the list: {count}', {
					count: changes.unsure.toLocaleString(language.intl)
				})}
			</p>
		{/if}
		<div class="by">
			<label for="scan-by">{tr('Recognise hosts by')}</label>
			<select id="scan-by" class="input" bind:value={() => desk.by, (by) => void desk.match(by)}>
				<option value="address">{tr('IP address')}</option>
				<option value="mac">MAC</option>
				<option value="name">{tr('Host name')}</option>
			</select>
		</div>
	{/if}
	<DropZone
		paste
		multiple={false}
		variant="compact"
		title={tr('Add a second scan')}
		onreject={(message: string) => (refused = message)}
		onfiles={(files: File[]) => add(files.map(picked))}
	/>
	{#if refused}<p role="alert">{tr(refused)}</p>{/if}
	<TaskStatus task={desk.reading} oncancel={desk.stop} />
</section>
{#if changes}
	{#key changes}
		<Records
			{...desk.records('changes')}
			busy={desk.saving.busy}
			few={0}
			title={uiLabel('Changes')}
			sorts={[
				{ value: 'kind', label: uiLabel('By kind'), down: true },
				{ value: 'host', label: uiLabel('By host'), down: true }
			]}
		>
			{#snippet row(one: Change)}
				<span>
					<strong>{tr(KINDS[one.kind])}</strong>
					<bdi dir="ltr">{one.host}{one.port ? `:${one.port}` : ''}</bdi>
				</span>
				<span class="side"></span>
				{#if one.name}<span class="sub"><bdi dir="ltr">{one.name}</bdi></span>{/if}
				{#if one.before || one.after}
					<span class="sub">
						<bdi dir="ltr">{one.before || '–'} → {one.after || '–'}</bdi>
					</span>
				{/if}
			{/snippet}
		</Records>
	{/key}
{/if}

<style>
	.by {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	label {
		font-size: var(--fs-14);
		font-weight: 550;
	}
	select {
		width: auto;
	}
</style>
