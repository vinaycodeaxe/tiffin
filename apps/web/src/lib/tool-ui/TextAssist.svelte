<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		CASE_MODES,
		cleanOptions,
		formatSeconds,
		type CaseMode,
		type CleanResult,
		type TextStats
	} from '@tiffin/tools/lib/text';
	import type { AssistProps } from './assist';
	import type { PreviewRequest, PreviewResponse } from './text-preview.worker';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files, params, onparams, tool, text }: AssistProps = $props();

	/** Runaway regular expressions are stopped after this long. */
	const TIME_LIMIT = 1500;
	const SHOW = 100_000;
	const kind = $derived(
		tool?.id === 'text.count' ? 'count' : tool?.id === 'text.case' ? 'case' : 'clean'
	);

	let source = $state('');
	let note = $state<string | null>(null);
	let stats = $state<TextStats | null>(null);
	let output = $state('');
	let cleaned = $state<CleanResult | null>(null);
	let error = $state<string | null>(null);
	let timedOut = $state(false);

	// Typed text is used directly; otherwise preview the first file.
	$effect(() => {
		if (text !== undefined) {
			source = text;
			note = null;
			return;
		}
		const f = files[0];
		const count = files.length;
		if (!f) return;
		if (f.blob.size > 5 * 1024 * 1024) {
			source = '';
			note = 'This file is large, so there is no live preview — press Run to process it.';
			return;
		}
		let stale = false;
		void f.blob.text().then((t) => {
			if (stale) return;
			source = t.replace(/^\uFEFF/, '');
			note = count > 1 ? `Previewing “${f.name}” — Run processes all ${count} files.` : null;
		});
		return () => {
			stale = true;
		};
	});

	let worker: Worker | null = null;
	let seq = 0;
	let pending: { id: number; timer: ReturnType<typeof setTimeout> } | null = null;

	function spawn(): Worker {
		const w = new Worker(new URL('./text-preview.worker.ts', import.meta.url), {
			type: 'module',
			name: 'tiffin-text-preview'
		});
		w.onmessage = (e: MessageEvent<PreviewResponse>) => {
			const res = e.data;
			if (!pending || res.id !== pending.id) return;
			clearTimeout(pending.timer);
			pending = null;
			timedOut = false;
			if (!res.ok) {
				error = res.error;
				return;
			}
			error = null;
			if (res.kind === 'count') stats = res.stats;
			else if (res.kind === 'case') output = res.text;
			else {
				cleaned = res.result;
				output = res.result.text;
			}
		};
		return w;
	}

	function kill() {
		worker?.terminate();
		worker = null;
	}

	function evaluate(make: (id: number) => PreviewRequest) {
		if (pending) {
			// Still busy with stale input: replace the worker rather than queue behind it.
			clearTimeout(pending.timer);
			kill();
		}
		worker ??= spawn();
		const id = ++seq;
		pending = {
			id,
			timer: setTimeout(() => {
				if (pending?.id !== id) return;
				pending = null;
				kill();
				timedOut = true;
			}, TIME_LIMIT)
		};
		worker.postMessage(make(id));
	}

	$effect(() => {
		const t = source;
		const k = kind;
		const p = $state.snapshot(params);
		const timer = setTimeout(() => {
			evaluate((id): PreviewRequest => {
				if (k === 'count')
					return {
						id,
						kind: 'count',
						text: t,
						readingWpm: Number(p.readingWpm ?? 238),
						speakingWpm: Number(p.speakingWpm ?? 150),
						keywords: Number(p.keywords ?? 10)
					};
				if (k === 'case')
					return { id, kind: 'case', text: t, mode: String(p.mode ?? 'title') as CaseMode };
				return { id, kind: 'clean', text: t, options: cleanOptions(p) };
			});
		}, 120);
		return () => clearTimeout(timer);
	});

	onDestroy(() => {
		if (pending) clearTimeout(pending.timer);
		kill();
	});

	const n = (v: number) => v.toLocaleString();
	const shown = $derived(output.length > SHOW ? output.slice(0, SHOW) : output);
	const mode = $derived(String(params.mode ?? 'title'));
</script>

