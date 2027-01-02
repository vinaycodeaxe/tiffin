<script lang="ts">
	import { plain } from '#lib/i18n/languages.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import { phrase, renameFile, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

	import {
		BOOKMARK_LIMIT,
		bookmarksText,
		branchEnd,
		headingsIn,
		indentBookmark,
		moveBookmark,
		outdentBookmark,
		parentOf,
		parseBookmarks,
		readBookmarks,
		removeBookmark,
		saveBookmarks,
		settleBookmarks,
		sortBookmarks,
		type Bookmark,
		type PastedLine
	} from '@tiffin/tools/lib/pdf-outline';
	import type { PageText } from '@tiffin/tools/lib/pdf-form';
	import type { ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { pageTexts } from '@tiffin/tools/lib/pdfjs';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { fileError, openDocument } from './applicants/pdf';
	import { bookmarkLimits } from './pdf-tools';
	import PdfIntake from './PdfIntake.svelte';
	import PdfSheet from './PdfSheet.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const limits = bookmarkLimits;
	const view = { limits, lenient: true };

	let documents = $state.raw<ReviewPdf[]>([]);
	let list = $state.raw<Bookmark[]>([]);
	let past = $state.raw<Bookmark[][]>([]);
	let selected = $state<string>();
	let page = $state(1);
	let show = $state(true);
	let shown = $state(true);
	let lost = $state(0);
	let over = $state(0);
	let pasted = $state('');
	let pasting = $state(false);
	let firstPage = $state(1);
	let output = $state.raw<TFile>();
	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	let tree = $state<HTMLElement>();
	let titleInput = $state<HTMLInputElement>();
	let lastChange = '';
	let count = 0;

	const source = $derived(documents[0]);
	const total = $derived(source?.doc.getPageCount() ?? 0);
	const at = $derived(list.findIndex((item) => item.id === selected));
	const current = $derived(list[at]);
	const lines = $derived(pasted.trim() ? parseBookmarks(pasted, total, firstPage || 1) : []);
	const outside = $derived(lines.filter((line) => line.outside).length);

	/** What the tree shows: items inside a folded one are left out. */
	const rows = $derived.by(() => {
		const groups: number[] = [];
		const open: { depth: number; group: number }[] = [];
		const out: { item: Bookmark; inside: boolean; place: number; group: number }[] = [];
		let folded = Infinity;
		for (const [i, item] of list.entries()) {
			while (open.length && open.at(-1)!.depth > item.depth) open.pop();
			if (open.at(-1)?.depth !== item.depth) {
				open.push({ depth: item.depth, group: groups.length });
				groups.push(0);
			}
			const { group } = open.at(-1)!;
			const place = ++groups[group]!;
			if (item.depth > folded) continue;
			const inside = (list[i + 1]?.depth ?? 0) > item.depth;
			folded = inside && !item.open ? item.depth : Infinity;
			out.push({ item, inside, place, group });
		}
		return out.map((row) => ({ ...row, size: groups[row.group]! }));
	});

	function reset() {
		job?.abort();
		job = undefined;
		list = [];
		past = [];
		selected = output = undefined;
		page = firstPage = 1;
		show = true;
		lost = over = 0;
		pasted = '';
		pasting = false;
		error = status = '';
		lastChange = '';
	}

	$effect(() => {
		if (!source) return;
		const outline = readBookmarks(source.doc);
		list = outline.list;
		lost = outline.lost;
		over = outline.over;
		show = shown = outline.shown || !outline.list.length;
		selected = outline.list[0]?.id;
	});

	/** Typing one title undoes in one go. */
	function change(next: Bookmark[], what = '') {
		if (!what || what !== lastChange) past = [...past.slice(-99), list];
		lastChange = what;
		list = next;
		output = undefined;
		error = '';
	}

	async function focus(id = selected) {
		await tick();
		tree?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus();
	}

	function undo() {
		const before = past.at(-1);
		if (!before) return;
		past = past.slice(0, -1);
		list = before;
		output = undefined;
		lastChange = '';
		if (!list.some((item) => item.id === selected)) selected = list[0]?.id;
		status = uiLabel('Undid the last change.');
	}

	function pick(item: Bookmark) {
		selected = item.id;
		if (item.page !== null) page = item.page + 1;
	}

	async function add(inside: boolean) {
		if (list.length >= BOOKMARK_LIMIT) {
			error = phrase('A PDF can have up to {count} bookmarks here.', { count: BOOKMARK_LIMIT });
			return;
		}
		const item: Bookmark = {
			id: `new-${++count}`,
			title: plain(tr('Page {page}', { page })),
			depth: current ? current.depth + (inside ? 1 : 0) : 0,
			page: page - 1,
			kind: 'page',
			open: true
		};
		const where = current ? branchEnd(list, at) : list.length;
		const before = list.slice(0, where);
		// Its new parent has to be open for it to be seen.
		if (inside && current) before[at] = { ...current, open: true };
		change([...before, item, ...list.slice(where)]);
		selected = item.id;
		status = phrase('Added a bookmark for page {page}. Type its title.', { page });
		await tick();
		titleInput?.focus();
		titleInput?.select();
	}

	function update(more: Partial<Bookmark>, what = '') {
		if (!current) return;
		change(
			list.map((item) => (item.id === current.id ? { ...item, ...more } : item)),
			what && `${what} ${current.id}`
		);
	}

	function setPage(value: number) {
		if (!Number.isInteger(value) || value < 1 || value > total) return;
		page = value;
		update({ page: value - 1, kind: 'page', detail: undefined }, 'page');
	}

	const MOVES = {
		up: (items: Bookmark[], i: number) => moveBookmark(items, i, -1),
		down: (items: Bookmark[], i: number) => moveBookmark(items, i, 1),
		in: indentBookmark,
		out: outdentBookmark
	};
	const moved = $derived(
		at < 0
			? null
			: {
					up: MOVES.up(list, at),
					down: MOVES.down(list, at),
					in: MOVES.in(list, at),
					out: MOVES.out(list, at)
				}
	);
	const MOVED: Record<keyof typeof MOVES, UiMessage> = {
		up: uiLabel('Moved up.'),
		down: uiLabel('Moved down.'),
		in: uiLabel('Moved inside the bookmark above.'),
		out: uiLabel('Moved out one level.')
	};

	function move(way: keyof typeof MOVES, refocus = false) {
		const next = moved?.[way];
		if (!next) return;
		change(next);
		status = MOVED[way];
		if (refocus) void focus();
	}

	function remove(refocus = false) {
		if (!current) return;
		const inside = branchEnd(list, at) - at - 1;
		const next = removeBookmark(list, at);
		change(next);
		selected = (next[at] ?? next[at - 1])?.id;
		status = inside
			? phrase('Deleted the bookmark and the {count} inside it.', { count: inside })
			: uiLabel('Bookmark deleted.');
		if (refocus) void focus();
	}

	function fold(item: Bookmark, open: boolean) {
		const from = list.indexOf(item);
		// A selected bookmark that disappears hands over to the one that hides it.
		if (!open && at > from && at < branchEnd(list, from)) selected = item.id;
		change(
			list.map((other) => (other.id === item.id ? { ...item, open } : other)),
			`fold ${item.id}`
		);
	}

	function key(e: KeyboardEvent, i: number) {
		const { item, inside } = rows[i]!;
		const rtl = document.dir === 'rtl';
		const forward = e.key === (rtl ? 'ArrowLeft' : 'ArrowRight');
		const back = e.key === (rtl ? 'ArrowRight' : 'ArrowLeft');
		let to: number | undefined;
		if (e.altKey && e.shiftKey) {
			const way =
				{ ArrowUp: 'up', ArrowDown: 'down' }[e.key] ?? (forward ? 'in' : back ? 'out' : '');
			if (!way) return;
			move(way as keyof typeof MOVES, true);
		} else if (e.altKey || e.ctrlKey || e.metaKey) return;
		else if (e.key === 'ArrowDown') to = i + 1;
		else if (e.key === 'ArrowUp') to = i - 1;
		else if (e.key === 'Home') to = 0;
		else if (e.key === 'End') to = rows.length - 1;
		else if (forward) {
			if (inside && !item.open) fold(item, true);
			else if (inside) to = i + 1;
		} else if (back) {
			if (inside && item.open) fold(item, false);
			else {
				const parent = list[parentOf(list, list.indexOf(item))];
				if (parent) to = rows.findIndex((row) => row.item.id === parent.id);
			}
		} else if (e.key === 'Enter' || e.key === 'F2') titleInput?.focus();
		else if (e.key === 'Delete') remove(true);
		else return;
		e.preventDefault();
		const next = to === undefined ? undefined : rows[to]?.item;
		if (!next) return;
		pick(next);
		void focus(next.id);
	}

	const fromLines = (items: PastedLine[]): Bookmark[] =>
		items.map(({ title, depth, page: to }) => ({
			id: `new-${++count}`,
			title,
			depth,
			page: to,
			kind: to === null ? 'none' : 'page',
			open: true
		}));

	function usePasted(replace: boolean) {
		const items = fromLines(lines).slice(0, BOOKMARK_LIMIT - (replace ? 0 : list.length));
		if (!items.length) return;
		change(replace ? items : [...list, ...items]);
		selected = items[0]!.id;
		pasted = '';
		pasting = false;
		status = phrase('Added {count} bookmark(s) from the list.', { count: items.length });
		void focus();
	}

	async function suggest() {
		if (!source) return;
		job = new AbortController();
		const { signal } = job;
		error = '';
		try {
			const { doc, close } = await openDocument(source.file, signal, view);
			const pages: PageText[][] = [];
			try {
				for (let i = 1; i <= doc.numPages; i++) {
					if (i % 5 === 1) {
						status = phrase('Reading page {index} of {count}…', { index: i, count: doc.numPages });
						await new Promise((done) => setTimeout(done));
					}
					signal.throwIfAborted();
					pages.push(await pageTexts(doc, i));
				}
			} finally {
				await close();
			}
			const found = headingsIn(pages);
			if (!found.length) {
				status = pages.some((words) => words.length)
					? uiLabel('No headings were found: all the text is about the same size.')
					: uiLabel('These pages have no text to read. If they are scans, run OCR PDF first.');
				return;
			}
			firstPage = 1;
			pasted = bookmarksText(fromLines(found));
			pasting = true;
			status = phrase('Found {count} possible heading(s). Check them below, then add them.', {
				count: found.length
			});
		} catch (e) {
			if (!signal.aborted) {
				error = fileError(e);
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	async function save() {
		if (!source) return;
		job = new AbortController();
		const { signal } = job;
		error = '';
		status = uiLabel('Writing the bookmarks…');
		const [items, open] = [list, show];
		try {
			const settled = settleBookmarks(items, tr('Untitled'));
			const file = await saveBookmarks(
				source,
				settled,
				open,
				renameFile(source.file.name, { suffix: 'bookmarks' }),
				signal
			);
			if (signal.aborted) return;
			if (list !== items || show !== open) {
				status = uiLabel('You changed the bookmarks while the PDF was being written. Save again.');
				return;
			}
			list = settled;
			output = file;
			status = phrase('Ready. The copy was opened again and has all {count} bookmark(s).', {
				count: settled.length
			});
		} catch (e) {
			if (!signal.aborted) {
				error = fileError(e);
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	async function example() {
		const { sampleReport } = await import('@tiffin/tools/lib/pdf-samples');
		const bytes = (await sampleReport(true)) as Uint8Array<ArrayBuffer>;
		return {
			name: 'garden-report.pdf',
			type: 'application/pdf',
			blob: new Blob([bytes], { type: 'application/pdf' })
		};
	}
</script>

<PdfIntake {takeFiles} bind:documents {limits} {example} onreset={reset}>
	{#if source && over}
		<p role="alert">
			{tr(
				'This PDF has {count} bookmarks, more than this tool can edit. Saving would delete the ones after the first {limit}, so the file stays as it is.',
				{
					count: (list.length + over).toLocaleString(language.current),
					limit: BOOKMARK_LIMIT.toLocaleString(language.current)
				}
			)}
		</p>
	{:else if source}
		{#if lost}<p role="alert">
				{tr(
					'{count} bookmark(s) in this file are damaged or too deep and can’t be shown. Saving leaves them out.',
					{
						count: lost
					}
				)}
			</p>{/if}
		<div class="row">
			<Button
				icon="plus"
				variant={list.length ? 'secondary' : 'primary'}
				disabled={!!job}
				onclick={() => add(false)}
			>
				{tr('Add bookmark')}
			</Button>
			<Button icon="search" disabled={!!job} onclick={suggest}>
				{tr('Suggest from headings')}
			</Button>
			<Button
				icon="clipboard-paste"
				disabled={!!job}
				onclick={() => (pasting = !pasting)}
				aria-expanded={pasting}
			>
				{tr('Paste a list')}
			</Button>
			<Button icon="undo-2" disabled={!past.length || !!job} onclick={undo}>{tr('Undo')}</Button>
			{#if job}<Button
					onclick={() => {
						job?.abort();
						job = undefined;
						status = uiLabel('Cancelled.');
					}}
				>
					{tr('Cancel')}
				</Button>{/if}
		</div>
		{#if pasting}
			<section class="paste" aria-label={tr('Paste a list')}>
				<label>
					{tr(
						'One bookmark on each line, with its page number at the end after a tab or dots. Indent a line to put it inside the one above.'
					)}
					<textarea
						class="input"
						rows="8"
						spellcheck="false"
						placeholder={tr('Introduction\t1\nPart one\t5\n\tFirst chapter\t6')}
						bind:value={pasted}></textarea>
				</label>
				<label class="row">
					{tr('Page 1 of the list is this page of the file')}
					<input class="input short" type="number" min="1" max={total} bind:value={firstPage} />
				</label>
				{#if lines.length}
					<p role="status">
						{tr('{count} bookmark(s) found.', { count: lines.length })}
						{#if outside}{tr('{count} lead outside the document and will have no page.', {
								count: outside
							})}{/if}
					</p>
				{/if}
				<div class="row">
					<Button variant="primary" disabled={!lines.length} onclick={() => usePasted(true)}>
						{list.length ? tr('Replace all bookmarks') : tr('Use this list')}
					</Button>
					{#if list.length}<Button disabled={!lines.length} onclick={() => usePasted(false)}>
							{tr('Add to the end')}
						</Button>{/if}
				</div>
			</section>
		{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<p role="status">{tr(status)}</p>
		<div class="desk">
			<div class="side">
				{#if rows.length}
					<ul class="tree" role="tree" aria-label={tr('Bookmarks')} bind:this={tree}>
						{#each rows as { item, inside, place, size }, i (item.id)}
							<li
								role="treeitem"
								data-id={item.id}
								aria-level={item.depth + 1}
								aria-posinset={place}
								aria-setsize={size}
								aria-selected={item.id === selected}
								aria-expanded={inside ? item.open : undefined}
								tabindex={item.id === selected || (at < 0 && !i) ? 0 : -1}
								style:--depth={Math.min(item.depth, 8)}
								onclick={() => pick(item)}
								onfocus={() => {
									if (item.id !== selected) pick(item);
								}}
								onkeydown={(e) => key(e, i)}
							>
								{#if inside}
									<!-- The keyboard folds with the arrow keys. -->
									<button
										type="button"
										class="fold"
										tabindex="-1"
										aria-hidden="true"
										onclick={(e) => {
											e.stopPropagation();
											fold(item, !item.open);
										}}
									>
										<Icon name={item.open ? 'chevron-down' : 'chevron-right'} size={16} />
									</button>
								{:else}<span class="fold"></span>{/if}
								<span class="title"><bdi>{item.title || tr('Untitled')}</bdi></span>
								<span class="target">
									{#if item.page !== null}
										<span class="visually-hidden">{tr('page')}</span>
										{item.page + 1}
									{:else if item.kind === 'web'}
										<Icon name="link" size={14} />
										<span class="visually-hidden">{tr('web address')}</span>
									{:else}
										–<span class="visually-hidden">{tr('no page')}</span>
									{/if}
								</span>
							</li>
						{/each}
					</ul>
					<div class="row tools" role="group" aria-label={tr('Change the selected bookmark')}>
						<Button
							size="sm"
							icon="arrow-up"
							disabled={!moved?.up}
							aria-label={tr('Move up')}
							onclick={() => move('up')}
						/>
						<Button
							size="sm"
							icon="arrow-down"
							disabled={!moved?.down}
							aria-label={tr('Move down')}
							onclick={() => move('down')}
						/>
						<Button size="sm" disabled={!moved?.in} onclick={() => move('in')}>
							{tr('Move in')}
						</Button>
						<Button size="sm" disabled={!moved?.out} onclick={() => move('out')}>
							{tr('Move out')}
						</Button>
						<Button size="sm" icon="plus" disabled={!current} onclick={() => add(true)}>
							{tr('Add inside')}
						</Button>
						<Button size="sm" icon="trash" disabled={!current} onclick={() => remove()}>
							{tr('Delete')}
						</Button>
					</div>
				{:else}
					<p class="muted">
						{tr('No bookmarks yet. Go to a page and add one, or start from the headings.')}
					</p>
				{/if}
				{#if current}
					<section class="details" aria-label={tr('Selected bookmark')}>
						<label>
							{tr('Title')}
							<input
								class="input"
								bind:this={titleInput}
								autocomplete="off"
								maxlength="500"
								value={current.title}
								oninput={(e) => update({ title: e.currentTarget.value }, 'title')}
								onkeydown={(e) => {
									if (e.key === 'Enter' || e.key === 'Escape') void focus();
								}}
							/>
						</label>
						{#if current.kind === 'web'}
							<p class="muted">{tr('Opens a web address:')} <bdi>{current.detail}</bdi></p>
						{:else if current.kind === 'action'}
							<p class="muted">
								{tr(
									'Does something else, such as opening a file or printing. That stays as it is.'
								)}
							</p>
						{:else if current.page === null}
							<p class="muted">{tr('Leads nowhere yet. Give it a page.')}</p>
						{/if}
						<div class="row">
							<label class="row">
								{tr('Page')}
								<input
									class="input short"
									type="number"
									min="1"
									max={total}
									value={current.page === null ? '' : current.page + 1}
									onchange={(e) => setPage(e.currentTarget.valueAsNumber)}
								/>
							</label>
							{#if current.page !== page - 1}
								<Button size="sm" onclick={() => setPage(page)}>
									{tr('Use page {page}', { page })}
								</Button>
							{/if}
						</div>
					</section>
				{/if}
				{#if list.length}
					<details>
						<summary>{tr('Keyboard and more')}</summary>
						<p class="muted">
							{tr(
								'Arrow keys move through the list and fold it. Enter edits the title, Delete removes, and Alt + Shift + arrows move a bookmark. Items you fold here start folded in the reader.'
							)}
						</p>
						<div class="row">
							<Button size="sm" onclick={() => change(sortBookmarks(list))}>
								{tr('Sort by page')}
							</Button>
							<CopyButton text={bookmarksText(list)} label={tr('Copy as text')} />
						</div>
					</details>
				{/if}
				<label class="check">
					<input type="checkbox" bind:checked={show} onchange={() => (output = undefined)} />
					{tr('Show the bookmarks when the PDF opens')}
				</label>
				{#if output}
					<PrivateDownload file={output} label={tr('Download PDF')} focus />
				{:else}
					<Button
						variant="primary"
						disabled={(!past.length && show === shown) || !!job}
						onclick={save}
					>
						{tr('Save the bookmarks')}
					</Button>
				{/if}
			</div>
			<div class="viewer">
				<div class="row pages">
					<Button
						size="sm"
						icon="chevron-left"
						disabled={page <= 1}
						aria-label={tr('Previous page')}
						onclick={() => page--}
					/>
					<label class="row">
						{tr('Page')}
						<input
							class="input short"
							type="number"
							min="1"
							max={total}
							value={page}
							onchange={(e) => {
								const { valueAsNumber: to } = e.currentTarget;
								if (Number.isInteger(to) && to >= 1 && to <= total) page = to;
								else e.currentTarget.value = String(page);
							}}
						/>
						{tr('of {total}', { total })}
					</label>
					<Button
						size="sm"
						icon="chevron-right"
						disabled={page >= total}
						aria-label={tr('Next page')}
						onclick={() => page++}
					/>
				</div>
				<div class="mat">
					<PdfSheet
						file={source.file}
						{page}
						options={view}
						maxSide={1200}
						alt={tr('Page {page}', { page })}
					/>
				</div>
			</div>
		</div>
	{/if}
</PdfIntake>

<style>
	.desk {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	@media (min-width: 900px) {
		.desk {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.side,
	.viewer,
	.paste,
	.details {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	.paste,
	.details {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.paste textarea {
		margin-top: var(--s-1);
		white-space: pre;
		tab-size: 4;
	}
	.short {
		width: 6em;
	}
	.pages,
	.pages label {
		flex-wrap: nowrap;
	}
	.pages label {
		min-width: 0;
		white-space: nowrap;
	}
	.pages .short {
		flex: 0 1 6em;
		min-width: 3.5em;
	}
	.tree {
		list-style: none;
		margin: 0;
		padding: 4px;
		max-height: 28rem;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	.tree li {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 36px;
		padding-inline: calc(var(--depth) * 18px) 8px;
		border-radius: 6px;
		cursor: pointer;
	}
	.tree li:hover {
		background: var(--tile);
	}
	.tree li[aria-selected='true'] {
		background: var(--tile);
		box-shadow: inset 0 0 0 1px var(--line-strong);
		font-weight: 600;
	}
	.fold {
		display: grid;
		place-items: center;
		flex: none;
		width: 28px;
		height: 28px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.target {
		color: var(--muted);
		font-size: var(--fs-14);
		font-variant-numeric: tabular-nums;
	}
	.details > label {
		display: grid;
		gap: var(--s-1);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.details .input {
		font-weight: 400;
	}
	summary {
		cursor: pointer;
		min-height: 24px;
	}
	details[open] {
		display: grid;
		gap: var(--s-2);
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 24px;
	}
	.check input {
		width: 20px;
		height: 20px;
		flex: none;
	}
	.mat {
		width: min(100%, 620px);
		margin-inline: auto;
		background: var(--tile);
		padding: clamp(6px, 2vw, 16px);
		border-radius: var(--r-tile);
	}
	@media (forced-colors: active) {
		.tree li[aria-selected='true'] {
			outline: 2px solid Highlight;
			outline-offset: -2px;
		}
	}
</style>
