/** Parts of a picked file, read at once and not in a while, for code that can't wait. Only a worker can do that. */
import { ToolError } from '@tiffin/core';
import { goneMessage } from './row-export';

/** Synchronous reads. In a worker, see blobPages(). */
export interface PageSource {
	size: number;
	read(start: number, length: number): Uint8Array;
}

const BLOCK = 64 * 1024;
const BLOCKS = 512;

/** Reads a Blob in blocks, keeping the last 32 MB. For workers: only they have synchronous file readers. */
export function blobPages(blob: Blob): PageSource {
	const reader = new (globalThis as unknown as { FileReaderSync: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer } }).FileReaderSync();
	return cachedPages(blob.size, (start, end) => {
		try {
			return new Uint8Array(reader.readAsArrayBuffer(blob.slice(start, end)));
		} catch {
			throw new ToolError(goneMessage);
		}
	});
}

export function cachedPages(size: number, load: (start: number, end: number) => Uint8Array): PageSource {
	const blocks = new Map<number, Uint8Array>();
	const block = (index: number) => {
		let data = blocks.get(index);
		if (data) blocks.delete(index);
		else {
			data = load(index * BLOCK, Math.min(size, (index + 1) * BLOCK));
			if (blocks.size >= BLOCKS) blocks.delete(blocks.keys().next().value!);
		}
		blocks.set(index, data);
		return data;
	};
	return {
		size,
		read(start, length) {
			const out = new Uint8Array(Math.max(0, Math.min(length, size - start)));
			for (let done = 0; done < out.length; ) {
				const at = start + done;
				const piece = block(Math.floor(at / BLOCK)).subarray(at % BLOCK, (at % BLOCK) + out.length - done);
				if (!piece.length) throw new Error('The file ended early.');
				out.set(piece, done);
				done += piece.length;
			}
			return out;
		}
	};
}
