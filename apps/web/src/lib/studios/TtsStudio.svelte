<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { subtitlesToText } from '@tiffin/tools/lib/builtin-ai';
	import { encodeWav, joinAudio, SAMPLE_RATE, VOICES } from '@tiffin/tools/lib/tts';
	import { Speaker } from '@tiffin/tools/media/speaker';
	import { getDevice } from '#lib/engine/executor.js';
	import { download } from '#lib/files.js';
	import { cachedBytes, MODEL_PACKS, packBytes } from '#lib/packs.js';
	import { assetUrl, packsUrl } from '#lib/paths.js';
	import { readDocument, TEXT_ACCEPT } from './read-document.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let { files = [] }: { files?: TFile[] } = $props();

	/** About 20 minutes of speech; longer jobs would hold too much audio in memory on phones. */
	const MAX_CHARS = 20_000;
	const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];
	const pack = MODEL_PACKS.find((p) => p.id === 'tts-kokoro');
	const packSize = pack ? packBytes(pack) : 0;

	let input = $state('');
	let fileName = $state<string | null>(null);
	let voice = $state(VOICES[0]!.id);
	let speed = $state(1);
	let stream = $state(true);
	let busy = $state(false);
	let reading = $state(false);
	let message = $state('');
	let fraction = $state(0);
	let error = $state<string | null>(null);
	let audioUrl = $state<string | null>(null);
	let audio = $state.raw<Blob | null>(null);
	let seconds = $state(0);
	let saved = $state(false);
	let deviceVoices = $state.raw<SpeechSynthesisVoice[]>([]);
	let previewing = $state(false);

	const speaker = new Speaker();
	let controller: AbortController | null = null;
	let player: AudioContext | null = null;
	let playhead = 0;

	const chosen = $derived(VOICES.find((v) => v.id === voice) ?? VOICES[0]!);
	const chars = $derived(input.trim().length);
	const tooLong = $derived(chars > MAX_CHARS);

	onMount(() => {
		const first = files[0];
		if (first) void load(first);
		if (pack) void cachedBytes(pack).then((n) => (saved = n >= packSize));
		if (!('speechSynthesis' in window)) return;
		const update = () =>
			(deviceVoices = speechSynthesis
				.getVoices()
				.filter((v) => v.localService && /^en([-_]|$)/i.test(v.lang)));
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
			error = (e as Error).message;
		} finally {
			reading = false;
		}
	}

	function setResult(blob: Blob | null, length = 0) {
		if (audioUrl) URL.revokeObjectURL(audioUrl);
		audio = blob;
		audioUrl = blob ? URL.createObjectURL(blob) : null;
		seconds = length / SAMPLE_RATE;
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
		message = saved ? 'Loading the voice model…' : 'Downloading the voice model (once)…';
		setResult(null);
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
					saved = true;
					play(samples);
				}
			});
			const all = joinAudio(chunks.filter(Boolean));
			setResult(
				new Blob([encodeWav(all) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
				all.length
			);
			message = '';
		} catch (e) {
			if ((e as Error).name !== 'AbortError') {
				const err = e as Error & { hint?: string };
				error = err.hint ? `${err.message} ${err.hint}` : err.message;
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
		if (!audio) return;
		const base = (fileName ?? 'speech').replace(/\.[^.]+$/, '');
		download({ name: `${base}.${chosen.name.toLowerCase()}.wav`, type: 'audio/wav', blob: audio });
	}

	/** Instant listen with a voice built into the device (never an online voice). */
	function preview() {
		const text = input.trim();
		if (!text || !deviceVoices.length) return;
		speechSynthesis.cancel();
		const want = chosen.accent === 'British' ? /^en[-_]GB/i : /^en[-_]US/i;
		const utterance = new SpeechSynthesisUtterance(text.slice(0, 4000));
		utterance.voice = deviceVoices.find((v) => want.test(v.lang)) ?? deviceVoices[0]!;
		utterance.lang = utterance.voice.lang;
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
			<h2 id="tts-in-h" class="h">Text</h2>
			<label class="field">
				<span class="visually-hidden">Text to read aloud</span>
				<textarea
					class="input"
					rows="12"
					bind:value={input}
					placeholder="Paste an article, notes or a script…"></textarea>
			</label>
			<p class="muted small" class:err={tooLong}>
				{chars.toLocaleString('en-IN')} / {MAX_CHARS.toLocaleString('en-IN')} characters{fileName
					? ` · ${fileName}`
					: ''}{tooLong ? ' — please shorten the text or split it into parts.' : ''}
			</p>
			<DropZone
				onfiles={(f: File[]) => f[0] && void load(f[0])}
				accept={TEXT_ACCEPT}
				multiple={false}
				title="Or drop a document"
				hint=".txt, .md, subtitles or PDF"
			/>
		</section>

		<section class="card pane" aria-labelledby="tts-out-h">
			<h2 id="tts-out-h" class="h">Voice</h2>
			<div class="row">
				<label class="field">
					<span class="label">Voice</span>
					<select class="input" bind:value={voice}>
						{#each ['American', 'British'] as accent (accent)}
							<optgroup label="{accent} English">
								{#each VOICES.filter((v) => v.accent === accent) as v (v.id)}
									<option value={v.id}>{v.name} ({v.gender.toLowerCase()})</option>
								{/each}
							</optgroup>
						{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">Speed</span>
					<select class="input" bind:value={speed}>
						{#each SPEEDS as s (s)}<option value={s}>{s === 1 ? 'Normal' : `${s}×`}</option>{/each}
					</select>
				</label>
			</div>
			<label class="check">
				<input type="checkbox" bind:checked={stream} />
				Play while it's being generated
			</label>
			<div class="actions">
				<Button
					variant="primary"
					icon="speech"
					onclick={speak}
					{busy}
					disabled={!chars || tooLong || busy || reading}
				>
					Speak
				</Button>
				{#if busy}<Button variant="ghost" icon="square" onclick={stop}>Stop</Button>{/if}
				{#if deviceVoices.length}
					{#if previewing}
						<Button variant="ghost" icon="square" onclick={stopPreview}>Stop preview</Button>
					{:else}
						<Button variant="ghost" icon="volume-2" onclick={preview} disabled={!chars || busy}>
							Quick preview
						</Button>
					{/if}
				{/if}
			</div>
			<div class="status" aria-live="polite">
				{#if reading}
					<p class="muted">Reading the file…</p>
				{:else if busy}
					<p class="muted">{message}</p>
					<progress max="1" value={fraction} aria-label="Speech progress"></progress>
				{:else if !saved && packSize}
					<p class="muted small">
						<Icon name="cpu" size={14} /> First use downloads the {formatBytes(packSize)} voice model
						once — then it works offline.
					</p>
				{/if}
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{error}
					</p>{/if}
			</div>
			{#if audioUrl}
				<figure class="result">
					<audio controls src={audioUrl} data-testid="speech-audio"></audio>
					<figcaption class="muted small">
						{chosen.name} · {minutes(seconds)} · WAV {formatBytes(audio?.size ?? 0)}
					</figcaption>
				</figure>
				<div class="actions">
					<Button icon="download" onclick={save}>Download WAV</Button>
				</div>
			{/if}
			<p class="muted small">
				<Icon name="shield-check" size={14} /> Spoken by Kokoro, an open AI voice model, on this device.
				English only for now.{deviceVoices.length
					? ' The quick preview uses a voice built into your device.'
					: ''}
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
	.row {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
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
	.check {
		display: flex;
		gap: 8px;
		align-items: center;
		font-size: var(--fs-14);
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
</style>
