<script lang="ts" generics="T extends Form">
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { navigating } from '$app/state';
	import {
		phrase,
		ToolError,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';
	import { documentPapers } from '@tiffin/tools/lib/document-text';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { catalogue } from '#lib/catalogue.js';
	import { canShare, share } from '#lib/files.js';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { isLoadFailure, loadError } from '#lib/offline.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { studioDownloads } from '../downloads.js';
	import { settle } from '../print/settle.js';
	import PreviewProblem from '../print/PreviewProblem.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import Look from './Look.svelte';
	import Pages from './Pages.svelte';
	import type { SaveAs, Sheets, Stock } from './sheets.svelte.js';
	import { plain, type Form, type Work } from './work.svelte.js';

	/** The form on one side, its pages on the other, and everything that has to do with keeping and saving them. */
	interface Props {
		tool: ToolMeta;
		work: Work<T>;
		sheets: Sheets<T>;
		designs: readonly { id: string; label: string }[];
		languages: string[];
		thumb: Snippet<[design: string, colour: string]>;
		/** What the design draws on an empty page, in an SVG of its size. */
		border?: Snippet<[width: number, height: number]>;
		onlanguage: (language: string) => void;
		/** Whether it can be saved as a picture too. */
		pictures?: boolean;
		/** A tool to open the saved PDF with, and what it's for. */
		next?: { tool: string; why: string };
		/** Loaded ahead for saving offline. */
		stock: Stock;
		/** Characters it can hold in all. */
		most: number;
		length: number;
		form: Snippet;
	}
	let {
		tool,
		work,
		sheets,
		designs,
		languages,
		thumb,
		border,
		onlanguage,
		pictures = false,
		next,
		stock,
		most,
		length,
		form
	}: Props = $props();
	const uid = $props.id();
	const downloads = studioDownloads();

	// Which side a phone shows
	let view = $state<'edit' | 'preview'>('edit');
	let desk: HTMLElement;
	const places: Partial<Record<typeof view, number>> = {};
	async function show(to: typeof view) {
		if (to === view) return;
		places[view] = scrollY;
		view = to;
		await tick();
		// Where that side was left, or its start.
		if (places[to] === undefined) desk.scrollIntoView({ behavior: 'instant' });
		else scrollTo({ top: places[to], behavior: 'instant' });
	}

	// The pages
	let tries = $state(0);
	/** Counts the changes. */
	let version = 0;
	const tooLong = $derived(length > most);
	const laid = $derived(sheets.laid);
	/**
	 * Laying out takes a PDF engine and fonts, about 1.6 MB in all. It starts when somebody does: with the first field, the
	 * sample, a file or, on a phone, a look at the preview. Until then an empty page is enough.
	 */
	let started = $state(false);
	$effect(() => {
		if (view === 'preview' || !work.blank) started = true;
	});
	const start = (e: FocusEvent) => {
		if ((e.target as Element).matches('input:not([type=checkbox]), textarea')) started = true;
	};
	/** Nothing to save. While the first pages are still being laid out, what's filled in counts. */
	const empty = $derived(laid ? laid.blank : work.blank);
	let first = true;
	$effect(() => {
		const now = plain(work.now);
		void tries;
		untrack(() => {
			work.changed();
			// What was saved before is out of date.
			version++;
			last = undefined;
			status = failed = '';
		});
		if (tooLong || !started) return;
		const wait = first ? 0 : 120;
		return settle(async (current) => {
			await sheets.show(now, current);
			if (!first) return;
			first = false;
			setTimeout(() => void sheets.stock(stock), 1500);
		}, wait);
	});
	let here = true;
	onMount(() => () => {
		here = false;
		if (handing) work.setAside();
		else work.flush();
		sheets.close();
	});

	// Saving
	const blocked = $derived(empty || !!laid?.problem || tooLong || !!sheets.problem);
	let saving = $state(false);
	let status = $state<UiMessage>('');
	let failed = $state<UiMessage>('');
	/** The last file, to send on or to check. */
	let last = $state.raw<TFile>();
	async function save(as: SaveAs, page?: number) {
		if (saving) return;
		saving = true;
		status = uiLabel('Preparing…');
		failed = '';
		const mine = version;
		try {
			const file = await sheets.save(plain(work.now), as, page);
			downloads.save(file);
			status = phrase('Download started: {name}', { name: file.name });
			if (mine === version) last = file;
		} catch (e) {
			status = '';
			failed =
				e instanceof ToolError || isLoadFailure(String(e))
					? loadError(e)
					: uiLabel('Could not save this file. Try again.');
		} finally {
			saving = false;
		}
	}
	function saveWork() {
		const name = `${laid?.name ?? tool.title} (Tiffin).json`;
		downloads.save(makeFile(name, 'application/json', work.file()));
		status = phrase('Download started: {name}', { name });
	}

	let picker: HTMLInputElement;
	async function open(file: File | undefined) {
		if (!file) return;
		await work.open(file);
		if (!work.error) await show('edit');
	}

	/** Set while the checker opens. Back then brings the form as it was, also from a page that someone chose instead. */
	let handing = false;
	async function check() {
		const pdf = last;
		if (!pdf || !next || handing) return;
		handing = true;
		try {
			const cat = await catalogue();
			const to = cat.registry.require(next.tool);
			if (!here) return;
			work.setAside();
			await ui.openWithFiles(cat.toolHref(to), [pdf], to, tool);
		} catch (e) {
			failed = loadError(e);
		}
		if (!navigating.to) stay();
	}
	/** No other page opened after all. */
	function stay() {
		if (!here || !handing) return;
		handing = false;
		work.stay();
	}
	$effect(() => {
		if (!navigating.to) stay();
	});

	/** Buttons that go once they've done their work pass the focus on to what takes their place. */
	async function act(run: () => unknown) {
		await run();
		await tick();
		const next = desk.querySelector<HTMLElement>('.undo button, .start button');
		next?.focus({ preventScroll: true });
	}
	async function fit() {
		work.now.onePage = true;
		await tick();
		desk.querySelector<HTMLElement>('.look .check input')?.focus({ preventScroll: true });
	}

	/** The box follows what came of it, as when someone keeps the other draft. */
	async function keep(on: boolean) {
		work.keepDraft(on, () => confirm(tr('Replace the draft you kept in another tab?')));
		await tick();
		const box = desk.querySelector<HTMLInputElement>('.keep');
		if (box) box.checked = work.draft !== 'off';
	}

	beforeNavigate((navigation) => {
		work.flush();
		if (!work.unsaved || (handing && navigation.type !== 'leave')) return;
		// Closing or reloading the page gets the browser's own question instead.
		if (navigation.type === 'leave' || !confirm(tr('Some text isn’t saved. Leave and lose it?')))
			navigation.cancel();
	});
	/** The program's own name, which stays the same in every language. */
	const WORD = 'Word (DOCX)';
	const DRAFT = {
		off: '',
		saving: uiLabel('Saving…'),
		saved: uiLabel('Saved in this browser'),
		failed: uiLabel('Not saved')
	};
</script>

<svelte:window onstorage={(e: StorageEvent) => work.onstorage(e)} onpagehide={() => work.flush()} />
<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'hidden') work.flush();
	}}
