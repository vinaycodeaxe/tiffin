/// <reference lib="webworker" />
// Runs Whisper via Transformers.js in its own worker. The model's files come from the site or Tiffin's
// pack host (PACKS_URL), checked against their pinned SHA-256 (packs.json) before use.
import { messageDescription, phrase, type RunContext } from '@tiffin/core';
import { env, pipeline } from '@huggingface/transformers';

import { formatTime } from '../lib/media-time';
import { loadPackFile, PACK_CACHE, packFile, packFilesIn, packFileUrl } from '../lib/packs';
import { vendorPath } from '../lib/vendor';
import { heardUntil, MARGIN, newLines, WINDOW, windowCount, type Reader } from './listening';

interface Job {
	audio: Float32Array;
	model: string;
	language?: string;
	task: 'transcribe' | 'translate';
	base: string;
	/** PACKS_URL, where the pack host serves model packs from (undefined: the site serves them). */
	packs?: string;
	threads: number;
}

interface Asr {
	(audio: Float32Array, opts: Record<string, unknown>): Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>;
	model: { generate(options: object): Promise<{ tolist(): bigint[] }[]> };
	tokenizer: Reader;
}

const loaded = new Map<string, Promise<Asr>>();

/** Why a file couldn't be loaded. transformers.js passes over that, and then only says that its own search was in vain. */
let problem: unknown;

const ENGINE = '/vendor/ort/ort-wasm-simd-threaded.wasm';
/** What it adds to the download, compressed as the site serves it (ENGINE_BYTES in the web app). */
const ENGINE_BYTES = 3_400_000;
const MB = 2 ** 20;

/** Bytes of what isn't on this device yet, and how many of them have arrived. Several files load at once. */
const missing = new Map<string, number>();
const arrived = new Map<string, number>();

const sum = (bytes: Map<string, number>) => [...bytes.values()].reduce((n, b) => n + b, 0);

/** The first time, something has to be downloaded. */
function tellDownload() {
	const [done, total] = [sum(arrived), sum(missing)];
	const where = phrase('{count} of {total}', { count: Math.floor(done / MB), total: `${Math.round(total / MB)} MB` });
	self.postMessage({
		type: 'progress',
		fraction: Math.min(1, done / total),
		message: phrase('{what} · {where}', { what: phrase('Speech recognition model'), where }),
		stage: 'prepare'
	});
}

/** The context loadPackFile() needs: where files come from, and progress over the whole download. */
function packContext(base: string, packs: string | undefined, path = ''): RunContext {
	return {
		assetUrl: (p: string) => new URL(vendorPath(p).replace(/^\/+/, ''), `${base}/`).href,
		packsUrl: packs,
		progress: (fraction: number) => {
			const bytes = missing.get(path);
			if (!bytes) return;
			arrived.set(path, fraction * bytes);
			tellDownload();
		},
		log: () => {},
		signal: new AbortController().signal
	} as unknown as RunContext;
}

async function findMissing(rawBase: string, packs: string | undefined, model: string) {
	missing.clear();
	arrived.clear();
	const ctx = packContext(rawBase.replace(/\/+$/, ''), packs);
	const wanted = [...packFilesIn(`/models/${model}/`), { path: ENGINE, bytes: ENGINE_BYTES }];
	const cache = await globalThis.caches?.open(PACK_CACHE).catch(() => undefined);
	for (const { path, bytes } of wanted) {
		const here = await cache?.match(packFileUrl(ctx, path), { ignoreVary: true }).catch(() => undefined);
		if (!here) missing.set(path, bytes);
	}
	if (missing.size) tellDownload();
}

function configure(rawBase: string, packs: string | undefined, threads: number) {
	const base = rawBase.replace(/\/+$/, '');
	const root = new URL(`${base}/`).pathname;
	env.allowRemoteModels = false;
	env.allowLocalModels = true;
	// A path, not a URL: transformers.js only looks for a model's other files (tokenizer, preprocessor)
	// at local paths, and with an http(s) localModelPath it would assume they don't exist.
	env.localModelPath = `${root}models/`;
	env.useBrowserCache = false;
	// transformers.js asks this cache for each file first, by its local path: model files come through
	// loadPackFile() instead, from wherever the pack lives and checked against their pinned SHA-256.
	env.useCustomCache = true;
	env.customCache = {
		match: async (key: string) => {
			const path = key.startsWith(root) ? `/${key.slice(root.length)}` : key;
			if (!packFile(path)) return undefined;
			try {
				return new Response((await loadPackFile(packContext(base, packs, path), path, 'speech', [0, 1])) as BodyInit);
			} catch (error) {
				problem ??= error;
				throw error;
			}
		},
		put: async () => {}
	};
	(env as unknown as { useWasmCache: boolean }).useWasmCache = false;
	const wasm = env.backends.onnx.wasm!;
	wasm.wasmPaths = { mjs: `${base}${vendorPath('/vendor/ort/ort-wasm-simd-threaded.mjs')}`, wasm: `${base}${vendorPath(ENGINE)}` };
	wasm.numThreads = threads;
	wasm.proxy = false;
}

/**
 * Tells how far it is and what it hears. The pipeline calls generate() once for each window, and what comes of that has
 * the right times. A streamer wouldn't do: a window can take several passes, each with times of its own.
 */
function watch({ model, tokenizer }: Asr, seconds: number): () => void {
	const generate = model.generate;
	let done = 0;
	let shown = 0;
	const tell = () => {
		const [count, total] = [heardUntil(done, seconds), seconds].map((s) => formatTime(Math.floor(s)));
		const where = phrase('{count} of {total}', { count: count!, total: total! });
		self.postMessage({
			type: 'progress',
			fraction: Math.min(1, done / windowCount(seconds)),
			message: phrase('{what} · {where}', { what: phrase('Listening…'), where })
		});
	};
	const show = (tokens: number[]) => {
		const lines = newLines(tokens, done, seconds, shown, tokenizer);
		if (!lines.length) return;
		shown = lines.at(-1)!.end;
		self.postMessage({ type: 'words', lines: lines.map(({ at, text }) => ({ at, text })) });
	};
	model.generate = async (options) => {
		const made = await generate.call(model, options);
		try {
			show(made[0]!.tolist().map(Number));
		} catch {
			// Only something to look at: the work goes on without.
		}
		done++;
		tell();
		return made;
	};
	tell();
	return () => (model.generate = generate);
}

self.onmessage = async (e: MessageEvent<Job>) => {
	const { audio, model, language, task, base, packs, threads } = e.data;
	problem = undefined;
	try {
		configure(base, packs, threads);
		let asr = loaded.get(model);
		if (!asr) {
			await findMissing(base, packs, model);
			asr = pipeline('automatic-speech-recognition', model, {
				device: 'wasm',
				dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }
			}) as unknown as Promise<Asr>;
			loaded.set(model, asr);
		}
		const run = await asr;
		const stop = watch(run, audio.length / 16_000);
		const out = await run(audio, {
			chunk_length_s: WINDOW,
			stride_length_s: MARGIN,
			return_timestamps: true,
			task,
			...(language ? { language } : {})
		}).finally(stop);
		self.postMessage({ type: 'done', text: out.text, chunks: out.chunks ?? [] });
	} catch (err) {
		loaded.delete(model);
		self.postMessage({ type: 'error', message: messageDescription(problem ?? err) });
	}
};
