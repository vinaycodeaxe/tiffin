<script lang="ts">
	import { phrase, ToolError, messageDetail, type TFile, type UiMessage } from '@tiffin/core';

	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';

	import {
		builtinAi,
		detectLanguage,
		explainAiError,
		languageLabel,
		TRANSLATOR_LANGUAGES,
		translateDocument,
		type Availability,
		type BuiltinAi,
		type Progress,
		type TranslatorInstance
	} from '@tiffin/tools/lib/builtin-ai';
	import { download } from '#lib/files.js';
	import { readDocument, TEXT_ACCEPT, translatedName } from './read-document.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	const displayLanguage = (code: string) => languageLabel(code, language.current);
	const langs = $derived(
		TRANSLATOR_LANGUAGES.map((code) => ({ code, label: displayLanguage(code) })).sort((a, b) =>
			a.label.localeCompare(b.label, language.current)
		)
	);

	let ai = $state.raw<BuiltinAi | null>(null);
	let source = $state('auto');
	let target = $state('en');
	let input = $state('');
	let output = $state('');
	/** The language `output` is in: the target when it was translated (the target may change since). */
	let outputLang = $state('en');
	let fileName = $state<string | null>(null);
	let detected = $state<string | null>(null);
	let pair = $state<Availability | 'checking' | null>(null);
	let busy = $state(false);
	let progress = $state<Progress | null>(null);
	let downloading = $state<number | null>(null);
	let error = $state<UiMessage | null>(null);
	let reading = $state(false);
	let controller: AbortController | null = null;
	/** Translators already created, by language pair (not rendered, so not reactive). */
	const translators: Record<string, TranslatorInstance> = {};

	onMount(() => {
		ai = builtinAi();
		const lang = navigator.language.split('-')[0] ?? 'en';
		target = lang !== 'en' && TRANSLATOR_LANGUAGES.includes(lang) ? lang : 'en';
		const first = files[0];
		if (first) void load(first);
	});

	onDestroy(() => {
		controller?.abort();
		for (const t of Object.values(translators)) t.destroy?.();
	});

	const sourceLang = $derived(source === 'auto' ? detected : source);

	// Is this language pair ready, downloadable or impossible on this device?
	$effect(() => {
		const api = ai?.translator;
		const src = sourceLang;
		const tgt = target;
		if (!api || !src || src === tgt) {
			pair = null;
			return;
		}
		let stale = false;
		pair = 'checking';
		api
			.availability({ sourceLanguage: src, targetLanguage: tgt })
			.then((a) => !stale && (pair = a))
			.catch(() => !stale && (pair = 'unavailable'));
		return () => {
			stale = true;
		};
	});

	async function load(file: File | TFile) {
		error = null;
		reading = true;
		try {
			input = await readDocument(file);
			fileName = file.name;
			output = '';
			detected = null;
		} catch (e) {
			error = messageDetail(e);
		} finally {
			reading = false;
		}
	}

	async function run() {
		const api = ai?.translator;
		if (!api || !input.trim()) return;
		const text = input;
		const tgt = target;
		error = null;
		output = '';
		busy = true;
		controller = new AbortController();
		const signal = controller.signal;
		try {
			let src = source;
			if (src === 'auto') {
				if (!ai?.detector)
					throw new Error('Pick the language of the text — Chrome can’t detect it here.');
				const found = await detectLanguage(ai.detector, text, signal);
				if (!found) throw new Error('Couldn’t tell which language this is — please pick it.');
				src = detected = found.detectedLanguage;
			}
			if (src === tgt)
				throw new ToolError(
					phrase('The text is already in {value}.', { value: displayLanguage(tgt) })
				);
			const key = `${src}>${tgt}`;
			let translator = translators[key];
			if (!translator) {
				translator = await api.create({
					sourceLanguage: src,
					targetLanguage: tgt,
					signal,
					monitor: (m) => m.addEventListener('downloadprogress', (e) => (downloading = e.loaded))
				});
				translators[key] = translator;
				downloading = null;
			}
			const translated = await translateDocument(translator, text, {
				signal,
				onProgress: (p) => (progress = p)
			});
			outputLang = tgt;
			output = translated;
		} catch (e) {
			if ((e as Error).name !== 'AbortError')
				error = e instanceof ToolError ? e.description : explainAiError(e);
		} finally {
			busy = false;
			progress = null;
			downloading = null;
			controller = null;
		}
	}

	function swap() {
		if (!sourceLang) return;
		const old = sourceLang;
		if (output) {
			source = outputLang;
			input = output;
			output = '';
		} else source = target;
		target = old;
	}

	function save() {
		download({
			name: translatedName(fileName ?? 'translation.txt', outputLang),
			type: 'text/plain',
			blob: new Blob([output], { type: 'text/plain;charset=utf-8' })
		});
	}

	const unsupported = $derived(ai !== null && !ai.translator);
