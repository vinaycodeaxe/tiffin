import type { ToolDefinition, ToolMeta } from '@tiffin/core';
import { CATEGORIES, starterRecipes, tools } from '@tiffin/tools';
import { exactSizes } from '#lib/exact-sizes.server.js';
import { guideCopy } from '#lib/i18n/guide.js';
import es from '#lib/i18n/locales/es.json';
import hi from '#lib/i18n/locales/hi.json';
import { taskPath, toolLocales, translatedSlugs } from '#lib/i18n/tool-pages.js';
import { fingerprint, sitemapEntry } from '#lib/page-dates.js';
import { categoryGroups, categoryPath, categoryTools, toolPath, toolSlug } from '#lib/registry.js';
import { publicUrl } from '#lib/site.js';
import { starterGuide } from '../recipes/[id]/guides.server.js';
import { guides } from '../tools/[category=category]/guides.server.js';

export const prerender = true;

const copies: Record<(typeof toolLocales)[number], Record<string, string>> = { es, hi };

/** What a tool's page says itself, without its options and the parts that every page has. */
const wordsOf = (tool: ToolDefinition) => [tool.title, tool.summary, ...guideCopy(tool.seo)];
const listed = (all: readonly ToolMeta[]) => all.map((tool) => [tool.title, tool.summary]);
const recipeWords = (id: string) => {
	const { title, summary, hint } = starterGuide(id);
	return [title, summary, hint];
};

export function GET(): Response {
	/** Every public page with its own words. Three have them in their layout, so they get no date. */
	const pages: [path: `/${string}`, words?: unknown][] = [
		['/'],
		['/tools', listed(tools)],
		['/recipes', starterRecipes.map((r) => recipeWords(r.id))],
		['/privacy'],
		['/about'],
		...CATEGORIES.map((c): [`/${string}`, unknown] => [
			categoryPath(c.id),
			[guides[c.id], listed(categoryTools(c.id)), ...categoryGroups(c.id).map(({ title }) => title)]
		]),
		...tools.map((tool): [`/${string}`, unknown] => [toolPath(tool), wordsOf(tool)]),
		...[...exactSizes].map(([slug, words]): [`/${string}`, unknown] => [`/tools/${slug}`, words]),
		...translatedSlugs.flatMap((slug) =>
			toolLocales.map((locale): [`/${string}`, unknown] => [
				taskPath(slug, locale),
				wordsOf(tools.find((tool) => toolSlug(tool) === slug)!).map(
					(text) => copies[locale][text] ?? text
				)
			])
		),
		...starterRecipes.map((r): [`/${string}`, unknown] => [`/recipes/${r.id}`, recipeWords(r.id)])
	];
	const urls = pages
		.map(([path, words]) =>
			sitemapEntry(publicUrl(path), words ? { words: fingerprint(words) } : undefined)
		)
		.map((entry) => `\t${entry}`)
		.join('\n');
	const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
	return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
