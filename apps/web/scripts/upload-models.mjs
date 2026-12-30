#!/usr/bin/env node
// Standard models by default; name pack IDs to publish specific models, including versioned optional packs.
//   check [ids...]         check local files (static/models) against their pins and onPackHost folder hash
//   upload [ids...]        check, then add missing objects to R2 Standard, never overwriting
//   verify [url] [ids...]  check downloaded bytes, CORS and caching (default: PACKS_URL or production)
//   live [url]             ask for every file of every pack, optional ones and Office too, without downloading any
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { R2_PACKS } from '../security.config.js';
import { siteUrl } from '../site.config.js';
import { uploadToR2 } from './r2.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, '../static');
/** The site that downloads the models, which the host's CORS must allow. */
const SITE_ORIGIN = new URL(siteUrl).origin;

/** @typedef {{ path: string, bytes: number, sha256: string }} PackFile */
/** @typedef {{ id: string, onPackHost?: string, optional?: boolean, files: PackFile[] }} Pack */

/** @type {Pack[]} */
const packs = JSON.parse(
	readFileSync(join(here, '../../../packages/tools/src/ai/packs.json'), 'utf8')
);
const sha256 = (/** @type {string | Buffer} */ data) =>
	createHash('sha256').update(data).digest('hex');

/** The folder a pack's files share (packFolder() in packages/tools/src/lib/packs.ts). */
function packFolder(/** @type {string[]} */ paths) {
	let folder = paths[0].slice(0, paths[0].lastIndexOf('/') + 1);
	for (const p of paths)
		while (!p.startsWith(folder))
			folder = folder.slice(0, folder.slice(0, -1).lastIndexOf('/') + 1);
	return folder;
}

/** Each hosted pack's files with their place on the pack host, checked against packs.json. */
function check(ids) {
	const hosted = [];
	const selected = ids.length
		? [...new Set(ids)]
		: packs.filter((p) => p.onPackHost && !p.optional).map((p) => p.id);
	for (const id of selected) {
		const pack = packs.find((p) => p.id === id);
		if (id === 'office') throw new Error('Use office-pack.mjs for the Office engine');
		if (!pack || (!pack.onPackHost && !pack.optional))
			throw new Error(`Not a hosted model pack: ${id}`);
		const folder = packFolder(pack.files.map((f) => f.path));
		if (pack.onPackHost) {
			const listing = pack.files
				.map((f) => [f.path.slice(folder.length), f.sha256])
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([path, hash]) => `${path} ${hash}\n`)
				.join('');
			const expected = sha256(listing).slice(0, 8);
			if (!pack.onPackHost.endsWith(`/${expected}/`))
				throw new Error(
					`${pack.id}: its files call for the folder …/${expected}/, not ${pack.onPackHost}`
				);
		}
		const files = pack.files.map((f) => {
			if (!f.path.startsWith('/models/') || !f.sha256 || !f.bytes)
				throw new Error(`${pack.id}: ${f.path} is not a pinned model`);
			const local = join(staticDir, f.path);
			if (!existsSync(local))
				throw new Error(
					`${pack.id}: ${f.path} is missing: run pnpm --filter web models ${pack.id}`
				);
			const data = readFileSync(local);
			if (data.length !== f.bytes || sha256(data) !== f.sha256)
				throw new Error(`${pack.id}: ${f.path} differs from its pin in packs.json`);
			const remote = remotePath(pack, f);
			const contentType = remote.endsWith('.json')
				? 'application/json'
				: 'application/octet-stream';
			return { ...f, local, remote, contentType };
		});
		hosted.push({ id: pack.id, files });
	}
	return hosted;
}

/** Where a pack's file is on the pack host (packFileUrl() in packages/tools/src/lib/packs.ts). */
const remotePath = (/** @type {Pack} */ pack, /** @type {PackFile} */ file) =>
	pack.onPackHost
		? pack.onPackHost + file.path.slice(packFolder(pack.files.map((f) => f.path)).length)
		: file.path.slice('/models/'.length);

/** Is everything that the app can ask for on the host? Lists all that isn't, not just the first. */
async function live(/** @type {string} */ base) {
	const problems = [];
	let count = 0;
	for (const pack of packs) {
		for (const f of pack.files) {
			if (!f.path.startsWith('/models/')) continue;
			count++;
			const url = new URL(remotePath(pack, f), base.endsWith('/') ? base : `${base}/`).href;
			const res = await fetch(url, { method: 'HEAD', headers: { Origin: SITE_ORIGIN } }).catch(
				(error) => ({ ok: false, status: String(error.cause ?? error), headers: new Headers() })
			);
			// The host compresses some files, and then doesn't say how large they are.
			const size = Number(res.headers.get('content-length') ?? f.bytes);
			const cors = res.headers.get('access-control-allow-origin');
			if (!res.ok) problems.push(`${pack.id}: ${url} (${res.status})`);
			else if (size !== f.bytes && !res.headers.has('content-encoding'))
				problems.push(`${pack.id}: ${url} has ${size} bytes, not ${f.bytes}`);
			else if (cors !== SITE_ORIGIN && cors !== '*')
				problems.push(`${pack.id}: ${url} allows ${cors ?? 'nobody'}`);
		}
	}
	if (problems.length)
		throw new Error(`Not on the pack host as packs.json says:\n${problems.join('\n')}`);
	console.log(`All ${count} files of the packs are on ${base}`);
}

/** Downloads every hosted file from the site's point of view (SITE_ORIGIN) and checks it. */
async function verify(/** @type {string} */ base, ids) {
	const root = base.endsWith('/') ? base : `${base}/`;
	let total = 0;
	for (const pack of check(ids)) {
		for (const f of pack.files) {
			const url = new URL(f.remote, root).href;
			const res = await fetch(url, { headers: { Origin: SITE_ORIGIN } });
			if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
			const data = Buffer.from(await res.arrayBuffer());
			const cors = res.headers.get('access-control-allow-origin');
			const problems = [];
			if (data.length !== f.bytes || sha256(data) !== f.sha256)
				problems.push('content differs from its pin');
			if (cors !== SITE_ORIGIN && cors !== '*') problems.push(`CORS allows ${cors ?? 'nobody'}`);
			if (!/immutable/.test(res.headers.get('cache-control') ?? ''))
				problems.push('not cached as immutable');
			if (problems.length) throw new Error(`${url}: ${problems.join('; ')}`);
			total += data.length;
		}
		console.log(`  ✓ ${pack.id}: ${pack.files.length} file(s)`);
	}
	console.log(`Every hosted pack verified: ${(total / 1e6).toFixed(1)} MB.`);
}

const [command, ...ids] = process.argv.slice(2);
if (command === 'check') console.log(`${check(ids).length} model packs match packs.json`);
else if (command === 'upload') uploadToR2(check(ids).flatMap((p) => p.files));
else if (command === 'verify') {
	const base = /^https?:\/\//.test(ids[0]) ? ids.shift() : undefined;
	await verify(base || process.env.PACKS_URL || R2_PACKS, ids);
} else if (command === 'live') await live(ids[0] || process.env.PACKS_URL || R2_PACKS);
else {
	console.error(
		'Usage: node scripts/upload-models.mjs check | upload | verify | live [url] [pack-id ...]'
	);
	process.exit(1);
}
