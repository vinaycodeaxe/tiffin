import { phrase, formatBytes, type RunContext } from '@tiffin/core';
import type * as Ort from 'onnxruntime-web';
import { loadPackFile } from './packs';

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

/** Fetch a model file with progress, checked against its pinned SHA-256 (the service worker serves cached packs offline). */
export function fetchModel(ctx: RunContext, path: string, label: string, range?: [number, number]): Promise<Uint8Array> {
	return loadPackFile(ctx, path, label, range);
}

/** A cached inference session for a pack model; the download reports progress within `range`. */
export function getSession(ctx: RunContext, path: string, label: string, range?: [number, number]): Promise<Ort.InferenceSession> {
	let s = sessions.get(path);
	if (!s) {
		s = (async () => {
			const ort = await getOrt(ctx);
			const bytes = await fetchModel(ctx, path, label, range);
			ctx.log(phrase('{label} model ready ({count}, runs on this device)', { label: phrase(label), count: formatBytes(bytes.length) }));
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
