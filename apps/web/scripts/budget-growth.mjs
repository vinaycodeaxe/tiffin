#!/usr/bin/env node
// How much does each new tool add to the pages everyone lands on? Builds the site with placeholder tools
// added to the catalogue (BUDGET_EXTRA_TOOLS, see budget-extra-tools.mjs), then as it is, and fails if the
// home page's, the catalogue's, a category's, the recipe list's or a tool page's first load grew by more than
// MAX_GROWTH_KB in total.
// Takes two builds, so it runs on demand (pnpm --filter web budget:growth), not in CI — where budget.mjs
// checks the cause instead: no tool metadata in those pages' first-load JavaScript.
// Usage: node scripts/budget-growth.mjs [tools to add, default 10]
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firstLoad } from './first-load.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const build = join(app, 'build');
const ADD = Number(process.argv[2]) || 10;
const MAX_GROWTH_KB = 1;
const PAGES = [
	'index.html',
	'tools.html',
	// The placeholders' own category.
	'tools/utilities.html',
	'tools/merge-pdf.html',
	'tools/json-studio.html',
	'recipes.html'
];

function measure(extra) {
	console.log(extra ? `Building with ${extra} placeholder tools…` : 'Building as is…');
	// Measure the same prerendered pages and chunks, but don't allocate Azure routes for fake tools.
	// The real build still writes and checks the complete hosting configuration.
	execFileSync('pnpm', [extra ? 'build:pages' : 'build'], {
		cwd: app,
		stdio: ['ignore', 'ignore', 'inherit'],
		env: { ...process.env, BUDGET_EXTRA_TOOLS: extra ? String(extra) : '' }
	});
	return Object.fromEntries(PAGES.map((p) => [p, firstLoad(build, p).bytes]));
}

// Placeholder build first, so build/ ends up as the real site.
const more = measure(ADD);
const base = measure(0);
let failed = false;
console.log(`\nFirst load (JS + CSS, gzip) with ${ADD} more tools:`);
for (const page of PAGES) {
	const growth = (more[page] - base[page]) / 1024;
	const ok = growth <= MAX_GROWTH_KB;
	failed ||= !ok;
	console.log(
		`  ${ok ? '✓' : '✗'} ${page.padEnd(26)} ${(base[page] / 1024).toFixed(1).padStart(6)} KB → ` +
			`${(more[page] / 1024).toFixed(1).padStart(6)} KB  (${growth >= 0 ? '+' : ''}${growth.toFixed(2)} KB, ` +
			`budget +${MAX_GROWTH_KB} KB)`
	);
}
if (failed) process.exit(1);
