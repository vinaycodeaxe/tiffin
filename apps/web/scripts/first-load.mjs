// First-load measurement for the static build, shared by budget.mjs and budget-growth.mjs: the JS and CSS
// a page's HTML references, plus every module those statically import (lazy import() chunks don't count).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

function deps(file, seen) {
	if (seen.has(file)) return;
	seen.add(file);
	const code = readFileSync(file, 'utf8');
	for (const m of code.matchAll(/(?:import|from)\s*["'](\.{1,2}\/[^"']+\.js)["']/g))
		deps(resolve(dirname(file), m[1]), seen);
}

/** The JS and CSS files a page loads before it's interactive (absolute paths in build/). */
export function pageFiles(build, page) {
	const html = readFileSync(join(build, page), 'utf8');
	const seen = new Set();
	// Asset URLs can be relative or absolute and carry the base path: map them back into build/.
	for (const m of html.matchAll(/["'][^"']*?_app\/immutable\/([^"']+\.(?:js|css))["']/g)) {
		const p = join(build, '_app/immutable', m[1]);
		if (p.endsWith('.js')) deps(p, seen);
		else seen.add(p);
	}
	return [...seen];
}

/** The files a page loads before it's interactive, and their gzipped size in bytes. */
export function firstLoad(build, page) {
	const files = pageFiles(build, page);
	const bytes = files.reduce((n, f) => n + gzipSync(readFileSync(f), { level: 9 }).length, 0);
	return { files, bytes };
}

const unescape = (s) =>
	s
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&#x27;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');

/**
 * A fingerprint of every tool's metadata: the start of its description (seo.answer), read from the
 * prerendered tool pages. Finding one in a page's first-load JavaScript means tool metadata ships with
 * that page, so its first load grows with every tool added.
 */
export function toolFingerprints(build) {
	const dir = join(build, 'tools');
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((f) => f.endsWith('.html'))
		.flatMap((f) => {
			const html = readFileSync(join(dir, f), 'utf8');
			const m = /<meta name="description" content="([^"]{40,})"/.exec(html);
			return m ? [{ tool: f.replace(/\.html$/, ''), text: unescape(m[1]).slice(0, 48) }] : [];
		});
}

/** Tools whose metadata is in the given files' JavaScript. */
export function leakedTools(files, fingerprints) {
	const code = files
		.filter((f) => f.endsWith('.js'))
		.map((f) => readFileSync(f, 'utf8'))
		.join('\n');
	return fingerprints.filter((f) => code.includes(f.text)).map((f) => f.tool);
}
