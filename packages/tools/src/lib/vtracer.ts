import { ToolError, type RunContext } from '@tiffin/core';
import type { Pixels, TracerOptions } from './trace';

/** The package's glue as an ES module (apps/web/scripts/vtracer-glue.mjs). */
interface VTracer {
	default(wasm: ArrayBuffer): Promise<void>;
	vectorize_rgba(rgba: Uint8Array, width: number, height: number, options: TracerOptions): string;
}

let engine: Promise<VTracer> | undefined;

/** VTracer (WebAssembly), loaded once from /vendor/vtracer/ when a picture is first traced. */
function loadVTracer(ctx: RunContext): Promise<VTracer> {
	engine ??= (async () => {
		const [vtracer, wasm] = await Promise.all([
			import(/* @vite-ignore */ ctx.assetUrl('/vendor/vtracer/vtracer.mjs')) as Promise<VTracer>,
			fetch(ctx.assetUrl('/vendor/vtracer/vtracer.wasm'))
		]);
		if (!wasm.ok) throw new ToolError("Couldn't load the tracing engine.", 'Connect to the internet once; after that it works offline.');
		await vtracer.default(await wasm.arrayBuffer());
		return vtracer;
	})();
	engine.catch(() => (engine = undefined));
	return engine;
}

export async function vectorize({ data, width, height }: Pixels, options: TracerOptions, ctx: RunContext): Promise<string> {
	const vtracer = await loadVTracer(ctx);
	try {
		return vtracer.vectorize_rgba(new Uint8Array(data.buffer, data.byteOffset, data.length), width, height, options);
	} catch {
		// A crashed WebAssembly instance can't be used again.
		engine = undefined;
		throw new ToolError('This picture is too complex to trace on this device.', 'Try a smaller picture, fewer colours or less detail.');
	}
}
