#!/usr/bin/env node
// Model packs on the pack host (packs.json "onPackHost"): checks them, uploads them to the Azure Blob Storage
// account behind PACKS_URL, and verifies what it serves. Each pack lives in a folder named after its files'
// content, so an upload never replaces a file: a changed model gets a new folder (and a new onPackHost).
//   check            every pack's local files (static/models, from `pnpm --filter web models`) match their pins,
//                    and its onPackHost folder is named after them
//   upload           check, then upload the files with `az` (immutable, never overwriting)
//   verify [url]     download every file from url (default: PACKS_URL or production) like a browser would,
//                    from the site (SITE_URL, default https://tiffin.tools), and check its bytes, CORS and caching
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteUrl } from '../site.config.js';

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, '../static');
const PRODUCTION_PACKS = 'https://filekitpacks.blob.core.windows.net/packs/';
/** The site that downloads the models, which the host's CORS must allow. */
const SITE_ORIGIN = new URL(siteUrl).origin;
const STORAGE_ACCOUNT = 'filekitpacks';
const CONTAINER = 'packs';

/** @typedef {{ path: string, bytes: number, sha256: string }} PackFile */
/** @typedef {{ id: string, onPackHost?: string, files: PackFile[] }} Pack */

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
function check() {
	const hosted = [];
	for (const pack of packs.filter((p) => p.onPackHost)) {
		const folder = packFolder(pack.files.map((f) => f.path));
		const listing = pack.files
			.map((f) => [f.path.slice(folder.length), f.sha256])
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([path, hash]) => `${path} ${hash}\n`)
			.join('');
		const expected = sha256(listing).slice(0, 8);
		if (!pack.onPackHost?.endsWith(`/${expected}/`))
			throw new Error(
				`${pack.id}: its files call for the folder …/${expected}/, not ${pack.onPackHost}`
			);
		const files = pack.files.map((f) => {
			const local = join(staticDir, f.path);
			if (!existsSync(local))
				throw new Error(
					`${pack.id}: ${f.path} is missing: run pnpm --filter web models ${pack.id}`
				);
			const data = readFileSync(local);
			if (data.length !== f.bytes || sha256(data) !== f.sha256)
				throw new Error(`${pack.id}: ${f.path} differs from its pin in packs.json`);
			return { ...f, local, remote: pack.onPackHost + f.path.slice(folder.length) };
		});
		hosted.push({ id: pack.id, files });
	}
	return hosted;
}

function upload() {
	const hosted = check();
	const az = process.env.AZ ?? 'az';
	// Files already there are never uploaded again: the same name is the same content.
	const existing = new Set(
		execFileSync(
			az,
			[
				...[
					'storage',
					'blob',
					'list',
					'--account-name',
					STORAGE_ACCOUNT,
					'--container-name',
					CONTAINER
				],
				...['--prefix', 'models/', '--num-results', '*', '--query', '[].name', '-o', 'tsv']
			],
			{ encoding: 'utf8' }
		)
			.split('\n')
			.filter(Boolean)
	);
	const missing = hosted.flatMap((p) => p.files).filter((f) => !existing.has(f.remote));
	if (!missing.length) return console.log('Every hosted pack is on the pack host already');
	const staging = mkdtempSync(join(tmpdir(), 'tiffin-models-'));
	try {
		for (const f of missing) {
			mkdirSync(dirname(join(staging, f.remote)), { recursive: true });
			cpSync(f.local, join(staging, f.remote));
		}
		execFileSync(
			az,
			[
				'storage',
				'blob',
				'upload-batch',
				'--account-name',
				STORAGE_ACCOUNT,
				'--destination',
				CONTAINER,
				'--source',
				staging,
				// Never replace a file: every folder is named after its content.
				'--overwrite',
				'false',
				'--content-cache-control',
				'public, max-age=31536000, immutable',
				'--no-progress'
			],
			{ stdio: 'inherit' }
		);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
	console.log(`Uploaded ${missing.length} file(s) to ${PRODUCTION_PACKS}`);
}

/** Downloads every hosted file from the site's point of view (SITE_ORIGIN) and checks it. */
async function verify(/** @type {string} */ base) {
	const root = base.endsWith('/') ? base : `${base}/`;
	let total = 0;
	for (const pack of check()) {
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

const [command, arg] = process.argv.slice(2);
if (command === 'check') console.log(`${check().length} packs on the pack host match packs.json`);
else if (command === 'upload') upload();
else if (command === 'verify') await verify(arg || process.env.PACKS_URL || PRODUCTION_PACKS);
else {
	console.error('Usage: node scripts/upload-models.mjs check | upload | verify [url]');
	process.exit(1);
}
