import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { toolBySlug } from '#lib/registry.js';

// Browser code can't look an address up in the catalogue without loading all of it, so some are written out.
it('fixed links to tools lead somewhere', () => {
	const dead: string[] = [];
	let links = 0;
	for (const name of readdirSync('src/lib', { recursive: true, encoding: 'utf8' })) {
		if (!name.endsWith('.svelte')) continue;
		for (const [, slug] of readFileSync(`src/lib/${name}`, 'utf8').matchAll(
			/link\('\/tools\/([\w-]+)'\)/g
		)) {
			links++;
			if (!toolBySlug(slug!)) dead.push(`${name}: /tools/${slug}`);
		}
	}
	expect(dead).toEqual([]);
	expect(links).toBeGreaterThan(5);
});
