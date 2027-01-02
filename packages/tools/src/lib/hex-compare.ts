/** Two files byte by byte. */
import { Places } from './byte-windows';

export interface Differences {
	/** Where they start, in the first file, and how many bytes they have. Differences with fewer than 8 equal bytes between them are one. */
	at: Float64Array;
	length: Float64Array;
	/** All there are. The list ends after the first `DIFFERENCES_MOST`. */
	total: number;
	/** How many bytes differ where both files have some. */
	bytes: number;
	/** How many bytes only one of them has, in front of or behind what both have. */
	alone: number;
}
export const DIFFERENCES_MOST = 100_000;

const SIZE = 4 * 1024 * 1024;
const APART = 8;

/** Compares from the start. Where `shift` isn't 0, the second file's bytes stand that many further back, so the first file's byte at 0 meets the second one's at `shift`. */
export async function compare(first: Blob, second: Blob, shift = 0, progress?: (done: number) => void): Promise<Differences> {
	const places = new Places();
	let total = 0;
	let bytes = 0;
	let start = -1;
	let last = -1;
	const end = () => {
		if (start < 0) return;
		if (total++ < DIFFERENCES_MOST) places.add(start, last + 1 - start);
		start = -1;
	};
	const from = Math.max(0, -shift);
	const to = Math.min(first.size, second.size - shift);
	const read = async (at: number) => {
		const until = Math.min(to, at + SIZE);
		return Promise.all([first.slice(at, until).arrayBuffer(), second.slice(at + shift, until + shift).arrayBuffer()]);
	};
	for (let at = from; at < to; at += SIZE) {
		const [a, b] = await read(at);
		const [as, bs] = [new Uint8Array(a), new Uint8Array(b)];
		// Most bytes are equal, so look at four at once.
		const [wideA, wideB] = [new Int32Array(a, 0, a.byteLength >> 2), new Int32Array(b, 0, b.byteLength >> 2)];
		for (let i = 0; i < as.length;) {
			if (i >> 2 < wideA.length && wideA[i >> 2] === wideB[i >> 2]) {
				i += 4;
				continue;
			}
			for (const stop = Math.min(as.length, i + 4); i < stop; i++) {
				if (as[i] === bs[i]) continue;
				if (start >= 0 && at + i - last > APART) end();
				if (start < 0) start = at + i;
				last = at + i;
				bytes++;
			}
		}
		progress?.(Math.min(1, (at + SIZE - from) / (to - from)));
	}
	end();
	const { at, length } = places.listed();
	return { at, length, total, bytes, alone: first.size + second.size - 2 * Math.max(0, to - from) };
}

const SAMPLE = 32;
const AROUND = 1024 * 1024;

/**
 * Where the second file goes on with what the first one has after a difference, as a new `shift`: bytes that were added or
 * taken out move everything after them. Undefined if it isn't near.
 */
export async function realign(first: Blob, second: Blob, shift: number, after: number): Promise<number | undefined> {
	const own = new Uint8Array(await first.slice(after, after + AROUND / 4).arrayBuffer());
	const from = Math.max(0, after + shift - AROUND);
	const other = new Uint8Array(await second.slice(from, after + shift + AROUND).arrayBuffer());
	const places = new Map<number, number>();
	const hash = (bytes: Uint8Array, at: number) => ((bytes[at]! << 24) | (bytes[at + 9]! << 16) | (bytes[at + 18]! << 8) | bytes[at + 27]!) >>> 0;
	for (let round = 0; round < 64; round++) {
		const at = round * (round < 32 ? 16 : 512);
		// Bytes that are all alike are everywhere.
		if (at + SAMPLE <= own.length && new Set(own.subarray(at, at + SAMPLE)).size > 6) places.set(hash(own, at), at);
	}
	if (!places.size) return undefined;
	let best: number | undefined;
	for (let i = 0; i + SAMPLE <= other.length; i++) {
		const at = places.get(hash(other, i));
		if (at === undefined) continue;
		let same = 0;
		while (same < SAMPLE && own[at + same] === other[i + same]) same++;
		const found = from + i - (after + at);
		if (same === SAMPLE && found !== shift && (best === undefined || Math.abs(found - shift) < Math.abs(best - shift))) best = found;
	}
	return best;
}
