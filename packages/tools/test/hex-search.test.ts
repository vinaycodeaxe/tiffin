import { describe, expect, it } from 'vitest';
import { search, searchFrom, textEncodings, type Query } from '../src/lib/hex-search';

const MB = 1024 * 1024;
const encode = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string, big = false) => Uint8Array.from([...text].flatMap((c) => (big ? [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255] : [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])));
/** Zeros with something at these places. */
function around(size: number, parts: [number, Uint8Array][]) {
	const bytes = new Uint8Array(size);
	for (const [at, part] of parts) bytes.set(part, at);
	return new Blob([bytes]);
}
const found = async (blob: Blob, query: Query) => {
	const { at, length, kind, total } = await search(blob, query);
	expect(total).toBe(at.length);
	return [...at].map((place, i) => [place, length[i], textEncodings[kind[i]!]]);
};
const places = async (content: string | Uint8Array, query: Query) => [...(await search(new Blob([content as BlobPart]), query)).at];
const text = (text: string, matchCase = false): Query => ({ kind: 'text', text, matchCase });

describe('looking for text and bytes', () => {
	it('finds text in every encoding, also where two parts of the file meet', async () => {
		const edge = 4 * MB;
		const blob = around(9 * MB, [[3, encode('Passwort')], [edge - 3, encode('passwort')], [2 * edge - 6, utf16('PASSWORT')], [edge + 1000, utf16('Passwort\u0901', true)], [9 * MB - 8, encode('Passwort')]]);
		expect(await found(blob, text('passwort'))).toEqual([
			[3, 8, 'UTF-8'], [edge - 3, 8, 'UTF-8'], [edge + 1000, 16, 'UTF-16 BE'], [2 * edge - 6, 16, 'UTF-16 LE'], [9 * MB - 8, 8, 'UTF-8']
		]);
		expect(await found(blob, text('passwort', true))).toEqual([[edge - 3, 8, 'UTF-8']]);
	});

	it('takes UTF-16 from the right end, inside longer text too', async () => {
		for (const big of [false, true]) {
			const kind = big ? 'UTF-16 BE' : 'UTF-16 LE';
			for (const before of [[], [9], [0, 9, 7]])
				expect(await found(new Blob([Uint8Array.from([...before, ...utf16('My Windows files', big), 5])]), text('windows')), kind).toEqual([[before.length + 6, 14, kind]]);
		}
		// Right where a part of the file begins, with the zero before it in the last one.
		expect(await found(around(5 * MB, [[4 * MB, utf16('Windows')]]), text('windows'))).toEqual([[4 * MB, 14, 'UTF-16 LE']]);
	});

	it('takes no longer where long text has no line breaks', { timeout: 20_000 }, async () => {
		for (const big of [false, true]) {
			const { total, kind } = await search(new Blob([new Uint8Array(1), utf16('over the hills '.repeat(40_000), big)]), text('the'));
			expect([total, new Set(kind)], `${big}`).toEqual([40_000, new Set([big ? 2 : 1])]);
		}
	});

	it('ignores case for letters of other alphabets, without mixing them up', async () => {
		expect(await places('Ärger, ärger, ÄRGER', text('ärger'))).toEqual([0, 8, 16]);
		// р and Р differ in both bytes, and half of each is another letter.
		expect(await places('рРѠ', text('Р'))).toEqual([0, 2]);
		expect(await places('क्षत्रिय', text('त्रि'))).toEqual([9]);
	});

	it('counts places that touch, but not those inside each other', async () => {
		expect(await places('aaaaa', text('aa'))).toEqual([0, 2]);
		expect(await places(new Uint8Array(9), { kind: 'hex', text: '00 00' })).toEqual([0, 2, 4, 6]);
		// The same over the edge of a window.
		const { at, total } = await search(new Blob([new Uint8Array(4 * MB + 4)]), { kind: 'hex', text: '00 00 00' });
		expect([total, at.length]).toEqual([Math.floor((4 * MB + 4) / 3), 100_000]);
	});

	it('finds hex with digits that can be any', async () => {
		const data = Uint8Array.of(0x4d, 0x5a, 1, 0x50, 0x4d, 0x5a, 2, 0x5f, 0x4d, 0x5a, 3, 0x60);
		expect(await places(data, { kind: 'hex', text: '4D 5A ?? 5?' })).toEqual([0, 4]);
		expect(await places(data, { kind: 'hex', text: '??5A03' })).toEqual([8]);
		await expect(search(new Blob(), { kind: 'hex', text: '4D5' })).rejects.toThrow('pairs of hex digits');
	});

	it('finds regular expressions over bytes', async () => {
		const regex = (text: string, matchCase = true): Query => ({ kind: 'regex', text, matchCase });
		const edge = 4 * MB;
		const blob = around(5 * MB, [[0, encode('GIF89a')], [edge - 2, encode('CTF{over_the_edge}')], [edge + 500, Uint8Array.of(0x80, 0x9f, 0xff)]]);
		const all = async (query: Query) => [...(await search(blob, query)).at];
		expect(await all(regex('ctf\\{[^}]+\\}', false))).toEqual([edge - 2]);
		expect(await all(regex('\\x80.\\xff'))).toEqual([edge + 500]);
		// The start of the file, and not of each part that's read.
		expect(await all(regex('^GIF8[79]a'))).toEqual([0]);
		expect(await all(regex('^\\x00'))).toEqual([]);
		expect(await all(regex('(?<=over_)the'))).toEqual([edge + 7]);
		await expect(search(blob, regex('('))).rejects.toThrow('valid pattern');
		// Nothing at all isn't a place.
		expect(await all(regex('x*?'))).toEqual([]);
	});

	it('goes to the next place and back', async () => {
		const blob = around(9 * MB, [[10, encode('find')], [5 * MB, encode('find')], [8 * MB + 1, encode('find')]]);
		const query = text('find');
		const go = async (from: number, back: boolean) => (await searchFrom(blob, query, from, back))?.at;
		expect([await go(0, false), await go(11, false), await go(5 * MB + 1, false), await go(8 * MB + 2, false)]).toEqual([10, 5 * MB, 8 * MB + 1, undefined]);
		expect([await go(9 * MB, true), await go(8 * MB + 1, true), await go(5 * MB, true), await go(10, true)]).toEqual([8 * MB + 1, 5 * MB, 10, undefined]);
	});

	it('finds the same as a plain comparison in random bytes', async () => {
		let seed = 99;
		const random = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
		for (let round = 0; round < 200; round++) {
			const data = Uint8Array.from({ length: 300 }, () => random(3));
			const needle = Uint8Array.from({ length: 1 + random(5) }, () => random(3));
			const expected: number[] = [];
			for (let at = 0; at + needle.length <= data.length; at++)
				if (needle.every((b, i) => data[at + i] === b)) {
					expected.push(at);
					at += needle.length - 1;
				}
			expect(await places(data, { kind: 'hex', text: Array.from(needle, (b) => `0${b}`).join('') })).toEqual(expected);
			expect(await places(data, { kind: 'hex', text: Array.from(needle, (b) => `?${b}`).join('') })).toEqual(expected);
		}
	});
});
