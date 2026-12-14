#!/usr/bin/env node
// Writes build/staticwebapp.config.json for Azure Static Web Apps after `vite build`, from
// security.config.js: security headers and caching, a rewrite for every prerendered page, a content type
// for every file extension in the build, and the 404 page. Fails on anything SWA can't serve.
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_FILES, securityHeaders, staticWebAppConfig } from '../security.config.js';
import { basePath, connectOrigins } from '../site.config.js';

const build = fileURLToPath(new URL('../build/', import.meta.url));
const out = join(build, 'staticwebapp.config.json');
/** Azure's limit for staticwebapp.config.json. */
const MAX_BYTES = 20 * 1024;

if (basePath) {
	// Static Web Apps serves a site from a domain root only.
	rmSync(out, { force: true });
	console.log(`BASE_PATH is ${basePath}: no staticwebapp.config.json`);
	process.exit(0);
}

function* walk(dir) {
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) yield* walk(p);
		else yield '/' + relative(build, p).split(sep).join('/');
	}
}

const hostFiles = new Set(HOST_FILES);
const files = [...walk(build)].filter((f) => !hostFiles.has(f));
const bare = files.filter((f) => !extname(f));
if (bare.length) {
	console.error(
		`✗ Azure Static Web Apps can't serve files without an extension:\n  ${bare.join('\n  ')}`
	);
	process.exit(1);
}
// Azure treats x.gz / x.br as compressed copies of x: it sends them with Content-Encoding, so browsers
// unpack them and the app never sees the bytes in the build.
const encoded = files.filter((f) => /\.(gz|br)$/i.test(f));
if (encoded.length) {
	console.error(
		`✗ Azure Static Web Apps sends .gz and .br files with Content-Encoding, so browsers unpack them. Rename:\n  ${encoded.join('\n  ')}`
	);
	process.exit(1);
}

const pages = files
	.filter((f) => f.endsWith('.html') && f !== '/index.html' && f !== '/404.html')
	.map((f) => f.slice(0, -'.html'.length))
	.sort();
const extensions = [...new Set(files.map((f) => extname(f).toLowerCase()))];

let json;
try {
	const headers = securityHeaders(connectOrigins);
	json = JSON.stringify(staticWebAppConfig({ pages, extensions, headers }), null, '\t') + '\n';
} catch (e) {
	console.error(`✗ ${e instanceof Error ? e.message : e}`);
	process.exit(1);
}
const bytes = Buffer.byteLength(json);
if (bytes > MAX_BYTES) {
	console.error(`✗ staticwebapp.config.json would be ${bytes} bytes (Azure's limit: ${MAX_BYTES})`);
	process.exit(1);
}
writeFileSync(out, json);
console.log(
	`wrote build/staticwebapp.config.json: ${pages.length} pages, ${extensions.length} file types, ${(bytes / 1024).toFixed(1)} KB`
);
