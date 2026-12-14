import { resolve } from '$app/paths';

// Tiffin is served from a domain root (production) or under a base path (BASE_PATH, e.g. '/tiffin'),
// so never hard-code '/…' URLs: use link() for pages and assetUrl() for files.

/** The deployment root with a trailing slash: '/' or e.g. '/tiffin/'. */
const root = (): string => resolve('/');

/** Base-aware path of an app page, with an optional query or hash: link('/recipes/run?id=1'). */
export function link(path: `/${string}`): string {
	return root() + path.slice(1);
}

/** Absolute URL of an app page on this site, e.g. for share links. Browser only. */
export function pageUrl(path: `/${string}`): string {
	return new URL(link(path), location.href).href;
}

/** Absolute URL of a static file given as a root-style path: '/vendor/ort/', '/models/x.onnx'. Browser only. */
export function assetUrl(path: string): string {
	return new URL(link(`/${path.replace(/^\/+/, '')}`), location.href).href;
}
