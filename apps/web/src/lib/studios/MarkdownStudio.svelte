<script lang="ts">
	import { messageDetail, phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, tick } from 'svelte';

	import { blocksToDocx, DOCX_MIME } from '@tiffin/tools/lib/docx';
	import {
		countWords,
		htmlToMarkdown,
		markdownToBlocks,
		renderMarkdown
	} from '@tiffin/tools/lib/markdown';
	import { download } from '#lib/files.js';
	import { loadError } from '#lib/offline.js';
	import { safeFragment, safeHtml, trustedHtml } from '#lib/safe-html.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	const SAMPLE = `# Markdown, made simple

Write on the left and see the result on the right. **Bold**, *italic*, \`code\` and [links](https://commonmark.org/help/) all work.

## Lists

- Plain bullets
- [x] Task lists
1. And numbered steps

## Tables

| Tool | Runs on |
| --- | --- |
| Tiffin | Your device |

> Paste from a web page or Google Docs and it turns into Markdown.
`;

	let text = $state(SAMPLE);
	let name = $state('document.md');
	let view = $state<'write' | 'preview'>('write');
	let convertPaste = $state(true);
	// A TrustedHTML where the browser enforces Trusted Types, so it must not be proxied.
	let preview = $state.raw('');
	let previewError = $state<UiMessage | null>(null);
	let error = $state<UiMessage | null>(null);
	let busy = $state(false);
	let editor: HTMLTextAreaElement | undefined = $state();
	let article: HTMLElement | undefined = $state();
	let headings = $state.raw<HTMLElement[]>([]);
	let links = $state.raw<HTMLAnchorElement[]>([]);
	let showGuide = $state(false);
	let printRoot: HTMLElement | null = null;

	const words = $derived(countWords(text));
	const title = $derived(/^#\s+(.+)$/m.exec(text)?.[1]?.trim() || base());

	// The latest edit wins when renders overlap.
	let renderId = 0;
	function render() {
		const id = ++renderId;
		// The page has its own h1, so the document's headings show a level down (looking the same).
		renderMarkdown(text, { headingOffset: 1 })
			.then(trustedHtml)
			.then(
				(html) => {
					if (id !== renderId) return;
					preview = html;
					previewError = null;
				},
				(e: unknown) => {
					if (id === renderId) previewError = loadError(e);
				}
			);
	}
	$effect(render);

	// Index the sanitised preview itself. This handles references and duplicate headings without
	// generating URL fragments or turning the list of destinations into another set of live links.
	$effect(() => {
		const root = showGuide && preview && article;
		headings = root ? [...root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')] : [];
		links = root ? [...root.querySelectorAll<HTMLAnchorElement>('a[href]')] : [];
	});

	function level(heading: HTMLElement) {
		return Number(/\bmd-h([1-6])\b/.exec(heading.className)?.[1] ?? heading.tagName[1]);
	}

	async function jump(heading: HTMLElement) {
		view = 'preview';
		await tick();
		if (!article?.contains(heading)) return;
		for (let node = heading.parentElement; node && node !== article; node = node.parentElement) {
			if (node instanceof HTMLDetailsElement) node.open = true;
		}
		heading.tabIndex = -1;
		heading.focus({ preventScroll: true });
		heading.scrollIntoView({ block: 'center', behavior: 'instant' });
	}

	onMount(() => {
		const f = files.find(
			(x) => /\.(md|markdown|txt|html?)$/i.test(x.name) || /^text\//.test(x.type)
		);
		if (f) void open(f.blob, f.name);
	});

	onDestroy(() => printRoot?.remove());

	function base(): string {
		return name.replace(/\.[^.]+$/, '') || 'document';
	}

	/** Google Docs wraps a copied selection in one bold element that isn't meant as bold. */
	function unwrapGoogleDocs(html: string): string {
		const open = /<b\b[^>]*id="docs-internal-guid[^"]*"[^>]*>/i;
		if (!open.test(html)) return html;
		const close = html.lastIndexOf('</b>');
		return (close > 0 ? `${html.slice(0, close)}</span>${html.slice(close + 4)}` : html).replace(
			open,
			'<span>'
		);
	}

	const toMarkdown = async (html: string) =>
		htmlToMarkdown(await safeFragment(unwrapGoogleDocs(html)));

	async function open(blob: Blob, fileName: string) {
		error = null;
		try {
			const raw = await blob.text();
			text = /\.html?$/i.test(fileName) || blob.type === 'text/html' ? await toMarkdown(raw) : raw;
			name = `${fileName.replace(/\.[^.]+$/, '')}.md`;
		} catch (e) {
			error = phrase('Couldn’t open “{fileName}”: {value}', {
				fileName,
				value: phrase(messageDetail(e))
			});
		}
	}

	async function paste(e: ClipboardEvent) {
		const html = e.clipboardData?.getData('text/html');
		// Only real documents: code editors also copy HTML, as coloured lines with no structure.
		if (
			!convertPaste ||
			!editor ||
			!html ||
			!/<(h[1-6]|p|ul|ol|table|a|b|strong|em|i|blockquote|pre)\b/i.test(html)
		)
			return;
		e.preventDefault();
		const el = editor;
		const [start, end] = [el.selectionStart, el.selectionEnd];
		try {
			el.setRangeText((await toMarkdown(html)).trim(), start, end, 'end');
			text = el.value;
		} catch {
			el.setRangeText(e.clipboardData?.getData('text/plain') ?? '', start, end, 'end');
			text = el.value;
		}
	}

	function drop(e: DragEvent) {
		const f = e.dataTransfer?.files[0];
		if (!f) return;
		e.preventDefault();
		void open(f, f.name);
	}

	const escape = (s: string) =>
		s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

	function saveMarkdown() {
		download({
			name: `${base()}.md`,
			type: 'text/markdown',
			blob: new Blob([text], { type: 'text/markdown' })
		});
	}

	async function saveHtml() {
		error = null;
		let body: string;
		try {
			// Exported pages keep pictures from other sites; only Tiffin's own preview leaves them out.
			body = await safeHtml(await renderMarkdown(text));
		} catch (e) {
			error = loadError(e);
			return;
		}
		const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
body { font: 17px/1.6 system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif; color: #1f2328; margin: 0; }
main { max-width: 46rem; margin: 0 auto; padding: 2rem 1.25rem; }
h1, h2, h3 { line-height: 1.25; }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }
code { background: #f2f2f2; padding: 0.1em 0.3em; border-radius: 4px; }
pre { background: #f6f8fa; padding: 1em; overflow: auto; border-radius: 6px; }
pre code { background: none; padding: 0; }
blockquote { margin: 1em 0; padding: 0 1em; border-left: 4px solid #d0d7de; color: #59636e; }
table { border-collapse: collapse; } th, td { border: 1px solid #d0d7de; padding: 0.35em 0.7em; }
img { max-width: 100%; }
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
		download({
			name: `${base()}.html`,
			type: 'text/html',
			blob: new Blob([page], { type: 'text/html' })
		});
	}

	async function saveWord() {
		busy = true;
		error = null;
		try {
			const blob = await blocksToDocx(await markdownToBlocks(text), { title });
			download({ name: `${base()}.docx`, type: DOCX_MIME, blob });
		} catch (e) {
			error = phrase('Couldn’t make the Word file: {value}', { value: phrase(messageDetail(e)) });
		} finally {
			busy = false;
		}
	}

	/** Print only the document — browsers offer “Save as PDF” in the print dialog. */
	function printPdf() {
		if (!article) return;
		printRoot?.remove();
		printRoot = document.createElement('div');
		printRoot.id = 'md-print';
		printRoot.className = 'md-doc';
		for (const node of article.childNodes) printRoot.append(node.cloneNode(true));
		document.body.append(printRoot);
		addEventListener(
			'afterprint',
			() => {
				printRoot?.remove();
				printRoot = null;
			},
			{ once: true }
		);
		window.print();
	}
</script>

<div class="md-studio">
	<div class="toolbar card">
		<div class="actions">
			<label class="file-btn">
				<Icon name="folder-open" size={16} />
				<span>{tr('Open')}</span>
				<input
					class="visually-hidden"
					type="file"
					accept=".md,.markdown,.txt,.html,.htm,text/markdown,text/plain,text/html"
					onchange={(e) => {
						const f = e.currentTarget.files?.[0];
						if (f) void open(f, f.name);
					}}
				/>
			</label>
			<Button size="sm" variant="ghost" icon="trash" onclick={() => (text = '')}>
				{tr('Clear')}
			</Button>
			<label class="check">
				<input type="checkbox" bind:checked={convertPaste} />
				{tr('Paste web pages as Markdown')}
			</label>
		</div>
		<div class="actions" role="group" aria-label={tr('Save')}>
			<Button size="sm" icon="download" onclick={saveMarkdown}>Markdown</Button>
			<Button size="sm" icon="download" onclick={saveHtml}>HTML</Button>
			<Button size="sm" icon="download" onclick={saveWord} {busy}>{tr('Word document')}</Button>
			<Button size="sm" icon="printer" onclick={printPdf}>{tr('Print or PDF')}</Button>
		</div>
	</div>

	<details class="card guide" bind:open={showGuide}>
		<summary>{tr('Outline & links')}</summary>
		{#if showGuide}
			<div class="guide-grid">
				<nav aria-label={tr('Document outline')}>
					<h2>{tr('Jump to a heading')}</h2>
					{#if headings.length}
						<ol>
							{#each headings as heading (heading)}
								{@const depth = level(heading)}
								<li style:padding-inline-start="{(depth - 1) * 0.6}rem">
									<button type="button" onclick={() => jump(heading)}>
										<span class="mono muted">H{depth}</span>
										<bdi>
											{heading.textContent.trim() ||
												heading.querySelector('img')?.alt ||
												tr('Untitled')}
										</bdi>
									</button>
								</li>
							{/each}
						</ol>
					{:else}
						<p class="muted">{tr('No headings in the preview.')}</p>
					{/if}
				</nav>
				<section aria-label={tr('Document links')}>
					<h2>{tr('Link destinations')}</h2>
					{#if links.length}
						<p class="muted">{tr('Shown as text only. No destinations are fetched.')}</p>
						<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling for long link lists) -->
						<ol tabindex="0" aria-label={tr('Links in document order')}>
							{#each links as link (link)}
								<li>
									<bdi>
										{link.textContent.trim() ||
											link.querySelector('img')?.alt ||
											tr('Unlabelled link')}
									</bdi>
									<code dir="ltr">{link.getAttribute('href') || tr('(empty destination)')}</code>
								</li>
							{/each}
						</ol>
					{:else}
						<p class="muted">{tr('No links in the preview.')}</p>
					{/if}
				</section>
			</div>
		{/if}
	</details>

	<div class="switch">
		<Segmented
			label={tr('Show')}
			bind:value={view}
			options={[
				{ value: 'write', label: 'Write' },
				{ value: 'preview', label: 'Preview' }
			]}
		/>
	</div>

	<div class="panes">
		<div class="card pane" class:hidden-small={view !== 'write'}>
			<label class="label" for="md-in">
				Markdown <span class="mono muted">· <bdi>{name}</bdi></span>
			</label>
			<textarea
				dir="ltr"
				id="md-in"
				class="mono"
				bind:this={editor}
				bind:value={text}
				onpaste={paste}
				ondrop={drop}
				spellcheck="true"
				autocomplete="off"></textarea>
			<p class="status muted" aria-live="polite">
				{tr(
					words === 1
						? '{words} word · stays on this device'
						: '{words} words · stays on this device',
					{ words: words.toLocaleString(language.intl) }
				)}
			</p>
		</div>
		<section class="card pane" class:hidden-small={view !== 'preview'} aria-label={tr('Preview')}>
			<LoadFailed bind:error={previewError} onretry={render} />
			<article class="md-doc" bind:this={article}>
				<!-- Sanitised by DOMPurify (safe-html.ts); pictures from other sites are not loaded. -->
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html preview}
			</article>
		</section>
	</div>
	{#if error}<p class="err" role="alert">
			<Icon name="triangle-exclamation-point" size={16} />
			{tr(error)}
		</p>{/if}
</div>

<style>
	.md-studio {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	.guide {
		padding: var(--s-3) var(--s-4);
	}
	.guide summary {
		cursor: pointer;
		font-weight: 600;
		line-height: 2.5;
	}
	.guide-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		margin-top: var(--s-3);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.guide h2 {
		font-size: var(--fs-16);
		margin-bottom: var(--s-2);
	}
	.guide ol {
		margin: 0;
		max-height: 18rem;
		padding: var(--s-2);
		overflow: auto;
		list-style: none;
	}
	.guide button {
		width: 100%;
		padding: var(--s-2);
		min-height: 44px;
		background: var(--surface);
		border: 0;
		text-align: start;
		cursor: pointer;
		border-radius: var(--r-input);
	}
	.guide button:hover {
		background: var(--tile-hover);
	}
	.guide code {
		display: block;
		margin-bottom: var(--s-3);
	}
	article :global(:is(h1, h2, h3, h4, h5, h6):focus) {
		outline: 2px solid var(--focus);
		outline-offset: 3px;
	}
	.toolbar {
		padding: var(--s-3) var(--s-4);
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-4);
		align-items: center;
		justify-content: space-between;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.panes {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	.switch {
		display: flex;
	}
	@media (min-width: 980px) {
		.panes,
		.guide-grid {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
		.switch {
			display: none;
		}
	}
	@media (max-width: 979.98px) {
		.hidden-small {
			display: none !important;
		}
	}
	.pane {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	textarea {
		flex: 1;
		min-height: 420px;
		resize: vertical;
		font-size: var(--fs-14);
		line-height: 1.55;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.status {
		font-size: var(--fs-14);
		margin: 0;
	}
	.file-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 36px;
		padding: 0 12px;
		border-radius: var(--r-btn);
		border: 1px solid var(--line);
		background: var(--tile);
		font-size: var(--fs-14);
		font-weight: 550;
		cursor: pointer;
	}
	.file-btn:focus-within {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.err {
		color: var(--danger);
	}
	article {
		min-height: 420px;
		overflow-wrap: anywhere;
	}

	/* The document, in the preview and in print (where it is copied out of the page). */
	:global(.md-doc) {
		line-height: 1.6;
	}
	:global(.md-doc > :first-child) {
		margin-top: 0;
	}
	:global(.md-doc :is(h1, h2, h3, h4, h5, h6)) {
		line-height: 1.25;
		margin: 1.2em 0 0.5em;
	}
	:global(.md-doc .md-h1) {
		font-size: 2em;
	}
	:global(.md-doc .md-h2) {
		font-size: 1.5em;
	}
	:global(.md-doc .md-h3) {
		font-size: 1.25em;
	}
	:global(.md-doc .md-h4) {
		font-size: 1em;
	}
	:global(.md-doc :is(pre, code)) {
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 0.9em;
	}
	:global(.md-doc code) {
		background: var(--tile);
		padding: 0.1em 0.3em;
		border-radius: 4px;
	}
	:global(.md-doc pre) {
		background: var(--tile);
		padding: 0.9em 1em;
		overflow: auto;
		border-radius: 6px;
	}
	:global(.md-doc pre code) {
		background: none;
		padding: 0;
	}
	:global(.md-doc blockquote) {
		margin: 1em 0;
		padding: 0 1em;
		border-inline-start: 4px solid var(--line);
		color: var(--muted);
	}
	:global(.md-doc table) {
		border-collapse: collapse;
		display: block;
		overflow-x: auto;
	}
	:global(.md-doc :is(th, td)) {
		border: 1px solid var(--line);
		padding: 0.35em 0.7em;
	}
	:global(.md-doc img) {
		max-width: 100%;
	}
	:global(.md-doc img.remote-picture) {
		display: inline-block;
		min-width: 4em;
		min-height: 2em;
		border: 1px dashed var(--line);
		border-radius: 4px;
	}
	:global(#md-print) {
		display: none;
	}
	@media print {
		:global(body > :not(#md-print)) {
			display: none !important;
		}
		:global(#md-print) {
			display: block;
			color: #000;
		}
	}
</style>
