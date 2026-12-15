#!/usr/bin/env node
// The Office engine pack: LibreOffice compiled to WebAssembly (npm @matbee/libreoffice-converter, pinned in
// package.json), hosted at PACKS_URL because it's far too big for the site (README → Office engine).
//
// The app ships the small JavaScript glue (/vendor/libreoffice/, copy-vendor.mjs). soffice.wasm and soffice.data
// are cut into 16 MiB chunks, each pinned in packs.json by its decoded size and SHA-256 plus its brotli size
// ("transfer"). The host serves every chunk brotli-encoded (Content-Encoding: br), so browsers download ≈47 MB
// and decode it themselves; the app checks each decoded chunk before caching it, so downloads resume per chunk.
//
// Usage: node scripts/office-pack.mjs <command>
//   pin               chunk the runtime, write sizes + hashes + brotli sizes into packs.json (slow: brotli 11)
//   check             fail if packs.json doesn't match the installed runtime (fast; CI)
//   local [dir]       write the decoded chunks under dir (default .cache/packs) laid out like PACKS_URL,
//                     for end-to-end tests and `PACKS_URL`-less development
//   upload            brotli-encode the chunks and upload them, plus the build sources, to Azure Blob Storage
//   verify [url]      download every pinned chunk from url (default: PACKS_URL or production) and check it
//   notices           write LibreOffice's licensing document (third-party licences) at the core commit into
//                     licenses/notices/packs/office/, as plain text
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { siteUrl } from '../site.config.js';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const manifestPath = join(web, '../../packages/tools/src/ai/packs.json');

/** npm package that provides the runtime, and the LibreOffice it was built from (README → Office engine). */
export const RUNTIME = {
	npm: '@matbee/libreoffice-converter',
	version: '2.7.2',
	libreoffice: '24.8',
	core: 'd1c9e0e4e1ddeb24fe8f93e56860b3765043f8b1',
	repo: 'https://github.com/matbeedotcom/libreoffice-document-converter',
	/** Commit of the repo at the npm release (tag v2.7.2): its build/ folder holds the patch and configuration. */
	repoCommit: 'b72a3d584bc28c5111afafcf25def7a24fb5fcb0'
};
export const PACK_ID = 'office';
/** Versioned folder under PACKS_URL: files there never change (they're served as immutable). */
export const PACK_DIR = `libreoffice/${RUNTIME.libreoffice}-${RUNTIME.version}`;
export const CHUNK = 16 * 1024 * 1024;
const PRODUCTION_PACKS = 'https://filekitpacks.blob.core.windows.net/packs/';
/** The site that downloads the pack (SITE_URL, default production), which the host's CORS must allow. */
const SITE_ORIGIN = new URL(siteUrl).origin;
const STORAGE_ACCOUNT = 'filekitpacks';
const CONTAINER = 'packs';
/** The runtime files the app downloads (soffice.js ships in the build). */
const PARTS = ['soffice.wasm', 'soffice.data'];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

export function runtimeDir() {
	const require = createRequire(join(web, 'package.json'));
	const dir = dirname(require.resolve(`${RUNTIME.npm}/package.json`));
	const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
	if (version !== RUNTIME.version)
		throw new Error(
			`${RUNTIME.npm} ${version} is installed, office-pack.mjs expects ${RUNTIME.version}`
		);
	return join(dir, 'wasm');
}

/** Every chunk of the pack, in download order: { path: '/models/libreoffice/…/soffice.wasm.00', data }. */
export function* chunks(dir = runtimeDir()) {
	for (const part of PARTS) {
		const buf = readFileSync(join(dir, part));
		const count = Math.ceil(buf.length / CHUNK);
		for (let i = 0; i < count; i++) {
			const name = `${part}.${String(i).padStart(2, '0')}`;
			yield { path: `/models/${PACK_DIR}/${name}`, data: buf.subarray(i * CHUNK, (i + 1) * CHUNK) };
		}
	}
}

