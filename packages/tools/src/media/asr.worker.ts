/// <reference lib="webworker" />
// Runs Whisper via Transformers.js in its own worker. The model's files come from the site or Tiffin's
// pack host (PACKS_URL), checked against their pinned SHA-256 (packs.json) before use.
import { messageDescription, phrase, type RunContext } from '@tiffin/core';
import { env, pipeline } from '@huggingface/transformers';

import { loadPackFile, packFile, packFilesIn } from '../lib/packs';
import { vendorPath } from '../lib/vendor';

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

type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>;

const loaded = new Map<string, Promise<Asr>>();

/** Why a file couldn't be loaded. transformers.js passes over that, and then only says that its own search was in vain. */
let problem: unknown;

/** Bytes of each model file loaded so far, for progress over all of them (transformers.js loads several at once). */
const loadedBytes = new Map<string, number>();

/** The context loadPackFile() needs: where files come from, and progress over the whole model. */
function packContext(base: string, packs: string | undefined, path: string, model: string): RunContext {
	const files = packFilesIn(`/models/${model}/`);
	const total = files.reduce((n, f) => n + f.bytes, 0) || 1;
	return {
		assetUrl: (p: string) => new URL(vendorPath(p).replace(/^\/+/, ''), `${base}/`).href,
		packsUrl: packs,
		progress: (fraction: number) => {
			loadedBytes.set(path, fraction * (packFile(path)?.bytes ?? 0));
			const done = Math.min(1, [...loadedBytes.values()].reduce((n, b) => n + b, 0) / total);
			self.postMessage({ type: 'progress', fraction: done * 0.3, message: phrase('Loading speech model ({done}%)', { done: Math.round(done * 100) }) });
		},
		log: () => {},
		signal: new AbortController().signal
	} as unknown as RunContext;
}

function configure(rawBase: string, packs: string | undefined, model: string, threads: number) {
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
				return new Response((await loadPackFile(packContext(base, packs, path, model), path, 'speech', [0, 1])) as BodyInit);
			} catch (error) {
				problem ??= error;
				throw error;
			}
		},
		put: async () => {}
	};
	(env as unknown as { useWasmCache: boolean }).useWasmCache = false;
	const wasm = env.backends.onnx.wasm!;
	wasm.wasmPaths = { mjs: `${base}${vendorPath('/vendor/ort/ort-wasm-simd-threaded.mjs')}`, wasm: `${base}${vendorPath('/vendor/ort/ort-wasm-simd-threaded.wasm')}` };
	wasm.numThreads = threads;
	wasm.proxy = false;
}

self.onmessage = async (e: MessageEvent<Job>) => {
	const { audio, model, language, task, base, packs, threads } = e.data;
	problem = undefined;
	try {
		configure(base, packs, model, threads);
		let asr = loaded.get(model);
		if (!asr) {
			asr = pipeline('automatic-speech-recognition', model, {
				device: 'wasm',
				dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
				progress_callback: (p: { status: string; progress?: number; file?: string }) => {
					if (p.status === 'progress' && typeof p.progress === 'number') {
						self.postMessage({ type: 'progress', fraction: Math.min(0.3, (p.progress / 100) * 0.3), message: phrase('Loading speech model ({progress}%)', { progress: Math.round(p.progress) }) });
					}
				}
			}) as unknown as Promise<Asr>;
			loaded.set(model, asr);
		}
		const run = await asr;
		self.postMessage({ type: 'progress', fraction: 0.35, message: 'Listening…' });
		const out = await run(audio, {
			chunk_length_s: 30,
			stride_length_s: 5,
			return_timestamps: true,
			task,
			...(language ? { language } : {})
		});
		self.postMessage({ type: 'done', text: out.text, chunks: out.chunks ?? [] });
	} catch (err) {
		loaded.delete(model);
		self.postMessage({ type: 'error', message: messageDescription(problem ?? err) });
	}
};
