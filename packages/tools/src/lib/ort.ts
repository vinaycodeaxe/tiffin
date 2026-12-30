import type { RunContext, UiMessage } from '@tiffin/core';
import type * as Ort from 'onnxruntime-web';
import { ENGINE } from './engine';
import { loadPackFiles } from './packs';

type OrtModule = typeof Ort;
let running: OrtModule | undefined;
const sessions = new Map<string, Promise<Ort.InferenceSession>>();

/** Starts ONNX Runtime with its engine (engine.ts). WASM only, self-hosted under /vendor/ort/. */
export async function startOrt(engine: Uint8Array | undefined, glue: string, threads: number): Promise<OrtModule> {
	if (running) return running;
	const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtModule;
	ort.env.wasm.wasmBinary = engine;
	ort.env.wasm.wasmPaths = glue;
	ort.env.wasm.numThreads = threads;
	ort.env.wasm.proxy = false;
	ort.env.logLevel = 'error';
	return (running = ort);
}

/** Up to four: more hardly help. */
export const ortThreads = (ctx: RunContext) => (ctx.device.threads ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1);

/** A model of a pack, ready to run. `also` are other files of it that the tool reads itself. Whatever isn't there yet downloads first. */
export async function loadModel(ctx: RunContext, path: string, what: UiMessage, also: string[] = []) {
	const paths = [...(running ? [] : [ENGINE.path]), ...(sessions.has(path) ? [] : [path]), ...also];
	const files = new Map((await loadPackFiles(ctx, what, paths)).map((bytes, i) => [paths[i]!, bytes]));
	const ort = await startOrt(files.get(ENGINE.path), ctx.assetUrl('/vendor/ort/'), ortThreads(ctx));
	const model = files.get(path);
	if (model) {
		const session = ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
		sessions.set(path, session);
		session.catch(() => sessions.delete(path));
	}
	return { ort, session: await sessions.get(path)!, files: also.map((name) => files.get(name)!) };
}

/** Image pixels (RGBA) → planar float tensor data, with optional per-channel normalisation. */
export function toPlanar(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	opts: { mean?: number[]; std?: number[]; scale?: number; bgr?: boolean } = {}
): Float32Array {
	const { mean = [0, 0, 0], std = [1, 1, 1], scale = 1 / 255, bgr = false } = opts;
	const plane = width * height;
	const out = new Float32Array(plane * 3);
	for (let i = 0; i < plane; i++) {
		const r = rgba[i * 4]! * scale;
		const g = rgba[i * 4 + 1]! * scale;
		const b = rgba[i * 4 + 2]! * scale;
		const [c0, c1, c2] = bgr ? [b, g, r] : [r, g, b];
		out[i] = (c0 - mean[0]!) / std[0]!;
		out[plane + i] = (c1 - mean[1]!) / std[1]!;
		out[plane * 2 + i] = (c2 - mean[2]!) / std[2]!;
	}
	return out;
}
