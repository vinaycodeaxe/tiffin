<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { formatBytes, ToolError, type TFile } from '@tiffin/core';
	import {
		jsonToRows,
		parseDelimited,
		parseYaml,
		rowsToDelimited,
		tableToObjects,
		toYaml
	} from '@tiffin/tools/lib/data';
	import { parseJson, sortKeysDeep } from '@tiffin/tools/lib/table';
	import { jsonAction, pathParts, type JsonAction } from '@tiffin/tools/lib/json-actions';
	import { childPath } from '@tiffin/tools/lib/json-tree';
	import { studioDownloads } from './downloads';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { takeFiles, mode }: { takeFiles: () => TFile[]; mode?: string } = $props();
	const downloads = studioDownloads();

	const SAMPLE = `{"order":{"id":"A-1042","placed":"2025-03-14T09:30:00Z","paid":true,"customer":{"name":"Priya K","city":"Pune"},"items":[{"sku":"thali-veg","qty":2,"price":180},{"sku":"lassi","qty":1,"price":60}],"notes":null}}`;

	const SAMPLE_YAML = `order:\n  id: A-1042\n  paid: true\n  customer:\n    name: Priya K\n    city: Pune\n  items:\n    - sku: thali-veg\n      qty: 2\n    - sku: lassi\n      qty: 1\n`;
	const SAMPLE_CSV = `sku,name,qty,price\nthali-veg,Veg thali,2,180\nlassi,Sweet lassi,1,60\n`;
	/** Converter pages (YAML ⇄ JSON, CSV ⇄ JSON) start with their own sample and view. */
	const initial: 'json' | 'yaml' | 'csv' = untrack(() =>
		mode === 'yaml' || mode === 'csv' ? mode : 'json'
	);
	const sample = (kind: 'json' | 'yaml' | 'csv') =>
		kind === 'yaml' ? SAMPLE_YAML : kind === 'csv' ? SAMPLE_CSV : SAMPLE;

	let input = $state(sample(initial));
	let name = $state(`data.${initial}`);
	let view = $state<'tree' | 'text' | 'yaml' | 'csv' | 'actions'>(
		initial === 'json' ? 'tree' : 'text'
	);
	let action = $state<JsonAction>('flatten');
	let path = $state('$');
	let reader = $state.raw<FileReader>();
	let readError = $state('');
	let indent = $state<'2' | '4' | 'tab' | 'min'>('2');
	let sortKeys = $state(false);
	let selected = $state('$');
	let depthDefault = $state(2);
	const opened = new SvelteSet<string>();
	const closed = new SvelteSet<string>();
	const limits = new SvelteMap<string, number>();
	const PAGE = 200;

	const looksJson = (text: string) => /^\s*[[{]/.test(text);

	/** JSON or YAML, or CSV/TSV rows; converter pages also recognise pasted JSON. */
	function parseInput(text: string, file: string): unknown {
		if (/\.(csv|tsv)$/i.test(file) && !looksJson(text))
			return tableToObjects(parseDelimited(text, /\.tsv$/i.test(file) ? '\t' : undefined), true);
		if (/\.ya?ml$/i.test(file) && !(initial === 'yaml' && looksJson(text)))
			return parseYaml(text) as unknown;
		return parseJson(text, file);
	}

	// Converter pages show the other format: JSON in → YAML/CSV out; YAML/CSV in → JSON out.
	const inputIsJson = $derived(looksJson(input));
	$effect(() => {
		const json = inputIsJson;
		if (initial === 'json') return;
		untrack(() => {
			view = json ? initial : 'text';
		});
	});

	onMount(() => {
		const files = takeFiles();
		const f = files[0];
		if (f && files.length === 1) loadFile(f.blob, f.name);
		else if (files.length) clear('Choose one file at a time.');
		return clear;
	});

	const parsed = $derived.by(() => {
		if (!input.trim() || view === 'actions') return { ok: false as const, error: null, hint: null };
		try {
			const value = parseInput(input, name);
			return { ok: true as const, value: sortKeys ? sortKeysDeep(value) : value };
		} catch (e) {
			return {
				ok: false as const,
				error: (e as Error).message,
				hint: (e as { hint?: string }).hint ?? null
			};
		}
	});

	const stats = $derived.by(() => {
		if (!parsed.ok) return null;
		let nodes = 0;
		let depth = 0;
		const stack: [unknown, number][] = [[parsed.value, 1]];
		while (stack.length && nodes < 1_000_000) {
			const [v, d] = stack.pop()!;
			nodes++;
			depth = Math.max(depth, d);
			if (v && typeof v === 'object') for (const c of Object.values(v)) stack.push([c, d + 1]);
		}
		return { nodes, depth };
	});

	$effect(() => {
		// New document → reset the tree. Big documents start collapsed so it stays fast.
		const nodes = stats?.nodes ?? 0;
		untrack(() => {
			depthDefault = nodes > 5000 ? 1 : 2;
			opened.clear();
			closed.clear();
			limits.clear();
		});
	});

	const output = $derived.by((): { text: string; ext: string; type: string; error?: string } => {
		if (view === 'actions') {
			const format =
				action === 'unescape'
					? { ext: 'txt', type: 'text/plain' }
					: { ext: 'json', type: 'application/json' };
			try {
				return { text: jsonAction(input, action, path), ...format };
			} catch (e) {
				if (!(e instanceof ToolError)) throw e;
				return { text: '', ...format, error: e.message };
			}
		}
		if (!parsed.ok) return { text: '', ext: 'json', type: 'application/json' };
		if (view === 'yaml')
			return { text: toYaml(parsed.value), ext: 'yaml', type: 'application/yaml' };
		if (view === 'csv') {
			try {
				const rows = jsonToRows(parsed.value);
				return { text: rowsToDelimited(rows, ',', true), ext: 'csv', type: 'text/csv' };
			} catch (e) {
				return { text: '', ext: 'csv', type: 'text/csv', error: (e as Error).message };
			}
		}
		const space = indent === 'min' ? undefined : indent === 'tab' ? '\t' : Number(indent);
		return {
			text: JSON.stringify(parsed.value, null, space) + (space ? '\n' : ''),
			ext: 'json',
			type: 'application/json'
		};
	});

	function clear(message = '') {
		reader?.abort();
		reader = undefined;
		input = '';
		name = `data.${initial}`;
		readError = message;
		selected = path = '$';
		action = 'flatten';
		sortKeys = false;
		view = initial === 'json' ? 'tree' : 'text';
		downloads.reset();
	}

	function loadFile(blob: Blob, n: string) {
		clear();
		if (blob.size > 50 * 1024 * 1024) {
			readError = 'Use a file up to 50 MiB.';
			return;
		}
		const active = new FileReader();
		reader = active;
		active.onerror = () => clear('Could not read this file.');
		active.onload = () => {
			if (reader !== active || !(active.result instanceof ArrayBuffer)) return;
			reader = undefined;
			try {
				input = new TextDecoder('utf-8', { fatal: true }).decode(active.result);
				name = n;
			} catch (e) {
				if (!(e instanceof TypeError)) throw e;
				clear('Use a UTF-8 text file.');
			}
		};
		active.readAsArrayBuffer(blob);
	}

	function drop(e: DragEvent) {
		const f = e.dataTransfer?.files[0];
		if (!f) return;
		e.preventDefault();
		if (e.dataTransfer?.files.length !== 1) clear('Drop one file at a time.');
		else loadFile(f, f.name);
	}

	function save() {
		const base = name.replace(/\.[^.]+$/, '') || 'data';
		const text =
			view === 'tree'
				? JSON.stringify(parsed.ok ? parsed.value : null, null, 2) + '\n'
				: output.text;
		const ext = view === 'tree' ? 'json' : output.ext;
		downloads.save({
			name: `${base}.${ext}`,
			type: output.type,
			blob: new Blob([text], { type: output.type })
		});
	}

	function apply() {
		input = output.text;
		selected = '$';
		downloads.reset();
		if (view === 'actions') {
			if (action === 'flatten') action = 'expand';
			else if (action === 'escape') action = 'unescape';
			else view = 'text';
			name = 'data.json';
		}
	}

	const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
	const isOpen = (p: string, d: number) => !closed.has(p) && (opened.has(p) || d < depthDefault);
	function toggle(p: string, d: number) {
		if (isOpen(p, d)) {
			closed.add(p);
			opened.delete(p);
		} else {
			opened.add(p);
			closed.delete(p);
		}
	}
	function expandAll() {
		closed.clear();
		depthDefault = 64;
	}
	function collapseAll() {
		opened.clear();
		closed.clear();
		depthDefault = 1;
	}
	const leaf = (v: unknown) => (typeof v === 'string' ? JSON.stringify(v) : String(v));
	const valueAt = (path: string): unknown => {
		if (!parsed.ok) return undefined;
		try {
			return pathParts(path).reduce<unknown>(
				(v, k) =>
					k !== null && v && typeof v === 'object' && Object.hasOwn(v, k)
						? (v as Record<string | number, unknown>)[k]
						: undefined,
				parsed.value
			);
		} catch (e) {
			if (!(e instanceof ToolError)) throw e;
			return undefined;
		}
	};
	const selectedValue = $derived(selected === '$' ? null : valueAt(selected));
</script>

{#snippet node(key: string | number | null, value: unknown, path: string, depth: number)}
	{@const t = typeOf(value)}
	{@const label = typeof key === 'string' && !key.trim() ? JSON.stringify(key) : key}
	{#if t === 'object' || t === 'array'}
		{@const entries =
			t === 'array'
				? (value as unknown[]).map((v, i) => [i, v] as [number, unknown])
				: Object.entries(value as object)}
		{@const open = isOpen(path, depth)}
		{@const limit = limits.get(path) ?? PAGE}
		<li>
			<div class="line" class:sel={selected === path}>
				<button
					type="button"
					class="tog"
					aria-expanded={open}
					aria-label="{open ? 'Collapse' : 'Expand'} {label ?? 'root'}"
					onclick={() => toggle(path, depth)}
				>
					<Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
				</button>
				{#if key !== null}<button
						type="button"
						class="key"
						class:idx={typeof key === 'number'}
						onclick={() => (selected = path)}
					>
						{label}
					</button><span class="p">:</span>{/if}
				<span class="brace">{t === 'array' ? '[' : '{'}</span>{#if !open}<span class="count">
						{entries.length}
						{t === 'array'
							? entries.length === 1
								? 'item'
								: 'items'
							: entries.length === 1
								? 'key'
								: 'keys'}
					</span><span class="brace">{t === 'array' ? ']' : '}'}</span>{/if}
			</div>
			{#if open}
				<ul>
					{#each entries.slice(0, limit) as [k, v] (k)}
						{@render node(k, v, childPath(path, k), depth + 1)}
					{/each}
					{#if entries.length > limit}
						<li>
							<button type="button" class="more" onclick={() => limits.set(path, limit + PAGE)}>
								Show {Math.min(PAGE, entries.length - limit)} more of {entries.length - limit}…
							</button>
						</li>
					{/if}
				</ul>
				<div class="line close"><span class="brace">{t === 'array' ? ']' : '}'}</span></div>
			{/if}
		</li>
	{:else}
		<li>
			<div class="line" class:sel={selected === path}>
				<span class="tog-space"></span>
				{#if key !== null}<button
						type="button"
						class="key"
						class:idx={typeof key === 'number'}
						onclick={() => (selected = path)}
					>
						{label}
					</button><span class="p">:</span>{/if}
				<span class="v {t}">{leaf(value)}</span>
			</div>
		</li>
	{/if}
{/snippet}

<div class="studio">
	<div class="card pane">
		<div class="row">
			<label class="label" for="json-in">Input <span class="mono muted">· {name}</span></label>
			<div class="actions">
				<label class="file-btn">
					<Icon name="folder-open" size={16} />
					<span>Open</span>
					<input
						class="visually-hidden"
						type="file"
						accept=".json,.yaml,.yml,.csv,.tsv,application/json,application/yaml,text/csv,text/plain"
						onchange={(e) => {
							const f = e.currentTarget.files?.[0];
							if (f) loadFile(f, f.name);
							e.currentTarget.value = '';
						}}
					/>
				</label>
				<Button
					size="sm"
					variant="ghost"
					onclick={() => {
						clear();
						input = sample(initial);
					}}
				>
					Sample
				</Button>
				<Button size="sm" variant="ghost" icon="trash" onclick={() => clear()}>Clear</Button>
			</div>
		</div>
		<textarea
			id="json-in"
			class="input"
			bind:value={input}
			disabled={!!reader}
			autocomplete="off"
			oninput={() => {
				readError = '';
				selected = '$';
				downloads.reset();
			}}
			spellcheck="false"
			placeholder={initial === 'csv'
				? 'Paste CSV or JSON, or drop a .csv or .json file here'
				: 'Paste JSON or YAML, or drop a .json or .yaml file here'}
			ondragover={(e) => e.preventDefault()}
			ondrop={drop}></textarea>
		<p class="status" aria-live="polite">
			{#if readError}<span role="alert" class="err">{readError}</span>
			{:else if reader}Reading…
			{:else if parsed.ok && stats}
				<Chip tone="local" icon="circle-check">Valid</Chip>
				<span class="muted">
					{formatBytes(new Blob([input]).size)} · {stats.nodes.toLocaleString()} values · depth {stats.depth}
				</span>
			{:else if parsed.error}
				<Icon name="triangle-exclamation-point" size={16} />
				<span class="err">
					{parsed.error}{#if parsed.hint}<span class="muted"> — {parsed.hint}</span>{/if}
				</span>
			{/if}
		</p>
	</div>

	<div class="card pane">
		<div class="row">
			<Segmented
				label="View"
				bind:value={view}
				options={[
					{ value: 'tree', label: 'Tree', icon: 'git-branch' },
					{ value: 'text', label: initial === 'json' ? 'Format' : 'JSON', icon: 'braces' },
					{ value: 'yaml', label: 'YAML' },
					{ value: 'csv', label: 'CSV' },
					...(initial === 'json' ? [{ value: 'actions' as const, label: 'Transform' }] : [])
				]}
			/>
			{#if view !== 'actions'}<label class="check">
					<input type="checkbox" bind:checked={sortKeys} /> Sort keys
				</label>{/if}
		</div>

		{#if view === 'actions'}
			<label>
				JSON action
				<select class="input" bind:value={action}>
					<option value="flatten">Flatten to paths</option>
					<option value="expand">Expand paths</option>
					<option value="query">Query values</option>
					<option value="escape">Escape as a JSON string</option>
					<option value="unescape">Unescape a JSON string</option>
				</select>
			</label>
			{#if action === 'query'}
				<label>
					Query path
					<input
						class="input mono"
						bind:value={path}
						maxlength="1024"
						autocomplete="off"
						spellcheck="false"
					/>
				</label>
				<p class="muted">
					Start with $. Use .key, ["a.b"], [0] or [*] for array items. Wildcards return up to 1,000
					matching values. No code or filters.
				</p>
			{:else if action === 'flatten' || action === 'expand'}
				<p class="muted">
					Each key is a path from $. Quoted keys stay distinct from indexes and nested fields. Empty
					arrays, objects and exact number tokens are kept. Use the result as input to reverse
					Flatten.
				</p>
			{:else}
				<p class="muted">
					Escape wraps the input text in double quotes. Unescape decodes one JSON string as plain
					text.
				</p>
			{/if}
			<p class="muted">Works on the original input, up to 1 MiB, 48 levels and 100,000 values.</p>
		{/if}
		{#if view !== 'actions' && !parsed.ok}
			<p class="muted empty">Fix the input to see the result.</p>
		{:else if view === 'tree' && parsed.ok}
			<div class="row">
				<div class="path mono" title="Path of the selected value">{selected}</div>
				<div class="actions">
					<CopyButton text={selected} label="Copy path" />
					{#if initial === 'json'}
						<Button
							size="sm"
							onclick={() => {
								path = selected;
								action = 'query';
								view = 'actions';
							}}
						>
							Query path
						</Button>
					{/if}
					{#if selectedValue !== null && selectedValue !== undefined}<CopyButton
							text={() =>
								typeof selectedValue === 'string'
									? selectedValue
									: JSON.stringify(selectedValue, null, 2)}
							label="Copy value"
						/>{/if}
					<Button size="sm" variant="ghost" onclick={expandAll}>Expand all</Button>
					<Button size="sm" variant="ghost" onclick={collapseAll}>Collapse</Button>
				</div>
			</div>
			<ul class="tree mono" aria-label="JSON tree">
				{@render node(null, parsed.value, '$', 0)}
			</ul>
		{:else}
			{#if view === 'text'}
				<Segmented
					label="Indent"
					size="sm"
					bind:value={indent}
					options={[
						{ value: '2', label: '2 spaces' },
						{ value: '4', label: '4 spaces' },
						{ value: 'tab', label: 'Tabs' },
						{ value: 'min', label: 'Minify' }
					]}
				/>
			{/if}
			{#if view === 'csv'}<p class="muted">
					CSV is a flat table. Nested keys or arrays may lose structure. Use Transform on JSON
					Studio for reversible paths.
				</p>{/if}
			{#if output.error}
				<p class="err" role="alert">{output.error}</p>
			{:else}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
				<pre class="out" role="region" aria-label="Output preview" tabindex="0">{output.text
						.length > 400_000
						? output.text.slice(0, 400_000) + '\n…'
						: output.text}</pre>
			{/if}
		{/if}
		{#if (parsed.ok || view === 'actions') && (view === 'tree' || !output.error)}
			<div class="actions end">
				{#if view === 'text' || view === 'actions'}<Button
						size="sm"
						variant="ghost"
						icon="undo-2"
						onclick={apply}
					>
						Use as input
					</Button>{/if}
				<CopyButton
					text={() =>
						view === 'tree'
							? JSON.stringify(parsed.ok ? parsed.value : null, null, 2)
							: output.text}
				/>
				<Button size="sm" icon="download" onclick={save}>
					Download .{view === 'tree' ? 'json' : output.ext}
				</Button>
			</div>
		{/if}
	</div>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 980px) {
		.studio {
			grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
		}
	}
	.pane {
		overflow-wrap: anywhere;
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.pane textarea {
		flex: 1;
		min-height: 320px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.actions.end {
		justify-content: flex-end;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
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
	.status {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		min-height: 28px;
		font-size: var(--fs-14);
	}
	.err {
		color: var(--danger);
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
	.empty {
		padding: var(--s-6) 0;
		text-align: center;
	}
	.path {
		flex: 1;
		min-width: 0;
		padding: 6px 10px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-size: var(--fs-12);
		overflow-x: auto;
		white-space: nowrap;
	}
	.tree,
	.tree ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.tree {
		max-height: 64vh;
		overflow: auto;
		padding: var(--s-2);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-size: var(--fs-12);
		line-height: 1.75;
	}
	.tree ul {
		padding-left: 14px;
		border-left: 1px dashed var(--line);
		margin-left: 11px;
	}
	.line {
		display: flex;
		align-items: center;
		min-height: 24px;
		gap: 2px;
		white-space: nowrap;
		border-radius: 4px;
	}
	.line.sel {
		background: var(--primary-soft);
	}
	.line.close {
		padding-left: 4px;
	}
	.tog,
	.key,
	.more {
		border: 0;
		background: none;
		padding: 0 2px;
		font: inherit;
		cursor: pointer;
		color: inherit;
	}
	.tog {
		display: inline-grid;
		place-items: center;
		width: 24px;
		height: 24px;
		color: var(--muted);
	}
	.tog-space {
		display: inline-block;
		width: 24px;
	}
	.key {
		color: var(--accent);
	}
	.key.idx {
		color: var(--muted);
	}
	.key:hover {
		text-decoration: underline;
	}
	.p,
	.brace {
		color: var(--muted);
		padding-right: 4px;
	}
	.count {
		color: var(--muted);
		font-style: italic;
		padding: 0 4px;
	}
	.v {
		white-space: pre;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.v.string {
		color: var(--success);
	}
	.v.number {
		color: var(--warning);
	}
	.v.boolean,
	.v.null {
		color: var(--accent);
		font-weight: 600;
	}
	.more {
		color: var(--accent);
		padding: 2px 4px;
	}
	.out {
		margin: 0;
		padding: var(--s-3);
		max-height: 64vh;
		overflow: auto;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-size: var(--fs-12);
		white-space: pre;
	}
	/* Fingers get rows and toggles 44 px tall. */
	@media (pointer: coarse) {
		.line {
			min-height: 44px;
		}
		.tog,
		.tog-space {
			width: 32px;
		}
		.tog,
		.key {
			min-height: 44px;
		}
	}
</style>
