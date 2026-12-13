#!/usr/bin/env node
// Fails if any production dependency of a Tiffin package uses a licence that isn't AGPL-compatible.
// Usage: node scripts/check-licenses.mjs [--notices]   (--notices writes THIRD_PARTY_NOTICES.md)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACES = ['packages/core', 'packages/tools', 'apps/web'];

// Permissive and weak-copyleft licences that can be combined with AGPL-3.0.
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
	'ISC',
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
const counts = Object.entries(Object.groupBy(sorted, (p) => p.license)).map(([l, ps]) => `${l} ×${ps.length}`);
console.log(`${sorted.length} production packages: ${counts.join(', ')}`);

if (process.argv.includes('--notices')) {
	const rows = sorted.map((p) => `| ${p.name} | ${p.versions.join(', ')} | ${p.license} | ${p.homepage ? `<${p.homepage}>` : ''} |`);
	const md = [
		'# Third-party notices',
		'',
		'Tiffin is licensed under AGPL-3.0-only. It includes the following open-source packages.',
		'AI model files are listed with their licences in `packages/tools/src/ai/packs.json`.',
		'',
		'| Package | Version | Licence | Homepage |',
		'| --- | --- | --- | --- |',
		...rows,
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
