export const SITE = {
	name: 'Tiffin',
	/** Public URL including the base path, without a trailing slash (build setting SITE_URL). */
	url: __SITE_URL__,
	tagline: 'Private tools and one-click recipes that run on your device',
	/** Public source repository, or '' while the source isn't published (build setting SOURCE_URL). */
	source: __SOURCE_URL__,
	/** Optional Buy Me a Coffee creator profile. */
	coffee: __BUY_ME_A_COFFEE_URL__
} as const;

/** Public absolute URL of an app path, for canonical links and the sitemap: publicUrl('/tools'). */
export function publicUrl(path: `/${string}`): string {
	return SITE.url + path;
}

/** "Merge PDF — free, private, offline | Tiffin" */
export function pageTitle(title?: string): string {
	return title ? `${title} | ${SITE.name}` : `${SITE.name} — ${SITE.tagline}`;
}
