<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { phrase, ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import {
		drawInk,
		drawPaper,
		handwrite,
		inkOn,
		INKS,
		measureInk,
		PAPERS,
		SHEET_SIZES,
		STYLES,
		TINTS,
		unwritable,
		VARIATIONS,
		WRITING_SIZES,
		type HandwritingOptions,
		type MeasureInk
	} from '@tiffin/tools/lib/handwriting';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { makeFile, throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
	import { writeZip, zipjs } from '@tiffin/tools/lib/zip';
	import { loadAhead } from '#lib/ahead.js';
	import Button from '#lib/ui/Button.svelte';
	import { evaluate } from '../data/desk';
	import BuildDownload from '../design/BuildDownload.svelte';
	import { context, problem, type Intake } from '../publishing/stills.svelte.js';
	import TextSource from '../publishing/TextSource.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import { loadHandwritingFonts } from './handwriting-fonts';

	let { takeFiles, accept }: Intake = $props();

	const SAMPLES = {
		en: 'Notes on evaporation\n\nWater does not have to boil to turn into vapour. A wet floor dries on its own because the fastest particles at the surface keep escaping into the air.\n\nIt happens faster when:\n1. the air is warm\n2. the surface is wide\n3. there is a breeze\n4. the air is dry\n\nThis is why clothes dry quickly on a windy afternoon, and why a clay pot keeps its water cool.',
		hi: 'वाष्पीकरण पर टिप्पणी\n\nपानी को भाप बनने के लिए उबलना ज़रूरी नहीं है। गीला फ़र्श अपने आप सूख जाता है, क्योंकि सतह के सबसे तेज़ कण हवा में निकलते रहते हैं।\n\nयह तब जल्दी होता है जब:\n1. हवा गर्म हो\n2. सतह चौड़ी हो\n3. हवा चल रही हो\n\nइसी कारण मिट्टी के घड़े में पानी ठंडा रहता है।'
	};
	/** Sharp enough to print, and small enough for a phone to draw. */
	const DPI = 200;

	let look = $state<HandwritingOptions & { ink: keyof typeof INKS; tint: keyof typeof TINTS }>({
		style: 'neat',
		paper: 'ruled',
		sheet: 'a4',
		size: 'medium',
		variation: 'natural',
		ink: 'blue',
		tint: 'white'
	});
	let text = $state('');
	let page = $state(0);
	let save = $state<'pdf' | 'page' | 'pages'>('pdf');
	let measure = $state.raw<MeasureInk>();
	let fontError = $state<UiMessage>('');
	let canvas = $state<HTMLCanvasElement>();
	const pdfWriter = () => import('@tiffin/tools/lib/handwriting-pdf');
	/** Room for the preview, in CSS pixels. */
	let room = $state(0);

	const written = $derived(!!text.trim());
	/** An empty page needs no letters, so it's there before they are. */
	const result = $derived(
		evaluate(() => (measure ? handwrite(text, look, measure) : handwrite('', look, () => 0)))
	);
	const count = $derived(result.result?.pages.length ?? 1);
	const shown = $derived(Math.min(page, count - 1));
	const odd = $derived(unwritable(text));

	// About 170 KB of letters, for the first text or ahead of it where there's room.
	onMount(() => loadAhead(load));
	$effect(() => {
		if (written) void show();
	});

	let loading: Promise<void> | undefined;
	function load(): Promise<void> {
		loading ??= loadHandwritingFonts().then(() => {
			measure = measureInk(context(document.createElement('canvas'), 1, 1));
			// Fetched now, so that saving also works offline after one use. A failure is shown when saving.
			void Promise.all([pdfWriter(), zipjs()]).catch(() => {});
		});
		loading.catch(() => (loading = undefined));
		return loading;
	}

	async function show() {
		fontError = '';
		try {
			await load();
		} catch (e) {
			fontError = problem(
				e,
				'The handwriting styles couldn’t load. Open this tool once while online to use it offline.'
			);
		}
	}

	$effect(() => {
		const plan = result.result;
		if (!canvas || !plan || !room) return;
		const { sheet } = plan;
		// Drawn at the size it's shown, so thin lines stay sharp. The whole page fits a desktop window.
		const tall = Math.max(560, innerHeight * 0.85);
		const width = Math.floor(Math.min(room, (tall * sheet.width) / sheet.height));
		const pixels = Math.round(width * Math.min(3, devicePixelRatio || 1));
		const scale = pixels / sheet.width;
		canvas.style.width = `${width}px`;
		const g = context(canvas, pixels, Math.round(sheet.height * scale));
		drawPaper(g, sheet, TINTS[look.tint].colour, scale);
		drawInk(g, plan.pages[shown]!, inkOn(INKS[look.ink].colour, TINTS[look.tint].colour), scale);
	});

	function write(content: string) {
		text = content;
		page = 0;
	}

	async function build(signal: AbortSignal, progress: (message: UiMessage) => void) {
		if (!written) throw new ToolError('Type some text, or start with a sample.');
		if (!measure) {
			progress('Loading the handwriting styles…');
			await load();
			throwIfAborted(signal);
		}
		const plan = result.result;
		if (!plan) throw new ToolError('Type some text, or start with a sample.');
		const { sheet, pages } = plan;
		const ink = INKS[look.ink].colour;
		const tint = TINTS[look.tint].colour;
		const wanted = save === 'page' ? [shown] : pages.map((_, i) => i);
		const scale = DPI / 25.4;
		const target = document.createElement('canvas');
		const width = Math.round(sheet.width * scale);
		const height = Math.round(sheet.height * scale);
		const pdf = save === 'pdf' ? await pdfWriter() : undefined;
		try {
			const masks = [];
			const pictures: TFile[] = [];
			for (const i of wanted) {
				throwIfAborted(signal);
				if (wanted.length > 1)
					progress(phrase('Page {page} of {count}', { page: i + 1, count: wanted.length }));
				const g = context(target, width, height);
				if (!pdf) drawPaper(g, sheet, tint, scale);
				drawInk(g, pages[i]!, pdf ? pdf.MASK_INK : inkOn(ink, tint), scale);
				if (pdf)
					masks.push(await pdf.inkMask(g.getImageData(0, 0, width, height).data, width, height));
				else
					pictures.push(
						makeFile(
							`handwriting-page-${i + 1}.png`,
							'image/png',
							await canvasToBlob(target, 'image/png')
						)
					);
			}
			if (pdf) {
				const bytes = await pdf.handwritingPdf(sheet, tint, ink, masks);
				return makeFile('handwriting.pdf', 'application/pdf', u8Part(bytes));
			}
			if (save === 'page') return pictures[0]!;
			return makeFile(
				'handwriting-pages.zip',
				'application/zip',
				await writeZip(pictures, { level: 'store', signal })
			);
		} finally {
			target.width = target.height = 0;
		}
	}
</script>

{#snippet choice(label: string, key: keyof typeof look, options: Record<string, { label: string }>)}
	<label>
		{label}
		<select class="input" bind:value={look[key]}>
			{#each Object.entries(options) as [value, option] (value)}
				<option {value}>{tr(option.label)}</option>
			{/each}
		</select>
	</label>
{/snippet}

<Workspace>
	<div class="desk">
		<section class="card panel" aria-labelledby="pen-text">
			<h2 id="pen-text">{tr('Your text')}</h2>
			<TextSource
				{takeFiles}
				{accept}
				label={tr('Text to write')}
				value={text}
				maxBytes={100_000}
				onvalue={write}
			/>
			<div class="row">
				<Button size="sm" icon="play" onclick={() => write(SAMPLES.en)}>
					{tr('English sample')}
				</Button>
				<Button size="sm" icon="play" onclick={() => write(SAMPLES.hi)}>
					{tr('Hindi sample')}
				</Button>
			</div>
			{#if odd.length}
				<p class="tile hint" role="status">
					{tr(
						'These characters aren’t in the handwriting styles, so another font draws them: {list}',
						{
							list: odd.slice(0, 12).join('  ')
						}
					)}
				</p>
			{/if}
			<div class="looks">
				{@render choice(tr('Writing style'), 'style', STYLES)}
				{@render choice(tr('Ink'), 'ink', INKS)}
				{@render choice(tr('Paper'), 'paper', PAPERS)}
				{@render choice(tr('Paper colour'), 'tint', TINTS)}
				{@render choice(tr('Page size'), 'sheet', SHEET_SIZES)}
				{@render choice(tr('Writing size'), 'size', WRITING_SIZES)}
				{@render choice(tr('Letter variation'), 'variation', VARIATIONS)}
			</div>
			<p class="hint">
				{tr('Flowing is for Latin letters. Hindi always uses Neat print.')}
			</p>
		</section>
		<section class="card panel" aria-labelledby="pen-pages">
			<h2 id="pen-pages">{tr('Pages')}</h2>
			{#if fontError}
				<p role="alert">{tr(fontError)}</p>
				<div class="row">
					<Button icon="rotate-ccw" onclick={show}>{tr('Try again')}</Button>
				</div>
			{:else if result.error}
				<p role="alert">{tr(result.error)}</p>
			{:else}
				<div
					class="stage"
					role="img"
					aria-label={written && measure
						? tr('Page {page} of {count}: your text in handwriting style', {
								page: shown + 1,
								count
							})
						: tr('An empty page')}
				>
					<div class="room" bind:clientWidth={room}>
						<canvas class="page" bind:this={canvas}></canvas>
					</div>
				</div>
				{#if count > 1}
					<div class="row between">
						<Button
							size="sm"
							icon="chevron-left"
							aria-label={tr('Previous page')}
							disabled={!shown}
							onclick={() => (page = shown - 1)}
						/>
						<span role="status">{tr('Page {page} of {count}', { page: shown + 1, count })}</span>
						<Button
							size="sm"
							icon="chevron-right"
							aria-label={tr('Next page')}
							disabled={shown === count - 1}
							onclick={() => (page = shown + 1)}
						/>
					</div>
				{/if}
				{#if written && !measure}
					<p role="status" class="hint">{tr('Loading the handwriting styles…')}</p>
				{/if}
				{#if written}
					<label>
						{tr('Save as')}
						<select class="input" bind:value={save}>
							<option value="pdf">{tr('PDF with every page')}</option>
							<option value="page">{tr('PNG picture of this page')}</option>
							<option value="pages" disabled={count < 2}>
								{tr('PNG pictures of every page (ZIP)')}
							</option>
						</select>
					</label>
					<BuildDownload label={tr('Download')} {build} />
				{:else}
					<p class="hint">{tr('Type some text, or start with a sample.')}</p>
				{/if}
			{/if}
			<p class="hint">
				{tr(
					'The writing is made by a computer from two fonts. Don’t use it for work that must be written by hand.'
				)}
			</p>
		</section>
	</div>
</Workspace>

<style>
	/* The page gets the wider column here: it's what people came to see. */
	.desk {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
	}
	@media (min-width: 900px) {
		.desk {
			grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
		}
	}
	.looks {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.2rem), 1fr));
		gap: var(--s-3);
	}
	.desk :global(textarea.input) {
		font-family: inherit;
	}
	.stage {
		padding: clamp(0px, 2vw, var(--s-4));
	}
	.room {
		display: grid;
		justify-items: center;
		width: 100%;
	}
	.stage .room canvas.page {
		max-height: none;
		box-shadow: var(--shadow-1);
	}
</style>