/>

<Workspace>
	<div class="desk" data-view={view} bind:this={desk}>
		<div class="switch">
			<Segmented
				label={tr('View')}
				bind:value={() => view, (to) => void show(to)}
				options={[
					{ value: 'edit', label: 'Edit', icon: 'pencil' },
					{ value: 'preview', label: 'Preview', icon: 'eye' }
				]}
			/>
		</div>

		<div class="look">
			<Look
				bind:now={() => work.now, (now: T) => (work.now = now)}
				{designs}
				{languages}
				{thumb}
				{onlanguage}
				fits={laid?.fits ?? null}
			/>
		</div>

		<div class="form" onfocusin={start}>
			{#if work.undo}
				<div class="row undo">
					<span role="status">{tr(work.undo.text)}</span>
					<Button size="sm" icon="undo-2" onclick={() => act(() => work.undo?.run())}>
						{tr('Undo')}
					</Button>
				</div>
			{/if}
			<div class="row start">
				{#if work.sampled}
					<Button icon="x" onclick={() => act(() => work.clearSample())}>
						{tr('Clear sample')}
					</Button>
				{:else}
					<Button icon="play" onclick={() => act(() => work.sample())}>{tr('Try a sample')}</Button>
				{/if}
				<Button variant="ghost" icon="folder-open" onclick={() => picker.click()}>
					{tr('Open file')}
				</Button>
				<input
					class="visually-hidden"
					type="file"
					tabindex="-1"
					aria-hidden="true"
					accept=".json,application/json"
					bind:this={picker}
					onchange={(e) => {
						void open(e.currentTarget.files?.[0]);
						e.currentTarget.value = '';
					}}
				/>
				{#if !empty && !work.sampled}
					<Button variant="ghost" icon="eraser" onclick={() => act(() => work.clear())}>
						{tr('Clear all')}
					</Button>
				{/if}
			</div>
			{#if work.error}<p role="alert">{tr(work.error)}</p>{/if}

			{@render form()}

			<section class="card panel" aria-labelledby="{uid}-later">
				<h2 id="{uid}-later">{tr('Continue later')}</h2>
				<p class="hint">
					{tr('A PDF can’t be opened here again. Save your work as a file to change it later.')}
				</p>
				<div>
					<Button icon="download" disabled={empty} onclick={saveWork}>
						{tr('Save your work')}
					</Button>
				</div>
				<div>
					<label class="check">
						<input
							class="keep"
							type="checkbox"
							aria-describedby="{uid}-draft"
							bind:checked={() => work.draft !== 'off', keep}
						/>
						{tr('Keep a draft in this browser')}
					</label>
					<p class="hint" id="{uid}-draft">
						{tr('Anyone who can use this browser can see this data. You can erase it at any time.')}
					</p>
				</div>
				<p class="hint" role="status">{tr(work.notice || DRAFT[work.draft])}</p>
			</section>
		</div>

		<section class="card preview" aria-labelledby="{uid}-preview">
			<div class="row between">
				<h2 id="{uid}-preview">{tr('Preview')}</h2>
				<span class="row hint">
					{#if laid && laid.pages.length > 1}
						{tr('{count} pages', { count: laid.pages.length })}
						{#if laid.fits && !work.now.onePage}
							<Button size="sm" onclick={fit}>
								{tr('Fit on one page')}
							</Button>
						{/if}
					{/if}
				</span>
			</div>

			<div class="row">
				<Button
					variant="primary"
					icon="download"
					disabled={blocked || saving}
					onclick={() => save('pdf')}
				>
					{tr('Download PDF')}
				</Button>
				<Button disabled={blocked || saving} onclick={() => save('word')}>
					<bdi>{WORD}</bdi>
				</Button>
				{#if pictures}
					{@const count = laid?.pages.length ?? 1}
					{#each { length: count }, i}
						<Button disabled={blocked || saving} onclick={() => save('picture', i)}>
							{count > 1 ? tr('Page {index}', { index: i + 1 }) : tr('Picture')} (PNG)
						</Button>
					{/each}
				{/if}
				{#if last && !saving && canShare([last])}
					<Button variant="ghost" icon="share-2" onclick={() => share([last!])}>
						{tr('Share')}
					</Button>
				{/if}
			</div>
			<p class="hint" role="status">{tr(status)}</p>
			{#if failed}<p role="alert">{tr(failed)}</p>{/if}
			{#if last && next && last.type === 'application/pdf'}
				<div class="tile row between">
					<span class="hint">{tr(next.why)}</span>
					<Button size="sm" iconRight="arrow-right" onclick={check}>
						{tr('Resume readability checker')}
					</Button>
				</div>
			{/if}

			{#if tooLong}
				<p role="alert">
					{tr('Too long')} · {tr('{count} of {limit} characters', {
						count: length.toLocaleString(language.current),
						limit: most.toLocaleString(language.current)
					})}
				</p>
			{:else}
				<PreviewProblem bind:problem={sheets.problem} onretry={() => tries++} />
				{#if laid?.problem}<p role="alert">{tr(laid.problem)}</p>{/if}
				{#if laid?.symbols.length}
					<p class="hint" role="status">
						{tr('Left out, because the fonts don’t have them: {symbols}', {
							symbols: laid.symbols.join(' ')
						})}
					</p>
				{/if}
			{/if}

			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="sheets" role="region" aria-label={tr('Pages')} tabindex="0">
				{#if laid}
					{#if laid.blank}
						<p class="hint">{tr('Fill in the form or try the sample to see your pages here.')}</p>
					{/if}
					<Pages {laid} photo={sheets.photo} />
				{:else if !sheets.problem}
					{@const { width, height } = documentPapers[work.now.paper]}
					<p class="hint" aria-busy={started}>
						{started
							? tr('Preparing the preview…')
							: tr('Fill in the form or try the sample to see your pages here.')}
					</p>
					<svg
						class="page"
						viewBox="0 0 {width} {height}"
						role="img"
						aria-label={tr('Page {index}', { index: 1 })}
					>
						{@render border?.(width, height)}
					</svg>
				{/if}
			</div>
		</section>
	</div>
</Workspace>

<style>
	.desk,
	.form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--s-4);
	}
	/* Words, not code. The boxes grow with what's in them where the browser can do that. */
	.form :global(textarea.input) {
		font-family: inherit;
		field-sizing: content;
		min-block-size: calc(1lh * var(--rows, 3) + 22px);
		max-block-size: 60vh;
	}
	.form {
		gap: var(--s-3);
	}
	.preview {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-inline-size: 0;
		padding: clamp(14px, 2.5vw, 24px);
	}
	.hint:empty {
		display: none;
	}
	.undo {
		justify-content: space-between;
		padding: var(--s-2) var(--s-3);
		border: 1px dashed var(--line-strong);
		border-radius: var(--r-input);
		font-size: var(--fs-14);
	}
	.sheets {
		display: grid;
		align-content: start;
		gap: var(--s-3);
		min-inline-size: 0;
	}
	/* Paper is white in either theme, as in Pages.svelte. */
	.page {
		display: block;
		inline-size: 100%;
		background: #ffffff;
		outline: 1px solid var(--line);
		box-shadow: var(--shadow-1);
	}
	@media (width < 900px) {
		/* One side at a time, with the switch always in reach. */
		.desk {
			scroll-margin-block-start: -78px;
		}
		.switch {
			position: sticky;
			z-index: 5;
			inset-block-start: var(--header-h);
			margin-inline: calc(-1 * var(--s-4));
			padding: var(--s-2) var(--s-4);
			background: var(--bg);
			border-block-end: 1px solid var(--line);
		}
		.switch :global(.seg) {
			display: grid;
			grid-template-columns: 1fr 1fr;
		}
		.switch :global(button) {
			justify-content: center;
		}
		/* What gets the focus stays clear of the switch too. Safari only looks at the whole page's own setting. */
		:global(html:has(.desk[data-view])) {
			scroll-padding-top: calc(var(--header-h) + 78px);
		}
		.desk[data-view='edit'] > .look,
		.desk[data-view='edit'] > .preview,
		.desk[data-view='preview'] > .form {
			display: none;
		}
	}
	@media (width >= 900px) {
		.desk {
			grid-template: 'look preview' auto 'form preview' 1fr / minmax(0, 5fr) minmax(0, 6fr);
			align-items: start;
		}
		.switch {
			display: none;
		}
		.look {
			grid-area: look;
		}
		.form {
			grid-area: form;
		}
		.desk > .preview {
			grid-area: preview;
			position: sticky;
			inset-block-start: calc(var(--header-h) + var(--s-3));
			max-block-size: calc(100dvh - var(--header-h) - 2 * var(--s-3));
		}
		/* The pages scroll beside the form. */
		.sheets {
			flex: 1 1 auto;
			min-block-size: 0;
			overflow-y: auto;
			/* Room for the pages' outline and shadow, and for the outline of the focus. */
			margin: -6px;
			padding: 6px;
		}
	}
</style>
