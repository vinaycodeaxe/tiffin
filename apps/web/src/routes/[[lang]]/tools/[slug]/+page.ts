import type { PageLoad } from './$types';

// Universal load results are request-local and aren't serialized into HTML or __data.json.
// In the browser the same translations come from the verified, cacheable language assets.
export const load: PageLoad = async ({ data }) => {
	if (import.meta.env.SSR && data.locale) {
		const copy: Record<string, string> =
			data.locale === 'hi'
				? (await import('#lib/i18n/locales/hi.json')).default
				: (await import('#lib/i18n/locales/es.json')).default;
		return { ...data, prerendered: { locale: data.locale, copy } };
	}
	return data;
};
