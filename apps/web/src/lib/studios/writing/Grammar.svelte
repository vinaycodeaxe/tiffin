<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		formatBytes,
		messageDescription,
		phrase,
		ToolError,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';
	import {
		applyFix,
		dialectFor,
		excerpt,
		follow,
		GRAMMAR_DIALECTS,
		GRAMMAR_LIMIT,
		GRAMMAR_SAMPLE,
		ignoreKey,
		ISSUE_GROUPS,
		looksEnglish,
		marks,
		MAX_ISSUES,
		messageParts,
		moveIssues,
		passages,
		replaceAt,
		toIssues,
		type Change,
		type Finding,
		type GrammarDialect,
		type Issue
	} from '@tiffin/tools/lib/grammar';
	import { readUtf8 } from '@tiffin/tools/security/private-text';
	import { fileError } from '#lib/files.js';
	import { keepFocus } from '#lib/focus.js';
	import { GuardedWorker, type Outcome } from '#lib/guarded-worker.js';
	import { loadFailure } from '#lib/offline.js';
	import {
		cachedBytes,
		downloadPack,
		enginePacks,
		fileUrl,
		packBytes,
		packTransfer,
		type Pack
	} from '#lib/packs.js';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import PrivateFile from '../PrivateFile.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import type { GrammarRequest, GrammarResponse } from './grammar.worker';
	import { takeBack } from './take-back';

	interface Props {
		takeFiles: () => TFile[];
		accept: string[];
		settle: (reading: Promise<unknown>) => void;
	}
	let { takeFiles, accept, settle }: Props = $props();
	let text = $state('');
	let dialect = $state<GrammarDialect>(dialectFor(navigator.languages));
	let issues = $state.raw<Issue[]>([]);
	let active = $state<number | null>(null);
	let checked = $state(false);
	/** Share of the text checked so far, while a check runs. */
	let progress = $state<number | null>(null);
	let skipped = $state(false);
	let english = $state(true);
	/** The last text put in was more than fits, so it was taken back. */
	let tooLong = $state(false);
	const most = $derived(
		phrase('Use up to {count} characters at a time.', {
			count: GRAMMAR_LIMIT.toLocaleString(language.current)
		})
	);
	let error = $state<UiMessage>('');
	/** Fixes made here and where they are now, so each can be taken back without losing what was typed since. */
	let changes = $state.raw<Change[]>([]);
	const ignored = new SvelteSet<string>();

	// ── Engine ──
	let pack = $state.raw<Pack | null>(null);
	let engine = $state<'looking' | 'missing' | 'downloading' | 'ready'>('looking');
	let fetched = $state(0);
	let download: AbortController | undefined;
	const runner = new GuardedWorker<GrammarRequest, GrammarResponse>(
		() =>
			new Worker(new URL('./grammar.worker.ts', import.meta.url), {
				type: 'module',
				name: 'grammar'
			}),
		// The first request also starts the engine, which takes a while on an older phone.
		{ limit: 90_000 }
	);
	const ask = (text: string) =>
		runner.run((id) => ({
			id,
			engine: new URL(fileUrl(pack!.files[0]!.path), location.href).href,
			text,
			dialect
		}));
	/** What it found, or null when that text couldn't be checked. */
	const findingsIn = (outcome: Outcome<GrammarResponse>) =>
		outcome.status === 'done' && outcome.response.ok ? outcome.response.findings : null;
	/** Whether the checker itself didn't start, so no text can be checked. */
	const broken = (outcome: Outcome<GrammarResponse>) =>
		outcome.status === 'failed' ||
		(outcome.status === 'done' && !outcome.response.ok && !outcome.response.started);
	let run = 0;
	let again = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => settle(findEngine()));
	onDestroy(() => {
		run++;
		clearTimeout(timer);
		download?.abort();
		runner.dispose();
	});

	async function findEngine() {
		try {
			pack = (await enginePacks()).find((p) => p.id === 'engine-grammar') ?? null;
			engine = pack && (await cachedBytes(pack)) >= packBytes(pack) ? 'ready' : 'missing';
		} catch {
			engine = 'missing';
		}
	}
	async function getEngine() {
		error = '';
		if (!pack) await findEngine();
		if (!pack) {
			error = uiLabel('Could not find the checker. Go online and try again.');
			return;
		}
		if (engine === 'ready') return;
		engine = 'downloading';
		void keepFocus(() => offer?.querySelector('button'), { preventScroll: true });
		fetched = 0;
		download = new AbortController();
		try {
			await downloadPack(pack, (f) => (fetched = f), download.signal);
			// The rest of its code loads with the first check. Do one now, so the next works offline.
			if (!findingsIn(await ask('Ready.'))) throw loadFailure();
			engine = 'ready';
		} catch (e) {
			runner.dispose();
			engine = 'missing';
			if (!download.signal.aborted)
				error = navigator.onLine
					? messageDescription(e)
					: uiLabel('You’re offline. Connect once to download the checker.');
		}
		void keepFocus(() => offer?.querySelector('button') ?? list, { preventScroll: true });
	}
	async function start() {
		await getEngine();
		if (engine === 'ready' && text.trim()) await check();
	}

	// ── Checking ──
	/** Results of passages that haven't changed since the last check. */
	let known: Record<string, Finding[]> = {};

	async function check() {
		clearTimeout(timer);
		if (progress !== null) {
			again = true;
			return;
		}
		const id = ++run;
		const source = text;
		const parts = passages(source);
		const found: Finding[] = [];
		const next: Record<string, Finding[]> = {};
		error = '';
		skipped = false;
		progress = 0;
		for (const [i, part] of parts.entries()) {
			const key = `${dialect} ${part.text}`;
			let findings: Finding[] | null = known[key] ?? null;
			if (!findings) {
				const outcome = await ask(part.text);
				if (id !== run) return;
				findings = findingsIn(outcome);
				if (!findings) {
					// Carry on with the rest in a fresh worker, unless that can't start either.
					runner.dispose();
					skipped = true;
					if (broken(outcome)) {
						error = loadFailure().description;
						skipped = i > 0;
						break;
					}
				}
			}
			if (findings) next[key] = findings;
			for (const f of findings ?? [])
				found.push({ ...f, start: f.start + part.start, end: f.end + part.start });
			progress = (i + 1) / parts.length;
		}
		known = next;
		english = looksEnglish(source, found);
		const fresh = toIssues(source, found).filter((i) => !ignored.has(ignoreKey(source, i)));
		// Typing may have gone on in the meantime.
		issues = moveIssues(fresh, source, text);
		checked = Object.keys(next).length > 0;
		progress = null;
		if (again || text !== source) {
			again = false;
			later();
		}
	}
	function later() {
		clearTimeout(timer);
		if (checked && engine === 'ready') timer = setTimeout(() => void check(), 800);
	}

	function write(box: HTMLTextAreaElement) {
		// Fixes can take the text over the limit. Making it shorter is always fine.
		tooLong = box.value.length > Math.max(GRAMMAR_LIMIT, text.length);
		if (tooLong) takeBack(box, text);
		else setText(box.value);
	}
	function setText(value: string) {
		issues = moveIssues(issues, text, value);
		changes = moveIssues(changes, text, value);
		text = value;
		if (!value.trim()) stop();
		else later();
	}
	/** Forget results. A running check is dropped, and its answer ignored. */
	function stop() {
		run++;
		clearTimeout(timer);
		progress = null;
		again = checked = skipped = tooLong = false;
		english = true;
		known = {};
		issues = [];
		error = '';
	}
	function load(value: string) {
		stop();
		changes = [];
		ignored.clear();
		text = value;
		if (engine === 'ready' && value.trim()) void check();
	}

	async function open({ blob }: TFile) {
		load('');
		try {
			const content = await readUtf8(blob, GRAMMAR_LIMIT * 4);
			if (content.length > GRAMMAR_LIMIT) throw new ToolError(most);
			load(content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
		} catch (e) {
			error = fileError(e);
		}
	}

	// ── Suggestions ──
	let editor = $state<HTMLTextAreaElement>();
	let offer = $state<HTMLDivElement>();
	let sheet = $state<HTMLDivElement>();
	let list = $state<HTMLElement>();
	const counts = $derived(
		(Object.keys(ISSUE_GROUPS) as (keyof typeof ISSUE_GROUPS)[])
			.map((group) => ({ group, count: issues.filter((i) => i.group === group).length }))
			.filter((c) => c.count)
	);

	async function focusNext(index: number) {
		await tick();
		const items = list?.querySelectorAll<HTMLElement>('li');
		const item = items?.[Math.min(index, items.length - 1)];
		(item?.querySelector<HTMLElement>('button') ?? list)?.focus();
	}
	function replace(next: { text: string; change: Change }) {
		issues = follow(issues, next.change);
		changes = follow(changes, next.change);
		text = next.text;
		later();
	}
	function apply(issue: Issue, fix: string) {
		const index = issues.indexOf(issue);
		const next = applyFix(text, issue, fix);
		replace(next);
		changes = [...changes.slice(-49), next.change];
		void focusNext(index);
	}
	function ignore(issue: Issue) {
		const index = issues.indexOf(issue);
		const key = ignoreKey(text, issue);
		ignored.add(key);
		issues = issues.filter((i) => ignoreKey(text, i) !== key);
		void focusNext(index);
	}
	function undo() {
		const last = changes.at(-1);
		if (!last) return;
		changes = changes.slice(0, -1);
		replace(replaceAt(text, last, last.before));
	}
	async function show(issue: Issue) {
		active = issue.id;
		editor?.focus({ preventScroll: true });
		editor?.setSelectionRange(issue.start, issue.end);
		await tick();
		sheet?.querySelector('.active')?.scrollIntoView({ block: 'center' });
	}
	/** Point out the suggestion for the word under the cursor. */
	function locate() {
		const at = editor?.selectionStart ?? -1;
		active = issues.find((i) => i.start <= at && at <= i.end)?.id ?? null;
	}
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Check writing')}>
		<div class="row between">
			<p class="hint">
				{tr(
					'English only. It misses some mistakes and can suggest wrong changes, so it can’t replace a careful read.'
				)}
			</p>
			<label class="dialect">
				<span class="visually-hidden">{tr('Kind of English')}</span>
				<select
					class="input"
					bind:value={dialect}
					onchange={() => {
						issues = [];
						if (checked || progress !== null) void check();
					}}
				>
					{#each GRAMMAR_DIALECTS as d (d.id)}<option value={d.id}>{tr(d.label)}</option>{/each}
				</select>
			</label>
		</div>

		{#if engine !== 'ready'}
			<div class="tile engine" bind:this={offer}>
				<p>
					{#if pack}
						{tr(
							'The checker downloads once. After that it works offline, and you can remove it in Settings.'
						)}
						<span class="size mono">
							{tr('{transfer} download · {size} on this device', {
								transfer: formatBytes(packTransfer(pack)),
								size: formatBytes(packBytes(pack))
							})}
						</span>
					{:else if engine === 'missing'}
						{tr('You’re offline. Connect once to download the checker.')}
					{/if}
				</p>
				{#if engine === 'downloading'}
					<progress max="1" value={fetched} aria-label={tr('Downloading the checker')}></progress>
					<div class="row">
						<span class="mono" role="status">{Math.floor(fetched * 100)}%</span>
						<Button
							size="sm"
							variant="ghost"
							onclick={() => {
								download?.abort();
								runner.dispose();
							}}
						>
							{tr('Cancel')}
						</Button>
					</div>
				{:else}
					<div class="row">
						<Button
							variant="primary"
							icon="download"
							disabled={engine === 'looking'}
							onclick={start}
						>
							{text.trim() ? tr('Download and check') : tr('Download the checker')}
						</Button>
					</div>
				{/if}
			</div>
		{/if}

		<div class="split">
			<div class="fields">
				<div class="row between">
					<label for="grammar-text">{tr('Your text')}</label>
					<div class="row">
						<Button size="sm" icon="play" onclick={() => load(GRAMMAR_SAMPLE)}>
							{tr('Try a sample')}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							icon="trash"
							disabled={!text}
							onclick={() => {
								load('');
								editor?.focus();
							}}
						>
							{tr('Clear')}
						</Button>
					</div>
				</div>
				<div class="sheet" dir="ltr" bind:this={sheet}>
					<!-- The same text behind the box, so words can be underlined where they are. -->
					<div class="marks" aria-hidden="true">
						{#each marks(text, issues) as part, i (i)}{#if part.issue}<span
									class={part.issue.group}
									class:active={part.issue.id === active}
								>
									{part.text}
								</span>{:else}{part.text}{/if}{/each}&#8203;
					</div>
					<textarea
						id="grammar-text"
						class="input"
						lang={GRAMMAR_DIALECTS.find((d) => d.id === dialect)!.tag}
						spellcheck="false"
						autocomplete="off"
						placeholder={tr('Type or paste English text')}
						bind:this={editor}
						value={text}
						oninput={(e) => write(e.currentTarget)}
						onclick={locate}
						onkeyup={locate}></textarea>
				</div>
				{#if tooLong}
					<p role="alert">{tr('Text unchanged. {reason}', { reason: most })}</p>
				{/if}
				<div class="row">
					{#if engine === 'ready'}
						<Button
							variant="primary"
							icon="spell-check"
							disabled={!text.trim() || progress !== null}
							onclick={check}
						>
							{checked ? tr('Check again') : tr('Check text')}
						</Button>
					{/if}
					<CopyButton {text} size="md" />
					<Button variant="ghost" icon="undo-2" disabled={!changes.length} onclick={undo}>
						{tr('Undo last fix')}
					</Button>
					<span class="hint">
						{tr('{count} of {limit} characters', {
							count: text.length.toLocaleString(language.current),
							limit: GRAMMAR_LIMIT.toLocaleString(language.current)
						})}
					</span>
				</div>
			</div>

			<section class="fields" aria-label={tr('Suggestions')} tabindex="-1" bind:this={list}>
				<p role="status" class="state">
					{#if progress !== null}
						{tr('Checking… {percent}%', { percent: Math.floor(progress * 100) })}
					{:else if !checked}
						{tr('Suggestions will appear here.')}
					{:else if issues.length}
						<strong>
							{tr('Suggestions: {count}', { count: issues.length })}
						</strong>
					{:else if english && !skipped}
						{tr('Nothing found. The checker misses some mistakes, so read it through once.')}
					{/if}
				</p>
				{#if checked && !english}
					<p role="alert">
						{tr('This doesn’t look like English. Most suggestions will be wrong.')}
					</p>
				{/if}
				{#if skipped}
					<p role="alert">{tr('Part of this text couldn’t be checked. Try a shorter piece.')}</p>
				{/if}
				{#if error}<p role="alert">{tr(error)}</p>{/if}
				{#if counts.length}
					<div class="row">
						{#each counts as { group, count } (group)}
							<Chip><span class="dot {group}"></span>{tr(ISSUE_GROUPS[group])} {count}</Chip>
						{/each}
					</div>
				{/if}
				<ul>
					{#each issues as issue (issue.id)}
						{@const part = excerpt(text, issue)}
						<li class="tile" class:active={issue.id === active}>
							<button type="button" class="where" onclick={() => show(issue)}>
								<span lang="en" dir="ltr">
									{part.before}<mark class={issue.group}>{part.marked}</mark>{part.after}
								</span>
								<span class="visually-hidden">{tr('Show in the text')}</span>
							</button>
							<p lang="en" dir="ltr">
								{#each messageParts(issue.message) as m, i (i)}{#if m.quoted}<strong>
											{m.text}
										</strong>{:else}{m.text}{/if}{/each}
							</p>
							<div class="row">
								{#each issue.fixes as fix (fix)}
									<Button size="sm" onclick={() => apply(issue, fix)}>
										{#if fix.trim()}<span lang="en">{fix}</span>
										{:else}{tr('Remove “{text}”', { text: part.marked.trim() })}{/if}
									</Button>
								{/each}
								<Button
									size="sm"
									variant="ghost"
									aria-label={tr('Ignore “{text}”', { text: part.marked })}
									onclick={() => ignore(issue)}
								>
									{tr('Ignore')}
								</Button>
							</div>
						</li>
					{/each}
				</ul>
				{#if issues.length >= MAX_ISSUES}
					<p class="hint">
						{tr('Showing the first {limit}. Fix some to see more.', { limit: MAX_ISSUES })}
					</p>
				{/if}
			</section>
		</div>
	</section>
	<PrivateFile
		{takeFiles}
		{accept}
		title={tr('Or open a text file')}
		hint={tr('Plain text, up to {limit} characters.', {
			limit: GRAMMAR_LIMIT.toLocaleString(language.current)
		})}
		onfile={open}
		onreject={(message: string) => {
			load('');
			error = message;
		}}
	/>
</Workspace>

<style>
	.dialect {
		min-width: 11rem;
	}
	.engine {
		display: grid;
		gap: var(--s-3);
	}
	.size {
		display: block;
		margin-top: var(--s-1);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	progress {
		width: 100%;
	}
	.sheet {
		display: grid;
		max-height: 62vh;
		overflow: auto;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		background: var(--surface);
	}
	.sheet:focus-within {
		outline: 2px solid var(--focus);
		outline-offset: 1px;
	}
	/* Both layers must break lines in the same places. */
	.marks,
	.sheet textarea.input {
		grid-area: 1 / 1;
		box-sizing: border-box;
		width: 100%;
		min-height: 260px;
		margin: 0;
		padding: 12px;
		border: 0;
		font: 400 var(--fs-16) / 1.75 var(--font-ui);
		letter-spacing: normal;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: normal;
		tab-size: 4;
	}
	.marks {
		color: transparent;
	}
	.sheet textarea.input {
		height: 100%;
		overflow: hidden;
		outline: 0;
		background: none;
		resize: none;
	}
	@supports (-webkit-touch-callout: none) {
		/* iOS insets the text of a text box by 3 px, whatever its padding. */
		.marks {
			padding-inline: 15px;
		}
	}
	.marks span,
	mark {
		text-decoration-line: underline;
		text-decoration-style: wavy;
		text-decoration-thickness: 1.5px;
		text-decoration-skip-ink: none;
		text-underline-offset: 4px;
	}
	mark {
		background: none;
		color: inherit;
		font-weight: 650;
	}
	.spelling {
		text-decoration-color: var(--danger);
	}
	.grammar {
		text-decoration-color: var(--warning);
	}
	.punctuation {
		text-decoration-color: var(--local);
	}
	.style {
		text-decoration-color: var(--success);
	}
	.marks .active {
		border-radius: 3px;
		background: var(--primary-soft);
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
	}
	.dot.spelling {
		background: var(--danger);
	}
	.dot.grammar {
		background: var(--warning);
	}
	.dot.punctuation {
		background: var(--local);
	}
	.dot.style {
		background: var(--success);
	}
	ul {
		display: grid;
		gap: var(--s-2);
		max-height: 62vh;
		margin: 0;
		padding: 2px;
		overflow-y: auto;
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--s-2);
		border: 1px solid transparent;
	}
	li.active {
		border-color: var(--accent);
	}
	li p {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.where {
		padding: 2px 0;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
</style>
