<script lang="ts">
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import {
		applyPreset,
		paperKinds,
		paperLayout,
		paperName,
		paperPresets,
		type PaperDesign,
		type PaperKind
	} from '@tiffin/tools/lib/paper-maker';
	import type { PdfTextFonts } from '@tiffin/tools/lib/pdf-text';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { assetUrl } from '#lib/paths.js';
	import { evaluate } from '../data/desk.js';
	import BuildDownload from '../design/BuildDownload.svelte';
	import ColourField from '../design/ColourField.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import ActualSize from './ActualSize.svelte';
	import { homePaper } from './home-paper.js';
	import PageView from './PageView.svelte';
	import { showPrintFonts } from './preview-fonts.js';
	import { previewProblem, type PreviewProblem as Problem } from './preview-problem.js';
	import PreviewProblem from './PreviewProblem.svelte';
	import { settle } from './settle.js';
	import SheetFields from './SheetFields.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let paper = $state.raw(homePaper());
	let landscape = $state(false);
	let design = $state(start('graph', 0));
	let preset = $state(0);
	let recoloured = $state(false);
	let pages = $state(1);
	let fonts = $state.raw<PdfTextFonts>();
	let problem = $state.raw<Problem>();
	let tries = $state(0);

	function start(kind: PaperKind, index: number, keep: Partial<PaperDesign> = {}) {
		return applyPreset(kind, paperPresets[kind][index]!, { ...keep, paper, landscape });
	}

	function choose(kind: PaperKind, index: number) {
		const { heading, check, colour, accent } = design;
		design = start(kind, index, { heading, check, ...(recoloured ? { colour, accent } : {}) });
		preset = index;
	}

	/** Each kind in miniature, drawn by the same code as the page. */
	const gaps: Partial<Record<PaperKind, number>> = { music: 4, latin: 1.5, devanagari: 1.5 };
	const sizes: Record<PaperKind, number> = {
		graph: 4,
		ruled: 4,
		dots: 4,
		isometric: 5,
		music: 1.2,
		latin: 3,
		devanagari: 4.5
	};
	const samples = paperKinds.map(({ id, label }) => ({
		id,
		label,
		art: paperLayout({
			...start(id, 0),
			paper: { label: '', w: 40, h: 28 },
			landscape: false,
			...{ top: 2, right: 2, bottom: 2, left: 2 },
			spacing: sizes[id],
			gap: gaps[id] ?? 0,
			weight: 0.3,
			rule: id === 'ruled' ? 9 : 0
		})
	}));

	const kind = $derived(paperKinds.find((k) => k.id === design.kind)!);
	const full = $derived<PaperDesign>({ ...design, paper, landscape });
	const layout = $derived(
		evaluate(() => paperLayout(fonts ? full : { ...full, heading: '' }, fonts))
	);
	const accented = $derived(
		(design.kind === 'ruled' && design.rule > 0) ||
			design.kind === 'latin' ||
			design.kind === 'devanagari'
	);

	// A heading is the only text to measure, so the PDF library waits until there is one.
	$effect(() => {
		void tries;
		const text = design.heading.trim();
		if (!text) {
			fonts = problem = undefined;
			return;
		}
		return settle(async (current) => {
			try {
				const [{ PDFDocument }, { pdfTextFonts }, { requireGlyphs }] = await Promise.all([
					import('@cantoo/pdf-lib'),
					import('@tiffin/tools/lib/pdf-text'),
					import('@tiffin/tools/lib/page-art')
				]);
				const set = await pdfTextFonts(await PDFDocument.create(), { assetUrl }, [text]);
				requireGlyphs(set, [text]);
				await showPrintFonts([text]);
				if (!current()) return;
				fonts = set;
				problem = undefined;
			} catch (e) {
				if (current()) problem = previewProblem(e);
			}
		});
	});

	async function build() {
		const { paperPdf } = await import('@tiffin/tools/lib/paper-pdf');
		const bytes = await paperPdf(full, pages, { assetUrl });
		return makeFile(paperName(full), 'application/pdf', u8Part(bytes));
	}

	onMount(() => void takeFiles());
</script>

