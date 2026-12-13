#!/usr/bin/env node
// Performance + hosting budget for the static build (run after `pnpm build`).
// - First-load JS+CSS (gzipped) for key pages stays small.
// - No deployable file exceeds Cloudflare's 25 MiB static-asset limit (models are served from R2).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const build = join(dirname(fileURLToPath(import.meta.url)), '../build');
const FIRST_LOAD_KB = 160;
const MAX_FILE = 25 * 1024 * 1024;
const PAGES = [
	'index.html',
	'tools.html',
	'tools/merge-pdf.html',
	'tools/compress-image.html',
	'tools/json-studio.html',
	'recipes.html',
	'recipes/email-ready-pdf.html',
	'privacy.html'
];

function deps(file, seen) {
	if (seen.has(file)) return;
	seen.add(file);
	const code = readFileSync(file, 'utf8');
	for (const m of code.matchAll(/(?:import|from)\s*["'](\.{1,2}\/[^"']+\.js)["']/g))
		deps(resolve(dirname(file), m[1]), seen);
}

let failed = false;
console.log('First load (JS + CSS, gzip):');
for (const page of PAGES) {
	const file = join(build, page);
	const html = readFileSync(file, 'utf8');
	const seen = new Set();
	for (const m of html.matchAll(/["'](\.{0,2}\/?[^"']*_app\/immutable\/[^"']+\.(?:js|css))["']/g)) {
		const p = resolve(dirname(file), m[1]);
		if (p.endsWith('.js')) deps(p, seen);
		else seen.add(p);
	}
	const kb =
		[...seen].reduce((n, f) => n + gzipSync(readFileSync(f), { level: 9 }).length, 0) / 1024;
	const ok = kb <= FIRST_LOAD_KB;
	failed ||= !ok;
	console.log(
		`  ${ok ? '✓' : '✗'} ${page.padEnd(30)} ${kb.toFixed(0).padStart(4)} KB${ok ? '' : `  (budget ${FIRST_LOAD_KB} KB)`}`
	);
}

function* walk(dir) {
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) yield* walk(p);
		else yield p;
	}
}

const oversized = [...walk(build)].filter(
	(f) => !relative(build, f).startsWith('models/') && statSync(f).size > MAX_FILE
);
for (const f of oversized)
	console.log(
		`  ✗ ${relative(build, f)} is ${(statSync(f).size / 1048576).toFixed(1)} MiB (limit 25 MiB)`
	);
failed ||= oversized.length > 0;
console.log(oversized.length ? '' : '  ✓ every deployable file is under 25 MiB');

if (failed) process.exit(1);
