<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';
	import {
		baseName,
		formatBytes,
		OFFICE_TYPES,
		phrase,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';

	import type {
		Compared,
		Comparison,
		FormatChange,
		Piece,
		Status
	} from '@tiffin/tools/lib/word-compare';
	import {
		comparisonNotes,
		countedIn,
		formatTexts,
		PART_NAMES,
		passageNames,
		passages,
		STATUS_NAMES,
		wordReport
	} from '@tiffin/tools/lib/word-report';
	import { GuardedWorker } from '#lib/guarded-worker.js';
	import { loadFailure } from '#lib/offline.js';
	import { holdFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { fileError } from './applicants/pdf';
	import type { CompareRequest, CompareResponse } from './compare-word.worker';
	import { picked } from './file-selection';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const LIMIT = 50_000_000;
	const STEP = 200;
	const ACCEPT = ['.docx', OFFICE_TYPES.docx, OFFICE_TYPES.docm, OFFICE_TYPES.dotx];
	const runner = new GuardedWorker<CompareRequest, CompareResponse>(
		() =>
			new Worker(new URL('./compare-word.worker.ts', import.meta.url), {
				type: 'module',
				name: 'tiffin-compare-word'
			}),
		{ limit: 120_000, retry: false }
	);

	type Side = 0 | 1;
	let versions = $state.raw<[TFile | undefined, TFile | undefined]>([undefined, undefined]);
	let changes = $state<'accept' | 'reject'>('accept');
	let filter = $state<'all' | 'words' | 'format'>('all');
	let result = $state.raw<Comparison>();
	let busy = $state(false);
	let error = $state<UiMessage>('');
	let limit = $state(STEP);
	let unfolded = $state.raw<ReadonlySet<string>>(new Set());
	let list = $state<HTMLElement>();
	let place = $state(-1);
	let target: Side | undefined;

	const total = $derived(
		result ? Object.values(result.counts).reduce((sum, count) => sum + count, 0) : 0
	);
	const tracked = $derived(result ? result.first.tracked.text + result.second.tracked.text : 0);

	const styled = $derived(
		result ? result.styles.reduce((sum, { names }) => sum + names.length, 0) : 0
	);

	const fits = ({ status, formats }: { status: Status; formats: readonly FormatChange[] }) =>
		status !== 'same' &&
		(filter === 'all' || (filter === 'format' ? formats.length > 0 : status !== 'format'));
	const wanted = (block: Compared) => countedIn(block).some(fits);
	/** The paragraph or the rows that Next stops at. What moved counts once, where it is now. */
	const stops = (block: Compared) =>
		countedIn(block).map((unit) => unit.status !== 'moved-away' && fits(unit));
	/** Words that lead somewhere else have changed, though they look the same. */
	const shownFormats = (formats: FormatChange[]) =>
		filter === 'words' ? formats.filter(({ property }) => property.startsWith('link')) : formats;

	type Row =
		| { kind: 'block'; id: string; block: Compared; change: boolean }
		| { kind: 'gap'; id: string; blocks: Compared[] };
	/** Changes with one paragraph around them, and the rest folded away. */
	const { parts, shown } = $derived.by(() => {
		let shown = 0;
		const parts = (result?.parts ?? []).map(({ name, blocks }) => {
			const rows: Row[] = [];
			for (let i = 0; i < blocks.length && shown < limit;) {
				if (wanted(blocks[i]!)) {
					shown += stops(blocks[i]!).filter(Boolean).length;
					rows.push({ kind: 'block', id: `${name}-${i}`, block: blocks[i++]!, change: true });
					continue;
				}
				let end = i;
				while (end < blocks.length && !wanted(blocks[end]!)) end++;
				// The paragraphs next to a change stay in view.
				const from = i ? i + 1 : i;
				const to = end < blocks.length ? end - 1 : end;
				const context = (at: number) =>
					rows.push({ kind: 'block', id: `${name}-${at}`, block: blocks[at]!, change: false });
				if (i) context(i);
				if (to > from) {
					const id = `${name}-gap-${from}`;
					if (unfolded.has(id)) for (let at = from; at < to; at++) context(at);
					else rows.push({ kind: 'gap', id, blocks: blocks.slice(from, to) });
				}
				if (end < blocks.length && end > from) context(end - 1);
				i = end;
			}
			return { name, rows, changed: blocks.some(wanted) };
		});
		return { parts, shown };
	});
	const listed = $derived(
		(result?.parts ?? [])
			.flatMap(({ blocks }) => blocks)
			.reduce((sum, block) => sum + stops(block).filter(Boolean).length, 0)
	);
	const more = $derived(listed > shown);

	const report = $derived.by<TFile | undefined>(() => {
		const [first, second] = versions;
		if (!result || !first || !second) return undefined;
		const html = wordReport(
			result,
			{ first: first.name, second: second.name },
			{
				changes,
				lang: document.documentElement.lang || 'en',
				dir: document.dir === 'rtl' ? 'rtl' : 'ltr'
			},
			tr
		);
		return {
			name: `${baseName(second.name)}-comparison.html`,
			type: 'text/html',
			blob: new Blob([html], { type: 'text/html' })
		};
	});

	onMount(() => {
		const files = takeFiles();
		if (files.length) add(files);
	});
	onDestroy(() => {
		turn++;
		runner.dispose();
	});

	/** A sample still being made must not replace files chosen meanwhile, or start work after leaving. */
	let turn = 0;
	function clear(message: UiMessage = '') {
		turn++;
		target = undefined;
		runner.dispose();
		versions = [undefined, undefined];
		result = undefined;
		busy = false;
		error = message;
	}

	/** Dropped and pasted files go to the next free place, even if a picker was opened and closed before. */
	function dropped(data: DataTransfer) {
		target = undefined;
		if ([...(data.items ?? [])].some((item) => item.webkitGetAsEntry?.()?.isDirectory))
			error = uiLabel('Drop individual files, not a folder.');
		else add([...data.files].map(picked));
	}

	function add(files: TFile[]) {
		turn++;
		const side = target;
		target = undefined;
		error = '';
		if (!files.length) {
			error = uiLabel('No files were received. Choose the files again.');
			return;
		}
		const large = files.find((file) => file.blob.size > LIMIT);
		if (large) {
			error = phrase('“{name}” is larger than 50 MB.', { name: large.name });
			return;
		}
		if (files.length > 2) {
			error = uiLabel('Choose two documents, or one at a time.');
			return;
		}
		if (files.length === 2) versions = [files[0], files[1]];
		else {
			const next: typeof versions = [...versions];
			next[side ?? (versions[0] ? 1 : 0)] = files[0];
			versions = next;
		}
		void compare();
	}

	async function compare() {
		const [first, second] = versions;
		result = undefined;
		limit = STEP;
		unfolded = new Set();
		place = -1;
		if (!first || !second) return;
		busy = true;
		error = '';
		const outcome = await runner.run((id) => ({
			id,
			first: { blob: first.blob, name: first.name },
			second: { blob: second.blob, name: second.name },
			changes,
			labels: { picture: tr('picture'), note: tr('note'), file: tr('embedded file') }
		}));
		if (outcome.status === 'superseded') return;
		busy = false;
		if (outcome.status === 'done') {
			if ('error' in outcome.response) error = outcome.response.error;
			else result = outcome.response.result;
		} else
			error =
				outcome.status === 'timeout'
					? uiLabel('This took too long and was stopped. Try smaller documents.')
					: loadFailure().description;
	}

	async function go(by: 1 | -1) {
		if (!listed) return;
		place = place < 0 ? (by > 0 ? 0 : listed - 1) : (place + by + listed) % listed;
		// Long lists are shown in parts.
		if (place >= shown) {
			limit = place + STEP;
			await tick();
		}
		const item = list?.querySelectorAll<HTMLElement>('[data-change]')[place];
		if (!item) return;
		item.focus({ preventScroll: true });
		item.scrollIntoView({ block: 'center' });
	}

	async function example() {
		clear();
		const mine = turn;
		try {
			const { sampleAgreement } = await import('@tiffin/tools/lib/office-samples');
			const make = (version: 1 | 2): TFile => ({
				name: `Room hire agreement v${version}.docx`,
				type: OFFICE_TYPES.docx,
				blob: new Blob([sampleAgreement(version) as Uint8Array<ArrayBuffer>])
			});
			if (mine === turn) add([make(1), make(2)]);
		} catch (e) {
			if (mine === turn) error = fileError(e);
		}
	}
</script>

{#snippet marked(pieces: Piece[])}
	{#each pieces as { text, kind }, i (i)}{#if kind === 'added'}<ins>
				<span class="visually-hidden">{tr('[added:')} </span>{text}<span class="visually-hidden">
					]
				</span>
			</ins>{:else if kind === 'removed'}<del>
				<span class="visually-hidden">{tr('[removed:')} </span>{text}<span class="visually-hidden">
					]
				</span>
			</del>{:else}{text}{/if}{/each}
{/snippet}

{#snippet words(all: Piece[])}
	{#each passages(all) as passage, i (i)}{@const names =
			passageNames(passage)}{#if names.length}<span class="hid">
				[{names.map((name) => tr(name)).join(', ')}: {@render marked(passage.pieces)}]
			</span>{:else}{@render marked(passage.pieces)}{/if}{/each}
{/snippet}

{#snippet looks(formats: FormatChange[])}
	{@const texts = formatTexts(shownFormats(formats), tr)}
	{#if texts.length}
		<ul class="formats">
			{#each texts as text (text)}<li dir="auto">{text}</li>{/each}
		</ul>
	{/if}
{/snippet}

{#snippet entry(block: Compared, change: boolean)}
	{@const stop = change ? stops(block) : []}
	<!-- Next and Previous move the keyboard here, or to a row of the table. -->
	<div
		class="block {block.status}"
		data-change={block.kind === 'text' && stop[0] ? '' : undefined}
		tabindex="-1"
	>
		{#if change && block.status !== 'same'}
			<span class="tag">{tr(STATUS_NAMES[block.status])}</span>
		{/if}
		{#if block.kind === 'text'}
			<p class:heading={block.heading > 0} dir="auto">
				{block.label ? `${block.label} ` : ''}{@render words(block.pieces)}
			</p>
			{@render looks(block.formats)}
		{:else}
			<!-- Wide tables scroll sideways, so the keyboard has to reach them. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" tabindex="0" role="group" aria-label={tr('Table')}>
				<table>
					<tbody>
						{#each block.rows as row, r (r)}
							<tr class={row.status} data-change={stop[r] ? '' : undefined} tabindex="-1">
								{#each row.cells as cell, c (c)}
									<td class={cell.status} dir="auto">
										{@render words(cell.pieces)}
										{@render looks(cell.formats)}
									</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>
{/snippet}

<PrivacyPanel
	label={tr('Compare Word documents')}
	onclear={versions[0] || versions[1] || error ? () => clear() : undefined}
>
	<DropZone
		title={tr('Input files')}
		accept={ACCEPT}
		paste
		ontransfer={dropped}
		onfiles={(files: File[]) => add(files.map(picked))}
		onreject={(message: string) => (error = message)}
	>
		{#snippet children(open: () => void)}
			<div class="slots">
				{#each [0, 1] as const as side (side)}
					{@const file = versions[side]}
					<div class="slot" class:empty={!file}>
						<h2>{side ? tr('Second version') : tr('First version')}</h2>
						<p class="muted">
							{#if file}<bdi>{file.name}</bdi> ·
								<bdi>{formatBytes(file.blob.size)}</bdi>{:else}{side
									? tr('The newer DOCX file')
									: tr('The older DOCX file')}{/if}
						</p>
						<Button
							icon="folder-open"
							size={file ? 'md' : 'lg'}
							variant={file || (side && !versions[0]) ? 'secondary' : 'primary'}
							onclick={() => {
								target = side;
								open();
							}}
						>
							{file ? tr('Replace') : tr('Choose file')}
						</Button>
					</div>
				{/each}
			</div>
		{/snippet}
	</DropZone>
	<div class="task-actions" {@attach holdFocus()}>
		{#if versions[0] && versions[1]}
			<Button
				icon="arrow-left-right"
				onclick={() => {
					versions = [versions[1], versions[0]];
					void compare();
				}}
			>
				{tr('Swap versions')}
			</Button>
		{:else if !versions[0] && !versions[1]}
			<Button icon="play" onclick={example}>{tr('Try a sample')}</Button>
		{/if}
	</div>
	{#if busy}
		<div class="task-actions">
			<p role="status">{tr('Comparing…')}</p>
			<Button onclick={() => clear(uiLabel('Cancelled.'))}>{tr('Cancel')}</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}

	{#if result}
		<div role="status">
			<h2>
				{total
					? tr('{count} difference(s) found', { count: total })
					: styled
						? tr('The text is the same, but {count} style(s) look different', { count: styled })
						: tr('No differences were found')}
			</h2>
		</div>
		{#if total}
			<dl class="readings" style:--reading="7rem">
				<div>
					<dt>{tr('Changed')}</dt>
					<dd>{result.counts.changed}</dd>
				</div>
				<div>
					<dt>{tr('Added')}</dt>
					<dd>{result.counts.added}</dd>
				</div>
				<div>
					<dt>{tr('Removed')}</dt>
					<dd>{result.counts.removed}</dd>
				</div>
				<div>
					<dt>{tr('Moved')}</dt>
					<dd>{result.counts.moved}</dd>
				</div>
				<div>
					<dt>{tr('Formatting only')}</dt>
					<dd>{result.counts.format}</dd>
				</div>
			</dl>
			<p class="muted">{tr('Paragraphs and table rows are counted.')}</p>
		{/if}
		<ul class="notes">
			{#each comparisonNotes(result, changes) as note, i (i)}<li>{tr(note)}</li>{/each}
		</ul>
		{#if tracked}
			<div class="choice">
				<span>{tr('Tracked changes in the documents')}</span>
				<Segmented
					label={tr('Tracked changes in the documents')}
					options={[
						{ value: 'accept', label: 'As accepted' },
						{ value: 'reject', label: 'As rejected' }
					]}
					bind:value={
						() => changes,
						(value) => {
							changes = value;
							void compare();
						}
					}
				/>
			</div>
		{/if}
		{#if report}<PrivateDownload file={report} label={tr('Save report')} />{/if}
		{#if result.styles.length}
			<details open={!total}>
				<summary>{tr('{count} style(s) look different', { count: styled })}</summary>
				<ul>
					{#each result.styles as style (style.names[0])}
						<li>
							<bdi>{style.names.join(', ')}</bdi>: {formatTexts(style.changes, tr).join('; ')}
						</li>
					{/each}
				</ul>
			</details>
		{/if}
		{#if total}
			<div class="bar">
				<Segmented
					size="sm"
					label={tr('Show')}
					options={[
						{ value: 'all', label: 'All changes' },
						{ value: 'words', label: 'Words' },
						{ value: 'format', label: 'Formatting' }
					]}
					bind:value={
						() => filter,
						(value) => {
							filter = value;
							limit = STEP;
							place = -1;
						}
					}
				/>
				<Button size="sm" icon="arrow-up" onclick={() => go(-1)}>{tr('Previous')}</Button>
				<Button size="sm" icon="arrow-down" onclick={() => go(1)}>{tr('Next')}</Button>
				{#if place >= 0 && place < listed}
					<span class="muted">
						{tr('{index} of {count}', { index: place + 1, count: listed })}
					</span>
				{/if}
			</div>
		{/if}
		<div class="changes" bind:this={list}>
			{#each parts as { name, rows, changed } (name)}
				{#if (changed && rows.length) || name === 'body'}
					<section aria-label={tr(PART_NAMES[name])}>
						<h3>{tr(PART_NAMES[name])}</h3>
						{#if !changed}<p class="muted">{tr('Nothing to show here.')}</p>{/if}
						{#each rows as row (row.id)}
							{#if row.kind === 'gap'}
								<button
									type="button"
									class="gap"
									onclick={async (e) => {
										const before = (e.currentTarget as HTMLElement).previousElementSibling;
										unfolded = new Set([...unfolded, row.id]);
										await tick();
										const next = (before?.nextElementSibling ??
											list?.querySelector('.block')) as HTMLElement | null;
										next?.focus();
									}}
								>
									<Icon name="chevron-down" size={16} />
									{tr('Show {count} unchanged', { count: row.blocks.length })}
								</button>
							{:else}{@render entry(row.block, row.change)}{/if}
						{/each}
					</section>
				{/if}
			{/each}
			{#if more}
				<Button onclick={() => (limit = shown + STEP)}>{tr('Show more changes')}</Button>
			{/if}
		</div>
	{/if}
</PrivacyPanel>

<style>
	.slots {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
		gap: var(--s-3);
		padding: var(--s-3);
	}
	.slot {
		display: grid;
		gap: var(--s-2);
		align-content: start;
		justify-items: start;
		min-width: 0;
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.slot h2 {
		font-size: var(--fs-16);
	}
	/* Until there's a document, like the one big drop area of the other tools. */
	.empty {
		justify-items: center;
		padding-block: var(--s-4);
		text-align: center;
	}
	@media (width < 600px) {
		.empty > :global(.btn) {
			inline-size: 100%;
		}
	}
	.notes {
		margin: 0;
		padding-inline-start: 1.2em;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.choice {
		display: grid;
		gap: var(--s-1);
		justify-items: start;
		font-size: var(--fs-14);
	}
	summary {
		cursor: pointer;
		min-height: 24px;
	}
	.bar {
		position: sticky;
		top: calc(var(--header-h) + 8px);
		z-index: 2;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		padding: var(--s-2);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--surface);
	}
	.changes,
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
	}
	h3 {
		font-size: var(--fs-16);
		margin-top: var(--s-3);
	}
	.block {
		padding-block: 4px;
		padding-inline-start: 12px;
		border-inline-start: 3px solid var(--line);
		scroll-margin: 140px;
	}
	.block.added,
	.block.moved-here {
		border-color: var(--local);
	}
	.block.removed,
	.block.moved-away {
		border-color: var(--danger);
	}
	.block.changed,
	.block.format {
		border-color: var(--warning);
	}
	.block p {
		white-space: pre-line;
	}
	.tag + .scroll {
		margin-block-start: var(--s-1);
	}
	.block .heading {
		font-weight: 700;
	}
	.hid {
		border-block-end: 1px dotted var(--muted);
	}
	.tag {
		display: block;
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
	}
	ins,
	del {
		border-radius: 3px;
		padding: 0 2px;
		color: var(--text);
	}
	ins {
		background: color-mix(in srgb, var(--local) 22%, transparent);
		text-decoration: underline;
		text-decoration-thickness: 2px;
		text-underline-offset: 3px;
	}
	del {
		background: color-mix(in srgb, var(--danger) 20%, transparent);
		text-decoration: line-through;
	}
	del + ins {
		margin-inline-start: 3px;
	}
	.formats {
		margin: 4px 0 0;
		padding-inline-start: 1.2em;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.scroll {
		overflow-x: auto;
	}
	table {
		border-collapse: collapse;
		width: 100%;
	}
	td {
		padding: 6px 8px;
		border: 1px solid var(--line);
		vertical-align: top;
		white-space: pre-line;
	}
	tr.added td {
		background: color-mix(in srgb, var(--local) 8%, transparent);
	}
	tr.removed td {
		background: color-mix(in srgb, var(--danger) 8%, transparent);
	}
	.gap {
		display: inline-flex;
		align-items: center;
		justify-self: start;
		gap: 6px;
		min-height: 36px;
		padding: 0 12px;
		border: 1px dashed var(--line-strong);
		border-radius: 999px;
		background: none;
		color: var(--muted);
		font-size: var(--fs-14);
		cursor: pointer;
	}
</style>
