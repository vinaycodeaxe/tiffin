import { resolve } from '$app/paths';
import { vendorPath } from '@tiffin/tools/lib/vendor';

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

/**
 * Absolute URL of a static file given as a root-style path: '/vendor/ort/', '/models/x.onnx'. Vendored
 * engines are named by package and get their folder's content hash here (vendorPath()). Browser only.
 */
export function assetUrl(path: string): string {
	return new URL(link(`/${vendorPath(path).replace(/^\/+/, '')}`), location.href).href;
}

const PACKS = __PACKS_URL__.trim();

/**
 * Base URL (ending in '/') that model and Office packs download from: the build setting PACKS_URL, either
 * another site (https://…) or a path on this one. Undefined when unset — they're under this site's /models/.
 */
export function packsUrl(): string | undefined {
	if (!PACKS) return undefined;
	const base = PACKS.endsWith('/') ? PACKS : `${PACKS}/`;
	return /^https:\/\//.test(base) ? base : assetUrl(base);
}

/** Origin of a separate pack host (PACKS_URL on another site), shown as first-party in the Privacy center. */
export const packsOrigin: string | null = /^https:\/\//.test(PACKS) ? new URL(PACKS).origin : null;
