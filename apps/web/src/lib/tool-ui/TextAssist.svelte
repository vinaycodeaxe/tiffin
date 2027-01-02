<script lang="ts">
	import { phrase, uiLabel, type UiMessage } from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import {
		CASE_MODES,
		cleanOptions,
		countOptions,
		formatSeconds,
		type CaseMode,
		type CleanResult,
		type TextStats
	} from '@tiffin/tools/lib/text';
	import { GuardedWorker } from '#lib/guarded-worker.js';
	import type { AssistProps } from './assist';
	import type { PreviewRequest, PreviewResponse } from './text-preview.worker';
	import Chip from '#lib/ui/Chip.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files, params, onparams, tool, text }: AssistProps = $props();

	/** Runaway regular expressions are stopped after this long (the worker's first load doesn't count). */
	const TIME_LIMIT = 1500;
	const SHOW = 100_000;
	const kind = $derived(
		tool?.id === 'text.count' ? 'count' : tool?.id === 'text.case' ? 'case' : 'clean'
	);

	let source = $state('');
	let note = $state<UiMessage | null>(null);
	let stats = $state<TextStats | null>(null);
	let output = $state('');
	let cleaned = $state<CleanResult | null>(null);
	let error = $state<UiMessage | null>(null);
	let timedOut = $state(false);
	let busy = $state(false);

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
			note = uiLabel(
				'This file is large, so there is no live preview. The tool can still process it.'
			);
			return;
		}
		let stale = false;
		void f.blob.text().then((t) => {
			if (stale) return;
			source = t.replace(/^\uFEFF/, '');
			note =
				count > 1
					? phrase('This preview shows “{name}”. All {count} files will be processed.', {
							name: f.name,
							count
						})
					: null;
		});
		return () => {
			stale = true;
		};
	});

	const preview = new GuardedWorker<PreviewRequest, PreviewResponse>(
		() =>
			new Worker(new URL('./text-preview.worker.ts', import.meta.url), {
				type: 'module',
				name: 'tiffin-text-preview'
			}),
		{ limit: TIME_LIMIT }
	);

	onMount(() => preview.warm());

	async function evaluate(make: (id: number) => PreviewRequest) {
		busy = true;
		const out = await preview.run(make);
		if (out.status === 'superseded') return;
		busy = false;
		timedOut = out.status === 'timeout';
		if (out.status === 'timeout') return;
		if (out.status === 'failed') {
			error = out.error;
			return;
		}
		const res = out.response;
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
	}

	$effect(() => {
		const t = source;
		const k = kind;
		const p = $state.snapshot(params);
		const timer = setTimeout(() => {
			void evaluate((id): PreviewRequest => {
				if (k === 'count') return { id, kind: 'count', text: t, options: countOptions(p) };
				if (k === 'case')
					return { id, kind: 'case', text: t, mode: String(p.mode ?? 'title') as CaseMode };
				return { id, kind: 'clean', text: t, options: cleanOptions(p) };
			});
		}, 120);
		return () => clearTimeout(timer);
	});

	onDestroy(() => preview.dispose());

	const n = (v: number) => v.toLocaleString(language.intl);
	const shown = $derived(output.length > SHOW ? output.slice(0, SHOW) : output);
	const mode = $derived(String(params.mode ?? 'title'));
</script>