/** URL path of a pinned file relative to PACKS_URL: '/models/libreoffice/x' → 'libreoffice/x'. */
export const packRelative = (path) => path.replace(/^\/models\//, '');

function readManifest() {
	return JSON.parse(readFileSync(manifestPath, 'utf8'));
}

function officeEntry(packs) {
	const pack = packs.find((p) => p.id === PACK_ID);
	if (!pack) throw new Error(`packs.json has no "${PACK_ID}" pack`);
	return pack;
}

const brotli = promisify(brotliCompress);
const encode = (data) =>
	brotli(data, {
		params: {
			[constants.BROTLI_PARAM_QUALITY]: 11,
			[constants.BROTLI_PARAM_LGWIN]: 24,
			[constants.BROTLI_PARAM_SIZE_HINT]: data.length
		}
	});

/** Runs `fn` over items with a fixed number in flight (brotli 11 is slow; the zlib thread pool runs them). */
async function pool(items, n, fn) {
	const out = new Array(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: n }, async () => {
			while (next < items.length) {
				const i = next++;
				out[i] = await fn(items[i], i);
			}
		})
	);
	return out;
}

async function pin() {
	const packs = readManifest();
	const pack = officeEntry(packs);
	const list = [...chunks()];
	console.log(`Compressing ${list.length} chunks with brotli 11 (a few minutes)…`);
	const transfer = await pool(list, 8, async (c) => {
		const encoded = await encode(c.data);
		process.stdout.write('.');
		return encoded.length;
	});
	console.log();
	pack.files = list.map((c, i) => ({
		path: c.path,
		url: PRODUCTION_PACKS + packRelative(c.path),
		bytes: c.data.length,
		sha256: sha256(c.data),
		transfer: transfer[i]
	}));
	writeFileSync(manifestPath, JSON.stringify(packs, null, '\t') + '\n');
	const sum = (k) => pack.files.reduce((n, f) => n + f[k], 0);
	console.log(
		`Pinned ${pack.files.length} files: ${(sum('bytes') / 1048576).toFixed(1)} MiB, ` +
			`${(sum('transfer') / 1048576).toFixed(1)} MiB to download`
	);
}

/** Throws unless every pinned chunk matches the installed runtime. */
export function check() {
	const pack = officeEntry(readManifest());
	const list = [...chunks()];
	const problems = [];
	if (pack.files.length !== list.length)
		problems.push(
			`packs.json lists ${pack.files.length} files, the runtime has ${list.length} chunks`
		);
	list.forEach((c, i) => {
		const f = pack.files[i];
		if (!f || f.path !== c.path || f.bytes !== c.data.length || f.sha256 !== sha256(c.data))
			problems.push(`${c.path} doesn't match its pin`);
		if (f && !(f.transfer > 0)) problems.push(`${c.path} has no transfer size`);
		if (f && f.url !== PRODUCTION_PACKS + packRelative(c.path))
			problems.push(`${c.path} has no source url at ${PRODUCTION_PACKS}`);
	});
	if (problems.length)
		throw new Error(`${problems.join('\n')}\nRun: node scripts/office-pack.mjs pin`);
	return pack;
}

/** Decoded chunks under dir, laid out like PACKS_URL (dir/libreoffice/…). Skips files that are already right. */
export function writeLocal(dir = join(web, '.cache/packs')) {
	const pack = check();
	let written = 0;
	for (const c of chunks()) {
		const dest = join(dir, packRelative(c.path));
		const pinned = pack.files.find((f) => f.path === c.path);
		if (
			existsSync(dest) &&
			statSync(dest).size === c.data.length &&
			pinned?.sha256 === sha256(readFileSync(dest))
		)
			continue;
		mkdirSync(dirname(dest), { recursive: true });
		writeFileSync(dest, c.data);
		written++;
	}
	return { dir, written };
}

/** LibreOffice's licence and its list of bundled third-party code (with their licences), at the core commit. */
const LICENSES = ['COPYING.MPL', 'readlicense_oo/license/license.xml'];

/** Build files that, with LibreOffice's own sources, make up the runtime's Corresponding Source. */
const SOURCES = [
	'build/autogen.input',
	'build/build-wasm.sh',
	'build/patches/wasm-build-fixes.patch'
];

const raw = (repo, commit, file) =>
	`${repo.replace('github.com', 'raw.githubusercontent.com')}/${commit}/${file}`;

