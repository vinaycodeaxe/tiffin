declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
	const factory: () => unknown;
	export default factory;
}

declare module '*?url' {
	const url: string;
	export default url;
}

declare module '*.txt?raw' {
	const text: string;
	export default text;
}

declare module 'gifenc' {
	export type Palette = number[][];
	export interface GifEncoder {
		writeFrame(
			index: Uint8Array,
			width: number,
			height: number,
			opts?: { palette?: Palette; delay?: number; repeat?: number; transparent?: boolean; dispose?: number }
		): void;
		finish(): void;
		bytes(): Uint8Array;
	}
	export function GIFEncoder(opts?: { auto?: boolean; initialCapacity?: number }): GifEncoder;
	export function quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number, opts?: { format?: 'rgb565' | 'rgb444' | 'rgba4444' }): Palette;
	export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: Palette, format?: 'rgb565' | 'rgb444' | 'rgba4444'): Uint8Array;
}

declare module 'csso/dist/csso.esm' {
	export function minify(css: string, options?: { restructure?: boolean; comments?: boolean | 'exclamation' | 'first-exclamation' }): { css: string };
}

// RNNoise's async Emscripten loader (12 KB); the .wasm comes from /vendor/rnnoise/.
declare module '@jitsi/rnnoise-wasm/dist/rnnoise.js' {
	export default function createRNNWasmModule(options?: {
		wasmBinary?: ArrayBuffer | Uint8Array;
		locateFile?: (path: string) => string;
	}): Promise<unknown>;
}

declare module 'hyparquet-compressors/src/brotli.streams.js' {
	export class BrotliOutput {
		buffer: Uint8Array;
	}
}
