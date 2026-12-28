// First-load measurement for the static build, shared by budget.mjs and budget-growth.mjs: the JS and CSS
// a page's HTML references, plus every module those statically import (lazy import() chunks don't count).
// A tool page also names its tool's own files (studio-code.server.ts), which it asks for once it has started.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { categoryLinks } from '../src/lib/nav.ts';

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

/** The scripts and styles of a page's tool itself, for its first screen. */
export function toolFiles(build, page) {
	const names = readFileSync(join(build, page), 'utf8').match(/\bcode:(\["[^\]]+\])/)?.[1];
	const there = new Set(pageFiles(build, page));
	return JSON.parse(names ?? '[]')
		.map((name) => resolve(build, '_app/immutable', name))
		.filter((file) => !there.has(file));
}

const sizes = new Map();
/** Gzipped, in bytes. */
export function weigh(files) {
	for (const f of files)
		if (!sizes.has(f)) sizes.set(f, gzipSync(readFileSync(f), { level: 9 }).length);
	return files.reduce((n, f) => n + sizes.get(f), 0);
}

/** The files a page loads before it's interactive, and their gzipped size in bytes. */
export function firstLoad(build, page) {
	const files = pageFiles(build, page);
	return { files, bytes: weigh(files) };
}

const unescape = (s) =>
	s
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&#x27;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');

/**
 * Check both halves of the catalogue: descriptions in the prerendered tool guides and the shorter
 * summaries in the searchable projection. Finding either in first-load JS means the page grows with
 * every tool added.
 */
export function toolFingerprints(build) {
	const dir = join(build, 'tools');
	if (!existsSync(dir)) return [];
	const read = (/** @type {string} */ slug) => readFileSync(join(dir, `${slug}.html`), 'utf8');
	// Between them, the category pages have a tile for every tool.
	const categories = categoryLinks.map(({ path }) => path.slice('/tools/'.length));
	const summaries = new Map();
	for (const category of categories)
		for (const [, slug, tile] of read(category).matchAll(
			/<a [^>]*href="[^"]*\/tools\/([\w-]+)"[^>]*>(.*?)<\/a>/gs
		)) {
			const text = tile.match(/<span class="sum(?: [^"]*)?">([^<]+)<\/span>/)?.[1];
			if (text) summaries.set(slug, unescape(text));
		}
	/** A page for one size, such as compress-pdf-to-100kb, opens a tool that has a page of its own. */
	const oneSize = /-to-\d+kb$/;
	return readdirSync(dir)
		.filter((f) => f.endsWith('.html'))
		.map((f) => f.slice(0, -'.html'.length))
		.filter((slug) => !categories.includes(slug) && !oneSize.test(slug))
		.flatMap((tool) => {
			const m = /<meta name="description" content="([^"]{40,})"/.exec(read(tool));
			const summary = summaries.get(tool);
			if (!summary) throw new Error(`No category page lists ${tool}`);
			return m ? [{ tool, text: unescape(m[1]).slice(0, 48), summary }] : [];
		});
}

/** Tools whose metadata is in the given files' JavaScript. */
export function leakedTools(files, fingerprints) {
	const code = files
		.filter((f) => f.endsWith('.js'))
		.map((f) => readFileSync(f, 'utf8'))
		.join('\n');
	return fingerprints
		.filter((f) => code.includes(f.text) || code.includes(f.summary))
		.map((f) => f.tool);
}
