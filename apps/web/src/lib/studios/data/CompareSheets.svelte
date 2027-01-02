<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { baseName, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { ComparedColumn } from '@tiffin/tools/lib/sheet-compare';
	import type {
		ChangedRow,
		ComparisonCounts,
		RepeatedKey,
		SheetInfo,
		TableFormat
	} from '#lib/engine/jobs/sheets.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import { firstButton, keepFocus } from '#lib/focus.js';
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
	import { sheetLimits } from './limits';
	import Pager from './Pager.svelte';
	import { compareSamples } from './samples';
	import SheetChoice from './SheetChoice.svelte';
	import { rowCount } from './shown';
	import { Task } from './task.svelte.js';
	import TaskStatus from './TaskStatus.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();

	type Side = 'before' | 'after';
	interface Chosen {
		book: number;
		name: string;
		sheets: SheetInfo[];
		sheet: number;
	}
	type Kind = 'changed' | 'added' | 'removed' | 'repeated' | 'unkeyed';

	const PAGE = 100;
	/** Row numbers of a repeated key. A key such as "NA" can have thousands. */
	const LISTED = 20;
	const sides: { side: Side; label: string; drop: string }[] = [
		{ side: 'before', label: uiLabel('Older table'), drop: uiLabel('Add the older file') },
		{ side: 'after', label: uiLabel('Newer table'), drop: uiLabel('Add the newer file') }
	];
	const worker = new StudioWorker('sheets');
	const downloads = studioDownloads();
	const opening = new Task();
	const looking = new Task();
	const comparing = new Task();
	const saving = new Task();
	let chosen = $state.raw<Partial<Record<Side, Chosen>>>({});
	let refused = $state<UiMessage>('');
	let columns = $state.raw<ComparedColumn[]>([]);
	let match = $state<'key' | 'position'>('key');
	let keys = $state.raw<string[]>([]);
	let ignoreCase = $state(false);
	let ignoreSpaces = $state(false);
	let numbers = $state(true);
	let safe = $state(true);
	let counts = $state.raw<ComparisonCounts>();
	let kind = $state<Kind>('changed');
	let first = $state(0);
	let changed = $state.raw<ChangedRow[]>([]);
	let repeated = $state.raw<RepeatedKey[]>([]);
	let rows = $state.raw<{
		columns: string[];
		rows: { side: Side; number: number; cells: string[] }[];
	}>();
	let nextId = 0;
	let pair = $state<HTMLElement>();
	let heading = $state<HTMLElement>();

	const shared = $derived(columns.filter((column) => column.before >= 0 && column.after >= 0));
	const alone = $derived(columns.filter((column) => column.before < 0 || column.after < 0));
	const keyed = $derived(
		match === 'key' ? keys.filter((k) => shared.some((c) => c.key === k)) : []
	);
	const tabs = $derived(
		counts
			? (
					[
						['changed', uiLabel('Changed'), counts.changed],
						['added', uiLabel('Added'), counts.added],
						['removed', uiLabel('Removed'), counts.removed],
						['repeated', uiLabel('Repeated keys'), counts.repeated],
						['unkeyed', uiLabel('No key'), counts.unkeyed]
					] as [Kind, string, number][]
				).filter(([id, , count]) => count || id === 'changed' || id === 'added' || id === 'removed')
			: []
	);
	const total = $derived(tabs.find(([id]) => id === kind)?.[2] ?? 0);
	const same = $derived(
		!!counts &&
			!counts.changed &&
			!counts.added &&
			!counts.removed &&
			!counts.repeated &&
			!counts.unkeyed
	);

	onMount(() => {
		const files = takeFiles();
		if (files.length) void add(files);
	});
	onDestroy(() => worker.close());

	const refOf = (side: Chosen) => ({
		book: side.book,
		sheet: side.sheet,
		header: side.sheets[side.sheet]!.header
	});
	const firstTable = (sheets: SheetInfo[]) =>
		Math.max(
			0,
			sheets.findIndex((sheet) => !sheet.hidden && sheet.rows > 0)
		);

	function forget() {
		downloads.reset();
		counts = undefined;
		columns = [];
		changed = repeated = [];
		rows = undefined;
		comparing.clear();
		saving.clear();
		worker.forget('comparison');
	}

	async function open(side: Side, file: TFile) {
		refused = '';
		const book = nextId++;
		return opening.run(phrase('Reading {name}…', { name: file.name }), async () => {
			letGo(side);
			const sheets = await worker.run(
				'open',
				{ id: book, file, limits: sheetLimits() },
				{ keep: String(book) }
			);
			chosen = { ...chosen, [side]: { book, name: file.name, sheets, sheet: firstTable(sheets) } };
		});
	}
	const other = (side: Side) => chosen[side === 'before' ? 'after' : 'before'];

	/** Lets go of a table, and of its file unless the other table is from the same one. */
	function letGo(side: Side) {
		const book = chosen[side]?.book;
		if (book !== undefined && other(side)?.book !== book) {
			worker.forget(String(book));
			void worker.run('close', { id: book }).catch(() => undefined);
		}
		chosen = { ...chosen, [side]: undefined };
		forget();
	}

	/** Two files at once: the one that was changed longest ago is the older one. */
	async function add(files: TFile[], side?: Side) {
		if (files.length > 2) return void (refused = uiLabel('Choose two files at most.'));
		if (files.length === 2) {
			const age = ({ blob }: TFile) => (blob instanceof File ? blob.lastModified : 0);
			const [older, newer] = age(files[0]!) <= age(files[1]!) ? files : [...files].reverse();
			if (await open('before', older!)) await open('after', newer!);
			return;
		}
		await open(side ?? (chosen.before && !chosen.after ? 'after' : 'before'), files[0]!);
	}

	async function pick(side: Side, sheet: number, header: number) {
		const now = chosen[side]!;
		forget();
		const done = await looking.run(uiLabel('Reading…'), async () => {
			const info = await worker.run('look', { book: now.book, sheet, header });
			const sheets = now.sheets.map((old, i) => (i === sheet ? info : old));
			chosen = { ...chosen, [side]: { ...now, sheets, sheet } };
		});
		// Cancelled: compare the tables as they were.
		if (!done) chosen = { ...chosen };
	}

	/** The other sheets of a workbook are often last month's version. */
	function sameBook(from: Chosen, side: Side) {
		const sheet = from.sheets.findIndex((info, i) => i !== from.sheet && info.rows > 0);
		chosen = { ...chosen, [side]: { ...from, sheet: Math.max(0, sheet) } };
	}

	function swap() {
		forget();
		chosen = { before: chosen.after, after: chosen.before };
	}

	function reset() {
		worker.close();
		opening.clear();
		looking.clear();
		forget();
		chosen = {};
		refused = '';
		keys = [];
	}

	function startAgain() {
		reset();
		void focusOn('compare-files');
	}

	$effect(() => {
		const { before, after } = chosen;
		if (!before || !after) return;
		void comparing.run(uiLabel('Matching columns…'), async () => {
			const found = await worker.run('pair', { before: refOf(before), after: refOf(after) });
			columns = found.columns;
			// A choice that still makes sense, as after a swap, stays.
			if (
				keys.some((key) =>
					found.columns.some((c) => c.key === key && c.before >= 0 && c.after >= 0)
				)
			)
				return;
			keys = found.suggested ? [found.suggested] : [];
			match = found.suggested ? 'key' : 'position';
		});
	});

	$effect(() => {
		const { before, after } = chosen;
		const options = { keys: keyed, ignoreCase, ignoreSpaces, numbers };
		if (!before || !after || !columns.length || (match === 'key' && !keyed.length)) {
			counts = undefined;
			return;
		}
		void comparing.run(uiLabel('Comparing…'), async () => {
			// Pages and reports come from the last comparison, so it has to survive a cancel too.
			const found = await worker.run(
				'compare',
				{ before: refOf(before), after: refOf(after), options },
				{ keep: 'comparison' }
			);
			first = 0;
			kind =
				(['changed', 'added', 'removed'] as const).find((id) => found[id]) ??
				(found.repeated ? 'repeated' : found.unkeyed ? 'unkeyed' : 'changed');
			counts = found;
		});
	});

	$effect(() => {
		if (!counts) return;
		const page = { from: first, count: PAGE };
		const now = kind;
		void comparing.run(uiLabel('Reading…'), async () => {
			if (now === 'changed') changed = await worker.run('changes', page);
			else if (now === 'repeated') repeated = await worker.run('repeats', page);
			else rows = await worker.run('rowsOf', { kind: now, ...page });
		});
	});

	const listed = (numbers: number[]) =>
		numbers.length > LISTED
			? tr('{names} and {count} more', {
					names: numbers.slice(0, LISTED).join(', '),
					count: (numbers.length - LISTED).toLocaleString(language.intl)
				})
			: numbers.join(', ') || '–';

	const nameOf = ({ name, sheets, sheet }: Chosen) =>
		sheets.length > 1 ? `${name} – ${sheets[sheet]!.name}` : name;

	async function save(format: TableFormat) {
		const { before, after } = chosen;
		if (!before || !after) return;
		downloads.reset();
		await saving.run(uiLabel('Making the report…'), async () => {
			const blob = await worker.run('saveComparison', {
				format,
				safe,
				names: { before: nameOf(before), after: nameOf(after) }
			});
			const name = `${baseName(after.name)}-changes.${format}`;
			downloads.save({ name, type: blob.type, blob });
		});
	}
</script>

{#snippet cellChange(before: string, after: string)}
	{#if before}<del><span class="visually-hidden">{tr('Before:')}</span>{before}</del>{:else}<span
			class="muted"
		>
			{tr('blank')}
		</span>{/if}
	<Icon name="arrow-right" size={14} />
	{#if after}<ins><span class="visually-hidden">{tr('After:')}</span>{after}</ins>{:else}<span
			class="muted"
		>
			{tr('blank')}
		</span>{/if}
{/snippet}

<DataDesk single={!chosen.before && !chosen.after}>
	<section class="card pane" aria-labelledby="compare-files">
		<h2 id="compare-files" tabindex="-1" bind:this={heading}>{tr('Tables to compare')}</h2>
		<div class="sides" bind:this={pair}>
			{#each sides as { side, label, drop } (side)}
				{@const now = chosen[side]}
				{@const info = now?.sheets[now.sheet]}
				{@const from = other(side)}
				<div class="side">
					{#if now && info}
						<h3>{tr(label)}</h3>
						<div class="name">
							<strong><bdi>{now.name}</bdi></strong>
							<Button
								size="sm"
								variant="ghost"
								icon="x"
								aria-label={tr('Remove {name}', { name: now.name })}
								onclick={() => {
									letGo(side);
									void focusOn('compare-files');
								}}
							/>
						</div>
						<SheetChoice
							sheets={now.sheets}
							sheet={now.sheet}
							of={now.name}
							onpick={(sheet: number, header: number) => pick(side, sheet, header)}
						/>
						<p class="hint muted">
							{rowCount(info.rows)}
						</p>
						{#if info.hiddenRows || info.hiddenColumns}
							<p class="hint">
								{tr('Hidden rows ({rows}) and hidden columns ({columns}) are compared too.', {
									rows: info.hiddenRows.toLocaleString(language.intl),
									columns: info.hiddenColumns.toLocaleString(language.intl)
								})}
							</p>
						{/if}
					{:else}
						<DropZone
							accept={['.xlsx', '.xlsm', '.xlsb', '.xls', '.ods', '.csv', '.tsv', ...accept]}
							paste={side === 'before' ? !chosen.before : !!chosen.before}
							onreject={(message: string) => (refused = message)}
							onfiles={(files: File[]) => add(files.map(picked), side)}
							variant="hero"
							main={side === 'before' || !!chosen.before}
							title={tr(drop)}
							hint={tr('Excel, ODS or CSV')}
							next={() => firstButton(pair?.querySelector('.drop')) ?? heading}
						/>
						{#if from && from.sheets.length > 1}
							<Button size="sm" icon="layers" onclick={() => sameBook(from, side)}>
								{tr('Use another sheet of {name}', { name: from.name })}
							</Button>
						{/if}
					{/if}
				</div>
			{/each}
		</div>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />
		<TaskStatus task={looking} oncancel={() => worker.cancel()} />
		<div class="actions">
			{#if !chosen.before && !chosen.after}
				<Button
					icon="play"
					onclick={async () => {
						await add(compareSamples());
						await keepFocus(() => heading, { preventScroll: true });
					}}
				>
					{tr('Try a sample')}
				</Button>
			{:else}
				{#if chosen.before && chosen.after}
					<Button icon="arrow-left-right" onclick={swap}>{tr('Swap')}</Button>
				{/if}
				<Button variant="ghost" icon="rotate-ccw" onclick={startAgain}>{tr('Start over')}</Button>
			{/if}
		</div>

		{#if columns.length}
			<h3>{tr('Match rows by')}</h3>
			<Segmented
				label={tr('Match rows by')}
				bind:value={match}
				options={[
					{ value: 'key', label: uiLabel('Key columns') },
					{ value: 'position', label: uiLabel('Position') }
				]}
			/>
			{#if match === 'key'}
				<p id="key-hint" class="hint muted">
					{tr('Tick what identifies a row, such as an ID. Several columns count together.')}
				</p>
				<fieldset aria-label={tr('Key columns')} aria-describedby="key-hint">
					{#each shared as column (column.key)}
						<label class="check">
							<input
								type="checkbox"
								checked={keys.includes(column.key)}
								onchange={(e) =>
									(keys = e.currentTarget.checked
										? [...keys, column.key]
										: keys.filter((key) => key !== column.key))}
							/>
							<bdi>{column.name}</bdi>
						</label>
					{/each}
				</fieldset>
			{:else}
				<p class="hint muted">
					{tr('Row 1 with row 1, row 2 with row 2. One extra row makes every row after it differ.')}
				</p>
			{/if}
			<div>
				<label class="check">
					<input type="checkbox" bind:checked={numbers} />
					{tr('Compare numbers by value: 1.50 is 1.5')}
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={ignoreCase} />
					{tr('Ignore capital letters')}
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={ignoreSpaces} />
					{tr('Ignore extra spaces')}
				</label>
			</div>
		{/if}
	</section>

	{#if chosen.before || chosen.after}
		<section class="card pane" aria-labelledby="compare-result">
			<h2 id="compare-result">{tr('What changed')}</h2>
			{#if !chosen.before || !chosen.after}
				<p>{tr('Choose the other table to compare it with.')}</p>
			{:else if match === 'key' && columns.length && !keyed.length}
				<p>{tr('Tick at least one key column, or match rows by position.')}</p>
			{/if}
			{#if alone.length}
				<p class="hint">
					{tr('Not compared, because only one table has them: {names}', {
						names: alone.map(({ name }) => name).join(', ')
					})}
				</p>
			{/if}
			{#if counts}
				<dl class="stats" aria-live="polite">
					<div>
						<dt>{tr('Changed')}</dt>
						<dd>{counts.changed.toLocaleString(language.intl)}</dd>
					</div>
					<div>
						<dt>{tr('Added')}</dt>
						<dd>{counts.added.toLocaleString(language.intl)}</dd>
					</div>
					<div>
						<dt>{tr('Removed')}</dt>
						<dd>{counts.removed.toLocaleString(language.intl)}</dd>
					</div>
					<div>
						<dt>{tr('The same')}</dt>
						<dd>{counts.unchanged.toLocaleString(language.intl)}</dd>
					</div>
				</dl>
				{#if same}
					<p class="good">
						<Icon name="circle-check" size={18} />
						{tr('No differences in the columns both tables have.')}
					</p>
				{:else}
					{#if counts.repeated || counts.unkeyed}
						<p class="hint warning">
							{tr(
								'Some rows were left out, because their key is blank or appears more than once. They’re listed below. Another key column may tell them apart.'
							)}
						</p>
					{/if}
					<Segmented
						size="sm"
						label={tr('Differences to show')}
						bind:value={
							() => kind,
							(next) => {
								first = 0;
								kind = next;
							}
						}
						options={tabs.map(([value, label, count]) => ({
							value,
							label: `${tr(label)} (${count.toLocaleString(language.intl)})`
						}))}
					/>
					{#if !total}
						<p class="muted">{tr('None.')}</p>
					{:else if kind === 'changed'}
						<ul class="changes">
							{#each changed as row (row.before)}
								<li>
									<h3>
										{#if keyed.length}<bdi>{row.key.join(' · ')}</bdi>{/if}
										<span class="muted">
											{row.before === row.after
												? tr('Row {row}', { row: row.before })
												: tr('Row {before}, now {after}', {
														before: row.before,
														after: row.after
													})}
										</span>
									</h3>
									<dl>
										{#each row.cells as cell, i (i)}
											<div>
												<dt><bdi>{cell.column}</bdi></dt>
												<dd>{@render cellChange(cell.before, cell.after)}</dd>
											</div>
										{/each}
									</dl>
								</li>
							{/each}
						</ul>
					{:else if kind === 'repeated'}
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<div class="scroll" role="region" aria-label={tr('Repeated keys')} tabindex="0">
							<table>
								<thead>
									<tr>
										<th scope="col">{tr('Key')}</th>
										<th scope="col">{tr('Rows in the older table')}</th>
										<th scope="col">{tr('Rows in the newer table')}</th>
									</tr>
								</thead>
								<tbody>
									{#each repeated as group, i (i)}
										<tr>
											<th scope="row"><bdi>{group.key.join(' · ')}</bdi></th>
											<td>{listed(group.before)}</td>
											<td>{listed(group.after)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{:else if rows}
						{@const shown = rows}
						<DataTable
							label={kind === 'added'
								? tr('Added rows')
								: kind === 'removed'
									? tr('Removed rows')
									: tr('Rows without a key')}
							columns={kind === 'unkeyed' ? [tr('Table'), ...shown.columns] : shown.columns}
							rows={shown.rows.map((row) =>
								kind === 'unkeyed'
									? [row.side === 'before' ? tr('Older') : tr('Newer'), ...row.cells]
									: row.cells
							)}
							numberOf={(index: number) => shown.rows[index]?.number ?? 0}
						/>
					{/if}
					{#if total > PAGE}
						<Pager
							{first}
							count={Math.min(PAGE, total - first)}
							size={PAGE}
							{total}
							disabled={comparing.busy}
							onturn={(to: number) => (first = to)}
						/>
					{/if}
				{/if}
				<FormulaGuard bind:checked={safe} />
				<div class="actions">
					<Button
						variant="primary"
						icon="download"
						disabled={saving.busy}
						onclick={() => save('xlsx')}
					>
						{tr('Save Excel report')}
					</Button>
					<Button icon="download" disabled={saving.busy} onclick={() => save('csv')}>
						{tr('Save CSV report')}
					</Button>
				</div>
			{/if}
			<TaskStatus task={comparing} oncancel={() => worker.cancel()} />
			<TaskStatus task={saving} oncancel={() => worker.cancel()} />
		</section>
	{/if}
</DataDesk>

<style>
	.sides {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
		gap: var(--s-4);
	}
	.side {
		display: grid;
		align-content: start;
		gap: var(--s-2);
		min-width: 0;
	}
	.name {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	fieldset {
		max-height: 16rem;
		overflow: auto;
		min-width: 0;
		margin: 0;
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
		gap: var(--s-2);
		margin: 0;
	}
	.stats div {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.stats dd {
		font-size: var(--fs-24);
	}
	.good {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.good :global(svg) {
		color: var(--success);
	}
	.changes {
		display: grid;
		gap: var(--s-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.changes li {
		padding: var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.changes h3 span {
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.changes dl {
		margin: 0;
	}
	.changes dl div {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: var(--s-1) var(--s-3);
		padding-top: var(--s-2);
	}
	.changes dd {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-1) var(--s-2);
		font-weight: 500;
		white-space: pre-wrap;
	}
	:global([dir='rtl']) .changes dd :global(svg) {
		transform: scaleX(-1);
	}
	del {
		padding: 0 var(--s-1);
		border-radius: 4px;
		background: var(--danger-soft);
	}
	ins {
		padding: 0 var(--s-1);
		border-radius: 4px;
		background: var(--local-soft);
		text-decoration: none;
	}
</style>
