/** Only these public tasks have translated URLs. Other languages remain interface choices. */
export const toolLocales = ['hi', 'es'] as const;
export type ToolLocale = (typeof toolLocales)[number];
export const translatedSlugs = ['application-file-checker', 'compress-pdf'] as const;

export function isToolLocale(value: string | undefined): value is ToolLocale {
	return toolLocales.some((locale) => locale === value);
}

export function hasTranslation(slug: string): slug is (typeof translatedSlugs)[number] {
	return translatedSlugs.some((translated) => translated === slug);
}

export type ToolPath =
	`/tools/${string}` | `/${ToolLocale}/tools/${(typeof translatedSlugs)[number]}`;

export function taskPath(slug: string, locale?: string): ToolPath {
	return isToolLocale(locale) && hasTranslation(slug)
		? `/${locale}/tools/${slug}`
		: `/tools/${slug}`;
}

export function versions(slug: string) {
	if (!hasTranslation(slug)) return;
	return (['en', ...toolLocales] as const).map((lang) => ({
		lang,
		path: taskPath(slug, lang)
	}));
}
