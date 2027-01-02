import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/**
 * These stop a tool, or the whole page, in browsers that people still use: Chrome 109, the last one for Windows 7 and 8,
 * Firefox ESR 115 and Safari 16. The build doesn't add them.
 */
const TOO_NEW =
	/\.(?:toSorted|toReversed|toSpliced)\(|\b(?:Map|Object)\.groupBy\(|\bArray\.fromAsync\(|\bPromise\.(?:withResolvers|try)\(|\bRegExp\.escape\(|\bIterator\.from\(/;

it('uses only what older browsers know, too', () => {
	const found: string[] = [];
	for (const folder of [
		'../../src',
		'../../../../packages/core/src',
		'../../../../packages/tools/src'
	]) {
		const root = new URL(`${folder}/`, import.meta.url);
		for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
			if (!/\.(?:ts|svelte)$/.test(file) || file.endsWith('.test.ts')) continue;
			readFileSync(new URL(file, root), 'utf8')
				.split('\n')
				.forEach((line, i) => TOO_NEW.test(line) && found.push(`${file}:${i + 1} ${line.trim()}`));
		}
	}
	expect(found).toEqual([]);
});
