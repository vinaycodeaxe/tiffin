<script lang="ts">
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { sizeError, type RegexOptions } from '@tiffin/tools/lib/regex';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { GuardedWorker } from '#lib/guarded-worker.js';
	import type { RegexRequest, RegexResponse } from './regex.worker';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	const TIME_LIMIT = 1500;
	const RENDER_LIMIT = 200_000;

	const FLAGS = [
		{ f: 'g', name: uiLabel('global'), hint: 'Find every match, not just the first' },
		{ f: 'i', name: uiLabel('ignore case'), hint: 'A matches a' },
		{ f: 'm', name: uiLabel('multiline'), hint: '^ and $ match at line breaks' },
		{ f: 's', name: uiLabel('dot all'), hint: '. also matches line breaks' },
		{ f: 'u', name: uiLabel('unicode'), hint: 'Full Unicode, \\p{…} classes' },
		{ f: 'y', name: uiLabel('sticky'), hint: 'Match only at lastIndex' }
	] as const;

	const PRESETS = [
		{ label: 'Email', pattern: '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+', flags: 'g' },
		{ label: 'URL', pattern: 'https?:\\/\\/[^\\s<>"]+', flags: 'g' },
		{
			label: 'Date (ISO)',
			pattern: '(?<year>\\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\\d|3[01])',
			flags: 'g'
		},
		{
			label: 'IPv4',
			pattern: '\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\b',
			flags: 'g'
		},
		{ label: 'Hex colour', pattern: '#(?:[0-9a-f]{3}){1,2}\\b', flags: 'gi' },
		{
			label: 'UUID',
			pattern: '\\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\b',
			flags: 'gi'
		},
		{ label: 'Hashtag', pattern: '#[\\p{L}\\p{N}_]+', flags: 'gu' }
	];

	let pattern = $state(PRESETS[2]!.pattern);
	let flags = $state<Record<string, boolean>>({
		g: true,
		i: false,
		m: false,
		s: false,
		u: false,
		y: false
	});
	let text = $state(
		`Order #A-1042 shipped 2025-03-14 to priya.k@example.com.\nInvoice 2025-04-01 sent to billing@tiffin.example; see https://example.com/orders/1042.\nRetry window closes 2025-13-40 (not a real date).\nServer 192.168.1.20 → colour #84cc16 · id 3f2b9c1e-7a10-4c2b-9f5e-0d6a4b1c8e22`
	);
	let replacement = $state('$<day>/$<month>/$<year>');
	let view = $state<RegexOptions['view']>('highlight');
	let literal = $state(false);

	let result = $state.raw<Extract<RegexResponse, { ok: true }> | null>(null);
	let error = $state<UiMessage | null>(null);
	let timedOut = $state(false);
	let busy = $state(false);

	const flagStr = $derived(
		FLAGS.filter((x) => flags[x.f])
			.map((x) => x.f)
			.join('')
	);
	let revision = 0;
	const runner = new GuardedWorker<RegexRequest, RegexResponse>(
		() =>
			new Worker(new URL('./regex.worker.ts', import.meta.url), {
				type: 'module',
				name: 'tiffin-regex'
			}),
		{ limit: TIME_LIMIT }
	);

	onMount(() => runner.warm());

	async function evaluate(req: RegexOptions, version: number) {
		busy = true;
		const out = await runner.run((id) => ({ ...req, id }));
		if (version !== revision || out.status === 'superseded') return;
		busy = false;
		timedOut = out.status === 'timeout';
		if (out.status === 'timeout') {
			result = null;
			error = null;
			return;
		}
		if (out.status === 'failed') {
			error = out.error;
			result = null;
			return;
		}
		const res = out.response;
		if (res.ok) {
			error = null;
			result = res;
		} else {
			error = res.error.replace(/^Invalid regular expression: /, '');
			result = null;
		}
	}

	$effect(() => {
		const version = ++revision;
		const req: RegexOptions = {
			pattern,
			literal,
			flags: flagStr,
			text,
			view,
			replacement: view === 'replace' ? replacement : ''
		};
		result = null;
		busy = false;
		timedOut = false;
		const problem = sizeError(req);
		error = problem;
		if (!pattern || problem) {
			runner.dispose();
			return;
		}
		const t = setTimeout(() => void evaluate(req, version), 120);
		return () => clearTimeout(t);
	});

	onDestroy(() => runner.dispose());

	type Segment = { text: string; match: number | null };
	const segments = $derived.by((): Segment[] => {
		const shown = text.slice(0, RENDER_LIMIT);
		if (!result?.matches.length) return [{ text: shown, match: null }];
		const out: Segment[] = [];
		let at = 0;
		result.matches.forEach((m, i) => {
			if (m.index >= shown.length) return;
			if (m.index > at) out.push({ text: shown.slice(at, m.index), match: null });
			if (m.end > m.index)
				out.push({ text: shown.slice(m.index, Math.min(m.end, shown.length)), match: i });
			at = Math.max(at, m.end);
		});
		if (at < shown.length) out.push({ text: shown.slice(at), match: null });
		return out;
	});

	function usePreset(p: (typeof PRESETS)[number]) {
		literal = false;
		pattern = p.pattern;
		for (const x of FLAGS) flags[x.f] = p.flags.includes(x.f);
	}
