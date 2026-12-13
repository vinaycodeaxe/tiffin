<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { RegexMatch, RegexRequest, RegexResponse } from './regex.worker';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const TIME_LIMIT = 1500;
	const MATCH_LIMIT = 5000;
	const RENDER_LIMIT = 200_000;

	const FLAGS = [
		{ f: 'g', name: 'global', hint: 'Find every match, not just the first' },
		{ f: 'i', name: 'ignore case', hint: 'A matches a' },
		{ f: 'm', name: 'multiline', hint: '^ and $ match at line breaks' },
		{ f: 's', name: 'dot all', hint: '. also matches line breaks' },
		{ f: 'u', name: 'unicode', hint: 'Full Unicode, \\p{…} classes' },
		{ f: 'y', name: 'sticky', hint: 'Match only at lastIndex' }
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
	let view = $state<'highlight' | 'list' | 'replace'>('highlight');

	let result = $state<{
		matches: RegexMatch[];
		truncated: boolean;
		replaced: string | null;
		ms: number;
	} | null>(null);
	let error = $state<string | null>(null);
	let timedOut = $state(false);
	let busy = $state(false);

	const flagStr = $derived(
		FLAGS.filter((x) => flags[x.f])
			.map((x) => x.f)
			.join('')
	);
	const literal = $derived(`/${pattern.replace(/(^|[^\\])\//g, '$1\\/')}/${flagStr}`);

	let worker: Worker | null = null;
	let seq = 0;
	let pending: { id: number; timer: ReturnType<typeof setTimeout> } | null = null;

	function spawn(): Worker {
		const w = new Worker(new URL('./regex.worker.ts', import.meta.url), {
			type: 'module',
			name: 'tiffin-regex'
		});
		w.onmessage = (e: MessageEvent<RegexResponse>) => {
			if (!pending || e.data.id !== pending.id) return;
			clearTimeout(pending.timer);
			pending = null;
			busy = false;
			timedOut = false;
			if (e.data.ok) {
				error = null;
				result = {
					matches: e.data.matches,
					truncated: e.data.truncated,
					replaced: e.data.replaced,
					ms: e.data.ms
				};
			} else {
				error = e.data.error.replace(/^Invalid regular expression: /, '');
				result = null;
			}
		};
		return w;
	}

	function kill() {
		worker?.terminate();
		worker = null;
	}

	function evaluate(req: Omit<RegexRequest, 'id'>) {
		if (pending) {
			// The worker is still busy with stale input — replace it rather than queue behind it.
			clearTimeout(pending.timer);
			kill();
		}
		worker ??= spawn();
		const id = ++seq;
		busy = true;
		pending = {
			id,
			timer: setTimeout(() => {
				if (pending?.id !== id) return;
				pending = null;
				busy = false;
				kill();
				timedOut = true;
				result = null;
				error = null;
			}, TIME_LIMIT)
		};
		worker.postMessage({ ...req, id } satisfies RegexRequest);
	}

	$effect(() => {
		const req = {
			pattern,
			flags: flagStr,
			text,
			replacement: view === 'replace' ? replacement : null,
			limit: MATCH_LIMIT
		};
		if (!pattern) {
			result = null;
			error = null;
			timedOut = false;
			return;
		}
		const t = setTimeout(() => evaluate(req), 120);
		return () => clearTimeout(t);
	});

	onDestroy(() => {
		if (pending) clearTimeout(pending.timer);
		kill();
	});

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
		pattern = p.pattern;
		for (const x of FLAGS) flags[x.f] = p.flags.includes(x.f);
	}
</script>

