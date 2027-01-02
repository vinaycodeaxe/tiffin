<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { phrase, uiLabel, uniqueNames, type TFile, type UiMessage } from '@tiffin/core';
	import { sourceLabels } from '@tiffin/tools/lib/names';
	import type { OddColumn, SheetInfo, TableFormat } from '#lib/engine/jobs/sheets.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import { picked } from '../file-selection';
	import { focusOn } from './focus';
	import FormulaGuard from './FormulaGuard.svelte';
	import HiddenParts from './HiddenParts.svelte';
	import { sheetLimits } from './limits';
	import MergedNumbers from './MergedNumbers.svelte';
	import { mergeSamples } from './samples';
	import SheetChoice from './SheetChoice.svelte';
	import { rowCount } from './shown';
	import { Task } from './task.svelte.js';
	import TaskStatus from './TaskStatus.svelte';

	let {
		takeFiles,
		accept,
		maxFiles = 50
	}: { takeFiles: () => TFile[]; accept: string[]; maxFiles?: number } = $props();

	type OpenSheet = SheetInfo & {
		use: boolean;
		/** Leave out what the sheet hides. Not from the start: a filter that was left on would drop rows. */
		visible: boolean;
		/** Repeat the numbers in merged cells. Not from the start: a total would count more than once. */
		repeat: boolean;
		/** The row with the headings, if someone chose it. */
		chosen?: number;
	};
	interface OpenBook {
		id: number;
		file: TFile;
		sheets: OpenSheet[];
	}

	/** Enough of each table to see whether its columns landed in the right place. */
	const EACH = 20;
	const worker = new StudioWorker('sheets');
	const downloads = studioDownloads();
	const opening = new Task();
	const looking = new Task();
	const matching = new Task();
	const saving = new Task();
	let books = $state.raw<OpenBook[]>([]);
	/** Files still to be read, the one being read first. The number is the one its book will have. */
	let waiting: { id: number; file: TFile }[] = [];
	let loading = $state(false);
	let failed = $state.raw<UiMessage[]>([]);
	let result = $state<'table' | 'workbook'>('table');
	/** The column that each one goes into, by key, or null for one that's left out. */
	const choices = new SvelteMap<string, string | null>();
	let withSource = $state(true);
	let sourceName = $state(tr('Source file'));
	let format = $state<TableFormat>('xlsx');
	let safe = $state(true);
	/** Columns that aren't in every table, and the tables they were looked for in. */
	let matched = $state.raw<{ sources: unknown; odd: OddColumn[] }>();
	let preview = $state.raw<{ headers: string[]; rows: string[][]; total: number }>();
	let nextId = 0;
	/** How often the worker was stopped. What else it was doing then has to be done again. */
	let stops = $state(0);

	const used = $derived(
		books.flatMap((book) =>
			book.sheets.flatMap((sheet, i) =>
				sheet.use
					? [
							{
								book: book.id,
								sheet: i,
								header: sheet.header,
								visible: sheet.visible,
								repeat: sheet.repeat,
								naming: {
									file: book.file.name,
									sheet: sheet.name,
									sheets: book.sheets.filter((other) => other.use).length
								}
							}
						]
					: []
			)
		)
	);
	const labels = $derived(sourceLabels(used.map(({ naming }) => naming)));
	const sources = $derived(
		used.map(({ naming: _, ...source }, i) => ({ ...source, label: labels[i]! }))
	);
	const odd = $derived(matched?.odd ?? []);
	const plan = $derived({
		sources,
		choices: Object.fromEntries(
			odd.flatMap(({ key }) => (choices.has(key) ? [[key, choices.get(key) ?? null]] : []))
		),
		source: withSource ? sourceName : undefined
	});

	onMount(() => {
		const files = takeFiles();
		if (files.length) void add(files);
	});
	onDestroy(() => {
		waiting = [];
		worker.close();
	});

	const plain = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

	/** Tick the first table of each file, and the sheets that look like the first table of all. */
	function tickLikely(sheets: SheetInfo[]): OpenSheet[] {
		const usable = (sheet: SheetInfo) => !sheet.hidden && sheet.rows > 0;
		const first = Math.max(0, sheets.findIndex(usable));
		const model = new Set((used[0] ? sheetOf(used[0]) : sheets[first]!).headers.map(plain));
		return sheets.map((sheet, i) => {
			const shared = sheet.headers.filter((heading) => model.has(plain(heading))).length;
			const use = i === first || (usable(sheet) && shared * 2 >= model.size);
			return { ...sheet, use, visible: false, repeat: false };
		});
	}
	const sheetOf = (ref: { book: number; sheet: number }) =>
		books.find((book) => book.id === ref.book)!.sheets[ref.sheet]!;

	async function add(files: TFile[]) {
		downloads.reset();
		if (!loading) failed = [];
		const known = [...books, ...waiting].map(({ file }) => file);
		const room = Math.max(0, maxFiles - known.length);
		const added = uniqueNames([...known, ...files.slice(0, room)]).slice(known.length);
		waiting.push(...added.map((file) => ({ id: nextId++, file })));
		if (files.length > room)
			failed = [...failed, phrase('Use up to {count} files at a time.', { count: maxFiles })];
		if (!loading) await readWaiting();
	}

	/** One after another. A file stays on the list until it's read, so nothing that happens meanwhile skips it. */
	async function readWaiting() {
		loading = true;
		let done = 0;
		while (waiting.length) {
			const { id, file } = waiting[0]!;
			const count = done + waiting.length;
			const doing =
				count > 1
					? phrase('Reading {name} ({index} of {count})…', {
							name: file.name,
							index: done + 1,
							count
						})
					: phrase('Reading {name}…', { name: file.name });
			const opened = await opening.run(doing, async () => {
				const sheets = await worker.run(
					'open',
					{ id, file, limits: sheetLimits() },
					{ keep: String(id) }
				);
				books = [...books, { id, file, sheets: tickLikely(sheets) }];
			});
			if (waiting[0]?.id !== id) {
				// Cancelled, or started over.
				done = 0;
				continue;
			}
			// Cancelling a save stops the worker too. This file then still has to be read.
			if (!opened && !opening.error) continue;
			waiting.shift();
			done++;
			if (opening.error) failed = [...failed, opening.error];
		}
		if (done) opening.clear();
		loading = false;
	}

	function change(id: number, sheet: number, part: Partial<OpenSheet>) {
		downloads.reset();
		books = books.map((book) =>
			book.id === id
				? {
						...book,
						sheets: book.sheets.map((old, i) => (i === sheet ? { ...old, ...part } : old))
					}
				: book
		);
	}

	/** Has the headings in another row, or leaves out what the sheet hides, or not. */
	async function look(id: number, sheet: number, part: Partial<OpenSheet>) {
		change(id, sheet, part);
		await looking.run(uiLabel('Reading…'), async () => {
			const { chosen: header, visible } = sheetOf({ book: id, sheet });
			change(id, sheet, await worker.run('look', { book: id, sheet, header, visible }));
		});
	}

	function stop() {
		worker.cancel();
		stops++;
	}

	function stopReading() {
		waiting = [];
		stop();
	}

	function move(index: number, by: 1 | -1) {
		const list = [...books];
		[list[index], list[index + by]] = [list[index + by]!, list[index]!];
		books = list;
	}

	async function remove(book: OpenBook) {
		worker.forget(String(book.id));
		void worker.run('close', { id: book.id }).catch(() => undefined);
		books = books.filter((other) => other !== book);
		await focusOn('merge-files');
	}

	function reset() {
		worker.close();
		downloads.reset();
		waiting = [];
		for (const task of [opening, looking, matching, saving]) task.clear();
		books = [];
		failed = [];
		choices.clear();
		matched = preview = undefined;
	}

	function startAgain() {
		reset();
		void focusOn('merge-files');
	}

	$effect(() => {
		const list = sources;
		void stops;
		if (result !== 'table' || list.length < 2) return;
		void matching.run(uiLabel('Matching columns…'), async () => {
			const found = await worker.run('match', { sources: list });
			if (list !== sources) return;
			matched = { sources: list, odd: found };
			settle();
		});
	});

	// After the columns are matched, or when a choice changes.
	$effect(() => {
		const now = plan;
		if (result !== 'table' || matched?.sources !== now.sources) return;
		void matching.run(uiLabel('Making a preview…'), async () => {
			preview = await worker.run('preview', { ...now, each: EACH });
		});
	});

	/** Tables that already fill a column, with the ones that were put in it. */
	const filledBy = (key: string) =>
		odd.filter((column) => column.key === key || choices.get(column.key) === key);
	/** Where a column could go: into one that no table fills twice, and that isn't itself going somewhere. */
	function targets(column: OddColumn) {
		if (odd.some((other) => choices.get(other.key) === column.key)) return [];
		return column.into.filter(
			({ key }) =>
				!choices.has(key) &&
				!filledBy(key).some(
					(other) => other.key !== column.key && other.has.some((at) => column.has.includes(at))
				)
		);
	}
	/** Other files can rule out a choice made earlier. The column is then kept, as if it was never made. */
	function settle() {
		for (const column of odd) {
			const into = choices.get(column.key);
			if (into && !targets(column).some(({ key }) => key === into)) choices.delete(column.key);
		}
	}
	const list = (at: number[]) =>
		at.length > 3
			? tr('{names} and {count} more', {
					names: at
						.slice(0, 2)
						.map((i) => labels[i])
						.join(', '),
					count: at.length - 2
				})
			: at.map((i) => labels[i]).join(', ');

	function choose(key: string, value: string) {
		if (value === 'keep') choices.delete(key);
		else choices.set(key, value === 'drop' ? null : value.slice(1));
	}

	async function save() {
		downloads.reset();
		await saving.run(uiLabel('Merging…'), async () => {
			if (result === 'workbook') {
				const blob = await worker.run('saveTogether', { sources });
				downloads.save({ name: 'merged.xlsx', type: blob.type, blob });
				return;
			}
			// Another type can be chosen by the time the file is ready.
			const type = format;
			const { blob } = await worker.run('saveMerged', {
				...plan,
				format: type,
				safe,
				cells: sheetLimits().cells
			});
			downloads.save({ name: `merged.${type}`, type: blob.type, blob });
		});
	}
