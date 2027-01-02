import { afterAll, beforeAll, expect, it, vi } from 'vitest';

/** Chrome 109 is the last one for Windows 7 and 8. It and iOS 15 don't have these, and one call while a module loads keeps its tools shut. */
const missing = [
	[Array.prototype, ['toReversed', 'toSorted', 'toSpliced', 'with', 'findLast', 'findLastIndex']],
	[Object.getPrototypeOf(Uint8Array.prototype), ['toReversed', 'toSorted', 'with', 'findLast', 'findLastIndex']],
	[Object, ['groupBy']],
	[Map, ['groupBy']]
] as [object, string[]][];
const kept: [object, string, PropertyDescriptor][] = [];
beforeAll(() => {
	vi.resetModules();
	for (const [owner, names] of missing)
		for (const name of names) {
			const own = Object.getOwnPropertyDescriptor(owner, name);
			if (!own) continue;
			kept.push([owner, name, own]);
			Reflect.deleteProperty(owner, name);
		}
});
afterAll(() => {
	for (const [owner, name, own] of kept) Object.defineProperty(owner, name, own);
});

it('opens and uses the tools for codes, ciphers, Morse code and RSA', async () => {
	const { convertText } = await import('../src/lib/text-codes');
	expect(convertText('morse', 'encode', 'Tea')).toBe('- . .-');
	expect(convertText('base32', 'encode', 'Tea')).toBe('KRSWC===');
	const { decode, encode } = await import('../src/lib/morse');
	const { listen, readRuns, render, timeline } = await import('../src/lib/morse-sound');
	const message = timeline(encode('SOS TEA'), { letters: 20, overall: 20 });
	expect(decode(readRuns(message)!.code).text).toBe('SOS TEA');
	expect(decode(listen(render(message, 600, 8000), 8000)!.code).text).toBe('SOS TEA');
	const { find } = await import('../src/security/cipher/find');
	const { loadModels } = await import('../src/security/cipher/language');
	let text = '';
	for (const { findings } of find('Wkh whd lv uhdgb', await loadModels())) text = findings[0]!.text;
	expect(text).toBe('The tea is ready');
	const { split } = await import('../src/security/rsa');
	expect(split(3233n)).toMatchObject({ p: 53n, q: 61n });
	const { levels } = await import('../src/security/lab/levels');
	expect(levels).toHaveLength(10);
}, 60_000);