</script>

<div class="studio">
	<div class="card pane">
		<label class="field">
			<span class="label">{tr('Pattern')}</span>
			<div class="pattern" class:bad={!!error || timedOut}>
				<span class="slash" aria-hidden="true">/</span>
				<input
					dir="ltr"
					class="mono"
					bind:value={pattern}
					spellcheck="false"
					autocomplete="off"
					autocapitalize="off"
					aria-invalid={!!error || timedOut}
					aria-describedby="regex-status"
					placeholder={tr('type a pattern…')}
				/>
				<span class="slash" aria-hidden="true">/{flagStr}</span>
			</div>
		</label>

		<div class="row">
			<label class="literal">
				<input type="checkbox" bind:checked={literal} />
				{tr('Literal text (escape pattern)')}
			</label>
			<Button size="sm" variant="ghost" onclick={() => (pattern = text = replacement = '')}>
				{tr('Clear')}
			</Button>
		</div>

		<fieldset class="flags">
			<legend class="label">{tr('Flags')}</legend>
			{#each FLAGS as x (x.f)}
				<button
					type="button"
					class="flag"
					aria-pressed={flags[x.f]}
					title={tr(x.hint)}
					onclick={() => (flags[x.f] = !flags[x.f])}
				>
					<span class="mono">{x.f}</span>
					{tr(x.name)}
				</button>
			{/each}
		</fieldset>

		<div class="presets" aria-label={tr('Common patterns')}>
			<span class="label">{tr('Try')}</span>
			{#each PRESETS as p (p.label)}
				<button type="button" class="preset" onclick={() => usePreset(p)}>{tr(p.label)}</button>
			{/each}
		</div>

		<p id="regex-status" class="status" aria-live="polite">
			{#if timedOut}
				<Icon name="triangle-exclamation-point" size={16} />
				<span>
					{tr(
						'Stopped after {value}s — this pattern backtracks catastrophically on this text (look for nested quantifiers like',
						{ value: TIME_LIMIT / 1000 }
					)} <code>(a+)+</code>{tr(
						'). Your page stayed responsive because it runs in a sandboxed worker.'
					)}
				</span>
			{:else if error}
				<Icon name="triangle-exclamation-point" size={16} />
				<span>{tr(error)}</span>
			{:else if result}
				<Icon name="circle-check" size={16} />
				<span>
					{tr(
						result.matches.length === 1
							? '{count}{value} match · {value3} ms'
							: '{count}{value} matches · {value3} ms',
						{
							count: result.matches.length.toLocaleString(language.intl),
							value: result.truncated ? '+' : '',
							value3: result.ms < 1 ? '<1' : Math.round(result.ms)
						}
					)}
				</span>
			{:else if busy}
				<span>{tr('Matching…')}</span>
			{/if}
		</p>

		<label class="field grow">
			<span class="label">{tr('Test text')}</span>
			<textarea
				dir="ltr"
				class="input"
				bind:value={text}
				rows="10"
				autocomplete="off"
				spellcheck="false"></textarea>
		</label>
	</div>

	<div class="card pane">
		<div class="row">
			<Segmented
				label={tr('Result view')}
				bind:value={view}
				options={[
					{ value: 'highlight', label: 'Highlight', icon: 'eye' },
					{ value: 'list', label: 'Groups', icon: 'layers' },
					{ value: 'replace', label: 'Replace', icon: 'repeat' },
					{ value: 'split', label: 'Split', icon: 'scissors' }
				]}
			/>
			<CopyButton text={result?.source ?? ''} label={tr('Copy regex')} />
		</div>
		{#if literal && result}
			<code class="val">{result.source}</code>
		{/if}
		{#if result?.truncated}
			<p role="status">
				{tr(
					'Only the first 5,000 matches are shown. Shorten the input to replace or export all matches.'
				)}
			</p>
		{/if}

		{#if view === 'highlight'}
			<pre
				class="out"
				aria-label={tr(
					'Text with matches highlighted'
				)}>{#each segments as s, i (i)}{#if s.match !== null}<mark class:alt={s.match % 2 === 1}
							>{s.text}</mark
						>{:else}{s.text}{/if}{/each}</pre>
			{#if text.length > RENDER_LIMIT}<p class="muted small">
					{tr('Showing the first {RENDER_LIMIT} characters.', {
						RENDER_LIMIT: RENDER_LIMIT.toLocaleString(language.intl)
					})}
				</p>{/if}
		{:else if view === 'list'}
			{#if result?.matches.length}
				{#if result.list}
					<PrivateDownload
						file={makeFile('matches.json', 'application/json', result.list)}
						label={tr('Download matches JSON')}
					/>
					<p class="muted small">
						{tr('All matches and groups. Offsets count UTF-16 units from zero, excluding the end.')}
					</p>
				{/if}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
				<ol class="matches" tabindex="0" aria-label={tr('Matched groups')}>
					{#each result.matches.slice(0, 500) as m, i (i)}
						<li>
							<div class="m-head">
								<span class="mono idx">#{i + 1}</span>
								<code class="val">{m.value || tr('(empty)')}</code>
								<span class="muted mono small">@{m.index}</span>
							</div>
							{#if m.named}
								<dl>
									{#each Object.entries(m.named) as [k, v] (k)}<dt class="mono">{k}</dt>
										<dd><code>{v ?? '—'}</code></dd>{/each}
								</dl>
							{:else if m.groups.length}
								<dl>
									{#each m.groups as g, gi (gi)}<dt class="mono">${gi + 1}</dt>
										<dd><code>{g ?? '—'}</code></dd>{/each}
								</dl>
							{/if}
						</li>
					{/each}
				</ol>
				{#if result.matches.length > 500}<p class="muted small">
						{tr('Showing 500 of {count}.', {
							count: result.matches.length.toLocaleString(language.intl)
						})}
					</p>{/if}
			{:else}
				<p class="muted">{tr('No matches yet.')}</p>
			{/if}
		{:else if view === 'split'}
			<p class="muted small">
				{tr(
					'JavaScript split uses every separator, even without g. Captures are included; unmatched captures appear as null. Up to 5,001 items.'
				)}
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
			<pre class="out" role="region" tabindex="0" aria-label={tr('Split output')}>{result?.split ??
					''}</pre>
			<div class="row end">
				<CopyButton text={result?.split ?? ''} label={tr('Copy split JSON')} />
			</div>
		{:else}
			<label class="field">
				<span class="label">
					{tr('Replace with')} <span class="muted">{tr('— use $1, $<name>, $&')}</span>
				</span>
				<input
					dir="ltr"
					class="input mono"
					bind:value={replacement}
					spellcheck="false"
					autocomplete="off"
				/>
			</label>
			<pre class="out">{result?.replaced ?? ''}</pre>
			<div class="row end">
				<CopyButton text={result?.replaced ?? ''} label={tr('Copy output')} />
			</div>
		{/if}

		<p class="muted small note">
			<Chip tone="local" icon="shield-check">{tr('Sandboxed')}</Chip>
			{tr(
				'Patterns run in an isolated worker with a {value}-second limit. Nothing is sent anywhere.',
				{ value: TIME_LIMIT / 1000 }
			)}
		</p>
	</div>
</div>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 960px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
	}
	.pane {
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.grow {
		flex: 1;
	}
	.grow textarea {
		flex: 1;
		min-height: 220px;
	}
	.label {
		font-size: var(--fs-12);
		font-weight: 600;
		color: var(--muted);
		letter-spacing: 0.02em;
	}
	.pattern {
		display: flex;
		align-items: center;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		padding: 0 12px;
		min-height: 48px;
		font-family: var(--font-mono);
	}
	.pattern:focus-within {
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	.pattern.bad {
		border-color: var(--danger);
	}
	.pattern input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		padding: 10px 4px;
		font-size: var(--fs-16);
		outline: none;
	}
	.literal {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		font-size: var(--fs-14);
	}
	.literal input {
		width: 24px;
		height: 24px;
		accent-color: var(--accent);
	}
	.slash {
		color: var(--muted);
		font-size: var(--fs-16);
	}
	.flags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		border: 0;
		padding: 0;
		margin: 0;
	}
	.flags legend {
		margin-bottom: 6px;
	}
	.flag,
	.preset {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-12);
		cursor: pointer;
	}
	.flag[aria-pressed='true'] {
		border-color: var(--primary);
		color: var(--text);
		background: var(--primary-soft);
	}
	.flag .mono {
		font-weight: 700;
		color: var(--accent);
	}
	.preset:hover,
	.flag:hover {
		color: var(--text);
		border-color: var(--line-strong);
	}
	.presets {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.status {
		display: flex;
		overflow-wrap: anywhere;
		gap: 8px;
		align-items: flex-start;
		min-height: 24px;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.row.end {
		justify-content: flex-end;
	}
	.out {
		margin: 0;
		padding: var(--s-3);
		min-height: 220px;
		max-height: 460px;
		overflow: auto;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		white-space: pre-wrap;
		word-break: break-word;
		font-size: var(--fs-14);
		line-height: 1.6;
	}
	mark {
		background: color-mix(in srgb, var(--primary) 32%, transparent);
		color: inherit;
		border-radius: 3px;
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--primary) 60%, transparent);
	}
	mark.alt {
		background: color-mix(in srgb, var(--accent) 26%, transparent);
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.matches {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		max-height: 460px;
		overflow: auto;
	}
	.matches li {
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--bg);
	}
	.m-head {
		display: flex;
		align-items: baseline;
		gap: 8px;
		flex-wrap: wrap;
	}
	.idx {
		color: var(--muted);
		font-size: var(--fs-12);
	}
	.val {
		color: var(--accent);
		word-break: break-all;
	}
	dl {
		display: grid;
		grid-template-columns: fit-content(45%) minmax(0, 1fr);
		gap: 2px 12px;
		margin: 6px 0 0;
		font-size: var(--fs-14);
	}
	dt {
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	dd {
		margin: 0;
		word-break: break-all;
	}
	.small {
		font-size: var(--fs-12);
	}
	.note {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		margin-top: auto;
	}
	@media (pointer: coarse) {
		.flag,
		.preset {
			min-height: 44px;
		}
	}
</style>
