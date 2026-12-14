#!/usr/bin/env node
// Performance + hosting budget for the static build (run after `pnpm build`).
// - First-load JS+CSS (gzipped) for key pages stays small.
// - The site fits Azure Static Web Apps (Free plan: 250 MB and 15,000 files per environment), with a
//   margin, and no file except the models exceeds Cloudflare's 25 MiB static-asset limit.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const build = join(dirname(fileURLToPath(import.meta.url)), '../build');
const FIRST_LOAD_KB = 160;
const MiB = 1024 * 1024;
const MAX_SITE = 230 * MiB;
const MAX_FILES = 14_000;
const MAX_FILE = 25 * MiB;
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
	const html = readFileSync(join(build, page), 'utf8');
	const seen = new Set();
	// Asset URLs can be relative or absolute and carry the base path: map them back into build/.
	for (const m of html.matchAll(/["'][^"']*?_app\/immutable\/([^"']+\.(?:js|css))["']/g)) {
		const p = join(build, '_app/immutable', m[1]);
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

const files = [...walk(build)]
	.map((f) => ({ name: relative(build, f), size: statSync(f).size }))
	.sort((a, b) => b.size - a.size);
const mib = (n) => `${(n / MiB).toFixed(1)} MiB`;

console.log('\nHosting (Azure Static Web Apps Free: 250 MB, 15,000 files):');
const total = files.reduce((n, f) => n + f.size, 0);
const sizeOk = total <= MAX_SITE;
const countOk = files.length <= MAX_FILES;
failed ||= !sizeOk || !countOk;
console.log(`  ${sizeOk ? '✓' : '✗'} ${mib(total)} in total (budget ${mib(MAX_SITE)})`);
console.log(`  ${countOk ? '✓' : '✗'} ${files.length} files (budget ${MAX_FILES})`);

// Models are served from R2 on Cloudflare (see worker/index.ts), so they're exempt there.
const oversized = files.filter((f) => !f.name.startsWith('models/') && f.size > MAX_FILE);
for (const f of oversized)
	console.log(`  ✗ ${f.name} is ${mib(f.size)} (Cloudflare's limit: 25 MiB)`);
failed ||= oversized.length > 0;
if (!oversized.length) console.log('  ✓ every file but the models is under 25 MiB (Cloudflare)');

console.log('\nLargest files:');
for (const f of files.slice(0, 15)) console.log(`  ${mib(f.size).padStart(9)}  ${f.name}`);

if (failed) process.exit(1);
