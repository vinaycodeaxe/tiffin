/**
 * ZIP files for tools that look into something they don't trust: the list at the end, then only the parts that are asked
 * for, the way Android reads an app. lib/zip.ts refuses files whose headers contradict each other. Here that's a finding:
 * some are made that way, so that programs which look into them fail while a phone or Office still opens them.
 */
import { inflateSync } from 'fflate';
import { bytesOf } from '../lib/util';

/** Why a part can't be read. Only for developers: what people get to see is written where it's caught. */
export class Unreadable extends Error {}

export interface Part {
	name: string;
	/** 8 is packed. Android takes the bytes of everything else as they are. */
	method: number;
	packed: number;
	size: number;
	/** Its checksum (CRC-32), which nobody has to keep to. */
	sum: number;
	/** Where its own header starts. */
	at: number;
}

const EOCD = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
/** The list of an app with the most parts a ZIP can have, and long names. */
const MAX_LIST = 32 * 1024 * 1024;
/** Packed parts below this are unpacked in one go, which is quicker than starting a stream for each. */
const SMALL = 512 * 1024;
/** All that's unpacked of one file. Small files can hold thousands of times more than this. */
const MAX_UNPACKED = 16 * 1024 ** 3;
/** Small parts come from a piece of the file that's already in memory, or thousands of them would take thousands of reads. */
const NEARBY = 4 * 1024 * 1024;

export const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** What a size says when the real one is in an extra field. Some programs write it that way for small parts, too. */
const ELSEWHERE = 0xffffffff;
function sizes(extra: Uint8Array, values: readonly number[]): number[] {
	const view = viewOf(extra);
	for (let at = 0; at + 4 <= extra.length; at += 4 + view.getUint16(at + 2, true)) {
		if (view.getUint16(at, true) !== 1) continue;
		let next = at + 4;
		return values.map((value) => (value !== ELSEWHERE || next + 8 > extra.length ? value : Number(view.getBigUint64((next += 8) - 8, true))));
	}
	return [...values];
}

async function* inflated(blob: Blob): AsyncGenerator<Uint8Array> {
	const reader = blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) return;
			yield value;
		}
	} finally {
		await reader.cancel().catch(() => undefined);
	}
}

export type Odd = 'locked' | 'method' | 'twice' | 'short';

export class Archive {
	readonly byName = new Map<string, Part>();
	private left = MAX_UNPACKED;
	private near: { at: number; bytes: Uint8Array } = { at: 0, bytes: new Uint8Array() };

	constructor(
		readonly blob: Blob,
		readonly parts: readonly Part[],
		/** Where the list of parts starts, and where it ends. */
		readonly list: number,
		readonly end: number,
		/** Ways in which its headers mislead programs, but not Android or Office. */
		readonly odd: ReadonlySet<Odd>
	) {
		for (const part of parts) if (!this.byName.has(part.name)) this.byName.set(part.name, part);
	}

	private async slice(from: number, to: number): Promise<Uint8Array> {
		const { at, bytes } = this.near;
		if (from >= at && to <= at + bytes.length) return bytes.subarray(from - at, to - at);
		if (to - from > NEARBY) return bytesOf(this.blob.slice(from, to));
		this.near = { at: from, bytes: await bytesOf(this.blob.slice(from, from + NEARBY)) };
		return this.near.bytes.subarray(0, to - from);
	}

	/** Where its contents are. The part's own header says so, and may differ from the list. */
	async place(part: Part): Promise<[from: number, to: number]> {
		const head = await this.slice(part.at, part.at + 30);
		const view = viewOf(head);
		if (head.length < 30 || view.getUint32(0, true) !== LOCAL) throw new Unreadable('A part has no header');
		const from = part.at + 30 + view.getUint16(26, true) + view.getUint16(28, true);
		return [from, from + (part.method === 8 ? part.packed : part.size)];
	}

	/** Whether a part's own header has the same name and the same way of packing as the list. */
	async agrees({ name, method, at }: Part): Promise<boolean> {
		const head = await this.slice(at, at + 30);
		if (head.length < 30) return false;
		const view = viewOf(head);
		const own = new TextDecoder().decode(await this.slice(at + 30, at + 30 + view.getUint16(26, true)));
		return own === name && view.getUint16(8, true) === method;
	}

	/** A part as it is in the file, without reading it. Only for one that isn't packed. */
	async stored(part: Part): Promise<Blob> {
		const [from, to] = await this.place(part);
		return this.blob.slice(from, to);
	}

