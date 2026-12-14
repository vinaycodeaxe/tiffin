import { link } from '#lib/paths.js';
import { publicUrl } from '#lib/site.js';

export const prerender = true;

/** Crawlers only read robots.txt at the root of a domain, so this applies once Tiffin has its own. */
export function GET(): Response {
	const body = [
		'User-agent: *',
		...(['/recipes/run', '/recipes/new', '/open'] as const).map((p) => `Disallow: ${link(p)}`),
		'',
		`Sitemap: ${publicUrl('/sitemap.xml')}`,
		''
	].join('\n');
	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
