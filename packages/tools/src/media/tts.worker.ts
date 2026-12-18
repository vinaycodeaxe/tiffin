/// <reference lib="webworker" />
// Kokoro-82M text to speech in its own worker: the ONNX model turns phonemes into 24 kHz audio, one sentence
// at a time. Phonemes come from eSpeak NG, which runs as a separate program in its own worker
// (/vendor/phonemizer/worker.js): this worker asks it over a MessagePort, with plain data only.
// Every file loads from Tiffin's own hosts.
import { phrase, ToolError, type UiMessage, type DeviceInfo, type RunContext } from '@tiffin/core';
import { getOrt, getSession } from '../lib/ort';
import { loadPackFile } from '../lib/packs';
import { vendorPath } from '../lib/vendor';
import {
	MODEL_PATH,
	STYLE_DIM,
	TOKENIZER_PATH,
	VOICES,
	normalizeFor,
	phonemize,
	splitSentences,
	splitTokens,
	styleFor,
	tokenize,
	voicePath,
	type EspeakPhonemize
} from '../lib/tts';

export type SpeakRequest = {
	type: 'speak';
	id: number;
	text: string;
	voice: string;
	speed: number;
	device: DeviceInfo;
	/** Absolute URL of the site root (base path included). */
	assets: string;
	/** Where optional packs download from (PACKS_URL), if not this site. */
	packs?: string;
};
export type CancelRequest = { type: 'cancel'; id: number };
/** The port to the eSpeak NG worker (sent once, before any request). */
export type EspeakConnect = { type: 'espeak'; port: MessagePort };

export type SpeakEvent =
	| { type: 'progress'; id: number; fraction: number; message: UiMessage }
	| { type: 'plan'; id: number; total: number }
	| { type: 'audio'; id: number; index: number; total: number; samples: Float32Array }
	| { type: 'done'; id: number }
	| { type: 'cancelled'; id: number }
	| { type: 'error'; id: number; message: UiMessage; hint?: UiMessage };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: SpeakEvent, transfer: Transferable[] = []) => scope.postMessage(m, transfer);
const cancelled = new Set<number>();

let espeakPort: MessagePort | null = null;
let espeakNext = 1;
const espeakPending = new Map<number, { resolve: (p: string[]) => void; reject: (e: Error) => void }>();

/** Phonemes from the eSpeak NG worker: text and a language in, IPA lines out. */
const espeak: EspeakPhonemize = (text, language) =>
	new Promise((resolve, reject) => {
		if (!espeakPort) return reject(new Error('The pronunciation engine isn’t connected.'));
		const id = espeakNext++;
		espeakPending.set(id, { resolve, reject });
		espeakPort.postMessage({ id, text, language });
	});

function connectEspeak(port: MessagePort) {
	espeakPort = port;
	port.onmessage = ({ data }: MessageEvent<{ id: number; phonemes?: string[]; error?: string }>) => {
		const pending = espeakPending.get(data.id);
		if (!pending) return;
		espeakPending.delete(data.id);
		if (Array.isArray(data.phonemes)) pending.resolve(data.phonemes);
		else pending.reject(new Error(data.error || 'The pronunciation engine failed.'));
	};
}

let vocab: Promise<Record<string, number>> | null = null;
const voices = new Map<string, Promise<Float32Array>>();

function context(msg: SpeakRequest): RunContext {
	let last = 0;
	return {
		signal: new AbortController().signal,
		progress: (fraction, message) => {
			const now = performance.now();
			if (now - last < 100 && fraction < 1) return;
			last = now;
			post({ type: 'progress', id: msg.id, fraction, message: message ?? '' });
		},
		log: () => {},
		device: msg.device,
		assetUrl: (p) => new URL(vendorPath(p).replace(/^\/+/, ''), msg.assets).href,
		packsUrl: msg.packs
	};
}

function loadVocab(ctx: RunContext): Promise<Record<string, number>> {
	vocab ??= loadPackFile(ctx, TOKENIZER_PATH, 'voice', [0.9, 0.92]).then((bytes) => {
		const json = JSON.parse(new TextDecoder().decode(bytes)) as { model: { vocab: Record<string, number> } };
		return json.model.vocab;
	});
	vocab.catch(() => (vocab = null));
	return vocab;
}

function loadVoice(ctx: RunContext, id: string): Promise<Float32Array> {
	let v = voices.get(id);
	if (!v) {
		v = loadPackFile(ctx, voicePath(id), 'voice', [0.92, 0.95]).then((bytes) => {
			const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
			const data = new Float32Array(copy);
			if (data.length < STYLE_DIM) throw new ToolError(phrase('The {id} voice file is damaged.', { id }));
			return data;
		});
		voices.set(id, v);
		v.catch(() => voices.delete(id));
	}
	return v;
}

async function speak(msg: SpeakRequest) {
	const { id } = msg;
	const voice = VOICES.find((v) => v.id === msg.voice) ?? VOICES[0]!;
	const ctx = context(msg);
	const [ort, session, table, voiceData] = await Promise.all([
		getOrt(ctx),
		getSession(ctx, MODEL_PATH, 'voice', [0, 0.9]),
		loadVocab(ctx),
		loadVoice(ctx, voice.id)
	]);
	const sentences = splitSentences(normalizeFor(msg.text, voice.lang));
	post({ type: 'plan', id, total: sentences.length });
	const speed = new ort.Tensor('float32', new Float32Array([Math.min(2, Math.max(0.5, msg.speed))]), [1]);
	for (let i = 0; i < sentences.length; i++) {
		if (cancelled.has(id)) return post({ type: 'cancelled', id });
		post({ type: 'progress', id, fraction: i / sentences.length, message: phrase('Speaking sentence {index} of {count}', { index: i + 1, count: sentences.length }) });
		const phonemes = await phonemize(sentences[i]!, voice.lang, espeak);
		const parts: Float32Array[] = [];
		for (const piece of splitTokens(phonemes, table)) {
			const ids = tokenize(piece, table);
			if (!ids.length) continue;
			const inputIds = new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0], (n) => BigInt(n)), [1, ids.length + 2]);
			const style = new ort.Tensor('float32', styleFor(voiceData, ids.length), [1, STYLE_DIM]);
			const out = await session.run({ input_ids: inputIds, style, speed });
			parts.push(new Float32Array(out.waveform!.data as Float32Array));
			if (cancelled.has(id)) return post({ type: 'cancelled', id });
		}
		const length = parts.reduce((n, p) => n + p.length, 0);
		const samples = new Float32Array(length);
		let o = 0;
		for (const p of parts) {
			samples.set(p, o);
			o += p.length;
		}
		post({ type: 'audio', id, index: i, total: sentences.length, samples }, [samples.buffer]);
	}
	post({ type: 'done', id });
}

scope.onmessage = async (e: MessageEvent<SpeakRequest | CancelRequest | EspeakConnect>) => {
	const msg = e.data;
	if (msg.type === 'espeak') {
		connectEspeak(msg.port);
		return;
	}
	if (msg.type === 'cancel') {
		cancelled.add(msg.id);
		return;
	}
	try {
		await speak(msg);
	} catch (err) {
		post({ type: 'error', id: msg.id, message: err instanceof ToolError ? err.description : err instanceof Error ? err.message : String(err) });
	} finally {
		cancelled.delete(msg.id);
	}
};
