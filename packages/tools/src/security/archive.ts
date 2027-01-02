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

/** Reads on, and returns what it has when the rest is damaged. */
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
		/** Ways in which its headers mislead programs, but not Android. */
		readonly odd: ReadonlySet<'locked' | 'method' | 'twice'>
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

	/** A part as it is in the file, without reading it. Only for one that isn't packed. */
	async stored(part: Part): Promise<Blob> {
		const [from, to] = await this.place(part);
		return this.blob.slice(from, to);
	}

	/** The contents, piece by piece and never more than the list says. What's unreadable is left out. */
	async *pieces(part: Part): AsyncGenerator<Uint8Array> {
		const [from, to] = await this.place(part);
		if ((this.left -= part.size) < 0) throw new Unreadable('There is too much in this file');
		if (part.method !== 8) {
			for (let at = from; at < to; at += NEARBY) yield await this.slice(at, Math.min(to, at + NEARBY));
			return;
		}
		// Nothing can be packed this small. Claiming it costs memory, and nothing else.
		if (part.size > part.packed * 1100 + 1000) throw new Unreadable('A part claims an impossible size');
		if (part.packed < SMALL && part.size < 32 * 1024 * 1024) {
			yield inflateSync(await this.slice(from, to), { out: new Uint8Array(part.size) });
			return;
		}
		let left = part.size;
		try {
			for await (const piece of inflated(this.blob.slice(from, to))) {
				yield piece.subarray(0, left);
				left -= piece.length;
				if (left <= 0) return;
			}
		} catch (error) {
			if (left === part.size) throw error;
		}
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
	const odd = new Set<'locked' | 'method' | 'twice'>();
	const names = new Set<string>();
	const decoder = new TextDecoder();
	for (let at = 0; parts.length < count && at + 46 <= bytes.length && entries.getUint32(at, true) === ENTRY; ) {
		const name = decoder.decode(bytes.subarray(at + 46, at + 46 + entries.getUint16(at + 28, true)));
		const method = entries.getUint16(at + 10, true);
		if (entries.getUint16(at + 8, true) & 1) odd.add('locked');
		if (method !== 0 && method !== 8) odd.add('method');
		if (names.has(name)) odd.add('twice');
		names.add(name);
		parts.push({ name, method, sum: entries.getUint32(at + 16, true), packed: entries.getUint32(at + 20, true), size: entries.getUint32(at + 24, true), at: entries.getUint32(at + 42, true) });
		at += 46 + entries.getUint16(at + 28, true) + entries.getUint16(at + 30, true) + entries.getUint16(at + 32, true);
	}
	return parts.length ? new Archive(blob, parts, list, end, odd) : null;
}
