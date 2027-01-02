#!/usr/bin/env node
// Performance + hosting budget for the static build (run after `pnpm build`).
// - First-load JS+CSS (gzipped) stays small, and the home, recipe list and tool pages carry no tool
//   metadata in their JavaScript, so their first load doesn't grow with the number of tools (pages get
//   what they show from build-time data; the catalogue loads on demand). budget-growth.mjs measures it.
// - Nothing in a first load keeps the page from starting on iOS 15, which doesn't know lookbehinds in regular expressions.
// - Pages, which carry their styles, stay small too: the first paint waits for all of that and nothing else.
// - A first visit's offline download (what the service worker saves on install, listed by
//   write-offline.mjs) stays small: tools' own code is saved when they're used, not on the first visit.
// - What a tool loads before it's used stays small: its engines come when they're needed.
// - The site fits Workers Static Assets Free (25 MiB per file) and the Azure rollback environment
//   (250 MB and 15,000 files, the stricter file count), with a margin.
// - Nothing big ships twice: no two identical files, and no package bundled into both the pages and a worker
//   (or two workers) unless DUPLICATES_ALLOWED says why. A session that uses both downloads a second copy, and
//   so does downloading all tool code (Settings).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { duplicatedPackages, GRAPHS_FILE } from './bundle-graphs.mjs';
import { firstLoad, leakedTools, toolFiles, toolFingerprints, weigh } from './first-load.mjs';

const build = join(dirname(fileURLToPath(import.meta.url)), '../build');
const FIRST_LOAD_KB = 160;
/** The recipe builder has every tool that can be a step in it (#lib/steps.js), with all their choices. */
const BUILDER_KB = 145;
/** The pages everyone lands on: the home page, the catalogue and every category and tool page. */
const LANDING_KB = 130;
const isLanding = (page) => /^(index|tools|tools\/[^/]+)\.html$/.test(page);
/** Any page with its styles, compressed as hosts send it. */
const PAGE_KB = 36;
const MiB = 1024 * 1024;
/** Download (brotli, as served) for everything the service worker saves on a first visit. */
const FIRST_VISIT = 2 * MiB;
/** A tool's own scripts and styles, for its first screen. */
const TOOL_KB = 70;
const MAX_SITE = 230 * MiB;
const MAX_FILES = 14_000;
const MAX_FILE = 25 * MiB;
const DUPLICATE_KB = 100;
/** Packages that pages and the tool worker each need for work that has to happen where it is. */
const DUPLICATES_ALLOWED = {
	xlsx: 'spreadsheets read on the page (PDF to Excel, the CSV, JSON and SQL studios) and converted in the tool worker',
	'@cantoo/pdf-lib':
		'PDFs written on the page (Edit & Sign, invoices, calculator reports, the PDF tools that render there) and in the tool worker',
	'@cantoo/fontkit':
		"pdf-lib's font engine, shaping text (lib/pdf-text.ts) wherever pdf-lib writes PDFs: on the page and in the tool worker",
	'@zip.js/zip.js':
		'archives opened on the page (Extract RAR, 7z & TAR and its file list) and zipped in the tool worker',
	mediabunny:
		'sound that is read next to the speech models (speech.worker.ts), and all other work on videos and sound in the tool worker',
	tldts:
		"who owns a name on the internet: links are checked on the page as they're typed, and mails, which can be built to keep a page busy, in the tool worker"
};
const PAGES = [
	'index.html',
	'tools.html',
	'tools/pdf.html',
	'tools/merge-pdf.html',
	'tools/compress-image.html',
	'tools/json-studio.html',
	'recipes.html',
	'recipes/new.html',
	'recipes/email-ready-pdf.html',
	'privacy.html'
];

