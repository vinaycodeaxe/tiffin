<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { ToolError, messageDetail, type TFile, type UiMessage } from '@tiffin/core';

	import type { Table } from '@tiffin/tools/lib/table';
	import { chartSeries, MAX_POINTS } from '@tiffin/tools/lib/table-analysis';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import { drawChart, type ChartStyle } from './data/chart';
	import { numericColumn } from './data/columns';
	import { evaluate } from './data/desk';
	import { studioDownloads } from './downloads';
	import DataDesk from './DataDesk.svelte';
	import TableInput from './data/TableInput.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	const downloads = studioDownloads();
	const example = 'Month,Change\nJan,13\nFeb,-2\nMar,7\nApr,\nMay,11';
	let table = $state.raw<Table>();
	let label = $state(-1);
	let value = $state(0);
	let chart = $state<ChartStyle>('bar');
	let canvas = $state<HTMLCanvasElement>();
	let previewWidth = $state(0);
	const compact = $derived(previewWidth < 480);
	let drawingError = $state<UiMessage>('');
	let exportError = $state<UiMessage>('');
	let saving = $state(false);
	let generation = 0;

	const plot = $derived.by(() => {
		const data = table;
		return data && evaluate(() => chartSeries(data, label, value));
	});
	const labelName = $derived(table?.headers[label] ?? 'Row number');
	const title = $derived(`${table?.headers[value]} by ${labelName}`);

	function load(data: Table) {
		table = data;
		value = numericColumn(data);
		label = value === 0 ? -1 : 0;
	}

	$effect(() => {
		const target = canvas;
		const series = plot?.result;
		if (!target || !series) return;
		drawingError = '';
		exportError = '';
		try {
			drawChart(target, series, chart, title, compact);
		} catch (e) {
			if (!(e instanceof ToolError)) throw e;
			drawingError = messageDetail(e);
		}
		return () => {
			generation++;
			downloads.reset();
			saving = false;
			target.width = target.height = 0;
		};
	});

	async function save() {
		if (!canvas) return;
		const id = ++generation;
		saving = true;
		exportError = '';
		try {
			const png = await canvasToBlob(canvas, 'image/png');
			if (id === generation) downloads.save(makeFile('table-chart.png', 'image/png', png));
		} catch {
			if (id === generation) exportError = 'Could not save the PNG. Please try again.';
		} finally {
			if (id === generation) saving = false;
		}
	}
</script>

<DataDesk>
	<TableInput
		{takeFiles}
		{accept}
		action={tr('Make chart')}
		{example}
		ontable={load}
		onclear={() => {
			table = undefined;
			value = 0;
			label = -1;
		}}
	/>
	<section class="card pane" aria-labelledby="chart-heading">
		<h2 id="chart-heading">{tr('Chart preview')}</h2>
		{#if table}
			<div class="actions no-print">
				<Segmented
					label={tr('Chart style')}
					bind:value={chart}
					options={[
						{ value: 'bar', label: 'Bar chart' },
						{ value: 'line', label: 'Line chart' }
					]}
				/>
			</div>
			<div class="fields no-print">
				<label>
					{tr('Label column')}
					<select class="input" bind:value={label}>
						<option value={-1}>{tr('Row number')}</option>
						{#each table.headers as name, i (i)}<option value={i}>{name}</option>{/each}
					</select>
				</label>
				<label>
					{tr('Value column')}
					<select class="input" bind:value>
						{#each table.headers as name, i (i)}<option value={i}>{name}</option>{/each}
					</select>
				</label>
			</div>
		{/if}
		{#if plot?.error}
			<p role="alert">{tr(plot.error)}</p>
		{:else if table && plot?.result}
			{@const series = plot.result}
			<p role="status" class="hint">
				{tr(
					'{value} of {count} rows plotted. {missing} {value2} for blank, non-numeric or out-of-range values. A dot at zero means zero.',
					{
						value: series.points.length - series.missing,
						count: series.points.length,
						missing: series.missing,
						value2: series.missing === 1 ? tr('gap') : tr('gaps')
					}
				)}
			</p>
			<div
				bind:clientWidth={previewWidth}
				hidden={!!drawingError}
				role="img"
				aria-label={tr('{value}: {title}. Values in the table below.', {
					value: chart === 'bar' ? tr('Bar chart') : tr('Line chart'),
					title
				})}
			>
				<canvas bind:this={canvas} aria-hidden="true"></canvas>
			</div>
			{#if drawingError}
				<p role="alert">{tr(drawingError)}</p>
			{:else}
				<div class="actions no-print">
					<Button variant="primary" icon="download" onclick={save} disabled={saving} busy={saving}>
						{tr('Download PNG')}
					</Button>
				</div>
				{#if exportError}<p role="alert">{tr(exportError)}</p>{/if}
			{/if}
			<h3>{tr('Chart values')}</h3>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Plotted data')} tabindex="0">
				<table aria-label={tr('Chart values')}>
					<thead>
						<tr>
							<th scope="col">{labelName}</th><th class="num" scope="col">
								{table.headers[value]}
							</th>
						</tr>
					</thead>
					<tbody>
						{#each series.points as point, i (i)}
							<tr>
								<th scope="row">{point.label}</th><td class="num">{point.value ?? tr('Gap')}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p>
				{tr(
					'Choose a label and a numeric column to plot up to {MAX_POINTS} rows. Negative values appear below zero. Blank and non-numeric cells leave gaps.',
					{ MAX_POINTS }
				)}
			</p>
		{/if}
		<p class="hint muted">
			{tr(
				'Use plain decimal or scientific notation (nonzero magnitudes 1e-100 to 1e100). The image shortens or spaces out labels to fit. The table shows them in full, using row numbers for empty labels.'
			)}
		</p>
		<!-- Hidden, not removed: a saved style applies once, not again with every table. -->
		<div hidden={!table}>
			<ToolSettings
				tool="data.table-chart"
				label={tr('chart style')}
				values={{ chart }}
				onrestore={(s: SafeSettings) => (chart = s.chart ?? chart)}
			/>
		</div>
	</section>
</DataDesk>

<style>
	canvas {
		width: 100%;
		height: auto;
		border-radius: var(--r-input);
		border: 1px solid var(--line);
	}
</style>
