<script lang="ts">
	import {
		messageDetail,
		phrase,
		MessageError,
		uiLabel,
		type UiMessage,
		type TFile
	} from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';

	import {
		createTwoFilesPatch,
		diffChars,
		diffLines,
		diffWordsWithSpace,
		type Change
	} from '@tiffin/tools/lib/diff';
	import { sortKeysDeep } from '@tiffin/tools/lib/table';
	import { download } from '#lib/files.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Reference from './dev/Reference.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	const MAX_BYTES = 20 * 1024 * 1024;
	const CONTEXT = 3;

	let a = $state(
		`{\n  "name": "Tiffin",\n  "version": "1.0.0",\n  "private": true,\n  "tools": 36,\n  "offline": false\n}\n`
	);
	let b = $state(
		`{\n  "version": "1.1.0",\n  "name": "Tiffin",\n  "private": true,\n  "tools": 37,\n  "offline": true,\n  "recipes": ["Shrink for email"]\n}\n`
	);
	let nameA = $state('before.json');
	let nameB = $state('after.json');
	const SIDES = [
		{ side: 'a', title: 'Original' },
		{ side: 'b', title: 'Changed' }
	] as const;
	let mode = $state<'lines' | 'words' | 'chars'>('lines');
	let ignoreWs = $state(false);
	let json = $state(true);

	let changes = $state<Change[] | null>(null);
	let left = $state('');
	let right = $state('');
	let problem = $state<UiMessage | null>(null);
	let expanded = $state<Set<number>>(new Set());

	function normalizeJson(s: string, which: string): string {
		try {
			return JSON.stringify(sortKeysDeep(JSON.parse(s)), null, 2) + '\n';
		} catch (e) {
			throw new MessageError(
				phrase(
					"The {which} text isn't valid JSON ({value}). Turn off “Compare as JSON” to diff it as text.",
					{ which: phrase(which), value: phrase(messageDetail(e)) }
				),
				{ cause: e }
			);
		}
	}

	function compute(A: string, B: string, m: typeof mode, ws: boolean, j: boolean) {
		problem = null;
		expanded = new Set();
		try {
			left = j ? normalizeJson(A, uiLabel('original')) : A;
			right = j ? normalizeJson(B, uiLabel('changed')) : B;
		} catch (e) {
			problem = messageDetail(e);
			changes = null;
			return;
		}
		const opts = { timeout: 4000 };
		const r =
			m === 'lines'
				? diffLines(left, right, { ...opts, ignoreWhitespace: ws })
				: m === 'words'
					? diffWordsWithSpace(left, right, opts)
					: diffChars(left, right, opts);
		if (!r)
			problem =
				'These texts are too different to compare in reasonable time. Try line mode, or compare smaller parts.';
		changes = r ?? null;
	}

	$effect(() => {
		const args = [a, b, mode, ignoreWs, json] as const;
		const t = setTimeout(() => compute(...args), 180);
		return () => clearTimeout(t);
	});

	type Line = { kind: 'add' | 'del' | 'same'; text: string; a?: number; b?: number };
	type Row =
		{ type: 'line'; line: Line } | { type: 'fold'; id: number; count: number; lines: Line[] };

	const lines = $derived.by((): Line[] => {
		if (!changes || mode !== 'lines') return [];
		const out: Line[] = [];
		let na = 1;
		let nb = 1;
		for (const c of changes) {
			const parts = c.value.replace(/\n$/, '').split('\n');
			for (const text of parts) {
				if (c.added) out.push({ kind: 'add', text, b: nb++ });
				else if (c.removed) out.push({ kind: 'del', text, a: na++ });
				else out.push({ kind: 'same', text, a: na++, b: nb++ });
			}
		}
		return out;
	});

	const rows = $derived.by((): Row[] => {
		const out: Row[] = [];
		let i = 0;
		let foldId = 0;
		while (i < lines.length) {
			if (lines[i]!.kind !== 'same') {
				out.push({ type: 'line', line: lines[i]! });
				i++;
				continue;
			}
			let j = i;
			while (j < lines.length && lines[j]!.kind === 'same') j++;
			const run = lines.slice(i, j);
			const head = i === 0 ? 0 : CONTEXT;
			const tail = j === lines.length ? 0 : CONTEXT;
			const id = foldId++;
			if (run.length > head + tail + 2 && !expanded.has(id)) {
				for (const l of run.slice(0, head)) out.push({ type: 'line', line: l });
				out.push({
					type: 'fold',
					id,
					count: run.length - head - tail,
					lines: run.slice(head, run.length - tail)
				});
				for (const l of run.slice(run.length - tail)) out.push({ type: 'line', line: l });
			} else for (const l of run) out.push({ type: 'line', line: l });
			i = j;
		}
		return out;
	});

	const stats = $derived.by(() => {
		let added = 0;
		let removed = 0;
		for (const c of changes ?? []) {
			const n = mode === 'lines' ? (c.count ?? 0) : c.value.length;
			if (c.added) added += n;
			else if (c.removed) removed += n;
		}
		return {
			added,
			removed,
			unit: mode === 'lines' ? uiLabel('lines') : uiLabel('characters'),
			same: !!changes && added === 0 && removed === 0
		};
	});

	const patch = () =>
		createTwoFilesPatch(nameA, nameB, left, right, undefined, undefined, { context: CONTEXT });

	function savePatch() {
		const base = nameB.replace(/\.[^.]+$/, '') || 'changes';
		download({
			name: `${base}.patch`,
			type: 'text/x-diff',
			blob: new Blob([patch()], { type: 'text/x-diff' })
		});
	}

	async function load(file: File | undefined, side: 'a' | 'b') {
		if (!file) return;
		if (file.size > MAX_BYTES) {
			problem = phrase(
				'“{name}” is larger than 20 MB — too big to diff comfortably in a browser tab.',
				{ name: file.name }
			);
			return;
		}
		const text = await file.text();
		if (side === 'a') {
			a = text;
			nameA = file.name;
		} else {
			b = text;
			nameB = file.name;
		}
		json = [nameA, nameB].every((n) => /\.json$/i.test(n));
	}

	onMount(() => {
		const texts = files
			.filter((f) => /^text\/|json|yaml|xml/.test(f.type))
			.map((f) => new File([f.blob], f.name, { type: f.type }));
		if (texts[0]) void load(texts[0], 'a');
		if (texts[1]) void load(texts[1], 'b');
	});

	function drop(e: DragEvent, side: 'a' | 'b') {
		e.preventDefault();
		const files = [...(e.dataTransfer?.files ?? [])];
		void load(files[0], side);
		if (files[1]) void load(files[1], side === 'a' ? 'b' : 'a');
	}

	function swap() {
		[a, b] = [b, a];
		[nameA, nameB] = [nameB, nameA];
	}

	function unfold(id: number) {
		expanded = new Set([...expanded, id]);
	}
