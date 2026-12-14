<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { extOf, formatBytes, type TFile } from '@tiffin/core';
	import {
		DEFAULT_OPTIONS,
		LANGS,
		SQL_DIALECTS,
		type FormatOptions,
		type Lang
	} from '@tiffin/tools/lib/format';
	import { download } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { FormatRequest, FormatResponse } from './format.worker';

	let { files = [] }: { files?: TFile[] } = $props();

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
			/^<(!doctype html|html|head|body|div|main|section|p|span|a|ul|table|form|script|style)[\s>]/i.test(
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
	let error = $state<{ message: string; line?: number; column?: number } | null>(null);
	let busy = $state(false);
	let ms = $state(0);
	let fileName = $state('');
	let editor: HTMLTextAreaElement | undefined = $state();

	const lang = $derived<Lang>(choice === 'auto' ? sniff(input) : choice);
	const spec = $derived(LANGS.find((l) => l.id === lang)!);
	const canMinify = $derived(spec.minify);
	const isJsLike = $derived(['javascript', 'typescript', 'vue', 'html'].includes(lang));

	let worker: Worker | null = null;
	let seq = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function ensure(): Worker {
		worker ??= new Worker(new URL('./format.worker.ts', import.meta.url), {
			type: 'module',
			name: 'tiffin-format'
		});
		return worker;
	}

	async function run() {
		if (!input.trim()) {
			output = '';
			error = null;
			return;
		}
		if (mode === 'minify' && !canMinify) {
			error = { message: `Minifying ${spec.label} isn't supported — use Format instead.` };
			return;
		}
		busy = true;
		error = null;
		const id = ++seq;
		const w = ensure();
		const req: FormatRequest = {
			id,
			action: mode,
			lang,
			code: input,
			options: $state.snapshot(options)
		};
		type Result = Exclude<FormatResponse, { started: true }>;
		const res = await new Promise<Result>((resolve) => {
			const stop = (error: string) => {
				w.removeEventListener('message', onMessage);
				worker?.terminate();
				worker = null;
				resolve({ id, ok: false, error });
			};
			const onMessage = (e: MessageEvent<FormatResponse>) => {
				if (e.data.id !== id) return;
				clearTimeout(timer);
				if ('started' in e.data) {
					// Engines are loaded: from now on only the work itself is timed.
					timer = setTimeout(
						() => stop('Stopped after 20 s — the input may be too large for this device.'),
						20_000
					);
					return;
				}
				w.removeEventListener('message', onMessage);
				resolve(e.data);
			};
			w.addEventListener('message', onMessage);
			clearTimeout(timer);
			// A first use downloads the formatter; only a stalled download ends here.
			timer = setTimeout(
				() => stop("Couldn't load the formatter — check your connection and try again."),
				90_000
			);
			w.postMessage(req);
		});
		if (id !== seq) return;
		busy = false;
		if (res.ok) {
			output = res.code;
			ms = res.ms;
		} else {
			output = '';
			error = { message: res.error, line: res.line, column: res.column };
		}
	}

	onMount(() => {
		const f = files[0];
		if (f) void load(new File([f.blob], f.name, { type: f.type }));
		else void run();
	});
	onDestroy(() => {
		clearTimeout(timer);
		worker?.terminate();
	});

	async function load(f: File | undefined) {
		if (!f) return;
		if (f.size > 5 * 1024 * 1024) {
			error = {
				message: `“${f.name}” is over 5 MB — too big to format comfortably in the browser.`
			};
			return;
		}
		input = await f.text();
		fileName = f.name;
		const detected = EXT[extOf(f.name)];
		choice = detected ?? 'auto';
		await run();
	}

	function goTo(line: number, column = 1) {
		if (!editor) return;
		const lines = input.split('\n');
		let pos = 0;
		for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i]!.length + 1;
		pos += Math.max(0, column - 1);
		editor.focus();
		editor.setSelectionRange(pos, Math.min(input.length, pos + 1));
	}

	function save() {
		const base = fileName ? fileName.replace(/\.[^.]+$/, '') : 'code';
		const name = `${base}${mode === 'minify' ? '.min' : ''}.${spec.ext}`;
		download({ name, type: 'text/plain', blob: new Blob([output], { type: 'text/plain' }) });
	}

	const before = $derived(new TextEncoder().encode(input).length);
	const after = $derived(new TextEncoder().encode(output).length);
