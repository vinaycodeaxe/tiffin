// Vendored engines (scripts/copy-vendor.mjs) live in static/vendor/<package>-<hash>/, the hash being the first
// 8 hex digits of the SHA-256 of the folder's files, and the list of every file with its size and SHA-256 in
// static/vendor/manifest-<hash>.json. A changed engine gets a new folder, so hosts let browsers keep them for
// good and never revalidate them. That matters: Azure Static Web Apps answers a revalidation with a bare 304
// (no headers at all), and WebKit then refuses the file as a worker script under COEP.
// Code names the files by package ('/vendor/tesseract/worker.min.js'): vendorPath() in
// packages/tools/src/lib/vendor.ts adds the hash, from the layout vite.config.ts defines as __VENDOR__.
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const VENDOR_DIR = fileURLToPath(new URL('./static/vendor', import.meta.url));

/** A vendored folder's name: the package, a dash and 8 hex digits. */
export const HASHED_DIR = /^(.+)-([0-9a-f]{8})$/;

/**
 * Each package's folder ('tesseract' → 'tesseract-1a2b3c4d') and the manifest's file name, read from a
 * vendor folder: static/vendor before a build, build/vendor after it.
 * @param {string} [dir]
 * @returns {{ dirs: Record<string, string>, manifest: string }}
 */
export function vendorLayout(dir = VENDOR_DIR) {
	/** @type {Record<string, string>} */
	const dirs = {};
	let manifest = 'manifest.json';
	if (!existsSync(dir)) return { dirs, manifest };
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const m = HASHED_DIR.exec(e.name);
		if (e.isDirectory() && m?.[1]) dirs[m[1]] = e.name;
		else if (e.isFile() && /^manifest-[0-9a-f]{8}\.json$/.test(e.name)) manifest = e.name;
	}
	return { dirs, manifest };
}