<Workspace>
	<section class="card panel">
		<fieldset>
			<legend>{tr('Kind of paper')}</legend>
			<div class="kinds">
				{#each samples as sample (sample.id)}
					<label class="kind">
						<input
							class="visually-hidden"
							type="radio"
							name="paper-kind"
							value={sample.id}
							checked={design.kind === sample.id}
							onchange={() => choose(sample.id, 0)}
						/>
						<span class="face">
							<span class="mini" aria-hidden="true"><PageView art={sample.art} label="" /></span>
							{tr(sample.label)}
						</span>
					</label>
				{/each}
			</div>
		</fieldset>
	</section>
	<div class="split">
		<section class="card panel follow" aria-label={tr('Paper preview')}>
			{#if layout.result}
				<PageView
					whole
					art={layout.result}
					label={tr('{kind} paper preview', { kind: tr(kind.label) })}
				/>
				<p role="status">{tr(layout.result.note)}</p>
				<PreviewProblem bind:problem onretry={() => tries++} />
				{#if !problem}
					{#key [full, pages]}
						<BuildDownload label={tr('Download paper PDF')} {build} />
					{/key}
				{/if}
				<ActualSize />
			{:else}
				<p role="alert">{tr(layout.error)}</p>
			{/if}
		</section>
		<section class="card panel" aria-label={tr('Paper settings')}>
			<label>
				{tr('Start from')}
				<select
					class="input"
					value={preset}
					onchange={(e) => choose(design.kind, +e.currentTarget.value)}
				>
					{#if preset < 0}<option value={-1}>{tr('Your own settings')}</option>{/if}
					{#each paperPresets[design.kind] as option, i (option.label)}
						<option value={i}>{tr(option.label)}</option>
					{/each}
				</select>
			</label>
			<div class="fields" oninput={() => (preset = -1)}>
				<div class="pair">
					<label>
						{tr(kind.spacing)}
						<input
							class="input"
							type="number"
							min={kind.least}
							max={kind.most}
							step="0.05"
							bind:value={design.spacing}
						/>
					</label>
					{#if design.kind === 'music' || design.kind === 'latin' || design.kind === 'devanagari'}
						<label>
							{design.kind === 'music' ? tr('Between staves (mm)') : tr('Between rows (mm)')}
							<input
								class="input"
								type="number"
								min="0"
								max="60"
								step="0.5"
								bind:value={design.gap}
							/>
						</label>
					{:else if design.kind === 'graph'}
						<label>
							{tr('Heavier line every')}
							<select class="input" bind:value={design.every}>
								<option value={0}>{tr('None')}</option>
								{#each [2, 4, 5, 10] as n (n)}
									<option value={n}>{tr('{count} squares', { count: n })}</option>
								{/each}
							</select>
						</label>
					{:else if design.kind === 'ruled'}
						<label>
							{tr('Margin line from left (mm)')}
							<input
								class="input"
								type="number"
								min="0"
								max="150"
								step="1"
								bind:value={design.rule}
							/>
						</label>
					{/if}
				</div>
				{#if design.kind === 'isometric'}
					<label class="check">
						<input type="checkbox" bind:checked={design.dotted} />{tr('Dots only')}
					</label>
				{:else if design.kind === 'music'}
					<label>
						{tr('Staves')}
						<select class="input" bind:value={design.staff}>
							<option value="single">{tr('Five lines')}</option>
							<option value="piano">{tr('Piano pairs')}</option>
							<option value="tab">{tr('Guitar tab, six lines')}</option>
						</select>
					</label>
				{:else if design.kind === 'latin'}
					<label>
						{tr('Guide lines')}
						<select class="input" bind:value={design.guide}>
							<option value="dashed">{tr('Dashed middle line')}</option>
							<option value="solid">{tr('Four solid lines')}</option>
						</select>
					</label>
					<label>
						{tr('Slant lines')}
						<select class="input" bind:value={design.slant}>
							<option value={0}>{tr('None')}</option>
							{#each [80, 70, 55] as n (n)}<option value={n}>{n}°</option>{/each}
						</select>
					</label>
				{/if}
				<fieldset>
					<legend>{tr('Margins (mm)')}</legend>
					<div class="quad">
						<label>
							{tr('Top')}
							<input class="input" type="number" min="0" max="100" bind:value={design.top} />
						</label>
						<label>
							{tr('Bottom')}
							<input class="input" type="number" min="0" max="100" bind:value={design.bottom} />
						</label>
						<label>
							{tr('Left')}
							<input class="input" type="number" min="0" max="100" bind:value={design.left} />
						</label>
						<label>
							{tr('Right')}
							<input class="input" type="number" min="0" max="100" bind:value={design.right} />
						</label>
					</div>
				</fieldset>
				<label>
					{tr('Line width (mm)')}
					<input
						class="input"
						type="number"
						min="0.05"
						max="1.5"
						step="0.05"
						bind:value={design.weight}
					/>
				</label>
			</div>
			<SheetFields bind:paper bind:landscape />
			<ColourField
				label={tr('Line colour')}
				bind:value={
					() => design.colour,
					(value) => {
						design.colour = value;
						recoloured = true;
					}
				}
			/>
			{#if accented}
				<ColourField
					label={design.kind === 'ruled'
						? tr('Margin line colour')
						: design.kind === 'latin' && design.guide === 'solid'
							? tr('Outer line colour')
							: design.kind === 'latin'
								? tr('Baseline colour')
								: tr('Headline colour')}
					bind:value={
						() => design.accent,
						(value) => {
							design.accent = value;
							recoloured = true;
						}
					}
				/>
			{/if}
			<label>
				{tr('Heading (optional)')}
				<input
					class="input"
					dir="auto"
					maxlength="120"
					autocomplete="off"
					placeholder={tr('Name: ________  Date: ________')}
					bind:value={design.heading}
				/>
			</label>
			<label class="check">
				<input type="checkbox" bind:checked={design.check} />
				{tr('Add a 5 cm line to check the print with a ruler')}
			</label>
			<label>
				{tr('Pages')}
				<input class="input" type="number" min="1" max="100" bind:value={pages} />
			</label>
			<p class="hint">
				{tr('Every page is the same. Print two or more to fill both sides of the paper.')}
			</p>
		</section>
	</div>
</Workspace>

<style>
	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		margin-bottom: var(--s-2);
		font-weight: 550;
	}
	.kinds {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 124px), 1fr));
		gap: var(--s-2);
	}
	.kind {
		position: relative;
		cursor: pointer;
	}
	.face {
		display: grid;
		align-content: start;
		gap: var(--s-2);
		height: 100%;
		padding: var(--s-2);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
		text-align: center;
	}
	.kind:hover .face {
		background: var(--tile-hover);
	}
	.kind input:checked + .face {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.kind input:focus-visible + .face {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	/* Inputs stay level when one label takes two lines. */
	.fields div.pair {
		align-items: end;
	}
	.quad {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-3);
	}
</style>