</script>

<div class="studio">
	<div class="bar card">
		<label class="field">
			<span class="label">Language</span>
			<select id="fmt-lang" class="input" bind:value={choice}>
				<option value="auto">Auto ({LANGS.find((l) => l.id === sniff(input))?.label})</option>
				{#each LANGS as l (l.id)}<option value={l.id}>{l.label}</option>{/each}
			</select>
		</label>
		<Segmented
			label="Action"
			bind:value={mode}
			options={[
				{ value: 'format', label: 'Format' },
				{ value: 'minify', label: 'Minify' }
			]}
		/>
		{#if mode === 'format'}
			<label class="field">
				<span class="label">Indent</span>
				<select class="input" bind:value={options.indent}>
					<option value="2">2 spaces</option>
					<option value="4">4 spaces</option>
					<option value="tab">Tabs</option>
				</select>
			</label>
			{#if lang !== 'sql' && lang !== 'xml'}
				<label class="field narrow">
					<span class="label">Line width</span>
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
					<input type="checkbox" bind:checked={options.semi} /> Semicolons
				</label>
				<label class="check">
					<input type="checkbox" bind:checked={options.singleQuote} /> Single quotes
				</label>
				<label class="field">
					<span class="label">Trailing commas</span>
					<select class="input" bind:value={options.trailingComma}>
						<option value="all">All</option>
						<option value="es5">ES5</option>
						<option value="none">None</option>
					</select>
				</label>
			{/if}
			{#if lang === 'sql'}
				<label class="field">
					<span class="label">Dialect</span>
					<select class="input" bind:value={options.sqlDialect}>
						{#each SQL_DIALECTS as d (d.value)}<option value={d.value}>{d.label}</option>{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">Keywords</span>
					<select class="input" bind:value={options.keywordCase}>
						<option value="upper">UPPERCASE</option>
						<option value="lower">lowercase</option>
						<option value="preserve">As typed</option>
					</select>
				</label>
			{/if}
		{/if}
		<Button
			variant="primary"
			icon={busy ? undefined : 'wand-sparkles'}
			{busy}
			onclick={run}
			disabled={!input.trim()}
		>
			{mode === 'format' ? 'Format' : 'Minify'}
		</Button>
	</div>

	<div class="panes">
		<section class="card pane" aria-label="Input">
			<div class="row between">
				<h2 class="h">Input{fileName ? ` · ${fileName}` : ''}</h2>
				<span class="muted mono small">{formatBytes(before)}</span>
			</div>
			<textarea
				id="fmt-in"
				class="input code"
				bind:this={editor}
				bind:value={input}
				rows="20"
				spellcheck="false"
				aria-label="Code to {mode}"
				onkeydown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
						e.preventDefault();
						void run();
					}
				}}></textarea>
			<DropZone
				onfiles={(f: File[]) => void load(f[0])}
				multiple={false}
				title="Open a file"
				hint="JS, TS, CSS, HTML, JSON, SQL, XML, YAML, Markdown…"
			/>
		</section>

		<section class="card pane" aria-label="Result">
			<div class="row between">
				<h2 class="h">Result</h2>
				<div class="actions">
					<CopyButton text={() => output} />
					<Button size="sm" icon="download" onclick={save} disabled={!output}>Download</Button>
				</div>
			</div>
			{#if error}
				<div class="err" role="alert">
					<Icon name="triangle-exclamation-point" size={16} />
					<span>
						{error.message}{#if error.line}
							— line {error.line}{error.column ? `, column ${error.column}` : ''}{/if}
					</span>
					{#if error.line}
						<Button size="sm" variant="ghost" onclick={() => goTo(error!.line!, error!.column)}>
							Show
						</Button>
					{/if}
				</div>
			{/if}
			{#if output}
				<p class="muted small" aria-live="polite">
					{formatBytes(before)} → {formatBytes(after)}{mode === 'minify' && before
						? ` (${Math.round((1 - after / before) * 100)}% smaller)`
						: ''} · {Math.max(1, Math.round(ms))} ms
				</p>
			{/if}
			<!-- Focusable so keyboard users can scroll long lines (WCAG 2.1.1). -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre class="out" role="region" tabindex="0" aria-label="Formatted code"><code>{output}</code
				></pre>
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
	}
	.field {
		display: grid;
		gap: 4px;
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
	}
</style>
