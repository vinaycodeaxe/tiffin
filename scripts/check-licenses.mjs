#!/usr/bin/env node
// Fails if any production dependency of a Tiffin package uses a licence that isn't AGPL-compatible, if the
// build ships a copyleft component without a declared, version-pinned source, a licence without a published
// text, or a package without its licence file (README → Licences). Run it after `pnpm build`, which records
// what ships.
// Usage: node scripts/check-licenses.mjs [--notices]   (--notices writes THIRD_PARTY_NOTICES.md)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	copyleftProblems,
	isRepoFile,
	licenceProblems,
	publishedTexts,
	readDeclarations,
	readNotices,
	SHIPPED_FILE,
	VENDORED_FILE
} from '../apps/web/licenses.config.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACES = ['packages/core', 'packages/tools', 'apps/web'];

// Permissive and weak-copyleft licences that can be combined with AGPL-3.0, and GPL-3.0 (AGPL-3.0 §13
// explicitly allows combining with GPL-3.0 works).
const ALLOWED = new Set([
	'0BSD',
	'AGPL-3.0-only',
	'Apache-2.0',
	'BlueOak-1.0.0',
	'BSD-2-Clause',
	'BSD-3-Clause',
	'CC-BY-3.0',
	'CC-BY-4.0',
	'CC0-1.0',
	// GPL-2.0-or-later code can be used under GPL-3.0, which AGPL-3.0 section 13 lets us combine with.
	'GPL-2.0-or-later',
	'GPL-3.0-only',
	'GPL-3.0-or-later',
	'ISC',
	'LGPL-2.0-or-later',
	'LGPL-3.0',
	'LGPL-3.0-only',
	'LGPL-3.0-or-later',
	'MIT',
	'MIT-0',
	'MPL-2.0',
	'OFL-1.1',
	'Python-2.0',
	'Unlicense',
	'Zlib'
]);

/**
 * Copyleft components that ship, with their pinned sources: packages under a copyleft licence and code
 * bundled inside a package under a licence that the package's own licence doesn't show (e.g. eSpeak NG in
 * phonemizer). Checked like the packages themselves, listed in the notices and on the About page.
 */
const DECLARED = readDeclarations();

/** Accepts SPDX expressions like "(MIT OR CC0-1.0)" or "MIT AND Zlib". */
function allowed(expr) {
	const e = expr.replace(/[()]/g, '').trim();
	if (/\sOR\s/.test(e)) return e.split(/\s+OR\s+/).some((x) => allowed(x));
	return e.split(/\s+AND\s+/).every((x) => ALLOWED.has(x.trim()));
}

const packages = new Map();
for (const ws of WORKSPACES) {
	const out = execFileSync('pnpm', ['licenses', 'list', '--json', '--prod'], { cwd: join(root, ws), encoding: 'utf8' });
	for (const [license, list] of Object.entries(JSON.parse(out || '{}'))) {
		for (const p of list) packages.set(p.name, { name: p.name, versions: p.versions, license, author: p.author ?? '', homepage: p.homepage ?? '' });
	}
}

const sorted = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name));
const bad = sorted.filter((p) => !allowed(p.license));
for (const d of DECLARED)
	if (!allowed(d.license)) bad.push({ name: `${d.name} (in ${d.in ?? `pack ${d.pack}`})`, versions: [], license: d.license });
const counts = Object.entries(Object.groupBy(sorted, (p) => p.license)).map(([l, ps]) => `${l} ×${ps.length}`);
console.log(`${sorted.length} production packages: ${counts.join(', ')}`);

/** A pinned URL, or a repository file (published with the build under /licenses/). */
const ref = (value) => (isRepoFile(value) ? `\`${value}\`` : `<${value}>`);

if (process.argv.includes('--notices')) {
	const rows = sorted.map((p) => `| ${p.name} | ${p.versions.join(', ')} | ${p.license} | ${p.homepage ? `<${p.homepage}>` : ''} |`);
	const md = [
		'# Third-party notices',
		'',
		'Tiffin is licensed under AGPL-3.0-only. It includes the following open-source packages.',
		'AI model files are listed with their licences in `packages/tools/src/ai/packs.json`. The app publishes',
		'the full licence texts and every package\'s licence files and copyright notices at /licenses/notices.txt.',
		'',
		'| Package | Version | Licence | Homepage |',
		'| --- | --- | --- | --- |',
		...rows,
		'',
		'## Copyleft components and their source',
		'',
		'Declared in `apps/web/src/lib/copyleft.json` and linked on the About page, pinned to the shipped versions:',
		'',
		...DECLARED.map(
			(d) =>
				`- **${d.name}** in \`${d.in ?? `pack ${d.pack}`}\`: ${d.license}. Source: ${ref(d.source)}` +
				(d.build ? `; build: ${ref(d.build)}` : '') +
				(d.patches?.length ? `; our changes: ${d.patches.map((p) => `\`${p}\``).join(', ')}` : '') +
				'.'
		),
		''
	].join('\n');
	writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), md);
	console.log('Wrote THIRD_PARTY_NOTICES.md');
}

if (bad.length) {
	console.error('\nLicences that need review:');
	for (const p of bad) console.error(`  ${p.name}@${p.versions.join(',')}: ${p.license}`);
	process.exit(1);
}
console.log('All licences are compatible with AGPL-3.0.');

// What the last build shipped: bundled (apps/web/licenses.config.js shippedPackages()) and vendored
// (apps/web/scripts/copy-vendor.mjs).
if (!existsSync(SHIPPED_FILE) || !existsSync(VENDORED_FILE)) {
	console.error('✗ No record of what the build ships: run `pnpm build` first.');
	process.exit(1);
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** pnpm's patchedDependencies, from pnpm-workspace.yaml or package.json: "name@version" → patch file. */
function patchedDependencies() {
	const patched = { ...readJson(join(root, 'package.json')).pnpm?.patchedDependencies };
	const lines = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8').split('\n');
	for (const line of lines.slice(lines.findIndex((l) => /^patchedDependencies:/.test(l)) + 1 || lines.length)) {
		if (/^\S/.test(line)) break;
		const m = /^\s+['"]?([^'"#\s]+?)['"]?\s*:\s*['"]?([^'"#\s]+)['"]?\s*(?:#.*)?$/.exec(line);
		if (m) patched[m[1]] = m[2];
	}
	return patched;
}

const shipped = readJson(SHIPPED_FILE);
const vendored = readJson(VENDORED_FILE);
const packs = readJson(join(root, 'packages/tools/src/ai/packs.json'));
const problems = copyleftProblems({
	declarations: DECLARED,
	shipped,
	vendored,
	packs,
	patched: patchedDependencies(),
	exists: (file) => existsSync(join(root, file))
});
if (problems.length) {
	console.error('\nCopyleft components (README → Licences):');
	for (const p of problems) console.error(`  ✗ ${p}`);
	process.exit(1);
}
console.log(`All ${DECLARED.length} copyleft components that ship have a pinned source.`);

const texts = publishedTexts();
const missing = licenceProblems({ shipped, vendored, declarations: DECLARED, packs, texts, notices: readNotices() });
if (missing.length) {
	console.error('\nLicence texts and notices (README → Licences):');
	for (const p of missing) console.error(`  ✗ ${p}`);
	process.exit(1);
}
console.log(`Every licence in use has its text (${texts.length} published), and every package its licence file.`);