	/** The contents, piece by piece. Throws when there's less or more than the list says, as something else could read on. */
	async *pieces(part: Part): AsyncGenerator<Uint8Array> {
		// A folder, or an empty file.
		if (!part.size && !part.packed) return;
		const [from, to] = await this.place(part);
		// Nothing can be packed this small, or end after the file does. Claiming it costs memory, and would use up what other
		// parts may take.
		if (part.method === 8 ? part.size > part.packed * 1100 + 1000 : to > this.blob.size) throw new Unreadable('A part claims an impossible size');
		if ((this.left -= part.size) < 0) throw new Unreadable('There is too much in this file');
		if (part.method !== 8) {
			for (let at = from; at < to; at += NEARBY) yield await this.slice(at, Math.min(to, at + NEARBY));
			return;
		}
		if (part.packed < SMALL && part.size < 32 * 1024 * 1024) {
			// One more, to see whether it goes on.
			const bytes = inflateSync(await this.slice(from, to), { out: new Uint8Array(part.size + 1) });
			if (bytes.length !== part.size) throw new Unreadable('A part has another size than the list says');
			yield bytes;
			return;
		}
		let left = part.size;
		for await (const piece of inflated(this.blob.slice(from, to))) {
			if ((left -= piece.length) < 0) break;
			yield piece;
		}
		if (left) throw new Unreadable('A part has another size than the list says');
	}

	/** How it begins: all of a small part, and the first piece of a larger one. */
	async start(part: Part): Promise<Uint8Array> {
		for await (const piece of this.pieces(part)) return piece;
		return new Uint8Array();
	}

	/** A ZIP within this one, such as an app in a bundle. Null when it isn't a ZIP. */
	async inside(part: Part): Promise<Archive | null> {
		if (part.method !== 8) return openArchive(await this.stored(part));
		// It's packed already, so packing it again saves next to nothing.
		if (part.size > part.packed * 20 + 1_000_000) throw new Unreadable('A part claims an impossible size');
		// Blobs in pieces, which the browser may keep on the disk.
		const blobs: Blob[] = [];
		let pieces: BlobPart[] = [];
		let size = 0;
		for await (const piece of this.pieces(part)) {
			pieces.push(piece.slice());
			if ((size += piece.length) < 16 * 1024 * 1024) continue;
			blobs.push(new Blob(pieces));
			pieces = [];
			size = 0;
		}
		return openArchive(new Blob([...blobs, ...pieces]));
	}

	async read(part: Part, limit = 64 * 1024 * 1024): Promise<Uint8Array> {
		if (part.size > limit) throw new Unreadable('A part is too large');
		const out = new Uint8Array(part.size);
		let at = 0;
		for await (const piece of this.pieces(part)) {
			out.set(piece, at);
			at += piece.length;
		}
		return out.subarray(0, at);
	}
}

/** Null when it isn't a ZIP, or has no readable list. */
export async function openArchive(blob: Blob): Promise<Archive | null> {
	const from = Math.max(0, blob.size - 22 - 0xffff);
	const tail = await bytesOf(blob.slice(from));
	const view = viewOf(tail);
	// The right one is followed by a comment that ends where the file does. The comment could contain another one.
	let found = -1;
	for (let at = tail.length - 22; at >= 0; at--) {
		if (view.getUint32(at, true) !== EOCD) continue;
		if (found < 0) found = at;
		if (at + 22 + view.getUint16(at + 20, true) === tail.length) {
			found = at;
			break;
		}
	}
	if (found < 0) return null;
	const end = from + found;
	const list = view.getUint32(found + 16, true);
	const count = view.getUint16(found + 10, true);
	if (list >= end || end - list > MAX_LIST) return null;
	const bytes = await bytesOf(blob.slice(list, end));
	const entries = viewOf(bytes);
	const parts: Part[] = [];
	const odd = new Set<Odd>();
	const names = new Set<string>();
	const decoder = new TextDecoder();
	for (let at = 0; parts.length < count && at + 46 <= bytes.length && entries.getUint32(at, true) === ENTRY; ) {
		const from = at + 46 + entries.getUint16(at + 28, true);
		const to = from + entries.getUint16(at + 30, true);
		const name = decoder.decode(bytes.subarray(at + 46, from));
		const method = entries.getUint16(at + 10, true);
		if (entries.getUint16(at + 8, true) & 1) odd.add('locked');
		if (method !== 0 && method !== 8) odd.add('method');
		if (names.has(name)) odd.add('twice');
		names.add(name);
		const [size, packed, start] = sizes(bytes.subarray(from, to), [24, 20, 42].map((place) => entries.getUint32(at + place, true))) as [number, number, number];
		parts.push({ name, method, sum: entries.getUint32(at + 16, true), packed, size, at: start });
		at = to + entries.getUint16(at + 32, true);
	}
	if (parts.length < count) odd.add('short');
	return parts.length ? new Archive(blob, parts, list, end, odd) : null;
}