<section class="card assist" aria-label={kind === 'count' ? tr('Live counts') : tr('Live preview')}>
	{#if note}<p class="note"><Icon name="info" size={14} /> {tr(note)}</p>{/if}
	{#if timedOut}
		<p class="err" role="alert">
			<Icon name="triangle-exclamation-point" size={16} />
			{tr(
				'The preview took too long — the Find pattern may be too complex. Simplify it, or turn off “Find is a regular expression”.'
			)}
		</p>
	{:else if error}
		<p class="err" role="alert"><Icon name="triangle-exclamation-point" size={16} /> {tr(error)}</p>
	{/if}

	{#if kind === 'count'}
		{#if stats}
			<dl class="tiles">
				<div class="tile big">
					<dt>{tr('Words')}</dt>
					<dd>{n(stats.words)}</dd>
				</div>
				<div class="tile big">
					<dt>{tr('Characters')}</dt>
					<dd>{n(stats.characters)}</dd>
				</div>
				<div class="tile">
					<dt>{tr('Without spaces')}</dt>
					<dd>{n(stats.charactersNoSpaces)}</dd>
				</div>
				<div class="tile">
					<dt>{tr('Sentences')}</dt>
					<dd>{n(stats.sentences)}</dd>
				</div>
				<div class="tile">
					<dt>{tr('Paragraphs')}</dt>
					<dd>{n(stats.paragraphs)}</dd>
				</div>
				<div class="tile">
					<dt>{tr('Reading time')}</dt>
					<dd><bdi>{formatSeconds(stats.readingSeconds)}</bdi></dd>
				</div>
				<div class="tile">
					<dt>{tr('Speaking time')}</dt>
					<dd><bdi>{formatSeconds(stats.speakingSeconds)}</bdi></dd>
				</div>
			</dl>
			{#if stats.detail}
				<h3 class="eyebrow">{tr('Line detail')}</h3>
				<p class="muted">
					{tr('{lines} {value} · {blank} blank. Each nonblank line is one paragraph.', {
						lines: n(stats.detail.lines),
						value: stats.detail.lines === 1 ? tr('line') : tr('lines'),
						blank: n(stats.detail.blank)
					})}
					{#if stats.detail.lines > stats.detail.rows.length}{tr('First {count} lines shown.', {
							count: stats.detail.rows.length
						})}{/if}
				</p>
				{#if stats.detail.rows.length}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling for longer reports) -->
					<div
						class="detail"
						role="region"
						aria-label={tr('Line and paragraph counts')}
						tabindex="0"
					>
						<table class="kw">
							<thead>
								<tr>
									<th scope="col">{tr('Line')}</th><th scope="col">{tr('Paragraph')}</th><th
										scope="col"
									>
										{tr('Words')}
									</th><th scope="col">{tr('Characters')}</th>
								</tr>
							</thead>
							<tbody>
								{#each stats.detail.rows as row, i (i)}
									<tr>
										<th scope="row">{i + 1}</th>
										<td>{row.paragraph ?? '-'}</td><td>{n(row.words)}</td><td>
											{n(row.characters)}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			{/if}
			{#if stats.limits.length}
				<h3 class="eyebrow">{tr('Limits')}</h3>
				<ul class="limits">
					{#each stats.limits as l (l.id)}
						{@const over = l.used > l.limit}
						<li class:over>
							<span class="lbl">{tr(l.label)}</span>
							<span class="bar" aria-hidden="true">
								<span style:width="{Math.min(100, (l.used / l.limit) * 100)}%"></span>
							</span>
							<span class="val mono">
								{n(l.used)} / {n(l.limit)}{over
									? ' ' + tr('· {used} over', { used: n(l.used - l.limit) })
									: ''}
							</span>
							{#if l.note}<span class="sub">{tr(l.note)}</span>{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if stats.keywords.length}
				<h3 class="eyebrow">{tr('Top keywords')}</h3>
				<table class="kw">
					<thead>
						<tr>
							<th scope="col">{tr('Word')}</th><th scope="col">{tr('Count')}</th><th scope="col">
								{tr('Density')}
							</th>
						</tr>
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
		{:else if busy && source}
			<p class="muted">{tr('Counting…')}</p>
		{/if}
	{:else}
		{#if kind === 'case'}
			<div class="modes" role="group" aria-label={tr('Case')}>
				{#each CASE_MODES as m (m.value)}
					<button
						type="button"
						class="mode"
						aria-pressed={mode === m.value}
						onclick={() => onparams({ ...params, mode: m.value })}
					>
						{tr(m.label)}
					</button>
				{/each}
			</div>
		{:else if cleaned}
			<p class="summary">
				<Chip>
					{tr('{linesIn} → {linesOut} lines', {
						linesIn: n(cleaned.linesIn),
						linesOut: n(cleaned.linesOut)
					})}
				</Chip>
				{#if cleaned.duplicates}<Chip tone="accent">
						{tr(
							cleaned.duplicates === 1
								? '{duplicates} duplicate removed'
								: '{duplicates} duplicates removed',
							{ duplicates: n(cleaned.duplicates) }
						)}
					</Chip>{/if}
				{#if cleaned.empty}<Chip>
						{tr('{empty} empty removed', { empty: n(cleaned.empty) })}
					</Chip>{/if}
				{#if cleaned.replacements}<Chip tone="local">
						{tr('{replacements} replaced', { replacements: n(cleaned.replacements) })}
					</Chip>{/if}
			</p>
		{/if}
		<div class="row">
			<h3 class="eyebrow">{tr('Preview')}</h3>
			<CopyButton text={() => output} label={tr('Copy result')} />
		</div>
		<textarea
			dir="auto"
			class="input out"
			readonly
			rows="10"
			aria-label={tr('Result preview')}
			value={shown}></textarea>
		{#if output.length > SHOW}
			<p class="note">
				{tr('Showing the first {SHOW} characters — the saved file has everything.', {
					SHOW: n(SHOW)
				})}
			</p>
		{/if}
	{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
	.detail {
		overflow: auto;
		max-height: 18rem;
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
	@media (max-width: 540px) {
		.limits li {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.bar {
			grid-column: 1 / -1;
			grid-row: 2;
		}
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
		text-align: start;
		padding: 4px 8px;
		border-bottom: 1px solid var(--line);
	}
	.kw td {
		overflow-wrap: anywhere;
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
