<script lang="ts">
	import {
		cardGrids,
		cardPages,
		cardSize,
		type Card,
		type CardStyle
	} from '@tiffin/tools/lib/flashcards';
	import { fileTitle } from '@tiffin/tools/lib/names';
	import type { PageArt } from '@tiffin/tools/lib/page-art';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { assetUrl } from '#lib/paths.js';
	import BuildDownload from '../design/BuildDownload.svelte';
	import ActualSize from './ActualSize.svelte';
	import { homePaper } from './home-paper.js';
	import PageView from './PageView.svelte';
	import { showPrintFonts } from './preview-fonts.js';
	import { previewProblem, type PreviewProblem as Problem } from './preview-problem.js';
	import PreviewProblem from './PreviewProblem.svelte';
	import { settle } from './settle.js';
	import SheetFields from './SheetFields.svelte';

	let { cards, name }: { cards: Card[]; name: string } = $props();
	let grid = $state(3);
	let paper = $state.raw(homePaper());
	let landscape = $state(false);
	let flip = $state<'long' | 'short'>('long');
	let lines = $state(true);
	const style = $derived<CardStyle>({ ...cardGrids[grid]!, paper, landscape, flip, lines });
	const size = $derived(cardSize(style));
	const sheets = $derived(Math.ceil(cards.length / (style.columns * style.rows)));
	let pages = $state.raw<PageArt[]>();
	let long = $state.raw<number[]>([]);
	let problem = $state.raw<Problem>();
	let tries = $state(0);

	$effect(() => {
		void tries;
		const [deck, s] = [cards, style];
		return settle(async (current) => {
			const texts = deck.flatMap((c) => [c.front, c.back]);
			try {
				const [{ PDFDocument }, { pdfTextFonts }, { requireGlyphs }] = await Promise.all([
					import('@cantoo/pdf-lib'),
					import('@tiffin/tools/lib/pdf-text'),
					import('@tiffin/tools/lib/page-art')
				]);
				const fonts = await pdfTextFonts(await PDFDocument.create(), { assetUrl }, texts);
				requireGlyphs(
					fonts,
					texts.map((t) => t.replace(/\n/g, ' '))
				);
				await showPrintFonts(texts);
				if (!current()) return;
				({ pages, long } = cardPages(deck, s, fonts));
				problem = undefined;
			} catch (e) {
				if (!current()) return;
				pages = undefined;
				problem = previewProblem(e);
			}
		}, 150);
	});

	async function build() {
		const { cardsPdf } = await import('@tiffin/tools/lib/flashcard-pdf');
		const bytes = await cardsPdf(cards, style, { assetUrl });
		return makeFile(`${fileTitle(name, 'flashcards')}.pdf`, 'application/pdf', u8Part(bytes));
	}
</script>

<div class="split">
	<section class="card panel follow" aria-label={tr('Print preview')}>
		<PreviewProblem bind:problem onretry={() => tries++} />
		{#if pages?.length}
			<div class="sides">
				<figure>
					<PageView art={pages[0]!} label={tr('Fronts on the first sheet')} />
					<figcaption>{tr('Fronts')}</figcaption>
				</figure>
				<figure>
					<PageView art={pages[1]!} label={tr('Backs on the first sheet')} />
					<figcaption>{tr('Backs')}</figcaption>
				</figure>
			</div>
			<p role="status">
				{sheets === 1
					? tr('1 sheet, printed on both sides')
					: tr('{count} sheets, printed on both sides', { count: sheets })}
				· {tr('cards of {width} × {height} mm', {
					width: Math.round(size.width),
					height: Math.round(size.height)
				})}
			</p>
			{#if long.length}
				<p role="alert">
					{tr(
						'Too much text for this size on card {cards}. Print fewer cards on each sheet, or shorten it.',
						{
							cards: long
								.slice(0, 8)
								.map((i) => i + 1)
								.join(', ')
						}
					)}
				</p>
			{:else}
				{#key [cards, name, style]}
					<BuildDownload label={tr('Download cards PDF')} {build} />
				{/key}
			{/if}
			<ActualSize />
		{:else if !problem}
			<div class="stage" aria-busy="true"><p class="hint">{tr('Preparing the preview…')}</p></div>
		{/if}
	</section>
	<section class="card panel" aria-label={tr('Print settings')}>
		<label>
			{tr('Cards on each sheet')}
			<select class="input" bind:value={grid}>
				{#each cardGrids as option, i (i)}
					{@const each = cardSize({ ...option, paper, landscape })}
					<option value={i}>
						{tr('{count} cards, {width} × {height} mm', {
							count: option.columns * option.rows,
							width: Math.round(each.width),
							height: Math.round(each.height)
						})}
					</option>
				{/each}
			</select>
		</label>
		<SheetFields bind:paper bind:landscape />
		<label>
			{tr('Your printer flips on the')}
			<select class="input" bind:value={flip}>
				<option value="long">{tr('Long edge')}</option>
				<option value="short">{tr('Short edge')}</option>
			</select>
		</label>
		<p class="hint">
			{tr(
				'Choose the same edge in the print dialog. If the backs come out upside down, choose the other one here. Try one sheet first.'
			)}
		</p>
		<label class="check">
			<input type="checkbox" bind:checked={lines} />{tr('Cut lines on the fronts')}
		</label>
	</section>
</div>

<style>
	.sides {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
		gap: var(--s-4);
	}
	figure {
		margin: 0;
		text-align: center;
	}
	figcaption {
		margin-top: var(--s-2);
		color: var(--muted);
		font-size: var(--fs-14);
	}
</style>
