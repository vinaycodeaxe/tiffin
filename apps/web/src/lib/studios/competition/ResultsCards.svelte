<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, tick } from 'svelte';
	import { phrase, extOf, ToolError, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import { scoreboard, standings, type Standing } from '@tiffin/tools/data/standings';
	import { MAX_INPUT } from '@tiffin/tools/lib/csv-check';
	import type { Table } from '@tiffin/tools/lib/table';
	import { readUtf8 } from '@tiffin/tools/security/private-text';
	import Button from '#lib/ui/Button.svelte';
	import { evaluate } from '../data/desk';
	import PrivateFile from '../PrivateFile.svelte';
	import PrivacyPanel from '../PrivacyPanel.svelte';
	import { problem } from '../publishing/stills.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import CardPreview from './CardPreview.svelte';
	import { drawStandings } from './cards';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const example =
		'Place,Crew,Points\n1,"Kites, East",1250\n2,Sea Glass,900\n2,Paper Suns,900\n4,Fern,0';
	const fields = [uiLabel('Rank column'), uiLabel('Team alias column'), uiLabel('Score column')];
	let table = $state.raw<Table>();
	let columns = $state([-1, -1, -1]);
	let through = $state(0);
	let approved = $state.raw<Standing[]>();
	let heading = $state<HTMLElement>();
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	let generation = 0;
	const selection = $derived.by(() => {
		const data = table;
		if (!data || columns.includes(-1)) return;
		return evaluate(() => standings(data, columns[0]!, columns[1]!, columns[2]!, through));
	});

	function clear(message: UiMessage = '') {
		generation++;
		error = message;
		status = '';
		approved = table = undefined;
		columns = [-1, -1, -1];
		through = 0;
	}
	onDestroy(clear);

	async function open(file: TFile) {
		clear();
		const id = generation;
		status = 'Reading CSV…';
		try {
			if (extOf(file.name) !== 'csv' && file.type !== 'text/csv')
				throw new ToolError('Choose a CSV file.');
			const text = await readUtf8(file.blob, MAX_INPUT);
			if (id !== generation) return;
			table = scoreboard(text);
			status = phrase('{count} team rows loaded.', { count: table.rows.length });
		} catch (e) {
			if (id === generation) clear(problem(e, 'Could not read this CSV. Choose it again.'));
		}
	}

	function sample() {
		clear();
		table = scoreboard(example);
		status = 'Fictional results loaded.';
	}

	async function approve(rows: Standing[]) {
		approved = rows;
		await tick();
		heading?.focus();
	}
</script>

{#snippet fictional()}
	<Button size="lg" onclick={sample}>{tr('Use fictional results')}</Button>
{/snippet}

<Workspace>
	<PrivacyPanel
		label={tr('Completed scoreboard')}
		onclear={table || error ? () => clear() : undefined}
	>
		<h2>{tr('Start with final standings')}</h2>
		<PrivateFile
			{takeFiles}
			variant={table ? 'compact' : 'hero'}
			title={table ? tr('Choose another file') : tr('Add a {formats} file', { formats: 'CSV' })}
			hint={tr('One UTF-8 CSV with headings, up to 1 MiB. Only import results you may share.')}
			accept={['text/csv', '.csv']}
			onfile={open}
			onreject={clear}
			alternate={table ? undefined : fictional}
		/>
		{#if status}<p role="status">{tr(status)}</p>{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		{#if table}
			<h2>{tr('Choose three public columns')}</h2>
			<div class="mapping">
				{#each fields as field, i (field)}
					<label>
						{tr(field)}
						<select class="input" bind:value={columns[i]} onchange={() => (approved = undefined)}>
							<option value={-1}>{tr('Choose a column')}</option>
							{#each table.headers as title, j (j)}
								<option value={j}>{title}</option>
							{/each}
						</select>
					</label>
				{/each}
				<label>
					{tr('Ranks to show')}
					<select class="input" bind:value={through} onchange={() => (approved = undefined)}>
						<option value={0}>{tr('All teams')}</option>
						{#each [3, 5, 10, 20] as n (n)}<option value={n}>
								{tr('Ranks 1–{count}', { count: n })}
							</option>{/each}
					</select>
				</label>
			</div>
			<p class="hint">
				{tr(
					'Up to 24 teams per card. Ties keep their original rank and file order. No other columns or source headings go on the card.'
				)}
			</p>
			{#if selection?.error}<p role="alert">{tr(selection.error)}</p>{/if}
			{#if selection?.result}
				{@const rows = selection.result}
				<h2>
					{tr('Review {count} {value}', {
						count: rows.length,
						value: rows.length === 1 ? tr('team') : tr('teams')
					})}
				</h2>
				<table aria-label={tr('Public results')}>
					<thead>
						<tr>
							<th scope="col">{tr('Rank')}</th><th scope="col">{tr('Team alias')}</th><th
								scope="col"
							>
								{tr('Score')}
							</th>
						</tr>
					</thead>
					<tbody>
						{#each rows as row, i (i)}
							<tr><td>{row.rank}</td><td><bdi>{row.alias}</bdi></td><td>{row.score}</td></tr>
						{/each}
					</tbody>
				</table>
				<p>
					{tr(
						'Check each value. Use public aliases, not real names or contact details. Nothing will be posted.'
					)}
				</p>
				{#if approved === rows}
					<h2 bind:this={heading} tabindex="-1">{tr('Results card preview')}</h2>
					<CardPreview
						draw={(canvas: HTMLCanvasElement) => drawStandings(canvas, rows)}
						name="ctf-results"
						label={tr('Final standings matching the public results table')}
					/>
				{:else}
					<Button variant="primary" onclick={() => approve(rows)}>
						{tr('Approve results & make card')}
					</Button>
				{/if}
			{/if}
		{/if}
	</PrivacyPanel>
</Workspace>

<style>
	.mapping {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
	}
	table {
		font-variant-numeric: tabular-nums;
		table-layout: fixed;
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: var(--s-2);
		border-bottom: 1px solid var(--line);
		text-align: start;
	}
	th:first-child {
		width: 24%;
	}
	th:last-child {
		width: 30%;
	}
	th:last-child,
	td:last-child {
		text-align: end;
	}
	thead {
		background-color: var(--tile);
	}
</style>
