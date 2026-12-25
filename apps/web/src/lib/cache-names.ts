/** Cache names shared by the app and its service worker. Bump PACK_CACHE when model/engine files change. */
export const PACK_CACHE = 'tiffin-packs-v1';
/** Pages, their data and small static files, one cache per version. */
export const SHELL_PREFIX = 'tiffin-shell-';
/** Build files (/_app/immutable/), named by their content: shared by versions, pruned on update. */
export const CODE_CACHE = 'tiffin-code';
/** The shared index and locale JSON are cached only on selection, never by offline-all. */
export const isLanguagePath = (path: string) =>
	/^\/_app\/immutable\/assets\/(keys|[a-z]{2}(-[A-Z]{2})?)\.[^.]+\.json$/.test(path);
/** Files shared to Tiffin from the OS share sheet, held until /open picks them up. */
export const SHARE_CACHE = 'tiffin-share';

const DATA = '/_app/immutable/data/';
export const isVersionedData = (path: string) => path.startsWith(DATA);

/**
 * A copy of a page's data at an address of its version's own: '/tools/merge-pdf/__data.json' →
 * '/_app/immutable/data/1fe8b3d/tools/merge-pdf.json'. Null for any other path.
 */
export function versionedData(path: string, version: string): string | null {
	const page = /^\/(?:(.+)\/)?__data\.json$/.exec(path);
	return page && `${DATA}${version}/${page[1] ?? 'index'}.json`;
}

/** The other way round, for data of this version only. */
export function unversionedData(path: string, version: string): string | null {
	const folder = `${DATA}${version}/`;
	if (!path.startsWith(folder) || !path.endsWith('.json')) return null;
	const page = path.slice(folder.length, -'.json'.length);
	return page === 'index' ? '/__data.json' : `/${page}/__data.json`;
}

/** Large engines and AI models: cached on first use or on demand, never precached. `path` is base-relative. */
export const isPackPath = (path: string) =>
	path.startsWith('/vendor/') || path.startsWith('/models/');

/** Pathname relative to the deployment base ('/tiffin/x' → '/x'), or null outside it. `base` ends with '/'. */
export function sitePath(pathname: string, base: string): string | null {
	return pathname.startsWith(base) ? pathname.slice(base.length - 1) : null;
}

/** Cache key for a page: its pathname without trailing slashes, except the site root, which keeps one. */
export function pageKey(pathname: string, base: string): string {
	const path = pathname.replace(/\/+$/, '');
	return `${path}/` === base ? base : path;
}
