import { formatBytes, ToolError, type RunContext } from '@tiffin/core';
import type * as Ort from 'onnxruntime-web';

type OrtModule = typeof Ort;
let ortPromise: Promise<OrtModule> | null = null;
const sessions = new Map<string, Promise<Ort.InferenceSession>>();

/** WASM-only ONNX Runtime, self-hosted under /vendor/ort/. */
export function getOrt(ctx: RunContext): Promise<OrtModule> {
	ortPromise ??= (async () => {
		const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtModule;
		ort.env.wasm.wasmPaths = ctx.assetUrl('/vendor/ort/');
		ort.env.wasm.numThreads = ctx.device.threads ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
		ort.env.wasm.proxy = false;
		ort.env.logLevel = 'error';
		return ort;
	})();
	return ortPromise;
}

/** Fetch a same-origin model with progress (the service worker serves cached packs offline). */
export async function fetchModel(ctx: RunContext, path: string, label: string): Promise<Uint8Array> {
	const res = await fetch(ctx.assetUrl(path)).catch(() => null);
	if (!res || !res.ok || !res.body) {
		throw new ToolError(
			`The ${label} model isn't available${navigator.onLine ? '' : ' offline yet'}.`,
			navigator.onLine ? 'Please try again in a moment.' : 'Connect once to download it — afterwards it works offline.'
		);
	}
	const total = Number(res.headers.get('content-length')) || 0;
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let loaded = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		loaded += value.length;
		if (total) ctx.progress(Math.min(0.5, (loaded / total) * 0.5), `Loading ${label} model ${formatBytes(loaded)} / ${formatBytes(total)}`);
	}
	const out = new Uint8Array(loaded);
	let o = 0;
	for (const c of chunks) {
		out.set(c, o);
		o += c.length;
	}
	return out;
}

export function getSession(ctx: RunContext, path: string, label: string): Promise<Ort.InferenceSession> {
	let s = sessions.get(path);
	if (!s) {
		s = (async () => {
			const ort = await getOrt(ctx);
			const bytes = await fetchModel(ctx, path, label);
			ctx.log(`${label} model ready (${formatBytes(bytes.length)}, runs on this device)`);
			return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
		})();
		sessions.set(path, s);
		s.catch(() => sessions.delete(path));
	}
	return s;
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
