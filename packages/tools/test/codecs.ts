import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * The picture codecs the app loads over the network (@jsquash), started from their files, and the browser's
 * ImageData, which they hand pictures over in.
 */
export async function loadCodecs(): Promise<void> {
	class Pixels {
		readonly data: Uint8ClampedArray;
		constructor(data: Uint8ClampedArray | number, readonly width: number, readonly height?: number) {
			this.data = typeof data === 'number' ? new Uint8ClampedArray(data * width * 4) : data;
			if (typeof data === 'number') [this.width, this.height] = [data, width];
			this.height ??= this.data.length / 4 / this.width;
		}
	}
	(globalThis as { ImageData?: unknown }).ImageData ??= Pixels;
	const require = createRequire(import.meta.url);
	const wasm = (name: string, file: string) => WebAssembly.compile(readFileSync(join(dirname(require.resolve(`@jsquash/${name}/package.json`)), 'codec', file)));
	const [decode, encode, png, oxipng] = await Promise.all([import('@jsquash/jpeg/decode.js'), import('@jsquash/jpeg/encode.js'), import('@jsquash/png/decode.js'), import('@jsquash/oxipng/optimise.js')]);
	await decode.init(await wasm('jpeg', 'dec/mozjpeg_dec.wasm'));
	await encode.init(await wasm('jpeg', 'enc/mozjpeg_enc.wasm'));
	await png.init(await wasm('png', 'pkg/squoosh_png_bg.wasm'));
	await oxipng.init(await wasm('oxipng', 'pkg/squoosh_oxipng_bg.wasm'));
}
