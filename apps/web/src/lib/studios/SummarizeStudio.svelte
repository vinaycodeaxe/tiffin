<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { messageDetail, type TFile, type UiMessage } from '@tiffin/core';

	import {
		builtinAi,
		explainAiError,
		subtitlesToText,
		summarizeLong,
		type Availability,
		type BuiltinAi,
		type Progress,
		type SummarizerOptions,
		type SummaryLength,
		type SummaryType
	} from '@tiffin/tools/lib/builtin-ai';
	import { download } from '#lib/files.js';
	import { readDocument, TEXT_ACCEPT } from './read-document.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	let ai = $state.raw<BuiltinAi | null>(null);
	let type = $state<SummaryType>('key-points');
	let length = $state<SummaryLength>('medium');
	let context = $state('');
	let input = $state('');
	let output = $state('');
	let fileName = $state<string | null>(null);
	let model = $state<Availability | 'checking' | null>(null);
	let busy = $state(false);
	let reading = $state(false);
	let progress = $state<Progress | null>(null);
	let downloading = $state<number | null>(null);
	let error = $state<UiMessage | null>(null);
	let controller: AbortController | null = null;

	onMount(() => {
		ai = builtinAi();
		const first = files[0];
		if (first) void load(first);
	});

	onDestroy(() => controller?.abort());

	// English, which every summarizer has: asking for a language it lacks (Spanish and Japanese aren't
	// everywhere) makes Chrome warn in the console and report the whole summarizer unavailable.
	const options = $derived<SummarizerOptions>({
		type,
		length,
		format: 'plain-text',
		expectedInputLanguages: ['en'],
		outputLanguage: 'en'
	});

	$effect(() => {
		const api = ai?.summarizer;
		const o = options;
		if (!api) {
			model = null;
			return;
		}
		let stale = false;
		model = 'checking';
		api
			.availability(o)
			.then((a) => !stale && (model = a))
			.catch(() => !stale && (model = 'unavailable'));
		return () => {
			stale = true;
		};
	});

	async function load(file: File | TFile) {
		error = null;
		reading = true;
		try {
			const text = await readDocument(file);
			input = /\.(srt|vtt)$/i.test(file.name) ? subtitlesToText(text) : text;
			fileName = file.name;
			output = '';
		} catch (e) {
			error = messageDetail(e);
		} finally {
			reading = false;
		}
	}

	async function run() {
		const api = ai?.summarizer;
		if (!api || !input.trim()) return;
		error = null;
		output = '';
		busy = true;
		controller = new AbortController();
		const signal = controller.signal;
		try {
			output = await summarizeLong(
				(o) =>
					api.create({
						...o,
						signal,
						monitor: (m) => m.addEventListener('downloadprogress', (e) => (downloading = e.loaded))
					}),
				input.trim(),
				$state.snapshot(options),
				{
					context: context.trim() || undefined,
					signal,
					onProgress: (p) => {
						downloading = null;
						progress = p;
					}
				}
			);
		} catch (e) {
			if ((e as Error).name !== 'AbortError') error = explainAiError(e);
		} finally {
			busy = false;
			progress = null;
			downloading = null;
			controller = null;
		}
	}

	function save() {
		const base = (fileName ?? 'text').replace(/\.[^.]+$/, '');
		download({
			name: `${base}.summary.txt`,
			type: 'text/plain',
			blob: new Blob([output], { type: 'text/plain;charset=utf-8' })
		});
	}

	const words = $derived(input.trim() ? input.trim().split(/\s+/).length : 0);
	const unsupported = $derived(ai !== null && !ai.summarizer);
</script>

