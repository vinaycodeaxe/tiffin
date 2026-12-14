/// <reference lib="webworker" />
// Runs Whisper via Transformers.js in its own worker. All files load from this site only.
import { env, pipeline } from '@huggingface/transformers';
import { vendorPath } from '../lib/vendor';

interface Job {
	audio: Float32Array;
	model: string;
	language?: string;
	task: 'transcribe' | 'translate';
	base: string;
	threads: number;
}

type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>;

const loaded = new Map<string, Promise<Asr>>();

function configure(rawBase: string, threads: number) {
	const base = rawBase.replace(/\/+$/, '');
	env.allowRemoteModels = false;
	env.allowLocalModels = true;
	// A path, not a URL: transformers.js only looks for a model's other files (tokenizer, preprocessor)
	// at local paths, and with an http(s) localModelPath it would assume they don't exist.
	env.localModelPath = `${new URL(`${base}/`).pathname}models/`;
	env.useBrowserCache = false;
	(env as unknown as { useWasmCache: boolean }).useWasmCache = false;
	const wasm = env.backends.onnx.wasm!;
	wasm.wasmPaths = { mjs: `${base}${vendorPath('/vendor/ort/ort-wasm-simd-threaded.mjs')}`, wasm: `${base}${vendorPath('/vendor/ort/ort-wasm-simd-threaded.wasm')}` };
	wasm.numThreads = threads;
	wasm.proxy = false;
}

self.onmessage = async (e: MessageEvent<Job>) => {
	const { audio, model, language, task, base, threads } = e.data;
	try {
		configure(base, threads);
		let asr = loaded.get(model);
		if (!asr) {
			asr = pipeline('automatic-speech-recognition', model, {
				device: 'wasm',
				dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
				progress_callback: (p: { status: string; progress?: number; file?: string }) => {
					if (p.status === 'progress' && typeof p.progress === 'number') {
						self.postMessage({ type: 'progress', fraction: Math.min(0.3, (p.progress / 100) * 0.3), message: `Loading speech model (${Math.round(p.progress)}%)` });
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
		self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
	}
};