/** LibreOffice's licensing document (XHTML) as plain text: headings, paragraphs and list items on lines of their own. */
export function licenceText(xhtml) {
	const pre = [];
	return (
		xhtml
			.replace(/^[\s\S]*?<body[^>]*>|<\/body>[\s\S]*$/gi, '')
			.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, text) => `\uE000${pre.push(text) - 1}\uE000`)
			.replace(/\s+/g, ' ')
			.replace(/<br\s*\/?>/gi, '\n')
			.replace(/<li[^>]*>/gi, '\n- ')
			.replace(/<\/?(?:p|div|h[1-6]|ul|ol|dl|dt|dd|blockquote|hr)\b[^>]*>/gi, '\n\n')
			.replace(/<[^>]+>/g, '')
			.replace(/ *\n */g, '\n')
			// Preformatted licence texts keep their own lines.
			.replace(/\uE000(\d+)\uE000/g, (_, i) => `\n\n${pre[Number(i)].replace(/<[^>]+>/g, '')}\n\n`)
			.replace(/&lt;/g, '<')
			.replace(/&gt;/g, '>')
			.replace(/&quot;/g, '"')
			.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
			.replace(/&amp;/g, '&')
			.replace(/\n{3,}/g, '\n\n')
			.trim() + '\n'
	);
}

/** The pack's notice for /licenses/notices.txt: LibreOffice's licences and those of the code it bundles. */
async function notices() {
	const file = 'readlicense_oo/license/license.xml';
	const res = await fetch(raw('https://github.com/LibreOffice/core', RUNTIME.core, file));
	if (!res.ok) throw new Error(`HTTP ${res.status} for ${file}`);
	const dir = join(web, 'licenses/notices/packs', PACK_ID);
	mkdirSync(dir, { recursive: true });
	const out = join(dir, 'LibreOffice-licensing.txt');
	writeFileSync(
		out,
		[
			`LibreOffice ${RUNTIME.libreoffice} (core ${RUNTIME.core.slice(0, 8)}), MPL-2.0, with the third-party code it bundles under their own licences`,
			`Source: https://github.com/LibreOffice/core/blob/${RUNTIME.core}/${file}`,
			'',
			"LibreOffice's Licensing and Legal information at that commit, as plain text: LibreOffice's licence and the",
			'licences of all the third-party code it can include. The headless WebAssembly build in this pack includes',
			'only some of that code.',
			'',
			licenceText(await res.text())
		].join('\n')
	);
	console.log(`Wrote ${out}`);
}

function sourcesNote() {
	return [
		'Office engine for Tiffin (https://tiffin.tools): LibreOffice compiled to WebAssembly.',
		'',
		`Runtime: npm ${RUNTIME.npm}@${RUNTIME.version} (soffice.wasm and soffice.data, here in 16 MiB chunks).`,
		`Built from LibreOffice core, branch libreoffice-24-8 at commit ${RUNTIME.core}:`,
		`  https://git.libreoffice.org/core/+/${RUNTIME.core}`,
		`  https://github.com/LibreOffice/core/tree/${RUNTIME.core}`,
		`with the configuration and patch of ${RUNTIME.repo} at ${RUNTIME.repoCommit},`,
		'copied next to this file under source/ (build/autogen.input, build/build-wasm.sh,',
		'build/patches/wasm-build-fixes.patch).',
		'',
		'Licence: Mozilla Public License 2.0 (LibreOffice, licenses/COPYING.MPL), with the third-party components',
		'LibreOffice bundles under their own licences, listed in licenses/readlicense_oo/license/license.xml',
		'(see also https://www.libreoffice.org/about-us/licenses/).',
		''
	].join('\n');
}

