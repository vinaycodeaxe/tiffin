import { describe, expect, it } from 'vitest';
import { Places } from '../src/lib/byte-windows';
import { compare, realign } from '../src/lib/hex-compare';
import { randomness } from '../src/lib/hex-randomness';

const MB = 1024 * 1024;
let seed = 11;
/** Bytes that look like chance, and are the same in each run. */
const noise = (length: number) => {
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) out[i] = (seed = Math.imul(seed, 48_271) + 11) >> 15;
	return out;
};
const text = (length: number) => new TextEncoder().encode('The quick brown fox jumps over the lazy dog, 1234 times.\n'.repeat(Math.ceil(length / 57)).slice(0, length));
const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

describe('randomness along a file', () => {
	it('tells empty, readable and packed parts apart', async () => {
		const { points, step, parts, bits } = await randomness(new Blob([new Uint8Array(40_000), text(60_000), noise(100_000)]));
		expect(points.length).toBe(512);
		expect(parts.map(({ part }) => part)).toEqual(['same', 'text', 'packed']);
		expect(Math.abs(parts[1]!.at - 40_000)).toBeLessThan(2 * step);
		expect(Math.abs(parts[2]!.at - 100_000)).toBeLessThan(2 * step);
		expect(parts.reduce((sum, { length }) => sum + length, 0)).toBe(200_000);
		expect(bits).toBeGreaterThan(5);
	});

	it('gives chance the highest value and one byte the lowest, for short and long files', async () => {
		for (const size of [512, 700, 5000, 4 * MB + 5]) {
			const random = await randomness(new Blob([noise(size)]));
			expect(Math.min(...random.points), `${size}`).toBeGreaterThan(0.95);
			expect(random.parts, `${size}`).toEqual([{ at: 0, length: size, part: 'packed' }]);
			expect(random.counts.reduce((sum, count) => sum + count), `${size}`).toBe(size);
			expect(Math.max(...(await randomness(new Blob([new Uint8Array(size).fill(7)]))).points), `${size}`).toBe(0);
		}
		expect((await randomness(new Blob([]))).bits).toBe(0);
		expect((await randomness(new Blob(['short']))).points.length).toBe(0);
	});

	it('has the same entropy as other programs', async () => {
		// Python: -sum(n / 8 * log2(n / 8)) for 4, 2, 1 and 1.
		expect((await randomness(new Blob(['aaaabbcd']))).bits).toBeCloseTo(1.75, 10);
		expect((await randomness(new Blob([Uint8Array.from({ length: 256 }, (_, i) => i)]))).bits).toBe(8);
	});

	it('keeps the list of parts short, whatever changes along the way', async () => {
		const stripes = Array.from({ length: 300 }, (_, i) => (i % 2 ? noise(4000) : new Uint8Array(4000)));
		const { parts } = await randomness(new Blob(stripes));
		expect(parts.length).toBeLessThanOrEqual(40);
		expect(parts.reduce((sum, { length }) => sum + length, 0)).toBe(1_200_000);
	});
});

describe('two files', () => {
	it('lists where they differ, as cmp -l does', async () => {
		const first = noise(5 * MB);
		const second = first.slice();
		// At the start, over an edge between windows, near each other, and at the end.
		const places = [0, 4 * MB - 1, 4 * MB, 5_000_000, 5_000_006, 5_000_020, 5 * MB - 1];
		for (const at of places) second[at] = second[at]! ^ 1;
		const { at, length, total, bytes } = await compare(new Blob([first]), new Blob([second]));
		expect([...at].map((place, i) => [place, length[i]])).toEqual([[0, 1], [4 * MB - 1, 2], [5_000_000, 7], [5_000_020, 1], [5 * MB - 1, 1]]);
		expect([total, bytes]).toEqual([5, 7]);
	});

	it('compares only what both have, from where the second one should start', async () => {
		const data = noise(5000);
		const blob = new Blob([data]);
		// What only one of them has doesn't count as a difference, but it's known.
		expect(await compare(blob, blob)).toMatchObject({ total: 0, bytes: 0, alone: 0 });
		expect(await compare(blob, new Blob([data.subarray(0, 3001)]))).toMatchObject({ total: 0, bytes: 0, alone: 1999 });
		expect(await compare(blob, new Blob([data.subarray(13)]), -13)).toMatchObject({ total: 0, bytes: 0, alone: 13 });
		expect(await compare(new Blob([data.subarray(13)]), blob, 13)).toMatchObject({ total: 0, bytes: 0, alone: 13 });
		expect(await compare(new Blob([data.subarray(13)]), new Blob([data.subarray(0, 4000)]), 13)).toMatchObject({ total: 0, bytes: 0, alone: 1013 });
		expect((await compare(blob, new Blob([data.subarray(13)]))).bytes).toBeGreaterThan(4900);
		expect(await compare(blob, new Blob([]))).toMatchObject({ total: 0, bytes: 0, alone: 5000 });
		expect(await compare(blob, blob, 6000)).toMatchObject({ total: 0, bytes: 0, alone: 10_000 });
	});

	it('keeps lengths of more than 4 GB', () => {
		const places = new Places();
		places.add(7, 5_000_000_000);
		expect([places.listed().length[0], places.sorted().length[0]]).toEqual([5_000_000_000, 5_000_000_000]);
	});

	it('finds where the second one goes on after bytes were added or taken out', async () => {
		const data = noise(60_000);
		const added = new Blob([data.subarray(0, 20_000), 'something new', data.subarray(20_000)]);
		expect(await realign(new Blob([data]), added, 0, 20_000)).toBe(13);
		expect(await realign(added, new Blob([data]), 0, 20_000)).toBe(-13);
		expect(await realign(new Blob([data]), new Blob([noise(60_000)]), 0, 100)).toBeUndefined();
		expect(await realign(new Blob([new Uint8Array(5000)]), new Blob([new Uint8Array(6000)]), 0, 0)).toBeUndefined();
		expect((await bytes(added)).length).toBe(60_013);
	});
});
