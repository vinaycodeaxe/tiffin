#!/usr/bin/env node
// Writes build/_app/offline.json, which the service worker (src/service-worker/index.ts) reads on install:
// - `install`: what a first visit saves so the site starts and navigates offline — every prerendered page
//   and its __data.json, the JS and CSS those pages load (with everything it imports), small static files;
// - `tools`: every other build file (tool code, workers, WebAssembly, fonts) with its size, saved when a
//   tool first uses it or when Settings → "Make all tools work offline" asks for all of them.
// Sizes include an estimate of the download: Azure Static Web Apps sends text with brotli (quality 4
// matches what it serves) and WebAssembly uncompressed. budget.mjs checks the first visit stays small.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { HOST_FILES } from '../security.config.js';
import { pageFiles } from './first-load.mjs';

const build = fileURLToPath(new URL('../build', import.meta.url));
/** Site path of a file in build/ ('/tools/merge-pdf.html'). */
const site = (/** @type {string} */ file) => `/${relative(build, file).split(sep).join('/')}`;
/** @param {string} dir @returns {string[]} */
const walk = (dir) =>
	readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? walk(join(dir, e.name)) : [site(join(dir, e.name))]
	);
const files = walk(build);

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
const loaded = [...new Set(html.flatMap((p) => pageFiles(build, p.slice(1)).map(site)))].sort();
// Small files pages use (icons, the web app manifest, theme.js), not packs, licences or host settings.
const skip = new Set([...HOST_FILES, '/service-worker.js', '/robots.txt', '/sitemap.xml']);
const statics = files.filter(
	(p) =>
		!/^\/(_app|vendor|models|licenses)\//.test(p) &&
		!p.endsWith('.html') &&
		!p.endsWith('/__data.json') &&
		!skip.has(p)
);

const install = [...pages, ...data, ...loaded, ...statics];
const onFirstVisit = new Set(loaded);
/** @type {[string, number, number][]} */
const tools = files
	.filter((p) => p.startsWith('/_app/immutable/') && !onFirstVisit.has(p))
	.sort()
	.map((p) => [p, ...sizes(p)]);
const sum = (/** @type {number[]} */ ns) => ns.reduce((a, b) => a + b, 0);
const installSizes = [...html, ...data, ...loaded, ...statics].map(sizes);
const bytes = {
	install: sum(installSizes.map(([raw]) => raw)),
	installDownload: sum(installSizes.map(([, net]) => net)),
	tools: sum(tools.map(([, raw]) => raw)),
	toolsDownload: sum(tools.map(([, , net]) => net))
};
const { version } = JSON.parse(readFileSync(join(build, '_app/version.json'), 'utf8'));

writeFileSync(join(build, '_app/offline.json'), JSON.stringify({ version, install, tools, bytes }));
const mb = (/** @type {number} */ n) => `${(n / 1048576).toFixed(2)} MiB`;
console.log(
	`offline.json: the first visit saves ${install.length} files (${mb(bytes.installDownload)} to download, ` +
		`${mb(bytes.install)} on the device); ${tools.length} tool files (${mb(bytes.toolsDownload)} to download) ` +
		'are saved as tools are used, or from Settings'
);