</script>

<DataDesk single={!books.length}>
	<section class="card pane" aria-labelledby="merge-files">
		<h2 id="merge-files" tabindex="-1">{tr('Files to merge')}</h2>
		<DropZone
			accept={['.xlsx', '.xlsm', '.xlsb', '.xls', '.ods', '.csv', '.tsv', ...accept]}
			paste
			onreject={(message: string) => (failed = loading ? [...failed, message] : [message])}
			onfiles={(files: File[]) => add(files.map(picked))}
			variant={books.length ? 'compact' : 'hero'}
			main={!books.length || (used.length < 2 && !loading)}
			title={books.length ? tr('Add more files') : tr('Add Excel, ODS or CSV files')}
			hint={tr('Up to {count} files', { count: maxFiles })}
			onsample={books.length ? undefined : () => add(mergeSamples())}
		/>
		<TaskStatus task={opening} oncancel={stopReading} />
		<TaskStatus task={looking} />
		{#each failed as message, i (i)}<p role="alert">{tr(message)}</p>{/each}
		{#if books.length}
			<ol class="books">
				{#each books as book, b (book.id)}
					<li>
						<div class="name">
							<strong><bdi>{book.file.name}</bdi></strong>
							<span>
								<Button
									size="sm"
									variant="ghost"
									icon="arrow-up"
									disabled={b === 0}
									aria-label={tr('Move {name} up', { name: book.file.name })}
									onclick={() => move(b, -1)}
								/>
								<Button
									size="sm"
									variant="ghost"
									icon="arrow-down"
									disabled={b === books.length - 1}
									aria-label={tr('Move {name} down', { name: book.file.name })}
									onclick={() => move(b, 1)}
								/>
								<Button
									size="sm"
									variant="ghost"
									icon="x"
									aria-label={tr('Remove {name}', { name: book.file.name })}
									onclick={() => remove(book)}
								/>
							</span>
						</div>
						{#each book.sheets as sheet, i (i)}
							{#if book.sheets.length > 1}
								<label class="check">
									<input
										type="checkbox"
										checked={sheet.use}
										onchange={(e) => change(book.id, i, { use: e.currentTarget.checked })}
									/>
									<span>
										<bdi>
											{sheet.hidden ? tr('{name} (hidden)', { name: sheet.name }) : sheet.name}
										</bdi>
										<span class="muted">
											· {rowCount(sheet.rows)}
										</span>
									</span>
								</label>
							{:else}
								<p class="hint muted">
									{rowCount(sheet.rows)}
								</p>
							{/if}
							{#if sheet.use}
								<SheetChoice
									sheets={[sheet]}
									sheet={0}
									of={book.sheets.length > 1 ? `${book.file.name} – ${sheet.name}` : book.file.name}
									onpick={(_: number, chosen: number) => look(book.id, i, { chosen })}
								/>
								<HiddenParts
									rows={sheet.hiddenRows}
									columns={sheet.hiddenColumns}
									leaveOut={sheet.visible}
									onchange={(visible: boolean) => look(book.id, i, { visible })}
								/>
								{#if result === 'table'}
									<MergedNumbers
										counts={sheet.mergedNumbers}
										bind:repeat={() => sheet.repeat, (repeat) => change(book.id, i, { repeat })}
									/>
								{/if}
							{/if}
						{/each}
					</li>
				{/each}
			</ol>
			<div class="actions">
				<Button variant="ghost" icon="rotate-ccw" onclick={startAgain}>{tr('Start over')}</Button>
			</div>
		{/if}
	</section>

	{#if books.length}
		<section class="card pane" aria-labelledby="merge-result">
			<h2 id="merge-result">{tr('Merged result')}</h2>
			<Segmented
				label={tr('What to make')}
				bind:value={result}
				options={[
					{ value: 'table', label: uiLabel('One table'), icon: 'table' },
					{ value: 'workbook', label: uiLabel('A sheet for each'), icon: 'layers' }
				]}
			/>
			{#if sources.length < 2}
				<p>{tr('Add another file, or tick another sheet, to have something to merge.')}</p>
			{:else if result === 'workbook'}
				<p>
					{tr('One Excel workbook with {count} sheets. Every row stays as it is.', {
						count: sources.length
					})}
				</p>
				<ul class="names">
					{#each labels as label, i (i)}<li><bdi>{label}</bdi></li>{/each}
				</ul>
			{:else if matched}
				{#if odd.length}
					<div>
						<h3 id="merge-odd">
							{odd.length === 1
								? tr('One column isn’t in every table')
								: tr('{count} columns aren’t in every table', { count: odd.length })}
						</h3>
						<p class="hint muted">
							{tr('A kept column stays blank for the tables that don’t have it.')}
						</p>
					</div>
					<ul class="odd" aria-labelledby="merge-odd">
						{#each odd as column (column.key)}
							{@const held = odd.filter((other) => choices.get(other.key) === column.key)}
							{@const choice = choices.get(column.key)}
							<li>
								<label>
									<span><bdi>{column.name}</bdi></span>
									<span class="hint muted">
										{column.has.length <= column.lacks.length
											? tr('Only in {names}', { names: list(column.has) })
											: tr('Not in {names}', { names: list(column.lacks) })}
									</span>
									<select
										class="input"
										value={choice === undefined ? 'keep' : choice === null ? 'drop' : `>${choice}`}
										onchange={(e) => choose(column.key, e.currentTarget.value)}
									>
										<option value="keep">{tr('Keep as its own column')}</option>
										{#each targets(column) as target (target.key)}
											<option value={`>${target.key}`}>
												{tr('Put in “{name}”', { name: target.name })}
											</option>
										{/each}
										{#if !held.length}<option value="drop">{tr('Leave out')}</option>{/if}
									</select>
								</label>
								{#if held.length}
									<p class="hint">
										{tr('Also holds {names}', { names: held.map(({ name }) => name).join(', ') })}
									</p>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="good">
						<Icon name="circle-check" size={18} />
						{tr('Every column is in every table.')}
					</p>
				{/if}
				<div class="fields">
					<label class="check">
						<input type="checkbox" bind:checked={withSource} />
						{tr('Say where each row came from')}
					</label>
					{#if withSource}
						<label>
							{tr('Heading of that column')}
							<input class="input" autocomplete="off" maxlength="100" bind:value={sourceName} />
						</label>
					{/if}
				</div>
				{#if preview}
					<div>
						<h3>
							{tr('{rows} rows, {columns} columns', {
								rows: preview.total.toLocaleString(language.intl),
								columns: preview.headers.length.toLocaleString(language.intl)
							})}
						</h3>
						<p class="hint muted">
							{tr('Preview: the first {count} rows of each table.', { count: EACH })}
						</p>
					</div>
					<DataTable
						label={tr('Preview of the merged table')}
						columns={preview.headers}
						rows={preview.rows}
						height={300}
					/>
				{/if}
			{/if}
			{#if result === 'table'}
				<TaskStatus task={matching} />
			{/if}
			{#if sources.length > 1}
				{#if result === 'table'}
					<div class="fields">
						<div>
							<Segmented
								label={tr('File type')}
								bind:value={format}
								options={[
									{ value: 'xlsx', label: 'Excel (.xlsx)' },
									{ value: 'csv', label: 'CSV' }
								]}
							/>
						</div>
						{#if format === 'csv'}<FormulaGuard bind:checked={safe} />{/if}
					</div>
				{/if}
				<div class="actions">
					<Button
						variant="primary"
						icon="download"
						busy={saving.busy}
						disabled={saving.busy || loading || matching.busy || !!matching.error}
						onclick={save}
					>
						{result === 'table' ? tr('Save merged table') : tr('Save workbook')}
					</Button>
				</div>
				<TaskStatus task={saving} oncancel={stop} />
			{/if}
		</section>
	{/if}
</DataDesk>

<style>
	ul,
	ol {
		display: grid;
		gap: var(--s-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.books li,
	.odd li {
		display: grid;
		gap: var(--s-2);
		min-width: 0;
		padding-top: var(--s-3);
		border-top: 1px solid var(--line);
	}
	.name {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.name span {
		display: flex;
		flex: none;
	}
	.names {
		gap: var(--s-1);
		padding-inline-start: 1.2em;
		list-style: disc;
	}
	.odd label .hint {
		font-weight: 400;
	}
	@media (min-width: 560px) {
		.odd label {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: center;
			column-gap: var(--s-4);
		}
		.odd label > span {
			grid-column: 1;
		}
		.odd select {
			grid-area: 1 / 2 / span 2;
		}
	}
	.good {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.good :global(svg) {
		color: var(--success);
	}
</style>
