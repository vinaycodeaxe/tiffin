<script lang="ts">
	import { onMount } from 'svelte';
	import { ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import { fileTitle } from '@tiffin/tools/lib/names';
	import { makeFile, u8Part } from '@tiffin/tools/lib/util';
	import {
		directions,
		GRID,
		makePuzzle,
		MAX_WORDS,
		puzzleText,
		readWords,
		suggestedSize,
		type Puzzle
	} from '@tiffin/tools/lib/word-search';
	import type { PuzzleSheets, PuzzleStyle } from '@tiffin/tools/lib/word-search-sheet';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import BuildDownload from '../design/BuildDownload.svelte';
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
	const examples = [
		{
			label: 'English sample',
			title: 'Animals',
			words:
				'tiger\nelephant\npeacock\nleopard\nmonkey\nrhino\ncobra\nbear\nwolf\ncrane\ndeer\nlion'
		},
		{
			label: 'Hindi sample',
			title: 'जानवर और पक्षी',
			words: 'मोर\nहाथी\nबाघ\nखरगोश\nचिड़िया\nबंदर\nगिलहरी\nकबूतर\nतितली\nमछली'
		}
	];
	let text = $state('');
	let letters = $state<'upper' | 'lower'>('upper');
	let columns = $state(12);
	let rows = $state(12);
	let across = $state(true);
	let down = $state(true);
	let diagonal = $state(false);
	let backwards = $state(false);
	let title = $state('');
	let note = $state('');
	let ruled = $state(false);
	let paper = $state.raw(homePaper());
	let landscape = $state(false);
	let shuffle = $state(0);
	let view = $state<'puzzle' | 'answers'>('puzzle');

	let made = $state.raw<{ puzzle: Puzzle; repeated: string[]; short: string[]; size: number }>();
	let sheets = $state.raw<PuzzleSheets>();
	let error = $state<UiMessage>('');
	let problem = $state.raw<Problem>();
	let tries = $state(0);
	const puzzle = $derived(made?.puzzle.words.length ? made.puzzle : undefined);
	const style = $derived<PuzzleStyle>({ paper, landscape, title, note, ruled });
	const roomier = $derived(!!made && Math.min(columns, rows) < made.size);

	$effect(() => {
		const options = { columns, rows, across, down, diagonal, backwards };
		const [input, form, locale] = [text, letters, language.current];
		void shuffle;
		return settle(() => {
			error = '';
			try {
				const { words, repeated, short } = readWords(input, form, locale);
				made =
					words.length || repeated.length || short.length
						? {
								puzzle: makePuzzle(words, options),
								repeated,
								short,
								size: suggestedSize(words)
							}
						: undefined;
			} catch (e) {
				made = undefined;
				if (!(e instanceof ToolError)) throw e;
				error = e.detail;
			}
		}, 300);
	});

	async function sheetTools() {
		const [{ PDFDocument }, sheet] = await Promise.all([
			import('@cantoo/pdf-lib'),
			import('@tiffin/tools/lib/word-search-sheet')
		]);
		return { PDFDocument, ...sheet };
	}

	$effect(() => {
		void tries;
		const [p, s] = [puzzle, style];
		if (!p) {
			sheets = problem = undefined;
			return;
		}
		return settle(async (current) => {
			try {
				const { PDFDocument, puzzleFonts, puzzleSheets, puzzleTexts } = await sheetTools();
				const fonts = await puzzleFonts(await PDFDocument.create(), p, s, { assetUrl });
				await showPrintFonts(puzzleTexts(p, s), true);
				if (!current()) return;
				sheets = puzzleSheets(p, s, fonts);
				problem = undefined;
			} catch (e) {
				if (!current()) return;
				sheets = undefined;
				problem = previewProblem(e);
			}
		}, 120);
	});

	async function build() {
		const { puzzlePdf } = await sheetTools();
		const bytes = await puzzlePdf(puzzle!, style, { assetUrl });
		return makeFile(`${fileTitle(title, 'word-search')}.pdf`, 'application/pdf', u8Part(bytes));
	}

	function example(index: number) {
		const { title: name, words } = examples[index]!;
		title = name;
		text = words;
		columns = rows = 12;
	}

	onMount(() => void takeFiles());
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Words and title')}>
		<div class="pair">
			<div class="fields">
				<label>
					{tr('Words, one on each line')}
					<textarea
						class="input"
						dir="auto"
						rows="8"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						placeholder={tr('Type or paste up to {most} words', { most: MAX_WORDS })}
						bind:value={text}></textarea>
				</label>
				<div class="row">
					{#each examples as sample, i (sample.label)}
						<Button size="sm" icon="play" onclick={() => example(i)}>{tr(sample.label)}</Button>
					{/each}
					{#if text}
						<Button size="sm" variant="ghost" icon="x" onclick={() => (text = '')}>
							{tr('Clear words')}
						</Button>
					{/if}
				</div>
			</div>
			<div class="fields">
				<label>
					{tr('Title (optional)')}
					<input class="input" dir="auto" maxlength="120" autocomplete="off" bind:value={title} />
				</label>
				<label>
					{tr('Line under the title (optional)')}
					<input
						class="input"
						dir="auto"
						maxlength="200"
						autocomplete="off"
						placeholder={tr('Name: ________  Date: ________')}
						bind:value={note}
					/>
				</label>
				<label>
					{tr('Letters')}
					<select class="input" bind:value={letters}>
						<option value="upper">{tr('Capitals')}</option>
						<option value="lower">{tr('Small letters')}</option>
					</select>
				</label>
			</div>
		</div>
	</section>
	<div class="split">
		<section class="card panel follow" aria-label={tr('Puzzle preview')}>
			{#if puzzle}
				<div class="row between">
					<Segmented
						label={tr('Page to show')}
						bind:value={view}
						options={[
							{ value: 'puzzle', label: 'Puzzle' },
							{ value: 'answers', label: 'Answers' }
						]}
					/>
					<Button icon="refresh-cw" onclick={() => shuffle++}>{tr('New puzzle')}</Button>
				</div>
			{/if}
			{#if error}<p role="alert">{tr(error)}</p>{/if}
			<PreviewProblem bind:problem onretry={() => tries++} />
			{#if made}
				{@const { missing, notes } = made.puzzle}
				{#if missing.length}
					<div class="tile" role="status">
						<p>
							<strong>
								{missing.length === 1
									? tr('One word doesn’t fit')
									: tr('{count} words don’t fit', { count: missing.length })}
							</strong>
						</p>
						<ul>
							{#each missing as word (word.text)}
								<li>
									<bdi>{word.text}</bdi> — {word.long
										? tr('longer than the grid')
										: tr('no room left')}
								</li>
							{/each}
						</ul>
						{#if roomier}
							<Button size="sm" onclick={() => (columns = rows = made!.size)}>
								{tr('Use a {size} × {size} grid', { size: made.size })}
							</Button>
						{/if}
					</div>
				{/if}
				{#if made.short.length || made.repeated.length || notes.length}
					<ul class="hint">
						{#if made.short.length}
							<li>
								{tr('Too short to hide: {words}. Use at least two letters.', {
									words: made.short.join(', ')
								})}
							</li>
						{/if}
						{#if made.repeated.length}
							<li>{tr('Listed once: {words}.', { words: made.repeated.join(', ') })}</li>
						{/if}
						{#each notes as message, i (i)}<li>{tr(message)}</li>{/each}
					</ul>
				{/if}
			{/if}
			{#if sheets && puzzle}
				<PageView
					whole
					art={sheets[view]}
					label={view === 'puzzle'
						? tr('Puzzle with {count} hidden words', { count: puzzle.words.length })
						: tr('Answers, with each word circled')}
				/>
				<p role="status">
					{tr('{count} words hidden in {columns} × {rows} letters, {size} mm squares', {
						count: puzzle.words.length,
						columns: puzzle.columns,
						rows: puzzle.rows,
						size: Number(sheets.cell.toFixed(1))
					})}
					· {tr('answers on page 2')}
				</p>
				{#if sheets.cell < 5}
					<p class="hint">
						{tr('These squares are small for young children. Use fewer columns or larger paper.')}
					</p>
				{/if}
				{#key [puzzle, style]}
					<BuildDownload label={tr('Download puzzle PDF')} {build} />
				{/key}
				<ActualSize />
				<details>
					<summary>{tr('Answers as text')}</summary>
					<ul>
						{#each puzzle.words as word (word.text)}
							<li>
								<bdi>{word.text}</bdi> — {tr('row {row}, column {column}, going {direction}', {
									row: word.row + 1,
									column: word.column + 1,
									direction: tr(directions[word.direction])
								})}
							</li>
						{/each}
					</ul>
					<CopyButton label={tr('Copy puzzle as text')} text={() => puzzleText(puzzle)} />
				</details>
			{:else if puzzle && !problem}
				<div class="stage" aria-busy="true"><p class="hint">{tr('Preparing the preview…')}</p></div>
			{:else if !made && !error}
				<div class="stage">
					<p class="hint">{tr('Add a few words to see your puzzle here.')}</p>
				</div>
			{/if}
		</section>
		<section class="card panel" aria-label={tr('Puzzle settings')}>
			<div class="pair">
				<label>
					{tr('Columns')}
					<input
						class="input"
						type="number"
						min={GRID.least}
						max={GRID.most}
						bind:value={columns}
					/>
				</label>
				<label>
					{tr('Rows')}
					<input class="input" type="number" min={GRID.least} max={GRID.most} bind:value={rows} />
				</label>
			</div>
			<fieldset>
				<legend>{tr('Words can run')}</legend>
				<label class="check"><input type="checkbox" bind:checked={across} />{tr('Across')}</label>
				<label class="check"><input type="checkbox" bind:checked={down} />{tr('Down')}</label>
				<label class="check">
					<input type="checkbox" bind:checked={diagonal} />{tr('Diagonally')}
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={backwards} />{tr('Backwards too')}
				</label>
			</fieldset>
			<SheetFields bind:paper bind:landscape />
			<label class="check">
				<input type="checkbox" bind:checked={ruled} />{tr('Lines between the letters')}
			</label>
		</section>
	</div>
</Workspace>

<style>
	.tile {
		display: grid;
		justify-items: start;
		gap: var(--s-2);
	}
	ul {
		margin: 0;
		padding-inline-start: 1.2em;
	}
	fieldset {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr));
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-weight: 550;
	}
	summary {
		min-height: 44px;
		padding-block: var(--s-2);
		cursor: pointer;
		font-weight: 550;
	}
	details ul {
		margin-bottom: var(--s-3);
	}
</style>