async function upload() {
	const pack = check();
	const out = join(web, '.cache/office-upload');
	rmSync(out, { recursive: true, force: true });
	const encoded = join(out, 'br');
	console.log('Compressing chunks with brotli 11…');
	const list = [...chunks()];
	await pool(list, 8, async (c) => {
		const data = await encode(c.data);
		const pinned = pack.files.find((f) => f.path === c.path);
		if (data.length !== pinned.transfer)
			throw new Error(
				`${c.path}: brotli gave ${data.length} bytes, packs.json says ${pinned.transfer}`
			);
		const dest = join(encoded, packRelative(c.path));
		mkdirSync(dirname(dest), { recursive: true });
		writeFileSync(dest, data);
		process.stdout.write('.');
	});
	console.log();

	const plain = join(out, 'plain', PACK_DIR);
	mkdirSync(join(plain, 'source/build/patches'), { recursive: true });
	writeFileSync(join(plain, 'SOURCE.txt'), sourcesNote());
	const mirror = async (url, dest) => {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
		mkdirSync(dirname(dest), { recursive: true });
		writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
	};
	for (const file of SOURCES)
		await mirror(raw(RUNTIME.repo, RUNTIME.repoCommit, file), join(plain, 'source', file));
	for (const file of LICENSES)
		await mirror(
			raw('https://github.com/LibreOffice/core', RUNTIME.core, file),
			join(plain, 'licenses', file)
		);

	const az = process.env.AZ ?? 'az';
	const batch = (source, extra) =>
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
				source,
				'--overwrite',
				'false',
				'--content-cache-control',
				'public, max-age=31536000, immutable',
				...extra
			],
			{ stdio: 'inherit' }
		);
	batch(encoded, ['--content-encoding', 'br', '--content-type', 'application/octet-stream']);
	batch(join(out, 'plain'), ['--content-type', 'text/plain; charset=utf-8']);
	console.log(`Uploaded to ${PRODUCTION_PACKS}${PACK_DIR}/`);
}

/** Downloads every pinned chunk like a browser would and checks the decoded bytes. */
async function verify(base) {
	const pack = check();
	const root = base.endsWith('/') ? base : `${base}/`;
	let transfer = 0;
	for (const f of pack.files) {
		const url = new URL(packRelative(f.path), root).href;
		const res = await fetch(url, {
			headers: { 'Accept-Encoding': 'br', Origin: SITE_ORIGIN }
		});
		if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
		const encoding = res.headers.get('content-encoding');
		const length = Number(res.headers.get('content-length'));
		const cors = res.headers.get('access-control-allow-origin');
		const data = Buffer.from(await res.arrayBuffer());
		const problems = [];
		if (data.length !== f.bytes || sha256(data) !== f.sha256)
			problems.push('content differs from its pin');
		if (encoding !== 'br') problems.push(`Content-Encoding is ${encoding ?? 'missing'}, not br`);
		if (length !== f.transfer) problems.push(`Content-Length ${length}, expected ${f.transfer}`);
		if (cors !== SITE_ORIGIN && cors !== '*') problems.push(`CORS allows ${cors ?? 'nobody'}`);
		if (!/immutable/.test(res.headers.get('cache-control') ?? ''))
			problems.push('not cached as immutable');
		if (problems.length) throw new Error(`${url}: ${problems.join('; ')}`);
		transfer += length;
		console.log(
			`  ✓ ${packRelative(f.path)} ${(f.bytes / 1048576).toFixed(1)} MiB (${(length / 1048576).toFixed(1)} MiB br)`
		);
	}
	console.log(
		`All ${pack.files.length} chunks verified: ${(transfer / 1048576).toFixed(1)} MiB transferred.`
	);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
	const [command, arg] = process.argv.slice(2);
	if (command === 'pin') await pin();
	else if (command === 'check') {
		const pack = check();
		console.log(`office pack: ${pack.files.length} chunks match ${RUNTIME.npm}@${RUNTIME.version}`);
	} else if (command === 'local') {
		const { dir, written } = writeLocal(arg ? join(process.cwd(), arg) : undefined);
		console.log(`office pack: ${written} chunk(s) written under ${dir}`);
	} else if (command === 'upload') await upload();
	else if (command === 'verify') await verify(arg || process.env.PACKS_URL || PRODUCTION_PACKS);
	else if (command === 'notices') await notices();
	else {
		console.error(
			'Usage: node scripts/office-pack.mjs pin | check | local [dir] | upload | verify [url] | notices'
		);
		process.exit(1);
	}
}
