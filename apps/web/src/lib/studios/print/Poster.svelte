<script lang="ts">
	import { onMount } from 'svelte';
	import { phrase, type TFile, type UiMessage } from '@tiffin/core';
	import { sheetPapers } from '@tiffin/tools/lib/page-art';
	import {
		posterMap,
		posterPlan,
		sharpnessNote,
		sizeOnSheets,
		type PosterPaper
	} from '@tiffin/tools/lib/poster';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { fileError } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { previewUrl } from '../applicants/pdf.js';
	import { evaluate } from '../data/desk.js';
	import BuildDownload from '../design/BuildDownload.svelte';
	import { picked } from '../file-selection.js';
	import Workspace from '../publishing/Workspace.svelte';
	import ActualSize from './ActualSize.svelte';
	import { embedArtwork, openArtwork, type Artwork } from './artwork.js';
	import { homePaper } from './home-paper.js';
	import PageView from './PageView.svelte';
	import { samplePicture } from './sample-picture.js';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	let source = $state.raw<TFile>();
	let art = $state.raw<Artwork>();
	let page = $state(1);
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');

	let by = $state<'size' | 'sheets'>('size');
	let unit = $state<'cm' | 'in'>('cm');
	let wide = $state(60);
	let tall = $state(40);
	/** The side that was typed. The other follows the picture's shape. */
	let lead = $state<'wide' | 'tall'>('wide');
	let across = $state(2);
	let down = $state(2);
	let options = $state<Omit<PosterPaper, 'paper'>>({
		turn: 'auto',
		margin: 5,
		overlap: 10,
		marks: true
	});
	let paper = $state.raw(homePaper());
	let guide = $state(true);

	const each = $derived(unit === 'in' ? 25.4 : 10);
	const aspect = $derived(art ? art.width / art.height : 1.5);
	const sheet = $derived<PosterPaper>({ ...options, paper });
	const show = (mm: number) => Number((mm / each).toFixed(unit === 'in' ? 2 : 1));
	const plan = $derived.by(() =>
		evaluate(() => {
			if (by === 'sheets') {
				const size = sizeOnSheets(across, down, aspect, sheet);
				return posterPlan(size.width, size.height, { ...sheet, turn: size.turn });
			}
			const width = lead === 'wide' ? wide * each : tall * each * aspect;
			return posterPlan(width, width / aspect, sheet);
		})
	);
	const sharp = $derived(
		art?.picture && plan.result ? sharpnessNote(art.picture.stored, plan.result) : undefined
	);
	/** The preview's width on the screen, so its lines and names are as easy to read at any size. */
	let shown = $state(0);
	const map = $derived.by(() => {
		const p = plan.result;
		if (!p) return;
		const pen = p.width / (shown || 640);
		return { width: p.width, height: p.height, ...posterMap(p, { x: 0, y: 0 }, 1, pen) };
	});

	function follow(side: 'wide' | 'tall') {
		lead = side;
		if (side === 'wide') tall = show((wide * each) / aspect);
		else wide = show(tall * each * aspect);
	}

	function setWidth(mm: number) {
		wide = show(mm);
		follow('wide');
	}

	function changeUnit(next: 'cm' | 'in') {
		const mm = (lead === 'wide' ? wide : tall) * each;
		unit = next;
		if (lead === 'wide') wide = show(mm);
		else tall = show(mm);
		follow(lead);
	}

	/** Standard poster sizes, turned to suit the picture. */
	const standard = [
		['A3', 297, 420],
		['A2', 420, 594],
		['A1', 594, 841],
		['A0', 841, 1189]
	] as const;
	const within = (w: number, h: number) =>
		Math.max(Math.min(w, h * aspect), Math.min(h, w * aspect));

	async function open(file: TFile, number = 1) {
		job?.abort();
		const { signal } = (job = new AbortController());
		error = '';
		if (file !== source) art = undefined;
		source = file;
		try {
			const opened = await openArtwork(file, signal, { page: number });
			if (signal.aborted) return;
			art = opened;
			page = number;
			follow(lead);
		} catch (e) {
			if (signal.aborted) return;
			art = undefined;
			error = fileError(e);
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	function clear() {
		job?.abort();
		job = source = art = undefined;
		error = '';
	}

	async function build(signal: AbortSignal, progress: (message: UiMessage) => void) {
		const [picture, p] = [art!, plan.result!];
		progress(phrase('Adding {name}…', { name: picture.name }));
		const { posterPdf } = await import('@tiffin/tools/lib/poster-pdf');
		const embed = (doc: Parameters<typeof embedArtwork>[1]) => embedArtwork(picture, doc);
		const bytes = await posterPdf(p, guide, unit, embed, signal, progress);
		return makeFile('poster.pdf', 'application/pdf', u8Part(bytes));
	}

	onMount(() => {
		const [file] = takeFiles();
		if (file) void open(file);
		return clear;
	});
</script>

<Workspace>
	<DropZone
		{accept}
		multiple={false}
		paste
		title={tr('Drop a picture or PDF')}
		onfiles={([file]: File[]) => file && void open(picked(file))}
		onreject={(message: string) => {
			clear();
			error = message;
		}}
	>
		{#snippet children(choose)}
			<div class="row pick">
				<Button variant={art ? 'secondary' : 'primary'} icon="folder-open" onclick={choose}>
					{art ? tr('Replace') : tr('Choose a picture or PDF')}
				</Button>
				{#if !art && !job}
					<Button icon="play" onclick={async () => open(await samplePicture())}>
						{tr('Try a sample')}
					</Button>
				{/if}
				<span role="status" class="hint">
					{#if job}
						{tr('Opening…')}
					{:else if art?.picture}
						{tr('{name} · {width} × {height} px', {
							name: art.name,
							width: art.width,
							height: art.height
						})}
					{:else if art?.page}
						{tr('{name} · page {page} of {count}', {
							name: art.name,
							page: art.page.number,
							count: art.page.count
						})}
					{:else}
						{tr('JPEG, PNG, WebP, AVIF, HEIC or an unlocked PDF. Not saved to the shelf.')}
					{/if}
				</span>
				{#if job || art}
					<Button size="sm" variant="ghost" icon="x" onclick={clear}>
						{job ? tr('Cancel') : tr('Clear')}
					</Button>
				{/if}
			</div>
		{/snippet}
	</DropZone>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if art}
		<div class="split">
			<section class="card panel follow" aria-label={tr('Poster preview')}>
				{#if plan.result && map}
					{@const p = plan.result}
					<PageView
						whole
						art={map}
						label={tr('The poster, cut into {count} sheets', { count: p.sheets.length })}
					>
						{#snippet behind()}
							<img bind:clientWidth={shown} {@attach previewUrl(art!.preview)} alt="" />
						{/snippet}
					</PageView>
					<p role="status">
						<strong>
							{p.sheets.length === 1
								? tr('1 sheet')
								: tr('{count} sheets: {columns} across × {rows} down', {
										count: p.sheets.length,
										columns: p.columns,
										rows: p.rows
									})}
						</strong>
						· {tr(paper.label)}
						{p.landscape ? tr('landscape') : tr('portrait')}
						· {show(p.width)} × {show(p.height)}
						{unit}
					</p>
					{#if sharp}
						<p class={sharp.warn ? 'warn' : 'hint'}>{tr(sharp.text)}</p>
					{:else}
						<p class="hint">
							{tr(
								'Text and drawings in the PDF stay sharp at any size. Pictures inside it may not.'
							)}
						</p>
					{/if}
					{#key [art, plan, unit, guide]}
						<BuildDownload label={tr('Download poster PDF')} {build} />
					{/key}
					<ActualSize />
					<details>
						<summary>{tr('How to put it together')}</summary>
						<ol>
							<li>
								{p.marks
									? tr(
											'Cut along the solid marks on the left edge of each sheet that has a neighbour on its left, and on the top edge of each that has one above.'
										)
									: tr(
											'Cut off the white edge on the left of each sheet that has a neighbour on its left, and at the top of each that has one above.'
										)}
							</li>
							<li>
								{p.marks && p.overlap
									? tr(
											'Go along each row in order. Glue each sheet over the one before it, with its edge on the dashed marks.'
										)
									: tr(
											'Go along each row in order. Glue each sheet over the one before it, so that the picture lines up.'
										)}
							</li>
							<li>{tr('Join the rows from top to bottom the same way.')}</li>
						</ol>
					</details>
				{:else}
					<p role="alert">{tr(plan.error)}</p>
				{/if}
			</section>
			<section class="card panel" aria-label={tr('Poster settings')}>
				{#if art.page && art.page.count > 1}
					<label>
						{tr('Page to enlarge')}
						<input
							class="input"
							type="number"
							min="1"
							max={art.page.count}
							value={page}
							onchange={(e) => source && void open(source, e.currentTarget.valueAsNumber || 1)}
						/>
					</label>
				{/if}
				<div class="row">
					<Segmented
						label={tr('Set the size by')}
						bind:value={by}
						options={[
							{ value: 'size', label: 'Finished size' },
							{ value: 'sheets', label: 'Number of sheets' }
						]}
					/>
				</div>
				{#if by === 'size'}
					<div class="row" role="group" aria-label={tr('Standard sizes')}>
						{#each standard as [name, w, h] (name)}
							<Button size="sm" onclick={() => setWidth(within(w, h))}>{name}</Button>
						{/each}
					</div>
					<div class="pair">
						<label>
							{unit === 'in' ? tr('Width (in)') : tr('Width (cm)')}
							<input
								class="input"
								type="number"
								min="1"
								step="any"
								bind:value={wide}
								oninput={() => follow('wide')}
							/>
						</label>
						<label>
							{unit === 'in' ? tr('Height (in)') : tr('Height (cm)')}
							<input
								class="input"
								type="number"
								min="1"
								step="any"
								bind:value={tall}
								oninput={() => follow('tall')}
							/>
						</label>
					</div>
					<p class="hint">
						{tr(
							'The picture keeps its shape, so the other side follows. Standard sizes fit inside.'
						)}
					</p>
				{:else}
					<div class="pair">
						<label>
							{tr('Sheets across')}
							<input class="input" type="number" min="1" max="20" bind:value={across} />
						</label>
						<label>
							{tr('Sheets down')}
							<input class="input" type="number" min="1" max="20" bind:value={down} />
						</label>
					</div>
					<p class="hint">{tr('The poster is as large as fits on these sheets.')}</p>
				{/if}
				<label>
					{tr('Measure in')}
					<select
						class="input"
						value={unit}
						onchange={(e) => changeUnit(e.currentTarget.value === 'in' ? 'in' : 'cm')}
					>
						<option value="cm">{tr('Centimetres')}</option>
						<option value="in">{tr('Inches')}</option>
					</select>
				</label>
				<label>
					{tr('Paper in your printer')}
					<select class="input" bind:value={paper}>
						{#each sheetPapers as size (size.label)}
							<option value={size}>{tr(size.label)}</option>
						{/each}
					</select>
				</label>
				<label>
					{tr('Paper direction')}
					<select class="input" bind:value={options.turn}>
						<option value="auto">{tr('Whichever needs fewer sheets')}</option>
						<option value="portrait">{tr('Portrait')}</option>
						<option value="landscape">{tr('Landscape')}</option>
					</select>
				</label>
				<div class="pair">
					<label>
						{tr('Overlap (mm)')}
						<input class="input" type="number" min="0" max="50" bind:value={options.overlap} />
					</label>
					<label>
						{tr('Printer margin (mm)')}
						<input class="input" type="number" min="5" max="40" bind:value={options.margin} />
					</label>
				</div>
				<label class="check">
					<input type="checkbox" bind:checked={options.marks} />{tr('Cut marks and sheet names')}
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={guide} />{tr('First page shows how to join them')}
				</label>
			</section>
		</div>
	{/if}
</Workspace>

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span {
		flex: 1 1 12rem;
		overflow-wrap: anywhere;
	}
	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.warn {
		padding: var(--s-3);
		border-radius: var(--r-input);
		border-inline-start: 3px solid var(--warning);
		background: var(--tile);
	}
	ol {
		margin: 0;
		padding-inline-start: 1.3em;
	}
	summary {
		min-height: 44px;
		padding-block: var(--s-2);
		cursor: pointer;
		font-weight: 550;
	}
</style>