let failed = false;
let leaks = 0;
const fingerprints = toolFingerprints(build);
console.log('First load (JS + CSS, gzip):');
for (const page of PAGES) {
	const { files, bytes } = firstLoad(build, page);
	const kb = bytes / 1024;
	const budget = isLanding(page)
		? LANDING_KB
		: page === 'recipes/new.html'
			? BUILDER_KB
			: FIRST_LOAD_KB;
	const ok = kb <= budget;
	failed ||= !ok;
	console.log(
		`  ${ok ? '✓' : '✗'} ${page.padEnd(30)} ${kb.toFixed(0).padStart(4)} KB${ok ? '' : `  (budget ${budget} KB)`}`
	);
	const tooNew = files.filter(
		(file) => file.endsWith('.js') && /\(\?<[=!]/.test(readFileSync(file, 'utf8'))
	);
	if (tooNew.length) {
		failed = true;
		console.log(
			`    ✗ has a lookbehind, (?<=…) or (?<!…), in ${tooNew.map((file) => relative(build, file)).join(', ')}: on iOS 15, the page stops there`
		);
	}
	if (!isLanding(page) && page !== 'recipes.html') continue;
	const leaked = leakedTools(files, fingerprints);
	if (leaked.length) {
		failed = true;
		leaks++;
		console.log(
			`    ✗ ships the metadata of ${leaked.length} tool(s) (${leaked.slice(0, 3).join(', ')}…) in its JavaScript: ` +
				'use build-time page data, or load the catalogue with catalogue() from #lib/catalogue.js'
		);
	}
}
if (fingerprints.length < 10) {
	failed = true;
	console.log(
		`  ✗ found only ${fingerprints.length} tool descriptions to check for metadata in first loads`
	);
} else if (!leaks)
	console.log(
		`  ✓ no tool metadata in the home, catalogue, category, recipe list and tool pages' first loads (${fingerprints.length} tools checked)`
	);

console.log('\nPages with their styles (brotli, as served), the largest:');
const pages = readdirSync(build, { recursive: true, encoding: 'utf8' })
	.filter((name) => name.endsWith('.html'))
	.map((name) => {
		const params = { [constants.BROTLI_PARAM_QUALITY]: 4 };
		return {
			name,
			kb: brotliCompressSync(readFileSync(join(build, name)), { params }).length / 1024
		};
	})
	.sort((a, b) => b.kb - a.kb);
const tooLarge = pages.filter((p) => p.kb > PAGE_KB);
failed ||= tooLarge.length > 0;
for (const { name, kb } of tooLarge.length ? tooLarge : pages.slice(0, 3))
	console.log(
		`  ${kb <= PAGE_KB ? '✓' : '✗'} ${name.padEnd(30)} ${kb.toFixed(0).padStart(4)} KB${kb <= PAGE_KB ? '' : `  (budget ${PAGE_KB} KB)`}`
	);

const manifest = readFileSync(join(build, '_app/offline.json'));
const offline = JSON.parse(manifest.toString('utf8'));
const visitOk = offline.bytes.installDownload <= FIRST_VISIT;
failed ||= !visitOk;
console.log('\nFirst visit (saved for offline use by the service worker, as downloaded):');
console.log(
	`  ${visitOk ? '✓' : '✗'} ${offline.install.length + 1} files including the page pack, ${(offline.bytes.installDownload / MiB).toFixed(2)} MiB ` +
		`(budget ${FIRST_VISIT / MiB} MiB; ${(offline.bytes.install / MiB).toFixed(1)} MiB on the device)`
);
console.log(
	`  · Separate from that estimate: offline.json ${manifest.length} B, service-worker.js ${statSync(join(build, 'service-worker.js')).size} B before compression`
);
console.log(
	`  · ${offline.tools.length} tool files, ${(offline.bytes.toolsDownload / MiB).toFixed(1)} MiB, saved as tools are used ` +
		'or from Settings → Offline → Download all tool code'
);

const tools = readdirSync(join(build, 'tools'))
	.filter((f) => f.endsWith('.html'))
	.map((f) => ({ name: f.slice(0, -'.html'.length), files: toolFiles(build, `tools/${f}`) }))
	.filter(({ files }) => files.length)
	.map((tool) => ({ ...tool, kb: weigh(tool.files) / 1024 }))
	.sort((a, b) => b.kb - a.kb);
console.log(`\nA tool's own scripts and styles, before it's used (${tools.length} tools, gzip):`);
if (!tools.length) {
	failed = true;
	console.log('  ✗ no page names its tool’s files: see studio-code.server.ts');
}
for (const [i, { name, files, kb }] of tools.entries()) {
	const whole = leakedTools(files, fingerprints).length > 10;
	const ok = kb <= TOOL_KB && !whole;
	failed ||= !ok;
	if (ok && i > 2) continue;
	console.log(
		`  ${ok ? '✓' : '✗'} ${name.padEnd(30)} ${kb.toFixed(0).padStart(4)} KB` +
			(whole ? '  carries the whole catalogue: use catalogue() from #lib/catalogue.js' : '') +
			(kb > TOOL_KB ? `  (budget ${TOOL_KB} KB: import() engines when they're needed)` : '')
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

console.log('\nHosting (Workers Static Assets Free + Azure rollback):');
const total = files.reduce((n, f) => n + f.size, 0);
const sizeOk = total <= MAX_SITE;
const countOk = files.length <= MAX_FILES;
failed ||= !sizeOk || !countOk;
console.log(`  ${sizeOk ? '✓' : '✗'} ${mib(total)} in total (budget ${mib(MAX_SITE)})`);
console.log(`  ${countOk ? '✓' : '✗'} ${files.length} files (budget ${MAX_FILES})`);

// .assetsignore excludes local model fixtures; production builds also prune hosted packs.
const oversized = files.filter((f) => !f.name.startsWith('models/') && f.size > MAX_FILE);
for (const f of oversized)
	console.log(`  ✗ ${f.name} is ${mib(f.size)} (Cloudflare's limit: 25 MiB)`);
failed ||= oversized.length > 0;
if (!oversized.length) console.log('  ✓ every static asset fits the 25 MiB Workers limit');

console.log(`\nDuplicates (${DUPLICATE_KB} KB or more):`);
const kb = (n) => `${Math.round(n / 1024)} KB`;
/** @type {Map<string, string[]>} */
const sameContent = new Map();
for (const f of files) {
	if (f.size < DUPLICATE_KB * 1024 || f.name.startsWith('models/')) continue;
	const hash = createHash('sha256')
		.update(readFileSync(join(build, f.name)))
		.digest('hex');
	sameContent.set(hash, [...(sameContent.get(hash) ?? []), f.name]);
}
const identical = [...sameContent.values()].filter((names) => names.length > 1);
for (const names of identical)
	console.log(
		`  ✗ ${names.join(' = ')}: the same file ships twice (one name for pages and workers: vite.config.ts)`
	);
failed ||= identical.length > 0;
if (!identical.length) console.log('  ✓ no file ships twice');

if (!existsSync(GRAPHS_FILE)) {
	failed = true;
	console.log('  ✗ no record of what each bundle carries: run `pnpm build` first');
} else {
	const dups = duplicatedPackages(
		JSON.parse(readFileSync(GRAPHS_FILE, 'utf8')),
		DUPLICATE_KB * 1024
	);
	for (const d of dups) {
		const why = DUPLICATES_ALLOWED[/** @type {keyof typeof DUPLICATES_ALLOWED} */ (d.name)];
		failed ||= !why;
		console.log(
			`  ${why ? '✓' : '✗'} ${d.name} in ${d.builds.map(([b, n]) => `${b} (${kb(n)})`).join(', ')}: ` +
				(why ??
					'load it in one place (tool work in the worker), or as one file both load (a ?url import, like libheif)')
		);
	}
	for (const name of Object.keys(DUPLICATES_ALLOWED))
		if (!dups.some((d) => d.name === name)) {
			failed = true;
			console.log(
				`  ✗ ${name} no longer ships twice: remove it from DUPLICATES_ALLOWED in budget.mjs`
			);
		}
	if (dups.every((d) => d.name in DUPLICATES_ALLOWED))
		console.log('  ✓ no other package is bundled into both the pages and a worker, or two workers');
}

console.log('\nLargest files:');
for (const f of files.slice(0, 15)) console.log(`  ${mib(f.size).padStart(9)}  ${f.name}`);

if (failed) process.exit(1);
