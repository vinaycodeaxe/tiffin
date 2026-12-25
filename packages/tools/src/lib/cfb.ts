/** Compound files (OLE, "CFB"): a small file system in a file, which Outlook uses for .msg. Reading only. */
import { ToolError } from '@tiffin/core';

export interface CfbEntry {
	name: string;
	/** Undefined for a folder ("storage"). */
	read?: () => Uint8Array;
	size: number;
	children: CfbEntry[];
}

const FREE = 0xfffffffa; // From here on, a sector number is a marker: free, end of chain, FAT or DIFAT.
const damaged = () => new ToolError('This file is damaged or cut short.', 'Save it again from the mail app it came from.');

export function readCompound(bytes: Uint8Array): CfbEntry {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 512 || view.getUint32(0) !== 0xd0cf11e0 || view.getUint32(4) !== 0xa1b11ae1) throw damaged();
	const shift = view.getUint16(30, true);
	if (shift !== 9 && shift !== 12) throw damaged();
	const size = 1 << shift;
	const total = Math.ceil(bytes.length / size);
	/** A sector's bytes. The last one may be shorter: some writers don't pad it. */
	const sector = (n: number) => {
		const at = (n + 1) * size;
		if (n >= total || at >= bytes.length) throw damaged();
		return bytes.subarray(at, at + size);
	};
	const numbers = (data: Uint8Array) => {
		const out = new Uint32Array(data.length >> 2);
		const from = new DataView(data.buffer, data.byteOffset, data.byteLength);
		for (let i = 0; i < out.length; i++) out[i] = from.getUint32(i * 4, true);
		return out;
	};

	// The table of sectors is itself in sectors: 109 listed in the header, the rest in a chain of lists.
	const tables = new Map<number, Uint32Array>();
	const load = (list: Uint32Array) => {
		for (const n of list) {
			if (n >= FREE) continue;
			// Each is loaded once: a small file could list the same one a million times and use up the memory.
			if (tables.has(n)) throw damaged();
			tables.set(n, numbers(sector(n)));
		}
	};
	load(numbers(bytes.subarray(76, 512)));
	let next = view.getUint32(68, true);
	for (let hops = 0; next < FREE; hops++) {
		if (hops > total) throw damaged();
		const list = numbers(sector(next));
		load(list.subarray(0, -1));
		next = list.at(-1)!;
	}
	const fat = [...tables.values()];
	const perTable = size >> 2;
	const following = (n: number) => fat[Math.floor(n / perTable)]?.[n % perTable] ?? FREE;

	const chain = (first: number, length = Infinity) => {
		const parts: Uint8Array[] = [];
		let got = 0;
		for (let n = first; n < FREE && got < length; n = following(n)) {
			if (parts.length > total) throw damaged();
			const part = sector(n);
			parts.push(part);
			got += part.length;
		}
		if (Number.isFinite(length) && got < length) throw damaged();
		const out = new Uint8Array(Math.min(got, length));
		let at = 0;
		for (const part of parts) {
			out.set(part.subarray(0, out.length - at), at);
			at += part.length;
		}
		return out;
	};

	const directory = chain(view.getUint32(48, true));
	const count = Math.floor(directory.length / 128);
	if (!count) throw damaged();
	const records = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
	const start = (i: number) => records.getUint32(i * 128 + 116, true);
	const lengthOf = (i: number) => records.getUint32(i * 128 + 120, true);

	// Streams under 4 KB share sectors of 64 bytes, inside a stream that belongs to the root. No other limit is allowed.
	const cutoff = view.getUint32(56, true);
	if (cutoff !== 4096) throw damaged();
	let small: Uint8Array | undefined;
	let smallNext: Uint32Array | undefined;
	const readSmall = (first: number, length: number) => {
		small ??= chain(start(0), lengthOf(0));
		smallNext ??= numbers(chain(view.getUint32(60, true)));
		const out = new Uint8Array(length);
		let at = 0;
		for (let n = first; n < FREE && at < length; n = smallNext[n] ?? FREE) {
			const part = small.subarray(n * 64, n * 64 + Math.min(64, length - at));
			if (!part.length) throw damaged();
			out.set(part, at);
			at += part.length;
		}
		if (at < length) throw damaged();
		return out;
	};

	const seen = new Set<number>();
	/** Streams don't share bytes, so all of them together can't be larger than the file. */
	let claimed = 0;
	/** The entries of a folder form a search tree of their own. */
	const siblings = (first: number): CfbEntry[] => {
		const out: CfbEntry[] = [];
		const stack = [first];
		while (stack.length) {
			const i = stack.pop()!;
			if (i >= count) continue;
			if (seen.has(i)) throw damaged();
			seen.add(i);
			out.push(entry(i));
			stack.push(records.getUint32(i * 128 + 68, true), records.getUint32(i * 128 + 72, true));
		}
		return out;
	};
	const entry = (i: number): CfbEntry => {
		const at = i * 128;
		const type = records.getUint8(at + 66);
		const name = new TextDecoder('utf-16le').decode(directory.subarray(at, at + Math.max(0, Math.min(64, records.getUint16(at + 64, true)) - 2)));
		const length = lengthOf(i);
		if (type === 2) {
			claimed += length;
			if (claimed > bytes.length) throw damaged();
			return { name, size: length, children: [], read: () => (length < cutoff ? readSmall(start(i), length) : chain(start(i), length)) };
		}
		return { name, size: 0, children: siblings(records.getUint32(at + 76, true)) };
	};
	seen.add(0);
	return entry(0);
}
