<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { grade, scenes } from '@tiffin/tools/security/practice';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import CardPreview from './CardPreview.svelte';
	import { drawScore } from './cards';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const total = scenes.flatMap((s) => s.fields).filter((field) => field.hide).length;
	let round = $state(0);
	let selected = $state<number[]>([]);
	let checked = $state.raw<ReturnType<typeof grade>>();
	let score = $state(0);
	let heading = $state<HTMLElement>();
	let feedback = $state<HTMLElement>();
	let rejected = $state(false);
	let attempt = $state(0);
	const scene = $derived(scenes[round]!);
	const finished = $derived(checked && round === scenes.length - 1);

	onMount(() => {
		rejected = takeFiles().length > 0;
	});

	async function check() {
		if (checked) return;
		checked = grade(scene.fields, selected);
		score += checked.points;
		await tick();
		feedback?.focus();
	}

	async function changeRound(next: number) {
		if (next === 0) score = 0;
		round = next;
		attempt++;
		selected = [];
		checked = undefined;
		rejected = false;
		await tick();
		heading?.focus();
	}
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Privacy practice')}>
		<div class="row between">
			<span class="eyebrow">
				{tr('Scene {value} of {count} · fictional examples', {
					value: round + 1,
					count: scenes.length
				})}
			</span>
			<Button size="sm" onclick={() => changeRound(0)}>
				{finished ? tr('Play again') : tr('Reset practice')}
			</Button>
		</div>
		{#if rejected}<p role="alert">
				{tr('This activity only uses invented examples. No file was opened.')}
			</p>{/if}
		<h2 tabindex="-1" bind:this={heading}>{tr(scene.title)}</h2>
		<p>{tr(scene.task)}</p>
		<p class="hint">
			{tr(
				'Earn one point for each personal detail marked. Each unnecessary mark costs a point, down to zero per scene. Hints are free.'
			)}
		</p>
		{#key attempt}
			{#if !round}
				<div class="mock" role="group" aria-label={tr('Fictional club screenshot')}>
					<div class="bar"><span aria-hidden="true">● ● ●</span> Corner Club</div>
					<div class="tiles">
						{#each scene.fields as field, i (field.name)}
							<label class="check tile" class:marked={selected.includes(i)}>
								<input type="checkbox" value={i} bind:group={selected} disabled={!!checked} />
								<span>
									<span class="hint">{tr(field.name)}</span><strong>{field.values[0]}</strong>
								</span>
							</label>
						{/each}
					</div>
				</div>
			{:else}
				<table aria-label={tr('Fictional volunteer spreadsheet')}>
					<caption>{tr('Fair rota · mark columns to omit')}</caption>
					<thead>
						<tr>
							{#each scene.fields as field, i (field.name)}
								<th scope="col" class:marked={selected.includes(i)}>
									<label>
										<input type="checkbox" value={i} bind:group={selected} disabled={!!checked} />
										{tr(field.name)}
									</label>
								</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each scene.fields[0]!.values as _, row (row)}
							<tr>
								{#each scene.fields as field, i (field.name)}
									<td class:marked={selected.includes(i)}>{field.values[row]}</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
			{#if !checked}
				<details>
					<summary>{tr('Show a hint')}</summary>
					<p>{tr(scene.hint)}</p>
				</details>
				<div class="row">
					<Button variant="primary" onclick={check}>{tr('Check choices')}</Button>
					<span class="hint">{tr('Graded on this device. No score is stored.')}</span>
				</div>
			{:else}
				<h2 bind:this={feedback} tabindex="-1">
					{tr('Score: {score} / {total}', { score, total })}
				</h2>
				<ul>
					{#each scene.fields as field, i (field.name)}
						<li><strong>{tr(field.name)} · {tr(checked.feedback[i])}.</strong> {tr(field.why)}</li>
					{/each}
				</ul>
				{#if finished}
					<p>{tr('The image includes only your score, not your choices or the answers.')}</p>
					<CardPreview
						draw={(canvas: HTMLCanvasElement) => drawScore(canvas, score, total)}
						label={tr('Privacy practice score: {score} out of {total}', { score, total })}
						name="privacy-score"
					/>
				{:else}
					<Button variant="primary" onclick={() => changeRound(round + 1)}>
						{tr('Next scene')}
					</Button>
				{/if}
			{/if}
		{/key}
	</section>
</Workspace>

<style>
	.panel {
		overflow-wrap: anywhere;
	}
	.mock {
		border: 1px solid var(--line);
		border-radius: var(--r-sheet);
		overflow: hidden;
	}
	.bar,
	caption {
		background: #272459;
		color: #ffffff;
		padding: var(--s-3);
		font-weight: 650;
		text-align: start;
	}
	.bar span {
		color: #73f6d3;
		letter-spacing: 2px;
		font-size: var(--fs-12);
		margin-inline-end: 12px;
	}
	.tiles {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 720px) {
		.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.mock label.check {
		flex-wrap: nowrap;
		border: 2px solid transparent;
	}
	.mock label > span {
		min-width: 0;
	}
	strong {
		display: inline-block;
	}
	.mock strong {
		display: block;
	}
	.mock input {
		flex: none;
	}
	table {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
	}
	th,
	td {
		text-align: center;
		border: 1px solid var(--line-strong);
		padding: var(--s-3) 2px;
		font-size: var(--fs-14);
	}
	th {
		background: var(--tile);
	}
	th label {
		justify-items: center;
		cursor: pointer;
	}
	th input {
		width: 24px;
		height: 24px;
		margin: 0;
	}
	.mock label.marked,
	.marked {
		border-color: var(--accent);
		background: var(--primary-soft);
	}
	summary {
		cursor: pointer;
		min-height: 36px;
		font-weight: 600;
	}
	ul {
		margin: 0;
		padding-inline-start: var(--s-4);
	}
	li + li {
		margin-top: var(--s-2);
	}
</style>
