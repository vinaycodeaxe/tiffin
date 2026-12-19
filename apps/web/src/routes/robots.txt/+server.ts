import { link } from '#lib/paths.js';
import { publicUrl } from '#lib/site.js';

export const prerender = true;

/** Crawlers only read robots.txt at the root of a domain, so this applies once Tiffin has its own. */
export function GET(): Response {
	const body = [
		'User-agent: *',
		// Crawlers need to fetch the recipe builder and runner to see their HTML noindex.
		`Disallow: ${link('/open')}`,
		'',
		`Sitemap: ${publicUrl('/sitemap.xml')}`,
		''
	].join('\n');
	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
