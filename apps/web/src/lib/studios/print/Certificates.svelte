<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import {
		certificateSheet,
		designs,
		designShapes,
		fillField,
		guessColumns,
		longestRow,
		looksHeaded,
		MAX_FIELDS,
		MAX_ROWS,
		refit,
		starterFields,
		unknownColumns,
		type Background,
		type CertificateJob,
		type Field
	} from '@tiffin/tools/lib/certificates';
	import { withHeadings } from '@tiffin/tools/lib/list-table';
	import type { PdfTextFonts } from '@tiffin/tools/lib/pdf-text';
	import { pageSize } from '@tiffin/tools/lib/print';
	import { pictureTypes } from '@tiffin/tools/lib/print-limits';
	import { loadAhead } from '#lib/ahead.js';
	import { fileError } from '#lib/files.js';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { near } from '#lib/near.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { previewUrl } from '../applicants/pdf.js';
	import BuildDownload from '../design/BuildDownload.svelte';
	import ColourField from '../design/ColourField.svelte';
	import { picked } from '../file-selection.js';
	import Workspace from '../publishing/Workspace.svelte';
	import { openArtwork, type Artwork } from './artwork.js';
	import { exampleList } from './certificate-example.js';
	import FieldEditor from './FieldEditor.svelte';
	import { homePaper } from './home-paper.js';
	import ListInput from './ListInput.svelte';
	import PageView from './PageView.svelte';
	import { showPrintFonts } from './preview-fonts.js';
	import { previewProblem, type PreviewProblem as Problem } from './preview-problem.js';
	import PreviewProblem from './PreviewProblem.svelte';
	import { settle } from './settle.js';
	import SheetFields from './SheetFields.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	const names = 'Asha Verma\nRavi Kumar\nप्रिया शर्मा';
	type Progress = (message: UiMessage) => void;

	// The list
	let text = $state('');
	let rows = $state.raw<string[][]>([]);
	const first = $derived(rows[0]?.filter(Boolean).join(' · ') ?? '');
	/** Set by hand, and only for the row it was set on: once headings are deleted, the first row is a person. */
	let choice = $state.raw<{ row: string; headed: boolean }>();
	const headed = $derived(choice?.row === first ? choice.headed : looksHeaded(rows));
	const list = $derived(rows.length ? withHeadings(rows, headed) : undefined);
	const empty = { headers: ['Name', 'Award', 'Date'], rows: [] as string[][] };
	const people = $derived(list ?? empty);
	const columns = $derived(guessColumns(people.headers, people.rows));
	const brief = (line: string) => (line.length > 60 ? `${line.slice(0, 60)}…` : line);

	// The page
	let design = $state('classic');
	let colour = $state('#1d4d8f');
	let paper = $state.raw(homePaper());
	let landscape = $state(true);
	let art = $state.raw<Artwork>();
	let opening = $state.raw<AbortController>();
	let artError = $state<UiMessage>('');
	const own = $derived(design === 'own');
	const MM = 25.4 / 72;
	const page = $derived.by(() => {
		if (own && art?.page) return { width: art.width * MM, height: art.height * MM };
		const wide = own && art ? art.width >= art.height : landscape;
		const { w, h } = pageSize(paper, wide);
		return { width: w, height: h };
	});
	const background = $derived.by<Background>(() => {
		if (own && art?.page) return { kind: 'pdf', bytes: art.page.bytes, name: art.name, page: 0 };
		if (own && art?.picture) return { kind: 'picture', picture: art.picture };
		return { kind: 'design', id: own ? 'plain' : design, colour: ink };
	});
	const ink = $derived(/^#[0-9a-f]{6}$/i.test(colour) ? colour : '#1d4d8f');
	const shapes = $derived(own ? [] : designShapes({ ...page, background }));
	const samples = $derived(
		designs.map(({ id, label, shapes }) => ({
			id,
			label,
			art: { width: 297, height: 210, shapes: shapes(297, 210, ink), labels: [] }
		}))
	);

	// The texts on it
	let fields = $state<Field[]>([]);
	let selected = $state('name');
	/** The texts as this design starts them. Once they're changed, choosing another design keeps them. */
	let started = $state('');
	const edited = $derived(JSON.stringify(fields) !== started);
	let serial = 0;
	const at = $derived(
		Math.max(
			0,
			fields.findIndex((f) => f.id === selected)
		)
	);

	function start() {
		const kind = designs.find((d) => d.id === design);
		fields = starterFields(kind, people.headers, page.width, page.height, ink, people.rows);
		started = JSON.stringify(fields);
	}

	/** The page size the texts were placed on. */
	let placed = { width: 0, height: 0 };
	$effect(() => {
		void [design, people.headers, ink];
		const size = page;
		untrack(() => {
			if (!edited || !started) start();
			else if (size.width !== placed.width || size.height !== placed.height)
				fields = refit($state.snapshot(fields), placed, size);
			placed = size;
		});
	});

	function add() {
		const id = `text-${++serial}`;
		const { width, height } = page;
		fields.push({
			id,
			text: 'New text',
			x: Math.round(width / 4),
			y: Math.round(height / 2),
			width: Math.round(width / 2),
			size: 16,
			align: 'center',
			colour: '#1f2530',
			lines: 1,
			rule: 'none',
			family: 'sans',
			bold: false,
			italic: false
		});
		selected = id;
	}

	// Which certificate to show, starting with the one that's hardest to fit
	let index = $state(0);
	/** With a PDF engine of more than 200 KB. */
	const pdfWriter = () => import('@tiffin/tools/lib/certificate-pdf');
	let seen = $state(false);
	/** Its texts are placed with the PDF's own fonts, once somebody has a list or comes to the preview. */
	const wanted = $derived(seen || people.rows.length > 0);
	let ready = $state.raw<{ fonts: PdfTextFonts; people: typeof empty }>();
	const fonts = $derived(ready?.fonts);
	let problem = $state.raw<Problem>();
	let tries = $state(0);
	/** Rows with a text that can't be printed whole. */
	let crowded = $state.raw<number[]>([]);
	const row = $derived(people.rows[index] ?? people.headers.map((name) => `{${name}}`));
	const missing = $derived(unknownColumns(fields, people.headers));
	const sheet = $derived(
		fonts
			? certificateSheet(page, shapes, fields, people.headers, row, fonts)
			: { art: { ...page, shapes, labels: [] }, misfits: [] }
	);
	/** Only what changes which letters are needed, so dragging a text doesn't load fonts again. */
	const wording = $derived(JSON.stringify(fields.map((f) => [f.text, f.bold, f.italic, f.family])));

	$effect(() => {
		if (!wanted) return;
		const everyone = people;
		const { headers, rows } = everyone;
		void [wording, tries];
		const texts = untrack(() => $state.snapshot(fields));
		const all = rows.length ? rows : [headers.map((name) => `{${name}}`)];
		return settle(async (current) => {
			try {
				const [{ PDFDocument }, { certificateFonts }] = await Promise.all([
					import('@cantoo/pdf-lib'),
					pdfWriter()
				]);
				const doc = await PDFDocument.create();
				const set = await certificateFonts(doc, texts, headers, all, { assetUrl });
				await showPrintFonts([...texts.map((f) => f.text), ...all.flat()], true);
				if (!current()) return;
				ready = { fonts: set, people: everyone };
				problem = undefined;
			} catch (e) {
				if (current()) problem = previewProblem(e);
			}
		});
	});

	/** Open a new list at its longest entry, but stay on the row being looked at while texts change. */
	let measured: unknown;
	$effect(() => {
		if (!ready || ready.people !== people || measured === people) return;
		measured = people;
		index = untrack(longest);
	});

	function longest() {
		return fonts ? longestRow($state.snapshot(fields), people.headers, people.rows, fonts) : 0;
	}

	/** Every row is measured, a few at a time, so a problem shows before a long download. */
	$effect(() => {
		const [set, size, texts, { headers, rows }] = [fonts, page, $state.snapshot(fields), people];
		if (!set || !rows.length) {
			crowded = [];
			return;
		}
		return settle(async (current) => {
			const found: number[] = [];
			for (const [i, values] of rows.entries()) {
				if (i % 40 === 39) await new Promise((done) => setTimeout(done));
				if (!current()) return;
				if (certificateSheet(size, [], texts, headers, values, set).misfits.length) found.push(i);
			}
			crowded = found;
		}, 500);
	});

	// Moving a text with a mouse, pen or finger. The number fields do the same from the keyboard.
	let grabbed: { x: number; y: number; from: Field } | undefined;
	let centred = $state(false);

	function box(f: Field) {
		const line = f.size * MM;
		return {
			left: (f.x / page.width) * 100,
			top: ((f.y - line * 0.95) / page.height) * 100,
			width: (f.width / page.width) * 100,
			height: ((line * 1.3 * Math.max(1, f.lines)) / page.height) * 100
		};
	}

	function grab(e: PointerEvent, f: Field) {
		// A first tap selects, so a finger can still scroll past the page.
		if (e.button !== 0 || (e.pointerType === 'touch' && f.id !== selected)) {
			selected = f.id;
			return;
		}
		selected = f.id;
		grabbed = { x: e.clientX, y: e.clientY, from: $state.snapshot(f) };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		e.preventDefault();
	}

	function drag(e: PointerEvent) {
		const f = fields[at];
		if (!grabbed || !f) return;
		const scale = page.width / (e.currentTarget as HTMLElement).parentElement!.clientWidth;
		const { from } = grabbed;
		const clamp = (n: number, most: number) => Math.min(most, Math.max(0, Math.round(n * 2) / 2));
		let x = from.x + (e.clientX - grabbed.x) * scale;
		const middle = (page.width - from.width) / 2;
		centred = Math.abs(x - middle) < 1.5;
		if (centred) x = middle;
		f.x = centred ? middle : clamp(x, page.width - 5);
		f.y = clamp(from.y + (e.clientY - grabbed.y) * scale, page.height);
	}

	function drop() {
		grabbed = undefined;
		centred = false;
	}

	// The person's own picture or PDF
	let source: TFile | undefined;
	async function openOwn(file: TFile, number = 1) {
		opening?.abort();
		const { signal } = (opening = new AbortController());
		artError = '';
		try {
			// 300 dots per inch on A3 is all a printer can use.
			const opened = await openArtwork(file, signal, { page: number, side: 4960 });
			if (signal.aborted) return;
			source = file;
			art = opened;
		} catch (e) {
			if (!signal.aborted) artError = fileError(e);
		} finally {
			if (!signal.aborted) opening = undefined;
		}
	}
	const banded = $derived(
		own && art?.picture
			? Math.abs(art.width / art.height / (page.width / page.height) - 1) > 0.02
			: false
	);

	// Saving
	let namedBy = $state<string>();
	const nameColumn = $derived(Math.max(0, people.headers.indexOf(namedBy ?? columns.name ?? '')));
	const job = $derived<CertificateJob>({
		...page,
		background,
		fields: $state.snapshot(fields),
		headers: people.headers,
		rows: people.rows
	});

	async function save(
		kind: 'pdf' | 'zip',
		signal: AbortSignal,
		progress: (message: UiMessage) => void
	) {
		if (own && !art) throw new ToolError('Add your picture or PDF first, or choose a design.');
		const { certificatesPdf, certificatesZip } = await pdfWriter();
		return kind === 'pdf'
			? certificatesPdf(job, { assetUrl }, signal, progress)
			: certificatesZip(job, nameColumn, { assetUrl }, signal, progress);
	}

	onMount(() => {
		const stop = loadAhead(pdfWriter);
		return () => {
			stop();
			opening?.abort();
		};
	});
</script>

<Workspace>
	<section class="card panel" aria-labelledby="list-title">
		<h2 id="list-title">{tr('Your list')}</h2>
		<div class="pair">
			<div class="fields">
				<ListInput
					{takeFiles}
					{accept}
					most={MAX_ROWS}
					label={tr('Names, or a table with a column for each detail')}
					placeholder={names}
					example={exampleList}
					bind:text
					onrows={(next: string[][]) => (rows = next)}
					onnew={() => (choice = undefined)}
				/>
			</div>
			<div class="fields" class:unread={!list}>
				{#if list}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div class="table" role="region" aria-label={tr('Start of your list')} tabindex="0">
						<table>
							<thead>
								<tr>
									{#each list.headers as name (name)}
										<th scope="col"><bdi>{name}</bdi></th>
									{/each}
								</tr>
							</thead>
							<tbody>
								{#each list.rows.slice(0, 4) as values, i (i)}
									<tr>
										{#each values as value, j (j)}<td><bdi>{value}</bdi></td>{/each}
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					<label class="check">
						<input
							type="checkbox"
							aria-describedby="first-row"
							bind:checked={() => headed, (value) => (choice = { row: first, headed: value })}
						/>
						{tr('The first row is headings')}
					</label>
					<p class="hint" id="first-row">
						{#if headed}
							{tr('“{row}” names the columns, so it gets no certificate.', { row: brief(first) })}
						{:else}
							{tr('“{row}” gets a certificate. If it only names the columns, tick the box.', {
								row: brief(first)
							})}
						{/if}
					</p>
				{:else}
					<div class="stage">
						<p class="hint">{tr('Add names or a table to see how it’s read.')}</p>
					</div>
				{/if}
				<p role="status">
					{#if list}
						{list.rows.length === 1
							? tr('1 certificate')
							: tr('{count} certificates', { count: list.rows.length })}
					{/if}
				</p>
			</div>
		</div>
	</section>

	<section class="card panel" aria-labelledby="look-title">
		<fieldset>
			<legend id="look-title">{tr('Background')}</legend>
			<div class="designs">
				{#each samples as sample (sample.id)}
					<label class="design">
						<input
							class="visually-hidden"
							type="radio"
							name="certificate-design"
							value={sample.id}
							bind:group={design}
						/>
						<span class="face">
							<span aria-hidden="true"><PageView art={sample.art} label="" /></span>
							{tr(sample.label)}
						</span>
					</label>
				{/each}
				<label class="design">
					<input
						class="visually-hidden"
						type="radio"
						name="certificate-design"
						value="own"
						bind:group={design}
					/>
					<span class="face own">{tr('Your own picture or PDF')}</span>
				</label>
			</div>
		</fieldset>
		{#if own}
			<DropZone
				accept={['application/pdf', ...pictureTypes]}
				multiple={false}
				title={art ? tr('Using {name}', { name: art.name }) : tr('Choose a picture or PDF')}
				hint={tr('Leave space on it for the texts you’ll add here')}
				onfiles={([file]: File[]) => file && void openOwn(picked(file))}
				onreject={(message: string) => (artError = message)}
			/>
			{#if opening}<p role="status">{tr('Opening…')}</p>{/if}
			{#if artError}<p role="alert">{tr(artError)}</p>{/if}
			{#if art?.page && art.page.count > 1}
				<label>
					{tr('Page to use')}
					<input
						class="input"
						type="number"
						min="1"
						max={art.page.count}
						value={art.page.number}
						onchange={(e) => source && void openOwn(source, e.currentTarget.valueAsNumber || 1)}
					/>
				</label>
			{/if}
			{#if banded}
				<p class="hint">
					{tr('Your picture isn’t the same shape as this paper, so two edges stay white.')}
				</p>
			{/if}
		{/if}
		<div class="look">
			{#if !own}<ColourField label={tr('Design colour')} bind:value={colour} />{/if}
			{#if !(own && art?.page)}<SheetFields bind:paper bind:landscape />{/if}
		</div>
	</section>

	<div class="split">
		<section
			class="card panel follow"
			aria-labelledby="preview-title"
			{@attach near((is) => (seen ||= is))}
		>
			<div class="row between">
				<h2 id="preview-title">{tr('Preview')}</h2>
				{#if people.rows.length > 1}
					<div class="row">
						<Button
							size="sm"
							icon="chevron-left"
							aria-label={tr('Previous certificate')}
							disabled={index === 0}
							onclick={() => index--}
						/>
						<span role="status">
							{tr('{index} of {count}', { index: index + 1, count: people.rows.length })}
						</span>
						<Button
							size="sm"
							icon="chevron-right"
							aria-label={tr('Next certificate')}
							disabled={index + 1 >= people.rows.length}
							onclick={() => index++}
						/>
						<Button size="sm" onclick={() => (index = longest())}>
							{tr('Longest entry')}
						</Button>
					</div>
				{/if}
			</div>
			<PreviewProblem bind:problem onretry={() => tries++} />
			{#if missing[0]}
				<p role="alert">
					{tr('Your list has no column called “{name}”. Choose one of its columns.', {
						name: missing[0]
					})}
				</p>
			{/if}
			{#if fonts || !problem}
				{@const misfit = sheet.misfits[0]}
				<PageView
					whole
					art={sheet.art}
					label={tr('Certificate for {name}', {
						name: fillField({ text: `{${columns.name}}` }, people.headers, row)
					})}
				>
					{#snippet behind()}
						{#if own && art}<img {@attach previewUrl(art.preview)} alt="" />{/if}
					{/snippet}
					{#if centred}<span class="centre" aria-hidden="true"></span>{/if}
					{#each fields as f (f.id)}
						{@const place = box(f)}
						<div
							class="spot"
							class:on={f.id === fields[at]?.id}
							role="presentation"
							style:left="{place.left}%"
							style:top="{place.top}%"
							style:width="{place.width}%"
							style:height="{place.height}%"
							onpointerdown={(e) => grab(e, f)}
							onpointermove={drag}
							onpointerup={drop}
							onpointercancel={drop}
						></div>
					{/each}
				</PageView>
				{#if misfit}
					{@const text = fillField(misfit.field, people.headers, row).slice(0, 60)}
					<p role="alert">
						{misfit.off
							? tr('“{text}” runs off the page. Move it, or make its box narrower.', { text })
							: tr(
									'“{text}” is too long for its place. Widen it, allow more lines or shorten it.',
									{ text }
								)}
					</p>
				{:else if crowded.length}
					<p role="alert">
						{tr('Something doesn’t fit in row {rows}.', {
							rows: crowded
								.slice(0, 6)
								.map((i) => i + 1)
								.join(', ')
						})}
						<Button size="sm" onclick={() => (index = crowded[0]!)}>{tr('Show it')}</Button>
					</p>
				{:else}
					<p class="hint" aria-busy={wanted && !fonts}>
						{fonts
							? tr('Drag a text to move it, or select it and change its numbers.')
							: tr('Preparing the preview…')}
					</p>
				{/if}
			{/if}
			{#if people.rows.length}
				{#key job}
					<BuildDownload
						label={people.rows.length === 1
							? tr('Download PDF')
							: tr('Download one PDF, {count} pages', { count: people.rows.length })}
						build={(signal: AbortSignal, progress: Progress) => save('pdf', signal, progress)}
					/>
				{/key}
				{#if people.rows.length > 1}
					<div class="zip">
						<label>
							{tr('Or a file for each person, named by')}
							<select
								class="input"
								value={people.headers[nameColumn]}
								onchange={(e) => (namedBy = e.currentTarget.value)}
							>
								{#each people.headers as name (name)}<option value={name}>{name}</option>{/each}
							</select>
						</label>
						{#key [job, nameColumn]}
							<BuildDownload
								variant="secondary"
								label={tr('Download ZIP, {count} PDFs', { count: people.rows.length })}
								build={(signal: AbortSignal, progress: Progress) => save('zip', signal, progress)}
							/>
						{/key}
					</div>
				{/if}
			{:else}
				<p class="hint">{tr('Add your list above to make the certificates.')}</p>
			{/if}
		</section>
		<section class="card panel" aria-labelledby="texts-title">
			<div class="row between">
				<h2 id="texts-title" tabindex="-1">{tr('Texts')}</h2>
				{#if edited}
					<Button size="sm" variant="ghost" icon="rotate-ccw" onclick={start}>
						{tr('Start again')}
					</Button>
				{/if}
			</div>
			<div class="texts" role="group" aria-label={tr('Choose a text to change')}>
				{#each fields as f (f.id)}
					<button
						type="button"
						aria-pressed={f.id === fields[at]?.id}
						onclick={() => (selected = f.id)}
					>
						<bdi>{f.text.trim() || tr('Empty text')}</bdi>
					</button>
				{/each}
			</div>
			<Button size="sm" icon="plus" disabled={fields.length >= MAX_FIELDS} onclick={add}>
				{tr('Add text')}
			</Button>
			{#if fields[at]}
				{#key fields[at].id}
					<FieldEditor
						bind:field={fields[at]}
						headers={people.headers}
						across={page.width}
						onremove={async () => {
							fields.splice(at, 1);
							await tick();
							document.getElementById('texts-title')?.focus();
						}}
					/>
				{/key}
			{/if}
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
		margin-bottom: var(--s-3);
		font-size: var(--fs-20);
		font-weight: 650;
	}
	div.fields.unread {
		grid-template-rows: 1fr auto;
		align-self: stretch;
		align-content: stretch;
	}
	.table {
		overflow-x: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	table {
		border-collapse: collapse;
		width: 100%;
		font-size: var(--fs-14);
	}
	th,
	td {
		padding: var(--s-2) var(--s-3);
		border-bottom: 1px solid var(--line);
		text-align: start;
		max-width: 14rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	thead {
		background: var(--tile);
	}
	.designs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 132px), 1fr));
		gap: var(--s-2);
	}
	@media (width < 480px) {
		.designs {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.design {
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
	.own {
		align-content: center;
		min-height: 88px;
		border-style: dashed;
		border-color: var(--line-strong);
	}
	.design:hover .face {
		background: var(--tile-hover);
	}
	.design input:checked + .face {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.design input:focus-visible + .face {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.look {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
		gap: var(--s-4);
		align-items: end;
	}
	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.spot {
		position: absolute;
		border: 1px dashed transparent;
		cursor: grab;
	}
	/* A small text still gives a finger something to hold. */
	.spot::after {
		content: '';
		position: absolute;
		inset: -8px 0;
	}
	.spot:hover {
		border-color: #6b7280;
	}
	.spot.on {
		border: 1px solid #2563eb;
		touch-action: none;
		z-index: 1;
	}
	.spot:active {
		cursor: grabbing;
	}
	.centre {
		position: absolute;
		inset: 0 auto 0 50%;
		border-inline-start: 1px dashed #2563eb;
	}
	.zip {
		display: grid;
		gap: var(--s-3);
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.texts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.texts button {
		max-width: 100%;
		min-height: 36px;
		padding: 6px 12px;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
		text-align: start;
		cursor: pointer;
	}
	.texts button:hover {
		background: var(--tile-hover);
	}
	.texts [aria-pressed='true'] {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	@media (pointer: coarse) {
		.texts button {
			min-height: 44px;
		}
	}
	[role='alert'] :global(.btn) {
		margin-inline-start: var(--s-2);
	}
</style>