</script>

<div class="studio">
	<div class="inputs">
		{#each SIDES as p (p.side)}
			<div class="card pane">
				<div class="row">
					<label class="label" for="diff-{p.side}">
						{tr(p.title)}
						<span class="mono muted">· <bdi>{p.side === 'a' ? nameA : nameB}</bdi></span>
					</label>
					<label class="file-btn">
						<Icon name="folder-open" size={16} />
						<span>{tr('Open file')}</span>
						<input
							class="visually-hidden"
							type="file"
							onchange={(e) => load(e.currentTarget.files?.[0], p.side)}
						/>
					</label>
				</div>
				{#if p.side === 'a'}
					<textarea
						dir="auto"
						id="diff-a"
						class="input"
						bind:value={a}
						rows="10"
						spellcheck="false"
						ondragover={(e) => e.preventDefault()}
						ondrop={(e) => drop(e, 'a')}></textarea>
				{:else}
					<textarea
						dir="auto"
						id="diff-b"
						class="input"
						bind:value={b}
						rows="10"
						spellcheck="false"
						ondragover={(e) => e.preventDefault()}
						ondrop={(e) => drop(e, 'b')}></textarea>
				{/if}
			</div>
		{/each}
	</div>

	<div class="toolbar">
		<Segmented
			label={tr('Compare by')}
			bind:value={mode}
			options={[
				{ value: 'lines', label: 'Lines' },
				{ value: 'words', label: 'Words' },
				{ value: 'chars', label: 'Characters' }
			]}
		/>
		<label class="check">
			<input type="checkbox" bind:checked={json} />
			{tr('Compare as JSON')}
			<span class="muted">{tr('(ignores key order)')}</span>
		</label>
		{#if mode === 'lines'}<label class="check">
				<input type="checkbox" bind:checked={ignoreWs} />
				{tr('Ignore whitespace')}
			</label>{/if}
		<span class="spacer"></span>
		<Button size="sm" variant="ghost" icon="arrow-left-right" onclick={swap}>{tr('Swap')}</Button>
	</div>

	<section class="card result" aria-labelledby="diff-result">
		<div class="row">
			<h2 id="diff-result" class="h">
				{#if problem}
					{tr("Can't compare yet")}
				{:else if stats.same}
					<Icon name="circle-check" size={18} /> {tr('No differences')}
				{:else}
					<span class="add"><bdi dir="ltr">+{stats.added.toLocaleString(language.intl)}</bdi></span>
					<span class="del">
						<bdi dir="ltr">−{stats.removed.toLocaleString(language.intl)}</bdi>
					</span>
					<span class="muted small">{tr(stats.unit)}</span>
				{/if}
			</h2>
			{#if changes && !stats.same}
				<div class="actions">
					<CopyButton text={patch} label={tr('Copy patch')} />
					<Button size="sm" icon="download" onclick={savePatch}>{tr('Download .patch')}</Button>
				</div>
			{/if}
		</div>

		{#if problem}
			<p class="problem" role="alert">
				<Icon name="triangle-exclamation-point" size={16} />
				{tr(problem)}
			</p>
		{:else if changes && mode === 'lines'}
			<div class="lines" role="table" aria-label={tr('Line differences')}>
				{#each rows as r, i (i)}
					{#if r.type === 'fold'}
						<button type="button" class="fold" onclick={() => unfold(r.id)}>
							<Icon name="chevron-down" size={14} />
							{tr(r.count === 1 ? 'Show {count} unchanged line' : 'Show {count} unchanged lines', {
								count: r.count
							})}
						</button>
					{:else}
						<div class="ln {r.line.kind}" role="row">
							<span class="num" role="cell">{r.line.a ?? ''}</span>
							<span class="num" role="cell">{r.line.b ?? ''}</span>
							<span
								class="sign"
								role="cell"
								aria-label={r.line.kind === 'add'
									? tr('added')
									: r.line.kind === 'del'
										? tr('removed')
										: tr('unchanged')}
							>
								{r.line.kind === 'add' ? '+' : r.line.kind === 'del' ? '−' : ' '}
							</span>
							<span role="cell"><code>{r.line.text || ' '}</code></span>
						</div>
					{/if}
				{/each}
			</div>
		{:else if changes}
			<pre class="inline">{#each changes as c, i (i)}{#if c.added}<ins>{c.value}</ins
						>{:else if c.removed}<del>{c.value}</del>{:else}{c.value}{/if}{/each}</pre>
		{/if}
	</section>
	<Reference topic="git" />
</div>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.inputs {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 860px) {
		.inputs {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
	.pane {
		padding: var(--s-3);
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		min-width: 0;
	}
	.pane textarea {
		min-height: 200px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--s-2);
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
		padding: 0 10px;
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
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-3);
	}
	.spacer {
		flex: 1;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-14);
		min-height: 44px;
	}
	.check input {
		width: 18px;
		height: 18px;
	}
	.result {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.h {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: var(--fs-20);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.add {
		color: var(--success);
		font-family: var(--font-mono);
	}
	.del {
		color: var(--danger);
		font-family: var(--font-mono);
	}
	.small {
		font-size: var(--fs-14);
		font-weight: 500;
	}
	.problem {
		display: flex;
		gap: 8px;
		color: var(--warning);
	}
	.lines {
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		overflow: auto;
		max-height: 70vh;
		background: var(--bg);
		font-family: var(--font-mono);
		font-size: var(--fs-12);
	}
	.ln {
		display: grid;
		grid-template-columns: 4.5ch 4.5ch 2ch 1fr;
		min-width: max-content;
		line-height: 1.7;
	}
	.ln [role='cell'] code {
		white-space: pre;
		padding-inline-end: var(--s-3);
		font-size: inherit;
	}
	.num {
		color: var(--muted);
		text-align: end;
		padding-inline-end: 8px;
		user-select: none;
	}
	.sign {
		text-align: center;
		user-select: none;
	}
	/* The text keeps its colour on the tint. Only the sign repeats what the tint says. */
	.ln {
		--sign: var(--text);
		color: var(--text);
	}
	.ln.add {
		--sign: color-mix(in srgb, var(--success) 80%, var(--text));
		background: color-mix(in srgb, var(--success) 14%, transparent);
	}
	.ln.del {
		--sign: color-mix(in srgb, var(--danger) 80%, var(--text));
		background: color-mix(in srgb, var(--danger) 14%, transparent);
	}
	.ln .sign {
		color: var(--sign);
	}
	.fold {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		min-height: 32px;
		padding: 0 12px;
		border: 0;
		border-block: 1px dashed var(--line);
		background: var(--tile);
		color: var(--muted);
		font: inherit;
		cursor: pointer;
	}
	.fold:hover {
		color: var(--text);
	}
	.inline {
		margin: 0;
		padding: var(--s-3);
		max-height: 70vh;
		overflow: auto;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		white-space: pre-wrap;
		word-break: break-word;
		font-size: var(--fs-14);
		line-height: 1.6;
	}
	ins {
		text-decoration: none;
		background: color-mix(in srgb, var(--success) 28%, transparent);
		border-radius: 2px;
	}
	del {
		background: color-mix(in srgb, var(--danger) 28%, transparent);
		border-radius: 2px;
	}
	@media (forced-colors: active) {
		ins {
			text-decoration: underline;
		}
		del {
			text-decoration: line-through;
		}
	}
</style>
