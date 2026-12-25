<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import {
		phrase,
		accepts,
		extOf,
		formatBytes,
		ToolError,
		uiLabel,
		type TFile,
		type UiMessage
	} from '@tiffin/core';

	import {
		DEFAULT_OPTIONS,
		LANGS,
		SQL_DIALECTS,
		type FormatOptions,
		type Lang
	} from '@tiffin/tools/lib/format';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from './downloads';
	import StaticPreview from './dev/StaticPreview.svelte';
	import type { FormatRequest, FormatResponse } from './format.worker';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	const downloads = studioDownloads();
	const maxBytes = 5 * 1024 * 1024;

	const EXT: Record<string, Lang> = {
		js: 'javascript',
		mjs: 'javascript',
		cjs: 'javascript',
		jsx: 'javascript',
		ts: 'typescript',
		tsx: 'typescript',
		mts: 'typescript',
		json: 'json',
		css: 'css',
		scss: 'scss',
		less: 'less',
		html: 'html',
		htm: 'html',
		vue: 'vue',
		md: 'markdown',
		markdown: 'markdown',
		yaml: 'yaml',
		yml: 'yaml',
		graphql: 'graphql',
		gql: 'graphql',
		sql: 'sql',
		xml: 'xml',
		svg: 'xml'
	};

	/** Best guess from the text itself (used while the language is "Auto"). */
	function sniff(code: string): Lang {
		const t = code.trimStart();
		if (/^<\?xml|^<svg[\s>]/i.test(t)) return 'xml';
		if (/^<template[\s>]/i.test(t)) return 'vue';
		if (
			/^<(!doctype html|html|head|body|div|main|section|h1|h2|p|strong|code|span|a|ul|table|form|script|style)[\s>]/i.test(
				t
			)
		)
			return 'html';
		if (/^[[{]/.test(t)) {
			try {
				JSON.parse(code);
				return 'json';
			} catch {
				/* not JSON */
			}
		}
		if (/^(select|insert|update|delete|create|alter|with|drop|merge|grant)\b/i.test(t))
			return 'sql';
		if (
			/^(query|mutation|subscription|fragment|schema|type|input|enum)\s+[\w{]/.test(t) &&
			!/[;=]/.test(t)
		)
			return 'graphql';
		if (/^#{1,6}\s/m.test(t) && !/[{};]\s*$/m.test(t)) return 'markdown';
		if (/^(---\s*$|[\w-]+:(\s|$))/m.test(t) && !/[{};<]/.test(t)) return 'yaml';
		if (
			/^[@.#:\w-][^{;]*\{[^}]*:[^}]*\}/.test(t) &&
			!/\b(function|const|let|var|import|=>)\b/.test(t)
		)
			return 'css';
		if (/\b(interface|type)\s+\w+\s*[={]|:\s*(string|number|boolean)\b/.test(t))
			return 'typescript';
		return 'javascript';
	}

	let input = $state(
		'const greet=(name)=>{return `Hello, ${name}!`}\nconsole.log(greet("Tiffin"))\n'
	);
	let choice = $state<Lang | 'auto'>('auto');
	let mode = $state<'format' | 'minify'>('format');
	let options = $state<FormatOptions>({ ...DEFAULT_OPTIONS });
	let output = $state('');
	let checked = $state(false);
	let showPreview = $state(false);
	let error = $state<{ message: UiMessage; line?: number; column?: number } | null>(null);
	let busy = $state(false);
	let ms = $state(0);
	let fileName = $state('');
	let editor: HTMLTextAreaElement | undefined = $state();

	const detected = $derived(sniff(input));
	const lang = $derived<Lang>(choice === 'auto' ? detected : choice);
	const spec = $derived(LANGS.find((l) => l.id === lang)!);
	const canMinify = $derived(spec.minify);
	const isJsLike = $derived(['javascript', 'typescript', 'vue', 'html'].includes(lang));

	let worker: Worker | null = null;
	let seq = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function invalidate() {
		seq++;
		if (busy) {
			clearTimeout(timer);
			worker?.terminate();
			worker = null;
			busy = false;
		}
		downloads.reset();
		output = '';
		error = null;
		checked = false;
	}

	function clear() {
		invalidate();
		worker?.terminate();
		worker = null;
		input = '';
		fileName = '';
		choice = 'auto';
		showPreview = false;
	}

	function run(action: FormatRequest['action'] = mode) {
		invalidate();
		showPreview = false;
		if (!input.trim()) return;
		if (action === 'minify' && !canMinify) {
			error = {
				message: phrase("Minifying {label} isn't supported — use Format code instead.", {
					label: phrase(spec.label)
				})
			};
			return;
		}
		if (action === 'check-xml') choice = 'xml';
		busy = true;
		const id = seq;
		const req: FormatRequest = {
			id,
			action,
			lang,
			code: input,
			options: $state.snapshot(options)
		};
		const stop = (message: string) => {
			if (seq !== id) return;
			invalidate();
			error = { message };
		};
		const loadError = uiLabel(
			"Couldn't start the formatter. Open the tool online once, then try again."
		);
		try {
			worker ??= new Worker(new URL('./format.worker.ts', import.meta.url), {
				type: 'module',
				name: 'tiffin-format'
			});
		} catch {
			stop(loadError);
			return;
		}
		worker.onerror = () => stop(loadError);
		worker.onmessage = ({ data: res }: MessageEvent<FormatResponse>) => {
			if (id !== seq || res.id !== id) return;
			clearTimeout(timer);
			if ('started' in res) {
				// Engines are loaded: from now on only the work itself is timed.
				timer = setTimeout(
					() => stop('Stopped after 20 s — the input may be too large for this device.'),
					20_000
				);
				return;
			}
			busy = false;
			if (res.ok) {
				checked = action === 'check-xml';
				output = res.code;
				ms = res.ms;
			} else error = { message: res.error, line: res.line, column: res.column };
		};
		timer = setTimeout(() => stop(loadError), 90_000);
		worker.postMessage(req);
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void load(files);
		else run();
	});
	onDestroy(clear);

	async function load(files: (TFile | File)[]) {
		clear();
		const id = seq;
		try {
			if (files.length !== 1) throw new ToolError('Choose one file at a time.');
			const file = files[0]!;
			const f = 'blob' in file ? file : await toTFile(file);
			if (!accepts(accept, f.type)) throw new ToolError('Choose a UTF-8 code or text file.');
			if (f.blob.size > maxBytes) throw new ToolError('Choose a file up to 5 MB.');
			const text = new TextDecoder('utf-8', { fatal: true }).decode(await f.blob.arrayBuffer());
			if (id !== seq) return;
			if (text.includes('\0') || !text.trim())
				throw new ToolError('Choose a non-empty text file without null characters.');
			input = text;
			fileName = f.name;
			const ext = extOf(f.name);
			choice = Object.hasOwn(EXT, ext) ? EXT[ext]! : 'auto';
		} catch (e) {
			if (id === seq)
				error = {
					message: e instanceof ToolError ? e.detail : 'Could not open this file as UTF-8 text.'
				};
			return;
		}
		run();
	}

	function fromEditor(event: ClipboardEvent | DragEvent) {
		const data = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
		if (!data?.files.length) return;
		event.preventDefault();
		void load([...data.files]);
	}

	function edit(field: HTMLTextAreaElement) {
		invalidate();
		if (field.value.length > maxBytes || new TextEncoder().encode(field.value).length > maxBytes) {
			field.value = input;
			showPreview = false;
			error = { message: 'Text unchanged. Use at most 5 MB of UTF-8 text.' };
			return;
		}
		input = field.value;
	}

	function goTo(line: number, column = 1) {
		if (!editor) return;
		const lines = editor.value.split('\n');
		let pos = 0;
		for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i]!.length + 1;
		pos += Math.max(0, column - 1);
		editor.focus();
		editor.setSelectionRange(pos, Math.min(input.length, pos + 1));
	}

	function save() {
		const base = fileName ? fileName.replace(/\.[^.]+$/, '') : 'code';
		const name = `${base}${mode === 'minify' ? '.min' : ''}.${spec.ext}`;
		try {
			downloads.save({
				name,
				type: 'text/plain',
				blob: new Blob([output], { type: 'text/plain' })
			});
		} catch {
			error = { message: 'Could not start the download. Check your browser settings.' };
		}
	}

	const before = $derived(new TextEncoder().encode(input).length);
	const after = $derived(new TextEncoder().encode(output).length);
</script>

<div class="studio">
	<div class="bar card">
		<label class="field">
			<span class="label">{tr('Language')}</span>
			<select id="fmt-lang" class="input" bind:value={choice} onchange={invalidate}>
				<option value="auto">
					{tr('Auto ({value})', { value: tr(LANGS.find((l) => l.id === detected)?.label) })}
				</option>
				{#each LANGS as l (l.id)}<option value={l.id}>{tr(l.label)}</option>{/each}
			</select>
		</label>
		<Segmented
			label={tr('Action')}
			bind:value={
				() => mode,
				(value) => {
					invalidate();
					mode = value;
				}
			}
			options={[
				{ value: 'format', label: 'Format code' },
				{ value: 'minify', label: 'Minify' }
			]}
		/>
		{#if mode === 'format'}
			<label class="field">
				<span class="label">{tr('Indent')}</span>
				<select class="input" bind:value={options.indent}>
					<option value="2">{tr('2 spaces')}</option>
					<option value="4">{tr('4 spaces')}</option>
					<option value="tab">{tr('Tabs')}</option>
				</select>
			</label>
			{#if lang !== 'sql' && lang !== 'xml'}
				<label class="field narrow">
					<span class="label">{tr('Line width')}</span>
					<input
						class="input mono"
						type="number"
						min="40"
						max="200"
						bind:value={options.printWidth}
					/>
				</label>
			{/if}
			{#if isJsLike}
				<label class="check">
					<input type="checkbox" bind:checked={options.semi} />
					{tr('Semicolons')}
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={options.singleQuote} />
					{tr('Single quotes')}
				</label>
				<label class="field">
					<span class="label">{tr('Trailing commas')}</span>
					<select class="input" bind:value={options.trailingComma}>
						<option value="all">{tr('All')}</option>
						<option value="es5">ES5</option>
						<option value="none">{tr('None')}</option>
					</select>
				</label>
			{/if}
			{#if lang === 'sql'}
				<label class="field">
					<span class="label">{tr('Dialect')}</span>
					<select class="input" bind:value={options.sqlDialect}>
						{#each SQL_DIALECTS as d (d.value)}<option value={d.value}>{tr(d.label)}</option>{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">{tr('Keywords')}</span>
					<select class="input" bind:value={options.keywordCase}>
						<option value="upper">UPPERCASE</option>
						<option value="lower">{tr('lowercase')}</option>
						<option value="preserve">{tr('As typed')}</option>
					</select>
				</label>
			{/if}
		{/if}
		<Button
			variant="primary"
			icon={busy ? undefined : 'wand-sparkles'}
			{busy}
			onclick={() => run()}
			disabled={!input.trim()}
		>
			{mode === 'format' ? tr('Format code') : tr('Minify')}
		</Button>
		<Button disabled={!input.trim() || busy} onclick={() => run('check-xml')}>
			{tr('Check XML')}
		</Button>
	</div>
	{#if lang === 'xml'}
		<p class="muted small">
			{tr(
				'Check XML verifies one XML 1.0 document up to 1,000,000 characters. No DTDs, external entities, namespace or schema checks. Format code and Minify also accept fragments.'
			)}
		</p>
	{/if}

	<div class="panes">
		<section class="card pane" aria-label={tr('Input')}>
			<div class="row between">
				<h2 class="h">{tr('Input{value}', { value: fileName ? ` · ${fileName}` : '' })}</h2>
				<span class="muted mono small">{formatBytes(before)}</span>
				<Button size="sm" variant="ghost" onclick={clear}>{tr('Clear')}</Button>
			</div>
			<textarea
				dir="ltr"
				id="fmt-in"
				class="input code"
				bind:this={editor}
				value={input}
				oninput={(e) => edit(e.currentTarget)}
				autocomplete="off"
				autocapitalize="off"
				onpaste={fromEditor}
				ondrop={fromEditor}
				ondragover={(e) => {
					if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
				}}
				rows="20"
				spellcheck="false"
				aria-label={tr('Code to {mode}', { mode })}
				onkeydown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
						e.preventDefault();
						run();
					}
				}}></textarea>
			<DropZone
				onfiles={load}
				onreject={(message: string) => {
					clear();
					error = { message };
				}}
				paste
				multiple={false}
				title={tr('Open a file')}
				hint={tr('JS, TS, CSS, HTML, JSON, SQL, XML, YAML, Markdown…')}
			/>
		</section>

		<section class="card pane" aria-label={tr('Result')}>
			<div class="row between">
				<h2 class="h">{tr('Result')}</h2>
				<Button
					size="sm"
					icon="eye"
					aria-pressed={showPreview}
					onclick={() => (showPreview = !showPreview)}
				>
					{showPreview ? tr('Back to result') : tr('Static preview')}
				</Button>
				{#if !showPreview && !checked}
					<div class="actions">
						<CopyButton text={output} />
						<Button size="sm" icon="download" onclick={save} disabled={!output}>
							{tr('Download')}
						</Button>
					</div>
				{/if}
			</div>
			{#if showPreview}
				<StaticPreview {input} {lang} />
			{:else if checked}
				<p role="status">{tr('Well-formed XML 1.0 document.')}</p>
			{:else}
				{#if error}
					<div class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						<span>
							{tr(error.message)}{#if error.line}
								{tr('— line {line}{value}', {
									line: error.line,
									value: error.column ? tr(', column {column}', { column: error.column }) : ''
								})}{/if}
						</span>
						{#if error.line}
							<Button size="sm" variant="ghost" onclick={() => goTo(error!.line!, error!.column)}>
								{tr('Show')}
							</Button>
						{/if}
					</div>
				{/if}
				{#if output}
					<p class="muted small" aria-live="polite">
						{tr('{before} → {after}{value} · {value2} ms', {
							before: formatBytes(before),
							after: formatBytes(after),
							value:
								mode === 'minify' && before
									? ' ' +
										tr('({value}% smaller)', { value: Math.round((1 - after / before) * 100) })
									: '',
							value2: Math.max(1, Math.round(ms))
						})}
					</p>
				{/if}
				<!-- Focusable so keyboard users can scroll long lines (WCAG 2.1.1). -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<pre class="out" role="region" tabindex="0" aria-label={tr('Formatted code')}><code
						>{output}</code
					></pre>
			{/if}
		</section>
	</div>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--s-3);
		padding: var(--s-3) var(--s-4);
		min-width: 0;
	}
	.field {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.narrow input {
		width: 90px;
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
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
		accent-color: var(--primary);
	}
	.panes {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
	@media (min-width: 1000px) {
		.panes {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
	}
	.pane {
		padding: var(--s-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		min-width: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.between {
		justify-content: space-between;
	}
	.actions {
		display: flex;
		gap: 6px;
	}
	.h {
		font-size: var(--fs-16);
		overflow-wrap: anywhere;
	}
	.small {
		font-size: var(--fs-12);
	}
	.code {
		font-size: var(--fs-12);
		min-height: 320px;
		tab-size: 2;
	}
	.out {
		margin: 0;
		padding: var(--s-3);
		min-height: 320px;
		max-height: 640px;
		overflow: auto;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-size: var(--fs-12);
		line-height: 1.55;
		tab-size: 2;
		white-space: pre;
	}
	.err {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		color: var(--danger);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
</style>
