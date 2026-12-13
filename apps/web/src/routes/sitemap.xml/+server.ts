import { starterRecipes, tools } from '@tiffin/tools';
import { toolSlug } from '#lib/registry.js';
import { SITE } from '#lib/site.js';

export const prerender = true;

export function GET(): Response {
	const paths = [
		'/',
		'/tools',
		'/recipes',
		'/privacy',
		'/about',
		...tools.map((t) => `/tools/${toolSlug(t)}`),
		...starterRecipes.map((r) => `/recipes/${r.id}`)
	];
	const urls = paths
		.map((p) => `\t<url><loc>${SITE.url}${p === '/' ? '' : p}</loc></url>`)
		.join('\n');
	const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
	return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
