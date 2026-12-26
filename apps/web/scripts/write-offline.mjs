#!/usr/bin/env node
// Writes build/_app/offline.json, which the service worker (src/service-worker/index.ts) reads on install:
// - `pack`: one content-addressed download of the prerendered HTML and __data.json responses;
// - `install`: the JS and CSS those pages load (with everything it imports) and small static files;
// - `tools`: every other build file (tool code, workers, WebAssembly, fonts) with its size, saved when a
//   tool first uses it or when the user downloads tool code in Settings → Offline;
// - `languages`: keep previously selected translations across updates, never bulk download them.
// Sizes include an estimate of the download: Azure Static Web Apps sends text with brotli (quality 4
// matches what it serves) and WebAssembly uncompressed. budget.mjs checks the first visit stays small.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { HOST_FILES } from '../security.config.js';
import { isLanguagePath, isVersionedData, versionedData } from '../src/lib/cache-names.ts';
import { pageFiles } from './first-load.mjs';

const build = fileURLToPath(new URL('../build', import.meta.url));
/** Site path of a file in build/ ('/tools/merge-pdf.html'). */
const site = (/** @type {string} */ file) => `/${relative(build, file).split(sep).join('/')}`;
/** @param {string} dir @returns {string[]} */
const walk = (dir) =>
	readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? walk(join(dir, e.name)) : [site(join(dir, e.name))]
	);
// The page pack is neither a tool nor a dependency of the page that loads it, and neither are the copies below.
const files = walk(build).filter(
	(p) => !/^\/_app\/immutable\/pages-[a-f0-9]+\.bin$/.test(p) && !isVersionedData(p)
);
const { version } = JSON.parse(readFileSync(join(build, '_app/version.json'), 'utf8'));

const COMPRESSED = /\.(m?js|css|html|json|svg|webmanifest|txt|xml)$/;
/** @param {string} path @returns {[number, number]} bytes on disk, and bytes over the network */
function sizes(path) {
	const raw = readFileSync(join(build, path));
	if (!COMPRESSED.test(path)) return [raw.length, raw.length];
	const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
	return [raw.length, Math.min(raw.length, br.length)];
}

// Pages by their URL ('/tools/merge-pdf'), as the service worker keys them; the 404 page isn't navigable.
const html = files.filter((p) => p.endsWith('.html') && p !== '/404.html');
const pages = html.map((p) => (p === '/index.html' ? '/' : p.slice(0, -'.html'.length)));
const data = files.filter((p) => p.endsWith('/__data.json'));
// Pages fetch these copies (src/lib/page-data.ts), so they never get another version's data.
for (const path of data) {
	const copy = join(build, versionedData(path, version));
	mkdirSync(dirname(copy), { recursive: true });
	copyFileSync(join(build, path), copy);
}
// SvelteKit also awaits its root error node (1) on every startup. It, the sprite and default fonts
// aren't linked in prerendered HTML. Include them even if the HTTP cache is cleared before adoption.
// Home's example picture is, but only pages' code is collected from their HTML below.
const startup = files.filter(
	(p) =>
		p.startsWith('/_app/immutable/nodes/1.') ||
		p.startsWith('/_app/immutable/assets/1.') ||
		/^\/_app\/immutable\/assets\/ui\.[^.]+\.svg$/.test(p) ||
		/\/geist-(mono-)?latin-wght-normal\.[^.]+\.woff2$/.test(p) ||
		/\/sunset-after\.[^.]+\.jpg$/.test(p)
);
const loaded = [
	...new Set([...startup, ...html.flatMap((p) => pageFiles(build, p.slice(1)).map(site))])
].sort();
// Small files pages use (icons, the web app manifest, theme.js), not packs, social cards or host settings.
const skip = new Set([
	...HOST_FILES,
	'/service-worker.js',
	'/robots.txt',
	'/llms.txt',
	'/sitemap.xml',
	'/favicon.ico',
	'/tiffin-preview.png',
	'/.well-known/security.txt',
	'/icons/maskable.svg'
]);
const statics = files.filter(
	(p) =>
		!/^\/(_app|vendor|models|licenses|previews)\//.test(p) &&
		!p.endsWith('.html') &&
		!p.endsWith('/__data.json') &&
		!skip.has(p)
);

// Keep recurring markup together so changes in the text and attributes don't break gzip matches
// between pages. Tokens include their original punctuation; never reserialize CSP-hashed scripts.
const frequency = new Map();
let pageBytes = 0;
const documents = [...html, ...data].map((p) => {
	const text = readFileSync(join(build, p), 'utf8');
	pageBytes += Buffer.byteLength(text);
	const tokens = text.match(/[^"<>]+|["<>]/g) ?? [];
	for (const token of tokens) frequency.set(token, (frequency.get(token) ?? 0) + 1);
	return tokens;
});
const markup = new Map();
const values = new Map();
function intern(table, text) {
	if (!table.has(text)) table.set(text, table.size);
	return table.get(text);
}
const templates = [];
const slots = [];
for (const tokens of documents) {
	const template = [];
	const fields = [];
	let run = '';
	for (const token of tokens) {
		// Tokens seen at least once per two pages usually belong to the shared layout.
		if (frequency.get(token) >= pages.length / 2) run += token;
		else {
			template.push(intern(markup, run));
			fields.push(intern(values, token));
			run = '';
		}
	}
	template.push(intern(markup, run));
	templates.push(template);
	slots.push(fields);
}
const packed = gzipSync(
	JSON.stringify({
		version,
		markup: [...markup.keys()],
		values: [...values.keys()],
		templates,
		slots
	}),
	{ level: 9 }
);
const hash = createHash('sha256').update(packed).digest();
const pack = {
	path: `/_app/immutable/pages-${hash.toString('hex').slice(0, 16)}.bin`,
	integrity: `sha256-${hash.toString('base64')}`,
	paths: [...pages, ...data]
};
writeFileSync(join(build, pack.path), packed);

const install = [...loaded, ...statics];
const onFirstVisit = new Set(loaded);
const languages = files.filter(isLanguagePath);
/** @type {[string, number, number][]} */
const tools = files
	.filter((p) => p.startsWith('/_app/immutable/') && !onFirstVisit.has(p) && !languages.includes(p))
	.sort()
	.map((p) => [p, ...sizes(p)]);
const sum = (/** @type {number[]} */ ns) => ns.reduce((a, b) => a + b, 0);
const installSizes = install.map(sizes);
const bytes = {
	install: pageBytes + sum(installSizes.map(([raw]) => raw)),
	installDownload: packed.length + sum(installSizes.map(([, net]) => net)),
	tools: sum(tools.map(([, raw]) => raw)),
	toolsDownload: sum(tools.map(([, , net]) => net))
};

writeFileSync(
	join(build, '_app/offline.json'),
	JSON.stringify({ version, pack, install, tools, languages, bytes })
);
const mb = (/** @type {number} */ n) => `${(n / 1048576).toFixed(2)} MiB`;
console.log(
	`offline.json: ${pack.paths.length} pages and data in one pack (${mb(packed.length)}); ` +
		`${install.length + 1} install files (${mb(bytes.installDownload)} to download, ` +
		`${mb(bytes.install)} on the device); ${tools.length} tool files (${mb(bytes.toolsDownload)} to download) ` +
		'are saved as tools are used, or from Settings'
);
