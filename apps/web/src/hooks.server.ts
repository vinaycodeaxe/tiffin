import type { Handle } from '@sveltejs/kit/hooks';
import { direction } from '#lib/i18n/languages.js';
import { hasTranslation, isToolLocale } from '#lib/i18n/tool-pages.js';

export const handle: Handle = ({ event, resolve }) => {
	const { lang, slug } = event.params;
	if (!isToolLocale(lang) || !slug || !hasTranslation(slug)) return resolve(event);
	return resolve(event, {
		transformPageChunk: ({ html }) =>
			html.replace('<html lang="en" dir="ltr"', `<html lang="${lang}" dir="${direction(lang)}"`)
	});
};
