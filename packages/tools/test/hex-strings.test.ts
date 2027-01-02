import { describe, expect, it } from 'vitest';
import { STRING_LENGTH, stringKinds, strings, wholeText } from '../src/lib/hex-strings';

const utf8 = (text: string) => [...new TextEncoder().encode(text)];
const utf16 = (text: string, big = false) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).flatMap((c) => (big ? [c >> 8, c & 255] : [c & 255, c >> 8]));
const list = async (bytes: number[] | Uint8Array, least = 4) => {
	const { at, kind, text } = await strings(new Blob([Uint8Array.from(bytes)]), least);
	return text.map((t, i) => [at[i], stringKinds[kind[i]!], t]);
};

describe('text inside a file', () => {
	it('finds it with its place, in every encoding', async () => {
		const data = [1, 2, ...utf8('Hello, world!'), 0, 0xff, ...utf8('Grüße'), 0, ...utf8('नमस्ते'), 0, 0, ...utf16('Notepad'), 0, 0, ...utf8('abc'), 0];
		expect(await list(data)).toEqual([
			[2, 'ASCII', 'Hello, world!'], [17, 'UTF-8', 'Grüße'], [25, 'UTF-8', 'नमस्ते'], [45, 'UTF-16 LE', 'Notepad']
		]);
		expect((await list(data, 3)).at(-1)).toEqual([61, 'ASCII', 'abc']);
		expect(await list([...utf16('Привет, мир', true), 0, 0])).toEqual([[0, 'UTF-16 BE', 'Привет, мир']]);
	});

	it('takes UTF-16 from the right end, whatever is around it', async () => {
		for (const [before, after] of [[[], []], [[0, 0, 0], [0, 0]], [[9, 255], [9, 255]], [[0, 0], [7]]] as const)
			expect(await list([...before, ...utf16('Windows'), ...after]), `${before} ${after}`).toEqual([[before.length, 'UTF-16 LE', 'Windows']]);
		for (const [before, after] of [[[], []], [[9, 255], [9, 255]], [[0, 0], [7]]] as const)
			expect(await list([...before, ...utf16('Windows', true), ...after]), `${before} ${after}`).toEqual([[before.length, 'UTF-16 BE', 'Windows']]);
		// The two bytes before it can be a letter too, of an alphabet that has nothing to do with it.
		expect(await list([0x14, 0x17, 0x40, 0, ...utf16('Windows'), 0, 0])).toEqual([[2, 'UTF-16 LE', '@Windows']]);
		// Between zeros it fits both ways, so what the rest of the file has decides.
		expect((await list([0, 0, ...utf16('Windows', true), 0, 0, 7, ...utf16('Registry', true), 9, 9])).map(([, kind]) => kind)).toEqual(['UTF-16 BE', 'UTF-16 BE']);
	});

	it('finds the same over the edge of a window, and cuts only what it shows of a long text', async () => {
		const edge = 4 * 1024 * 1024;
		for (const shift of [-7, -6, -5, -2, -1]) {
			const bytes = new Uint8Array(edge + 4000);
			bytes.set(utf8('क्षत्रिय über'), edge + shift);
			expect(await list(bytes), `${shift}`).toEqual([[edge + shift, 'UTF-8', 'क्षत्रिय über']]);
			bytes.fill(0);
			bytes.set(utf16('Fenster'), edge + shift);
			expect(await list(bytes), `${shift}`).toEqual([[edge + shift, 'UTF-16 LE', 'Fenster']]);
		}
		const long = new Uint8Array(edge + 50).fill(0x61);
		const { at, length, text, total } = await strings(new Blob([long]), 4);
		expect([at[0], length[0], text[0]!.length, total]).toEqual([0, edge + 50, STRING_LENGTH, 1]);
	});

	it('knows all of a long text, also where a sign in it divides it', async () => {
		const words = 'The hills are far away. '.repeat(1000);
		for (const before of [0, 4 * 1024 * 1024 - 100]) {
			const blob = new Blob([new Uint8Array(before), `©${words}© 2027\n`]);
			const found = await strings(blob, 4);
			expect([...found.at].map((at, i) => [at - before, found.length[i], found.text[i]!.length]), `${before}`).toEqual([[2, 24_000, STRING_LENGTH], [24_004, 5, 5]]);
			expect(await new Blob([await wholeText(blob, found, 0), await wholeText(blob, found, 1)]).text()).toBe(`${words} 2027`);
		}
		for (const big of [false, true]) {
			const blob = new Blob([Uint8Array.from(utf16(words, big))]);
			const found = await strings(blob, 4);
			expect([found.at[0], found.length[0], stringKinds[found.kind[0]!], found.total]).toEqual([0, 48_000, big ? 'UTF-16 BE' : 'UTF-16 LE', 1]);
			expect(await wholeText(blob, found, 0)).toBe(words);
		}
	});

	it('leaves out a last byte that’s no letter', async () => {
		expect((await strings(new Blob([Uint8Array.from([...utf16('Windows'), 7])]), 4)).length[0]).toBe(14);
	});

	it('makes no words of bytes that only look like letters', async () => {
		// Latin letters with a Cyrillic one between them, as in compressed data.
		expect(await list([...utf8('abӮcd'), 0])).toEqual([]);
		expect(await list([...utf8('Webサイト'), 0])).toEqual([[0, 'UTF-8', 'Webサイト']]);
		const noise = new Uint8Array(1_000_000);
		for (let i = 0, seed = 5; i < noise.length; i++) noise[i] = (seed = Math.imul(seed, 48_271) + 11) >> 15;
		const found = await strings(new Blob([noise]), 4);
		const count = (kind: number) => found.kind.filter((k) => k === kind).length;
		// Of a million random bytes, ASCII alone makes about 12,000 such texts.
		expect(count(0)).toBeGreaterThan(8000);
		expect(count(1)).toBeLessThan(count(0) * 0.1);
		expect(count(2) + count(3)).toBeLessThan(40);
	});
});
