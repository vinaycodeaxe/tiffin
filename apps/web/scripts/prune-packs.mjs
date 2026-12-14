#!/usr/bin/env node
// Model packs the pack host serves (packs.json "onPackHost", or "optional") download from PACKS_URL when
// the build sets it to another site, so their files are left out of the deployment — even when they're in
// static/models/ for local testing and end-to-end tests (which serve them from there in the pack host's
// place). Without an external PACKS_URL they're served by the site itself and stay in the build.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packsUrl } from '../site.config.js';

const here = dirname(fileURLToPath(import.meta.url));
const build = join(here, '../build');
const packs = JSON.parse(
	readFileSync(join(here, '../../../packages/tools/src/ai/packs.json'), 'utf8')
);

if (!/^https:\/\//.test(packsUrl)) process.exit(0);

let files = 0;
let bytes = 0;
const dirs = new Set();
for (const pack of packs) {
	if (!pack.optional && !pack.onPackHost) continue;
	for (const f of pack.files) {
		const file = join(build, f.path);
		if (!existsSync(file)) continue;
		bytes += statSync(file).size;
		rmSync(file);
		files++;
		for (
			let d = dirname(file);
			d.startsWith(join(build, 'models')) && d !== join(build, 'models');
			d = dirname(d)
		)
			dirs.add(d);
	}
}
// Deepest first, so emptied parents go too.
for (const d of [...dirs].sort((a, b) => b.length - a.length))
	if (existsSync(d) && !readdirSync(d).length) rmSync(d, { recursive: true });

console.log(
	files
		? `Model packs come from ${packsUrl}: left ${files} file(s), ${(bytes / 1048576).toFixed(1)} MiB, out of the build`
		: `Model packs come from ${packsUrl}`
);
