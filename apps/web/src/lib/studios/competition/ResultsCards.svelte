<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { extOf, ToolError, type TFile } from '@tiffin/core';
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
	const fields = ['Rank column', 'Team alias column', 'Score column'];
	let table = $state.raw<Table>();
	let columns = $state([-1, -1, -1]);
	let through = $state(0);
	let approved = $state.raw<Standing[]>();
	let heading = $state<HTMLElement>();
	let error = $state('');
	let status = $state('');
	let generation = 0;
	const selection = $derived.by(() => {
		const data = table;
		if (!data || columns.includes(-1)) return;
		return evaluate(() => standings(data, columns[0]!, columns[1]!, columns[2]!, through));
	});

	function clear(message = '') {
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
			status = `${table.rows.length} team rows loaded.`;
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

<Workspace>
	<PrivacyPanel label="Completed scoreboard" onclear={() => clear()}>
		<h2>Start with final standings</h2>
		<PrivateFile
			{takeFiles}
			title="Drop a completed scoreboard CSV"
			hint="One UTF-8 CSV with headings, up to 1 MiB. Only import results you may share."
			accept={['text/csv', '.csv']}
			onfile={open}
			onreject={clear}
		/>
		<div class="row">
			<Button onclick={sample}>Use fictional results</Button>
			<span role="status">{status}</span>
		</div>
		{#if error}<p role="alert">{error}</p>{/if}
		{#if table}
			<h2>Choose three public columns</h2>
			<div class="mapping">
				{#each fields as field, i (field)}
					<label>
						{field}
						<select class="input" bind:value={columns[i]} onchange={() => (approved = undefined)}>
							<option value={-1}>Choose a column</option>
							{#each table.headers as title, j (j)}
								<option value={j}>{title}</option>
							{/each}
						</select>
					</label>
				{/each}
				<label>
					Ranks to show
					<select class="input" bind:value={through} onchange={() => (approved = undefined)}>
						<option value={0}>All teams</option>
						{#each [3, 5, 10, 20] as n (n)}<option value={n}>Ranks 1–{n}</option>{/each}
					</select>
				</label>
			</div>
			<p class="hint">
				Up to 24 teams per card. Ties keep their original rank and file order. No other columns or
				source headings go on the card.
			</p>
			{#if selection?.error}<p role="alert">{selection.error}</p>{/if}
			{#if selection?.result}
				{@const rows = selection.result}
				<h2>Review {rows.length} {rows.length === 1 ? 'team' : 'teams'}</h2>
				<table aria-label="Public results">
					<thead>
						<tr>
							<th scope="col">Rank</th><th scope="col">Team alias</th><th scope="col">Score</th>
						</tr>
					</thead>
					<tbody>
						{#each rows as row, i (i)}
							<tr><td>{row.rank}</td><td><bdi>{row.alias}</bdi></td><td>{row.score}</td></tr>
						{/each}
					</tbody>
				</table>
				<p>
					Check each value. Use public aliases, not real names or contact details. Nothing will be
					posted.
				</p>
				{#if approved === rows}
					<h2 bind:this={heading} tabindex="-1">Results card preview</h2>
					<CardPreview
						draw={(canvas: HTMLCanvasElement) => drawStandings(canvas, rows)}
						name="ctf-results"
						label="Final standings matching the public results table"
					/>
				{:else}
					<Button variant="primary" onclick={() => approve(rows)}>
						Approve results & make card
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
		text-align: left;
	}
	th:first-child {
		width: 24%;
	}
	th:last-child {
		width: 30%;
	}
	th:last-child,
	td:last-child {
		text-align: right;
	}
	thead {
		background-color: var(--tile);
	}
</style>
