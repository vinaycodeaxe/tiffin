import { CATEGORIES, starterRecipes, tools } from '@tiffin/tools';
import { taskPath, toolLocales, translatedSlugs } from '#lib/i18n/tool-pages.js';
import { categoryPath, toolPath } from '#lib/registry.js';
import { publicUrl } from '#lib/site.js';

export const prerender = true;

export function GET(): Response {
	const paths: `/${string}`[] = [
		'/',
		'/tools',
		'/recipes',
		'/privacy',
		'/about',
		...CATEGORIES.map((c) => categoryPath(c.id)),
		...tools.map((t) => toolPath(t)),
		...translatedSlugs.flatMap((slug) => toolLocales.map((locale) => taskPath(slug, locale))),
		...starterRecipes.map((r) => `/recipes/${r.id}` as const)
	];
	const urls = paths.map((p) => `\t<url><loc>${publicUrl(p)}</loc></url>`).join('\n');
	const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
	return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
