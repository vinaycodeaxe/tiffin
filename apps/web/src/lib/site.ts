import type { ToolPath } from './i18n/tool-pages';
import { plain } from './i18n/languages.js';

export const SITE = {
	name: 'Tiffin',
	/** Public URL including the base path, without a trailing slash (build setting SITE_URL). */
	url: __SITE_URL__,
	tagline: 'Free PDF, image and audio tools without uploads',
	/** Public source repository, or '' while the source isn't published (build setting SOURCE_URL). */
	source: __SOURCE_URL__,
	/** Optional Buy Me a Coffee creator profile. */
	coffee: __BUY_ME_A_COFFEE_URL__,
	/** Whether the Privacy center has results of independent tests (checks.config.js). */
	checked: __CHECKED__
} as const;

/** Supplied by the prerendered tool or starter page, never by a saved recipe or the address bar. */
export type PublicTaskPath = ToolPath | `/recipes/${string}`;

/** Public absolute URL of an app path, for canonical links and the sitemap: publicUrl('/tools'). */
export function publicUrl(path: `/${string}`): string {
	return SITE.url + path;
}

/** "Merge PDF | Tiffin" */
export function pageTitle(title?: string): string {
	return title ? `${plain(title)} | ${SITE.name}` : `${SITE.name} — ${SITE.tagline}`;
}
