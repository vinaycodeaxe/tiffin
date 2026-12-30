<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount, untrack } from 'svelte';
	import {
		messageDescription,
		formatBytes,
		uiLabel,
		type UiMessage,
		type TFile
	} from '@tiffin/core';

	import { subtitlesToText } from '@tiffin/tools/lib/builtin-ai';
	import {
		devanagariShare,
		encodeWav,
		joinAudio,
		MODEL_PATH,
		SAMPLE_RATE,
		TOKENIZER_PATH,
		type Voice,
		voicePath,
		VOICES
	} from '@tiffin/tools/lib/tts';
	import { Speaker } from '@tiffin/tools/media/speaker';
	import { getDevice } from '#lib/engine/executor.js';
	import { download } from '#lib/files.js';
	import { MODEL_PACKS, missingBytes } from '#lib/packs.js';
	import { assetUrl, packsUrl } from '#lib/paths.js';
	import { readDocument, TEXT_ACCEPT } from './read-document.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	/** About 20 minutes of speech; longer jobs would hold too much audio in memory on phones. */
	const MAX_CHARS = 20_000;
	const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];
	/** The files speaking with a voice downloads: the Kokoro model, its tokenizer and the voice. */
	const filesFor = (id: string) => [MODEL_PATH, TOKENIZER_PATH, voicePath(id)];
	const modelBytes =
		MODEL_PACKS.flatMap((p) => p.files).find((f) => f.path === MODEL_PATH)?.bytes ?? 0;
	const HINDI_VOICE = 'hf_alpha';

	let input = $state('');
	let fileName = $state<string | null>(null);
	let voice = $state(VOICES[0]!.id);
	let speed = $state(1);
	let stream = $state(true);
	let busy = $state(false);
	let reading = $state(false);
	let message = $state<UiMessage>('');
	let fraction = $state(0);
	let error = $state<UiMessage | null>(null);
	let audioUrl = $state<string | null>(null);
	let audio = $state.raw<Blob | null>(null);
	let seconds = $state(0);
	/** The voice that spoke the result and the file name it saves under, as they were when it was made. */
	let spoken = $state.raw<{ voice: Voice; name: string } | null>(null);
	/** Bytes the chosen voice still has to download (null until checked). */
	let need = $state<number | null>(null);
	/** The voice chosen before Hindi text switched to a Hindi one, while that switch stands. */
	let autoFrom = $state<string | null>(null);
	let deviceVoices = $state.raw<SpeechSynthesisVoice[]>([]);
	let previewing = $state(false);

	const speaker = new Speaker();
	let controller: AbortController | null = null;
	let player: AudioContext | null = null;
	let playhead = 0;

	const chosen = $derived(VOICES.find((v) => v.id === voice) ?? VOICES[0]!);
	$effect(() => {
		const id = voice;
		void missingBytes(filesFor(id)).then((n) => {
			if (id === voice) need = n;
		});
	});
	/** A voice built into the device for the quick preview: never an online one, and Hindi only for Hindi. */
	const previewVoice = $derived(
		chosen.lang === 'hi'
			? deviceVoices.find((v) => /^hi([-_]|$)/i.test(v.lang))
			: (deviceVoices.find((v) =>
					(chosen.accent === 'British' ? /^en[-_]GB/i : /^en[-_]US/i).test(v.lang)
				) ?? deviceVoices.find((v) => /^en([-_]|$)/i.test(v.lang)))
	);

	// Mostly Devanagari text gets a Hindi voice, and the earlier voice comes back when the text stops being
	// Hindi. A voice picked by hand stands for the kind of text it was picked for.
	const hindiText = $derived(devanagariShare(input) > 0.5);
	let pickedFor: boolean | null = null;
	$effect(() => {
		const hindi = hindiText;
		untrack(() => {
			if (pickedFor === hindi) return;
			pickedFor = null;
			if (hindi && chosen.lang !== 'hi') {
				autoFrom = voice;
				voice = HINDI_VOICE;
			} else if (!hindi && autoFrom) {
				voice = autoFrom;
				autoFrom = null;
			}
		});
	});

	function pickVoice() {
		pickedFor = hindiText;
		autoFrom = null;
	}
	const chars = $derived(input.trim().length);
	const tooLong = $derived(chars > MAX_CHARS);

	onMount(() => {
		const first = files[0];
		if (first) void load(first);
		if (!('speechSynthesis' in window)) return;
		const update = () =>
			(deviceVoices = speechSynthesis
				.getVoices()
				.filter((v) => v.localService && /^(en|hi)([-_]|$)/i.test(v.lang)));
		update();
		speechSynthesis.addEventListener('voiceschanged', update);
		return () => {
			speechSynthesis.removeEventListener('voiceschanged', update);
			speechSynthesis.cancel();
		};
	});

	onDestroy(() => {
		controller?.abort();
		speaker.dispose();
		void player?.close();
		if (audioUrl) URL.revokeObjectURL(audioUrl);
	});

	async function load(file: File | TFile) {
		error = null;
		reading = true;
		try {
			const text = await readDocument(file);
			input = /\.(srt|vtt)$/i.test(file.name) ? subtitlesToText(text) : text;
			fileName = file.name;
		} catch (e) {
			error = messageDescription(e);
		} finally {
			reading = false;
		}
	}

	function setResult(blob: Blob | null, length = 0, by: typeof spoken = null) {
		if (audioUrl) URL.revokeObjectURL(audioUrl);
		audio = blob;
		audioUrl = blob ? URL.createObjectURL(blob) : null;
		seconds = length / SAMPLE_RATE;
		spoken = by;
	}

	/** Queue a spoken sentence right after the previous one (gapless while generation keeps ahead). */
	function play(samples: Float32Array) {
		if (!player || player.state === 'closed') return;
		const buffer = player.createBuffer(1, samples.length, SAMPLE_RATE);
		buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
		const src = player.createBufferSource();
		src.buffer = buffer;
		src.connect(player.destination);
		const at = Math.max(player.currentTime + 0.05, playhead);
		src.start(at);
		playhead = at + buffer.duration + 0.12;
	}

	async function speak() {
		const text = input.trim();
		if (!text || tooLong || busy) return;
		stopPreview();
		error = null;
		busy = true;
		fraction = 0;
		message = need ? 'Downloading the voice model (once)…' : 'Loading the voice model…';
		setResult(null);
		const by = {
			voice: chosen,
			name: `${(fileName ?? 'speech').replace(/\.[^.]+$/, '')}.${chosen.name.toLowerCase()}.wav`
		};
		controller = new AbortController();
		if (stream) {
			// Created inside the click so browsers allow it to play.
			player = new AudioContext();
			playhead = 0;
		}
		try {
			const chunks = await speaker.speak({
				text,
				voice,
				speed,
				device: getDevice(),
				assets: assetUrl('/'),
				packs: packsUrl(),
				signal: controller.signal,
				onProgress: (f, m) => {
					fraction = f;
					message = m;
				},
				onAudio: (samples) => {
					need = 0;
					play(samples);
				}
			});
			const all = joinAudio(chunks.filter(Boolean));
			setResult(
				new Blob([encodeWav(all) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
				all.length,
				by
			);
			message = '';
		} catch (e) {
			if ((e as Error).name !== 'AbortError') {
				error = messageDescription(e);
			}
			message = '';
			void player?.close();
			player = null;
		} finally {
			busy = false;
			controller = null;
		}
	}

	function stop() {
		controller?.abort();
		void player?.close();
		player = null;
	}

	function save() {
		if (!audio || !spoken) return;
		download({ name: spoken.name, type: 'audio/wav', blob: audio });
	}

	/** Instant listen with a voice built into the device (never an online voice). */
	function preview() {
		const text = input.trim();
		if (!text || !previewVoice) return;
		speechSynthesis.cancel();
		const utterance = new SpeechSynthesisUtterance(text.slice(0, 4000));
		utterance.voice = previewVoice;
		utterance.lang = previewVoice.lang;
		utterance.rate = speed;
		utterance.onend = utterance.onerror = () => (previewing = false);
		previewing = true;
		speechSynthesis.speak(utterance);
	}

	function stopPreview() {
		if (!previewing) return;
		speechSynthesis.cancel();
		previewing = false;
	}

	const minutes = (s: number) =>
		`${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
</script>

<div class="studio">
	<div class="grid">
		<section class="card pane" aria-labelledby="tts-in-h">
			<h2 id="tts-in-h" class="h">{tr('Text')}</h2>
			<label class="field">
				<span class="visually-hidden">{tr('Text to read aloud')}</span>
				<textarea
					dir="auto"
					class="input"
					rows="12"
					bind:value={input}
					placeholder={tr('Paste an article, notes or a script…')}></textarea>
			</label>
			<p class="muted small" class:err={tooLong}>
				{tr('{chars} / {MAX_CHARS} characters{value}{value2}', {
					chars: chars.toLocaleString('en-IN'),
					MAX_CHARS: MAX_CHARS.toLocaleString('en-IN'),
					value: fileName ? ` · ${fileName}` : '',
					value2: tooLong ? ' ' + tr('— please shorten the text or split it into parts.') : ''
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

		<section class="card pane" aria-labelledby="tts-out-h">
			<h2 id="tts-out-h" class="h">{tr('Voice')}</h2>
			<div class="row">
				<label class="field">
					<span class="label">{tr('Voice')}</span>
					<select class="input" bind:value={voice} onchange={pickVoice}>
						{#each [uiLabel('American English'), uiLabel('British English'), uiLabel('Hindi')] as group (group)}
							<optgroup label={tr(group)}>
								{#each VOICES.filter((v) => group.startsWith(v.accent)) as v (v.id)}
									<option value={v.id}>
										{v.name} ({v.gender === 'Male' ? tr('male') : tr('female')})
									</option>
								{/each}
							</optgroup>
						{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">{tr('Speed')}</span>
					<select class="input" bind:value={speed}>
						{#each SPEEDS as s (s)}<option value={s}>
								{s === 1 ? tr('Normal') : `${s}×`}
							</option>{/each}
					</select>
				</label>
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={stream} />
				{tr("Play while it's being generated")}
			</label>
			<div class="actions">
				<Button
					variant="primary"
					icon="speech"
					onclick={speak}
					{busy}
					disabled={!chars || tooLong || busy || reading}
				>
					{tr('Speak')}
				</Button>
				{#if busy}<Button variant="ghost" icon="square" onclick={stop}>{tr('Stop')}</Button>{/if}
				{#if previewVoice}
					{#if previewing}
						<Button variant="ghost" icon="square" onclick={stopPreview}>
							{tr('Stop preview')}
						</Button>
					{:else}
						<Button variant="ghost" icon="volume-2" onclick={preview} disabled={!chars || busy}>
							{tr('Quick preview')}
						</Button>
					{/if}
				{/if}
			</div>
			<div class="status" aria-live="polite">
				{#if reading}
					<p class="muted">{tr('Reading the file…')}</p>
				{:else if busy}
					<p class="muted">{tr(message)}</p>
					<progress max="1" value={fraction} aria-label={tr('Speech progress')}></progress>
				{:else if need}
					<p class="muted small">
						<Icon name="cpu" size={14} />
						{#if need >= modelBytes}
							{tr('First use downloads the {need} voice model once — then it works offline.', {
								need: formatBytes(need)
							})}
						{:else}
							{tr('This voice downloads once ({need}) — then it works offline.', {
								need: formatBytes(need)
							})}
						{/if}
					</p>
				{/if}
				{#if autoFrom}<p class="muted small">{tr('Hindi text, so a Hindi voice.')}</p>{/if}
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(error)}
					</p>{/if}
			</div>
			{#if audioUrl && spoken}
				<figure class="result">
					<audio controls src={audioUrl} data-testid="speech-audio"></audio>
					<figcaption class="muted small">
						{tr('{name} · {value} · WAV {size}', {
							name: spoken.voice.name,
							value: minutes(seconds),
							size: formatBytes(audio?.size ?? 0)
						})}
					</figcaption>
				</figure>
				<div class="actions">
					<Button icon="download" onclick={save}>{tr('Download WAV')}</Button>
				</div>
			{/if}
			<p class="muted small">
				<Icon name="shield-check" size={14} />
				{tr(
					'Spoken by Kokoro, an open AI voice model, on this device, in English or Hindi.{value}',
					{
						value: previewVoice
							? ' ' + tr('The quick preview uses a voice built into your device.')
							: ''
					}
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
	/* One under the other where a voice and a speed don't both fit. */
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
	}
	.row .field {
		flex: 1 1 7.5rem;
	}
	.row .field:first-child {
		flex: 2 1 12rem;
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
	.check {
		display: flex;
		gap: 8px;
		align-items: center;
		min-height: 32px;
		font-size: var(--fs-14);
		cursor: pointer;
	}
	.check input {
		width: 18px;
		height: 18px;
		margin: 0;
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
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	progress {
		width: 100%;
		accent-color: var(--accent);
	}
	.result {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
	}
	audio {
		width: 100%;
	}
	.err {
		display: flex;
		gap: 8px;
		color: var(--danger);
	}
	.small {
		font-size: var(--fs-12);
	}
	/* Touch screens: 44 px targets. Last, so it wins over the heights above. */
	@media (pointer: coarse) {
		.check {
			min-height: 44px;
		}
	}
</style>
