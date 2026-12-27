import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { scriptsOf } from '#lib/built.server.js';
import { direction } from '#lib/i18n/languages.js';
import { hasTranslation, isToolLocale } from '#lib/i18n/tool-pages.js';
import { link } from '#lib/paths.js';

export const handle: Handle = ({ event, resolve }) => {
	const { lang, slug } = event.params;
	const translated = isToolLocale(lang) && slug && hasTranslation(slug);
	return resolve(event, {
		transformPageChunk: ({ html }) => {
			const page = building ? withErrorPage(html) : html;
			return translated
				? page.replace('<html lang="en" dir="ltr"', `<html lang="${lang}" dir="${direction(lang)}"`)
				: page;
		}
	});
};

/**
 * SvelteKit waits for its error page's scripts before it starts any page, but a page's own list leaves them out.
 * So the browser would only ask for them once it has all the others, and wait another round trip.
 */
function withErrorPage(html: string): string {
	const rel = ' rel="modulepreload">';
	if (!html.includes(rel)) return html; // no scripts at all
	const end = html.lastIndexOf(rel) + rel.length;
	const missing = scriptsOf('/nodes/1.js')
		.filter((file) => !html.includes(`/${file}"`))
		.map((file) => `\n\t\t<link href="${link(`/${file}`)}"${rel}`);
	return html.slice(0, end) + missing.join('') + html.slice(end);
}