<div class="studio">
	<div class="card pane">
		<label class="field">
			<span class="label">Pattern</span>
			<div class="pattern" class:bad={!!error || timedOut}>
				<span class="slash" aria-hidden="true">/</span>
				<input
					class="mono"
					bind:value={pattern}
					spellcheck="false"
					autocomplete="off"
					autocapitalize="off"
					aria-invalid={!!error || timedOut}
					aria-describedby="regex-status"
					placeholder="type a pattern…"
				/>
				<span class="slash" aria-hidden="true">/{flagStr}</span>
			</div>
		</label>

		<fieldset class="flags">
			<legend class="label">Flags</legend>
			{#each FLAGS as x (x.f)}
				<button
					type="button"
					class="flag"
					aria-pressed={flags[x.f]}
					title={x.hint}
					onclick={() => (flags[x.f] = !flags[x.f])}
				>
					<span class="mono">{x.f}</span>
					{x.name}
				</button>
			{/each}
		</fieldset>

		<div class="presets" aria-label="Common patterns">
			<span class="label">Try</span>
			{#each PRESETS as p (p.label)}
				<button type="button" class="preset" onclick={() => usePreset(p)}>{p.label}</button>
			{/each}
		</div>

		<p id="regex-status" class="status" aria-live="polite">
			{#if timedOut}
				<Icon name="triangle-exclamation-point" size={16} />
				<span>
					Stopped after {TIME_LIMIT / 1000}s — this pattern backtracks catastrophically on this text
					(look for nested quantifiers like <code>(a+)+</code>). Your page stayed responsive because
					it runs in a sandboxed worker.
				</span>
			{:else if error}
				<Icon name="triangle-exclamation-point" size={16} />
				<span>{error}</span>
			{:else if result}
				<Icon name="circle-check" size={16} />
				<span>
					{result.matches.length.toLocaleString()}{result.truncated ? '+' : ''} match{result.matches
						.length === 1
						? ''
						: 'es'} · {result.ms < 1 ? '<1' : Math.round(result.ms)} ms
				</span>
			{:else if busy}
				<span>Matching…</span>
			{/if}
		</p>

		<label class="field grow">
			<span class="label">Test text</span>
			<textarea class="input" bind:value={text} rows="10" spellcheck="false"></textarea>
		</label>
	</div>

	<div class="card pane">
		<div class="row">
			<Segmented
				label="Result view"
				bind:value={view}
				options={[
					{ value: 'highlight', label: 'Highlight', icon: 'eye' },
					{ value: 'list', label: 'Groups', icon: 'layers' },
					{ value: 'replace', label: 'Replace', icon: 'repeat' }
				]}
			/>
			<CopyButton text={literal} label="Copy regex" />
		</div>

		{#if view === 'highlight'}
			<pre
				class="out"
				aria-label="Text with matches highlighted">{#each segments as s, i (i)}{#if s.match !== null}<mark
							class:alt={s.match % 2 === 1}>{s.text}</mark
						>{:else}{s.text}{/if}{/each}</pre>
			{#if text.length > RENDER_LIMIT}<p class="muted small">
					Showing the first {RENDER_LIMIT.toLocaleString()} characters.
				</p>{/if}
		{:else if view === 'list'}
			{#if result?.matches.length}
				<ol class="matches">
					{#each result.matches.slice(0, 500) as m, i (i)}
						<li>
							<div class="m-head">
								<span class="mono idx">#{i + 1}</span>
								<code class="val">{m.value || '(empty)'}</code>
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
						Showing 500 of {result.matches.length.toLocaleString()}.
					</p>{/if}
			{:else}
				<p class="muted">No matches yet.</p>
			{/if}
		{:else}
			<label class="field">
				<span class="label">
					Replace with <span class="muted">— use $1, $&lt;name&gt;, $&amp;</span>
				</span>
				<input class="input mono" bind:value={replacement} spellcheck="false" autocomplete="off" />
			</label>
			<pre class="out">{result?.replaced ?? text}</pre>
			<div class="row end">
				<CopyButton text={() => result?.replaced ?? ''} label="Copy output" />
			</div>
		{/if}

		<p class="muted small note">
			<Chip tone="local" icon="shield-check">Sandboxed</Chip> Patterns run in an isolated worker with
			a {TIME_LIMIT / 1000}-second limit. Nothing is sent anywhere.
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
		grid-template-columns: max-content 1fr;
		gap: 2px 12px;
		margin: 6px 0 0;
		font-size: var(--fs-14);
	}
	dt {
		color: var(--muted);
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
</style>