<div class="studio">
	{#if unsupported}
		<div class="card notice" role="note">
			<Icon name="info" size={20} />
			<div>
				<p><strong>{tr('Summaries need Google Chrome on a computer.')}</strong></p>
				<p class="muted">
					{tr(
						"This tool uses Gemini Nano, the model built into Chrome 138 or newer on Windows, macOS, Linux and ChromeOS. This browser doesn't include it — and Tiffin never sends your text to an online AI — so summarizing isn't possible here. Open this page in Chrome to use it."
					)}
				</p>
			</div>
		</div>
	{/if}

	<div class="grid">
		<section class="card pane" aria-labelledby="sum-in-h">
			<h2 id="sum-in-h" class="h">{tr('Text')}</h2>
			<label class="field">
				<span class="visually-hidden">{tr('Text to summarize')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="12"
					bind:value={input}
					placeholder={tr('Paste an article, notes or a transcript…')}
					spellcheck="false"></textarea>
			</label>
			<p class="muted small">
				{tr('{words} words{value}', {
					words: words.toLocaleString('en-IN'),
					value: fileName ? ` · ${fileName}` : ''
				})}
			</p>
			<DropZone
				onfiles={(f: File[]) => f[0] && void load(f[0])}
				accept={TEXT_ACCEPT}
				multiple={false}
				title={tr('Or add a document')}
				hint={tr('.txt, .md, subtitles or PDF')}
			/>
		</section>

		<section class="card pane" aria-labelledby="sum-out-h">
			<h2 id="sum-out-h" class="h">{tr('Summary')}</h2>
			<Segmented
				label={tr('Kind of summary')}
				size="sm"
				bind:value={type}
				options={[
					{ value: 'key-points', label: 'Key points' },
					{ value: 'tldr', label: 'TL;DR' },
					{ value: 'teaser', label: 'Teaser' },
					{ value: 'headline', label: 'Headline' }
				]}
			/>
			<Segmented
				label={tr('Length')}
				size="sm"
				bind:value={length}
				options={[
					{ value: 'short', label: 'Short' },
					{ value: 'medium', label: 'Medium length' },
					{ value: 'long', label: 'Long' }
				]}
			/>
			<label class="field">
				<span class="label">{tr('What is this text? (optional)')}</span>
				<input
					class="input"
					bind:value={context}
					placeholder={tr('e.g. a research paper for students')}
					autocomplete="off"
				/>
			</label>
			<div class="actions">
				<Button
					variant="primary"
					icon="scroll-text"
					onclick={run}
					{busy}
					disabled={!ai?.summarizer || !input.trim() || busy || reading || model === 'unavailable'}
				>
					{tr('Summarize')}
				</Button>
				{#if busy}<Button variant="ghost" icon="square" onclick={() => controller?.abort()}>
						{tr('Stop')}
					</Button>{/if}
			</div>
			<div class="status" aria-live="polite">
				{#if reading}
					<p class="muted">{tr('Reading the file…')}</p>
				{:else if downloading !== null}
					<p class="muted">
						{tr('Chrome is downloading its AI model… {downloading}%', {
							downloading: Math.round(downloading * 100)
						})}
					</p>
				{:else if progress && progress.total > 1}
					<p class="muted">
						{tr('Summarizing part {value} of {total}…', {
							value: progress.done + 1,
							total: progress.total
						})}
					</p>
				{:else if model === 'downloadable'}
					<p class="muted small">
						{tr('Chrome will download its AI model the first time (once).')}
					</p>
				{:else if model === 'unavailable'}
					<p class="err">
						{tr(
							"Chrome's summarizer isn't available on this device (it needs a capable GPU or 16 GB of memory, and free disk space)."
						)}
					</p>
				{/if}
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(error)}
					</p>{/if}
			</div>
			{#if output}
				<div class="out" data-testid="summary">{output}</div>
				<div class="actions">
					<CopyButton text={output} label={tr('Copy')} size="md" />
					<Button icon="download" onclick={save}>{tr('Download')}</Button>
				</div>
			{/if}
			<p class="muted small">
				<Icon name="shield-check" size={14} />
				{tr(
					'Summarized by Chrome on this device. Chrome downloads and manages the model itself; your text is never sent anywhere.'
				)}
			</p>
		</section>
	</div>
</div>

<style>
	.studio {
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.notice {
		display: flex;
		gap: var(--s-3);
		padding: var(--s-4) var(--s-5);
		border-color: color-mix(in srgb, var(--warning) 45%, var(--line));
		color: var(--warning);
	}
	.notice p {
		color: var(--text);
	}
	.notice .muted {
		color: var(--muted);
		margin-top: 4px;
	}
	.grid {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	@media (min-width: 900px) {
		.grid {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}
	}
	.pane {
		padding: var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		min-width: 0;
	}
	.h {
		font-size: var(--fs-16);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label {
		font-size: var(--fs-14);
		font-weight: 600;
	}
	textarea {
		font-family: var(--font-ui);
		font-size: var(--fs-16);
	}
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.status {
		min-height: 1.5em;
		font-size: var(--fs-14);
	}
	.out {
		padding: var(--s-4);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
