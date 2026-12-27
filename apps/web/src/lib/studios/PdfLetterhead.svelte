<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		parsePageRanges,
		renameFile,
		sniffBlob,
		ToolError,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import type { PDFDocument } from '@cantoo/pdf-lib';

	import { readMetadata, withoutMetadata } from '@tiffin/tools/lib/exif';
	import {
		addLetterhead,
		letterheadPdf,
		type LetterheadOptions,
		type LetterheadReport,
		type Spot,
		type Stationery,
		type StationerySource
	} from '@tiffin/tools/lib/pdf-letterhead';
	import { loadUnlockedPdf, savePdf } from '@tiffin/tools/lib/pdf';
	import { visiblePage } from '@tiffin/tools/lib/pdf-edit';
	import { singlePage } from '@tiffin/tools/lib/pdf-print-colours';
	import { available, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { closePdfjs, openPdfjs, renderPage } from '@tiffin/tools/lib/pdfjs';
	import { bytesOf } from '@tiffin/tools/lib/util';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { fileError, pagePreview, previewUrl } from './applicants/pdf';
	import { picked } from './file-selection';
	import { letterheadLimits } from './pdf-tools';
	import PdfIntake from './PdfIntake.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const limits = letterheadLimits;
	const PICTURES = ['image/png', 'image/jpeg', 'image/webp'];
	const ACCEPT = ['application/pdf', ...PICTURES];

	interface Sheet {
		name: string;
		/** One for each page of a PDF, or one for a picture. */
		pages: StationerySource[];
		/** Much wider than tall: a header or footer rather than a whole sheet. */
		strip: boolean;
	}

	let documents = $state.raw<ReviewPdf[]>([]);
	let sheet = $state.raw<Sheet>();
	let second = $state.raw<Sheet>();
	let place = $state<LetterheadOptions['place']>('behind');
	let spot = $state<Spot>('page');
	let follow = $state<'same' | 'second' | 'other' | 'none'>('same');
	let pages = $state('all');
	let page = $state(1);
	let opening = $state({ first: false, second: false });
	let preview = $state.raw<Blob>();
	let covered = $state(false);
	let outside = $state(false);
	let made = $state.raw<{ file: TFile; report: LetterheadReport; settings: object }>();
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	/** The latest choice for each sheet: a slower, older one must not replace it. */
	const turns = { first: 0, second: 0 };
	let sample: TFile | undefined;

	const source = $derived(documents[0]);
	const total = $derived(source?.doc.getPageCount() ?? 0);
	const first = $derived<Stationery | null>(sheet ? { source: sheet.pages[0]!, spot } : null);
	const next = $derived.by<Stationery | null>(() => {
		if (!sheet || follow === 'none') return null;
		if (follow === 'other') return second ? { source: second.pages[0]!, spot } : null;
		return { source: sheet.pages[follow === 'second' ? 1 : 0] ?? sheet.pages[0]!, spot };
	});
	const settings = $derived({ first, next, pages, place });
	/** Gone as soon as a setting changes, but not when only the preview turns to another page. */
	const output = $derived(made?.settings === settings ? made : undefined);
	/** How many pages get a letterhead. */
	const count = $derived.by(() => {
		const chosen = available(() => parsePageRanges(pages, total))?.length ?? 0;
		return chosen && (next ? chosen : 1);
	});
	const FOLLOWING = $derived([
		{ value: 'same' as const, label: tr('The same letterhead') },
		...(sheet && sheet.pages.length > 1
			? [{ value: 'second' as const, label: tr('Page 2 of the letterhead file') }]
			: []),
		{ value: 'other' as const, label: tr('Another file') },
		{ value: 'none' as const, label: tr('No letterhead') }
	]);

	function reset() {
		job?.abort();
		job = undefined;
		sheet = second = preview = made = undefined;
		place = 'behind';
		spot = 'page';
		follow = 'same';
		pages = 'all';
		page = 1;
		covered = outside = false;
		error = status = '';
		turns.first++;
		turns.second++;
		opening = { first: false, second: false };
	}

	/** Pictures are read once, the right way up. Only PNG and JPEG can go into a PDF as they are, without where a photo was taken. */
	async function read(file: TFile): Promise<Sheet> {
		if (file.blob.size > 25_000_000)
			throw new ToolError('Choose a letterhead no larger than 25 MB.');
		const type = await sniffBlob(file.blob);
		if (type === 'application/pdf') {
			const pdf = await loadUnlockedPdf(await bytesOf(file), file.name);
			const { width, height } = visiblePage(pdf.getPage(0), 0);
			return {
				name: file.name,
				pages: pdf.getPages().map((_, i) => ({ pdf, page: i })),
				strip: width > height * 2.5
			};
		}
		if (!PICTURES.includes(type))
			throw new ToolError('Choose a PDF, PNG, JPEG or WebP file as the letterhead.');
		const bitmap = await createImageBitmap(file.blob, { imageOrientation: 'from-image' });
		const { width, height } = bitmap;
		try {
			const bytes = await bytesOf(file);
			const strip = width > height * 2.5;
			const plain = type === 'image/jpeg' && (await withoutMetadata(file));
			if (plain && (readMetadata(bytes).orientation ?? 1) === 1)
				return { name: file.name, pages: [{ jpeg: await bytesOf(plain) }], strip };
			if (type === 'image/png') return { name: file.name, pages: [{ png: bytes }], strip };
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
			const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
			canvas.width = canvas.height = 0;
			if (!blob) throw new ToolError('This picture is too large to use as a letterhead.');
			return { name: file.name, pages: [{ png: await bytesOf(blob) }], strip };
		} finally {
			bitmap.close();
		}
	}

	async function choose(file: TFile, following = false) {
		const which = following ? 'second' : 'first';
		const mine = ++turns[which];
		opening[which] = true;
		error = '';
		try {
			const opened = await read(file);
			if (mine !== turns[which]) return;
			if (following) second = opened;
			else {
				sheet = opened;
				follow = opened.pages.length > 1 ? 'second' : 'same';
				spot = opened.strip ? 'top' : 'page';
			}
		} catch (e) {
			if (mine === turns[which]) error = fileError(e);
		} finally {
			if (mine === turns[which]) opening[which] = false;
		}
	}

	const pdfFile = (name: string, bytes: Uint8Array): TFile => ({
		name,
		type: 'application/pdf',
		blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
	});

	async function example() {
		const { sampleLetter } = await import('@tiffin/tools/lib/pdf-samples');
		return (sample = pdfFile('letter-to-the-council.pdf', await sampleLetter()));
	}
	// The sample letter gets a sample letterhead, unless another letter or letterhead was chosen by then.
	$effect(() => {
		const letter = source?.file;
		if (!letter || letter !== sample) return;
		sample = undefined;
		const before = turns.first;
		void import('@tiffin/tools/lib/pdf-samples').then(async ({ sampleLetterhead }) => {
			const paper = pdfFile('letterhead.pdf', await sampleLetterhead());
			if (turns.first === before) await choose(paper);
		});
	});

	/** Whether two renders of a page look the same. */
	async function alike(a: Uint8Array, b: Uint8Array, signal: AbortSignal) {
		const looks: Uint8ClampedArray[] = [];
		for (const bytes of [a, b]) {
			const doc = await openPdfjs(bytes, 'preview.pdf', assetUrl, undefined, { signal });
			try {
				const { page: rendered, canvas, ctx } = await renderPage(doc, 1, 36, { signal });
				looks.push(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
				rendered.cleanup();
				canvas.width = canvas.height = 0;
			} finally {
				await closePdfjs(doc);
			}
		}
		return looks[0]!.every((value, i) => Math.abs(value - looks[1]![i]!) < 6);
	}

	// Try the settings on the page being looked at. The whole document waits until it is asked for.
	$effect(() => {
		const doc: PDFDocument | undefined = source?.doc;
		const [head, rest] = [first, next];
		const where = place;
		const [index, range] = [page - 1, pages];
		if (!doc) return;
		const controller = new AbortController();
		const { signal } = controller;
		const look = async () => {
			try {
				error = '';
				const chosen = parsePageRanges(range, doc.getPageCount());
				if (!chosen.length)
					throw new ToolError('No pages match that range.', 'Try “all” or something like 1-3, 5.');
				const at = chosen.indexOf(index);
				const letterhead = at < 0 ? null : at ? rest : head;
				const original = await singlePage(doc, index);
				let bytes = original;
				if (letterhead) {
					const copy = await loadUnlockedPdf(original, 'preview.pdf');
					await addLetterhead(
						copy,
						{ first: letterhead, next: null, pages: 'all', place: where },
						signal
					);
					bytes = await savePdf(copy);
				}
				const view = await openPdfjs(bytes, 'preview.pdf', assetUrl, undefined, { signal });
				try {
					const image = await pagePreview(view, 1, 1400, { signal });
					if (signal.aborted) return;
					preview = image;
					outside = !!head && at < 0;
				} finally {
					await closePdfjs(view);
				}
				const same = !!letterhead && where === 'behind' && (await alike(original, bytes, signal));
				if (!signal.aborted) covered = same;
			} catch (e) {
				if (!signal.aborted) error = fileError(e);
			}
		};
		const timer = setTimeout(() => void look(), 200);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	async function make() {
		if (!source) return;
		job = new AbortController();
		const { signal } = job;
		const used = settings;
		error = '';
		status = uiLabel('Making the PDF…');
		try {
			const result = await letterheadPdf(
				source,
				used,
				renameFile(source.file.name, { suffix: 'letterhead' }),
				signal
			);
			if (signal.aborted) return;
			made = { ...result, settings: used };
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		} finally {
			if (!signal.aborted) {
				job = undefined;
				status = '';
			}
		}
	}
</script>

{#snippet picker(title: string, current: Sheet | undefined, following: boolean)}
	<DropZone
		{title}
		accept={ACCEPT}
		multiple={false}
		onfiles={([file]: File[]) => {
			if (file) void choose(picked(file), following);
		}}
	>
		{#snippet children(open)}
			<div class="row pick">
				<div class="grow">
					<h3>{title}</h3>
					<p class="muted">
						{#if current}<bdi>{current.name}</bdi>{:else}{tr(
								'PDF, PNG, JPEG or WebP, up to 25 MB'
							)}{/if}
					</p>
				</div>
				<Button icon="folder-open" variant={current ? 'secondary' : 'primary'} onclick={open}>
					{current ? tr('Replace') : tr('Choose letterhead')}
				</Button>
			</div>
		{/snippet}
	</DropZone>
{/snippet}

<PdfIntake {takeFiles} bind:documents {limits} {example} onreset={reset}>
	{#if source}
		<div class="desk">
			<div class="side">
				{@render picker(tr('Letterhead'), sheet, false)}
				{#if opening.first || opening.second}<p role="status">
						{tr('Opening the letterhead…')}
					</p>{/if}
				{#if error}<p role="alert">{tr(error)}</p>{/if}
				{#if sheet}
					<div class="settings">
						<div class="field">
							<span class="name">{tr('Where')}</span>
							<Segmented
								label={tr('Where')}
								options={[
									{ value: 'behind', label: 'Behind the page' },
									{ value: 'front', label: 'In front' },
									{ value: 'blend', label: 'White shows through' }
								]}
								bind:value={place}
							/>
						</div>
						<label class="field">
							<span class="name">{tr('Size')}</span>
							<select class="input" bind:value={spot}>
								<option value="page">{tr('Fit the whole page')}</option>
								<option value="cover">{tr('Fill the page, edges may be cut')}</option>
								<option value="top">{tr('Along the top')}</option>
								<option value="bottom">{tr('Along the bottom')}</option>
							</select>
						</label>
						<label class="field">
							<span class="name">{tr('Pages after the first')}</span>
							<select class="input" bind:value={follow}>
								{#each FOLLOWING as option (option.value)}
									<option value={option.value}>{option.label}</option>
								{/each}
							</select>
						</label>
						<label class="field">
							<span class="name">{tr('Pages')}</span>
							<input
								class="input"
								autocomplete="off"
								placeholder={tr('e.g. 1-3, 5')}
								bind:value={pages}
							/>
						</label>
					</div>
					{#if follow === 'other'}
						{@render picker(tr('Letterhead for the pages after the first'), second, true)}
					{/if}
					<div class="row">
						<Button
							variant={output ? 'secondary' : 'primary'}
							disabled={!!job || !first || !count}
							onclick={make}
						>
							{tr('Put {count} page(s) on the letterhead', { count })}
						</Button>
						{#if job}<Button
								onclick={() => {
									job?.abort();
									job = undefined;
									status = uiLabel('Cancelled. Nothing was saved.');
								}}
							>
								{tr('Cancel')}
							</Button>{/if}
						{#if output}<PrivateDownload file={output.file} label={tr('Download PDF')} />{/if}
					</div>
					<p role="status">
						{output ? tr('Ready. The copy was opened again to check its pages.') : tr(status)}
						{#if output?.report.cleared}
							{tr('{count} page(s) had a white background of their own, which was taken out.', {
								count: output.report.cleared
							})}
						{/if}
					</p>
					{#if covered}
						<div class="note" role="status">
							<p>
								{tr(
									'The letterhead can’t be seen here: something on the page, such as a scan, covers it.'
								)}
							</p>
							<Button size="sm" onclick={() => (place = 'blend')}>
								{tr('Let white show through')}
							</Button>
						</div>
					{/if}
				{/if}
			</div>
			<div class="viewer">
				<label class="row">
					{tr('Preview page')}
					<select class="input" bind:value={page}>
						{#each source.doc.getPages() as _, i (i)}
							<option value={i + 1}>
								{tr('{index} of {value}', { index: i + 1, value: total })}
							</option>
						{/each}
					</select>
					{#if outside}<span class="muted">
							{tr('Not in the chosen pages, so it stays as it is.')}
						</span>{/if}
				</label>
				<div class="mat">
					{#if preview}
						<img
							{@attach previewUrl(preview)}
							alt={sheet && !outside
								? tr('Page {page} with the letterhead', { page })
								: tr('Page {page}', { page })}
						/>
					{:else if !error}
						<p role="status">{tr('Preparing the preview…')}</p>
					{/if}
				</div>
			</div>
		</div>
	{/if}
</PdfIntake>

<style>
	.pick {
		padding: var(--s-3);
	}
	.grow {
		flex: 1 1 200px;
		min-width: 0;
	}
	h3 {
		font-size: var(--fs-16);
	}
	.desk,
	.side,
	.settings {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	.settings {
		gap: var(--s-3);
	}
	@media (min-width: 900px) {
		.desk {
			grid-template-columns: minmax(300px, 2fr) minmax(0, 3fr);
		}
	}
	.field {
		display: grid;
		gap: var(--s-1);
		align-content: start;
	}
	.settings .field:first-child {
		justify-items: start;
	}
	.field .input {
		width: 100%;
	}
	.name {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.note p {
		flex: 1 1 240px;
	}
	.viewer {
		display: grid;
		gap: var(--s-2);
	}
	.mat {
		width: min(100%, 620px);
		margin: auto;
		background: var(--tile);
		padding: clamp(6px, 2vw, 20px);
		border-radius: var(--r-tile);
	}
	img {
		display: block;
		width: 100%;
		box-shadow: var(--shadow-1);
	}
</style>
