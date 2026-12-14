#!/usr/bin/env node
// Downloads AI model packs into static/ for local development and pins their size + SHA-256.
// In production the same paths are served as part of the build (Azure Static Web Apps; R2 on Cloudflare).
// Usage: node scripts/fetch-models.mjs [packId ...]   (default: all non-optional packs)
import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
	createWriteStream,
	renameSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const manifestPath = join(here, '../../../packages/tools/src/ai/packs.json');
const staticDir = join(here, '../static');
const packs = JSON.parse(readFileSync(manifestPath, 'utf8'));
const wanted = process.argv.slice(2);
let changed = false;

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

for (const pack of packs) {
	if (pack.vendor) continue;
	if (wanted.length ? !wanted.includes(pack.id) : pack.optional) continue;
	console.log(`\n▸ ${pack.id} — ${pack.title} (${pack.license})`);
	for (const file of pack.files) {
		const dest = join(staticDir, file.path);
		mkdirSync(dirname(dest), { recursive: true });
		if (!existsSync(dest)) {
			process.stdout.write(`  downloading ${file.path} … `);
			const res = await fetch(file.url, { redirect: 'follow' });
			if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${file.url}`);
			await pipeline(Readable.fromWeb(res.body), createWriteStream(dest + '.part'));
			renameSync(dest + '.part', dest);
			console.log('done');
		}
		const size = statSync(dest).size;
		const hash = sha256(dest);
		if (file.sha256 && file.sha256 !== hash) {
			throw new Error(`SHA-256 mismatch for ${file.path}: expected ${file.sha256}, got ${hash}`);
		}
		if (!file.sha256 || file.bytes !== size) {
			file.sha256 = hash;
			file.bytes = size;
			changed = true;
		}
		console.log(`  ✓ ${file.path} ${(size / 1048576).toFixed(2)} MB ${hash.slice(0, 12)}…`);
	}
}
if (changed) {
	writeFileSync(manifestPath, JSON.stringify(packs, null, '\t') + '\n');
	console.log('\nPinned sizes and hashes in packs.json');
}