<section class="card assist" aria-label={kind === 'count' ? 'Live counts' : 'Live preview'}>
	{#if note}<p class="note"><Icon name="info" size={14} /> {note}</p>{/if}
	{#if timedOut}
		<p class="err" role="alert">
			<Icon name="triangle-exclamation-point" size={16} /> The preview took too long — the Find pattern
			may be too complex. Simplify it, or turn off “Find is a regular expression”.
		</p>
	{:else if error}
		<p class="err" role="alert"><Icon name="triangle-exclamation-point" size={16} /> {error}</p>
	{/if}

	{#if kind === 'count'}
		{#if stats}
			<dl class="tiles">
				<div class="tile big">
					<dt>Words</dt>
					<dd>{n(stats.words)}</dd>
				</div>
				<div class="tile big">
					<dt>Characters</dt>
					<dd>{n(stats.characters)}</dd>
				</div>
				<div class="tile">
					<dt>Without spaces</dt>
					<dd>{n(stats.charactersNoSpaces)}</dd>
				</div>
				<div class="tile">
					<dt>Sentences</dt>
					<dd>{n(stats.sentences)}</dd>
				</div>
				<div class="tile">
					<dt>Paragraphs</dt>
					<dd>{n(stats.paragraphs)}</dd>
				</div>
				<div class="tile">
					<dt>Reading time</dt>
					<dd>{formatSeconds(stats.readingSeconds)}</dd>
				</div>
				<div class="tile">
					<dt>Speaking time</dt>
					<dd>{formatSeconds(stats.speakingSeconds)}</dd>
				</div>
			</dl>
			<h3 class="eyebrow">Limits</h3>
			<ul class="limits">
				{#each stats.limits as l (l.id)}
					{@const over = l.used > l.limit}
					<li class:over>
						<span class="lbl">{l.label}</span>
						<span class="bar" aria-hidden="true">
							<span style:width="{Math.min(100, (l.used / l.limit) * 100)}%"></span>
						</span>
						<span class="val mono">
							{n(l.used)} / {n(l.limit)}{over ? ` · ${n(l.used - l.limit)} over` : ''}
						</span>
						{#if l.note}<span class="sub">{l.note}</span>{/if}
					</li>
				{/each}
			</ul>
			{#if stats.keywords.length}
				<h3 class="eyebrow">Top keywords</h3>
				<table class="kw">
					<thead>
						<tr><th scope="col">Word</th><th scope="col">Count</th><th scope="col">Density</th></tr>
					</thead>
					<tbody>
						{#each stats.keywords as k (k.word)}
							<tr>
								<td>{k.word}</td>
								<td class="mono">{k.count}</td>
								<td class="mono">{k.density.toFixed(1)}%</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{/if}
	{:else}
		{#if kind === 'case'}
			<div class="modes" role="group" aria-label="Case">
				{#each CASE_MODES as m (m.value)}
					<button
						type="button"
						class="mode"
						aria-pressed={mode === m.value}
						onclick={() => onparams({ ...params, mode: m.value })}
					>
						{m.label}
					</button>
				{/each}
			</div>
		{:else if cleaned}
			<p class="summary">
				<Chip>{n(cleaned.linesIn)} → {n(cleaned.linesOut)} lines</Chip>
				{#if cleaned.duplicates}<Chip tone="accent">
						{n(cleaned.duplicates)} duplicate{cleaned.duplicates === 1 ? '' : 's'} removed
					</Chip>{/if}
				{#if cleaned.empty}<Chip>{n(cleaned.empty)} empty removed</Chip>{/if}
				{#if cleaned.replacements}<Chip tone="local">{n(cleaned.replacements)} replaced</Chip>{/if}
			</p>
		{/if}
		<div class="row">
			<h3 class="eyebrow">Preview</h3>
			<CopyButton text={() => output} label="Copy result" />
		</div>
		<textarea class="input out" readonly rows="10" aria-label="Result preview" value={shown}
		></textarea>
		{#if output.length > SHOW}
			<p class="note">Showing the first {n(SHOW)} characters — the saved file has everything.</p>
		{/if}
	{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: var(--s-2);
		margin: 0;
	}
	.tile {
		padding: 10px 12px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
	}
	.tile dt {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.tile dd {
		margin: 2px 0 0;
		font-size: var(--fs-20);
		font-weight: 650;
		font-family: var(--font-mono);
	}
	.tile.big dd {
		font-size: var(--fs-24);
		color: var(--accent);
	}
	.limits {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.limits li {
		display: grid;
		grid-template-columns: minmax(130px, 1fr) minmax(80px, 2fr) auto;
		gap: 2px 10px;
		align-items: center;
		font-size: var(--fs-14);
	}
	.bar {
		height: 6px;
		border-radius: 999px;
		background: var(--tile-hover);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--local);
	}
	.over .bar span {
		background: var(--danger);
	}
	.over .val {
		color: var(--danger);
	}
	.sub {
		grid-column: 1 / -1;
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.kw {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--fs-14);
	}
	.kw th,
	.kw td {
		text-align: left;
		padding: 4px 8px;
		border-bottom: 1px solid var(--line);
	}
	.kw th {
		color: var(--muted);
		font-weight: 600;
		font-size: var(--fs-12);
	}
	.modes {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.mode {
		min-height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.mode:hover {
		border-color: var(--line-strong);
	}
	.mode[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--primary-soft);
		color: var(--accent);
		font-weight: 600;
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}
	.out {
		min-height: 120px;
		max-height: 360px;
		resize: vertical;
		background: var(--bg);
		font-size: var(--fs-14);
		line-height: 1.5;
	}
	.summary {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.note {
		display: flex;
		gap: 6px;
		align-items: center;
		font-size: var(--fs-12);
		color: var(--muted);
	}
</style>