</script>

<div class="studio">
	{#if unsupported}
		<div class="card notice" role="note">
			<Icon name="info" size={20} />
			<div>
				<p><strong>{tr('Translation needs Google Chrome.')}</strong></p>
				<p class="muted">
					{tr(
						"This tool uses the translation model built into Chrome 138 or newer (on Windows, macOS, Linux and ChromeOS, and newer Android). This browser doesn't include one — and Tiffin never sends your text to an online translator — so translating isn't possible here. Open this page in Chrome to use it."
					)}
				</p>
			</div>
		</div>
	{/if}

	<div class="langs card">
		<label class="field">
			<span class="label">{tr('From')}</span>
			<select class="input" bind:value={source}>
				<option value="auto">
					{detected
						? tr('Detected: {value}', { value: displayLanguage(detected) })
						: tr('Detect language')}
				</option>
				{#each langs as l (l.code)}<option value={l.code}>{l.label}</option>{/each}
			</select>
		</label>
		<Button
			variant="ghost"
			icon="arrow-left-right"
			aria-label={tr('Swap languages')}
			onclick={swap}
			disabled={!sourceLang}
		></Button>
		<label class="field">
			<span class="label">{tr('To')}</span>
			<select class="input" bind:value={target}>
				{#each langs as l (l.code)}<option value={l.code}>{l.label}</option>{/each}
			</select>
		</label>
	</div>

	<div class="grid">
		<section class="card pane" aria-labelledby="tr-in-h">
			<h2 id="tr-in-h" class="h">{tr('Text')}</h2>
			<label class="field">
				<span class="visually-hidden">{tr('Text to translate')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="10"
					bind:value={input}
					placeholder={tr('Type or paste text…')}
					spellcheck="false"></textarea>
			</label>
			<DropZone
				onfiles={(f: File[]) => f[0] && void load(f[0])}
				accept={TEXT_ACCEPT}
				multiple={false}
				title={tr('Or drop a document')}
				hint={tr('.txt, .md, .srt, .vtt or PDF')}
			/>
			{#if fileName}<p class="muted small">{tr('From {fileName}', { fileName })}</p>{/if}
			<div class="actions">
				<Button
					variant="primary"
					icon="languages"
					onclick={run}
					{busy}
					disabled={!ai?.translator || !input.trim() || busy || reading}
				>
					{tr('Translate')}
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
						{tr('Chrome is downloading the language model… {downloading}%', {
							downloading: Math.round(downloading * 100)
						})}
					</p>
				{:else if progress && progress.total > 1}
					<p class="muted">
						{tr('Translated {done} of {total} parts…', {
							done: progress.done,
							total: progress.total
						})}
					</p>
				{:else if pair === 'downloadable'}
					<p class="muted small">
						{tr('Chrome will download the {value} → {value2} model the first time (once).', {
							value: displayLanguage(sourceLang ?? ''),
							value2: displayLanguage(target)
						})}
					</p>
				{:else if pair === 'unavailable'}
					<p class="err">
						{tr("Chrome can't translate {value} to {value2} on this device.", {
							value: displayLanguage(sourceLang ?? ''),
							value2: displayLanguage(target)
						})}
					</p>
				{/if}
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(error)}
					</p>{/if}
			</div>
		</section>

		<section class="card pane" aria-labelledby="tr-out-h">
			<h2 id="tr-out-h" class="h">{tr('Translation')}</h2>
			<label class="field">
				<span class="visually-hidden">{tr('Translated text')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="10"
					readonly
					value={output}
					lang={output ? outputLang : undefined}
					placeholder={tr('The translation appears here.')}
					data-testid="translation"></textarea>
			</label>
			<div class="actions">
				<CopyButton text={output} label={tr('Copy')} size="md" />
				<Button icon="download" onclick={save} disabled={!output}>{tr('Download')}</Button>
			</div>
			<p class="muted small">
				<Icon name="shield-check" size={14} />
				{tr(
					'Translated by Chrome on this device. Chrome downloads and manages its language models itself; your text is never sent anywhere.'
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
	.langs {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		gap: var(--s-3);
		align-items: end;
		padding: var(--s-4);
	}
	/* Side by side, a phone has no room for a language's name. */
	@media (width < 480px) {
		.langs {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.langs > :global(.btn) {
			grid-area: 1 / 2 / 3 / 3;
			align-self: center;
			rotate: 90deg;
		}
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
		min-width: 0;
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
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
