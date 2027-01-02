#!/usr/bin/env node
// Publishes the licences of everything Tiffin ships in static/licenses (README → Licences): the canonical texts
// (texts/<SPDX id>.txt), the licence files and copyright notices of every production package and the sources
// of the copyleft components (notices.txt), and the repository files the copyleft declarations point to
// (patches/, source/, build/), published with the build so each is the version deployed. Runs before
// dev/build; pnpm licenses:check reports what's missing.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	noticesText,
	productionPackages,
	publishedFiles,
	publishedTexts,
	readAdapted,
	readDeclarations,
	readNotices,
	TEXTS_DIR,
	VENDORED_FILE
} from '../licenses.config.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../static/licenses');
rmSync(out, { recursive: true, force: true });

const texts = publishedTexts();
mkdirSync(join(out, 'texts'), { recursive: true });
for (const id of texts) cpSync(join(TEXTS_DIR, `${id}.txt`), join(out, 'texts', `${id}.txt`));

const declarations = readDeclarations();
for (const { file, path } of publishedFiles(declarations)) {
	const from = join(here, '../../..', file);
	const to = join(here, '../static', path);
	mkdirSync(dirname(to), { recursive: true });
	if (existsSync(from)) cpSync(from, to);
}

const packages = productionPackages();
// Components built in this repository rather than installed (eSpeak NG): copy-vendor.mjs records them, and their
// licence and copyright notice come from licenses/notices/<name>/.
const vendored =
	/** @type {{ name: string, version: string, license: string, dir?: string, homepage?: string }[]} */ (
		existsSync(VENDORED_FILE) ? JSON.parse(readFileSync(VENDORED_FILE, 'utf8')) : []
	);
for (const v of vendored)
	if (!v.dir && !packages.some((p) => p.name === v.name))
		packages.push({
			name: v.name,
			license: v.license,
			homepage: v.homepage ?? '',
			author: '',
			versions: [v.version],
			paths: []
		});
packages.sort((a, b) => a.name.localeCompare(b.name));
const packs = JSON.parse(
	readFileSync(join(here, '../../../packages/tools/src/ai/packs.json'), 'utf8')
);
const notices = noticesText({
	packages,
	declarations,
	packs,
	texts,
	notices: readNotices(),
	adapted: readAdapted()
});
writeFileSync(join(out, 'notices.txt'), notices);
console.log(
	`licenses: ${texts.length} texts, notices for ${packages.length} packages (${(notices.length / 1024).toFixed(0)} KB) → static/licenses`
);
