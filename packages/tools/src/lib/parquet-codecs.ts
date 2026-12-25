/** The decompressors of hyparquet-compressors, held to the size a page says it has. Their zstd and Brotli write all there is. */
import type { Compressors } from 'hyparquet';
import { compressors, decompressZstd } from 'hyparquet-compressors';
import { BrotliOutput } from 'hyparquet-compressors/src/brotli.streams.js';

// Brotli data gives its length a part at a time, and the decoder replaces its output with a longer one for each part.
// A page's output has its full length from the start, so replacing it means there's more than the page says.
const outputs = new WeakMap<object, Uint8Array>();
Object.defineProperty(BrotliOutput.prototype, 'buffer', {
	get(this: object) {
		return outputs.get(this);
	},
	set(this: object, bytes: Uint8Array) {
		if (outputs.has(this)) throw new Error('brotli data is longer than its page');
		outputs.set(this, bytes);
	}
});

/** The length of what's in a zstd frame, if its header gives it (RFC 8878, 3.1.1.1). */
function zstdLength(frame: Uint8Array): number | undefined {
	const flags = frame[4]!;
	const single = (flags >> 5) & 1;
	const bytes = [single, 2, 4, 8][flags >> 6]!;
	const at = 6 - single + [0, 1, 2, 4][flags & 3]!;
	const length = frame.subarray(at, at + bytes).reduceRight((sum, byte) => sum * 256 + byte, 0);
	return bytes ? length + (bytes === 2 ? 256 : 0) : undefined;
}

export const codecs: Compressors = {
	...compressors,
	ZSTD(input, length) {
		// Given an output, fzstd stops at its end without saying so.
		const real = zstdLength(input) ?? length;
		if (real !== length) throw new Error(`zstd data of ${real} bytes in a page of ${length}`);
		// It also compares the output with the number 1, which would first turn all of it into text.
		return decompressZstd(input, Object.assign(new Uint8Array(length), { toString: () => '' }));
	}
};
