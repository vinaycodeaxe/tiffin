/** Cache names shared by the app and its service worker. Bump PACK_CACHE when model/engine files change. */
export const PACK_CACHE = 'tiffin-packs-v1';
export const SHELL_PREFIX = 'tiffin-shell-';
/** Files shared to Tiffin from the OS share sheet, held until /open picks them up. */
export const SHARE_CACHE = 'tiffin-share';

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
