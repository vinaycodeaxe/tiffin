import { expect, it } from 'vitest';
import { applySettings, renderMessage, startParams } from '@tiffin/core';
import { tools } from '@tiffin/tools';
import { exactSizes } from './exact-sizes.server';
import { registry, toolSlug } from './registry';

const pages = [...exactSizes.values()];

it('opens a tool with a size that it accepts, at the address people expect', () => {
	for (const [slug, { tool, params, name }] of exactSizes) {
		const meta = registry.require(tool);
		const size = Number(params.targetKB);
		expect(applySettings(meta, startParams(meta.params), params), slug).toMatchObject(params);
		expect(slug).toBe(`${toolSlug(meta)}-to-${size}kb`);
		expect(renderMessage(name)).toBe(`${meta.title} to ${size} KB`);
	}
});

it('gives each size results and advice of its own, under a title that fits in search results', () => {
	const own = ['searchTitle', 'answer', 'rows', 'faq'] as const;
	for (const part of own)
		expect(new Set(pages.map((page) => JSON.stringify(page[part]))).size, part).toBe(pages.length);
	const titles = pages.map((page) => page.searchTitle);
	expect(titles.filter((title) => title.length > 60)).toEqual([]);
	const others = new Set(tools.map((tool) => tool.seo.title ?? tool.title));
	expect(titles.filter((title) => others.has(title))).toEqual([]);
});

it('calls a scan too large only when it is over the limit', () => {
	for (const { params, head, rows } of pages) {
		if (!head) continue;
		const limit = Number(params.targetKB);
		for (const [count, size, result] of rows)
			expect(result === 'Over the limit', `${String(count)} pages in ${limit} KB`).toBe(
				parseInt(size as string) > limit
			);
	}
});
