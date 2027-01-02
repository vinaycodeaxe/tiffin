/** How random the bytes of a file are, along the file. Packed and encrypted parts stand out, and so do empty ones. */
import { windows } from './byte-windows';

/** What a part is made of, as far as its randomness tells: one value over and over, text or tables, a program or a mix, or packed or encrypted. */
export const randomParts = ['same', 'text', 'mixed', 'packed'] as const;
export type RandomPart = (typeof randomParts)[number];

export interface Randomness {
	/** From 0 for one value over and over to 1 for what chance makes, every `step` bytes. Empty for a file too short for that. */
	points: Float32Array;
	step: number;
	parts: { at: number; length: number; part: RandomPart }[];
	/** Of the whole file, in bits for each byte. */
	bits: number;
	/** How often each of the 256 values is there. */
	counts: Float64Array;
}

const POINTS = 512;
/** Fewer bytes than this can't say how random they are. */
const LEAST = 512;
const PARTS_MOST = 40;

function entropy(counts: ArrayLike<number>, all: number): number {
	let bits = 0;
	for (let i = 0; i < 256; i++) if (counts[i]) bits -= (counts[i]! / all) * Math.log2(counts[i]! / all);
	return bits;
}

export async function randomness(blob: Blob, progress?: (done: number) => void): Promise<Randomness> {
	const step = Math.max(16, Math.ceil(blob.size / POINTS));
	const number = Math.ceil(blob.size / step);
	const counted = new Uint32Array(number * 256);
	for await (const { at, bytes } of windows(blob, { progress }))
		for (let i = 0; i < bytes.length;) {
			const point = Math.floor((at + i) / step);
			const end = Math.min(bytes.length, (point + 1) * step - at);
			for (const base = point * 256; i < end; i++) counted[base + bytes[i]!]!++;
		}

	const counts = new Float64Array(256);
	for (let i = 0; i < counted.length; i++) counts[i & 255]! += counted[i]!;
	const out: Randomness = { points: new Float32Array(0), step, parts: [], bits: entropy(counts, blob.size), counts };
	if (blob.size < LEAST) return out;

	// Each point looks at its neighbours too, until it has enough bytes.
	const around = Math.ceil((LEAST / step - 1) / 2);
	const near = new Float64Array(256);
	out.points = Float32Array.from({ length: number }, (_, point) => {
		near.fill(0);
		let all = 0;
		const last = Math.min(number - 1, Math.max(point + around, 2 * around));
		for (let p = Math.max(0, Math.min(point - around, number - 1 - 2 * around)); p <= last; p++)
			for (let i = 0; i < 256; i++) {
				const count = counted[p * 256 + i]!;
				near[i]! += count;
				all += count;
			}
		// Even chance doesn't give each value equally often in so few bytes.
		return Math.min(1, entropy(near, all) / (8 - 184 / all));
	});
	out.parts = divided(out.points, step, blob.size);
	return out;
}

const sortOf = (value: number) => (value < 0.05 ? 0 : value < 0.72 ? 1 : value < 0.94 ? 2 : 3);

/** Parts of one kind. Tiny ones join their neighbours. */
function divided(points: Float32Array, step: number, size: number): Randomness['parts'] {
	let parts: { from: number; to: number; sort: number }[] = [];
	const join = () => {
		const joined: typeof parts = [];
		for (const part of parts) {
			const last = joined.at(-1);
			if (last?.sort === part.sort) last.to = part.to;
			else joined.push(part);
		}
		parts = joined;
	};
	points.forEach((value, i) => parts.push({ from: i, to: i + 1, sort: sortOf(value) }));
	join();
	while (parts.length > 1) {
		let least = 0;
		for (let i = 1; i < parts.length; i++) if (parts[i]!.to - parts[i]!.from < parts[least]!.to - parts[least]!.from) least = i;
		const part = parts[least]!;
		if (parts.length <= PARTS_MOST && part.to - part.from > points.length / 100) break;
		const before = parts[least - 1];
		const after = parts[least + 1];
		part.sort = (!after || (before && before.to - before.from >= after.to - after.from) ? before : after)!.sort;
		join();
	}
	return parts.map(({ from, to, sort }) => ({ at: from * step, length: Math.min(size, to * step) - from * step, part: randomParts[sort]! }));
}
