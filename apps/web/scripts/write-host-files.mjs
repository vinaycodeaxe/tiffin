#!/usr/bin/env node
// Writes generated host files into static/ before each build, so the adapter copies them to build/.
// Don't edit them by hand:
// - `_headers` (from security.config.js) and `.assetsignore` for Cloudflare;
// - `.well-known/security.txt`, only when SOURCE_URL is set: its contacts live in the source repository.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cloudflareHeaders, R2_PACKS, securityHeaders } from '../security.config.js';
import { connectOrigins, siteUrl, sourceUrl } from '../site.config.js';

// CI can spend half an hour testing the build. Stamp the release, not the start of the build,
// without changing the tested policy or accidentally publishing a local/Azure build.
if (process.argv[2] === '--release') {
	const file = new URL('../build/_headers', import.meta.url);
	const headers = cloudflareHeaders(securityHeaders([new URL(R2_PACKS).origin]));
	const date = /^ {2}Last-Modified: .+$/m;
	if (readFileSync(file, 'utf8').replace(date, '') !== headers.replace(date, ''))
		throw new Error(`Expected Cloudflare production headers. Build with PACKS_URL=${R2_PACKS}`);
	writeFileSync(file, headers);
	process.exit(0);
}

const dir = new URL('../static/', import.meta.url);
writeFileSync(new URL('_headers', dir), cloudflareHeaders(securityHeaders(connectOrigins)));
// Packs come directly from the pack host. Azure's routing config is not a public asset.
writeFileSync(new URL('.assetsignore', dir), 'models\nstaticwebapp.config.json\n');

const wellKnown = new URL('.well-known/', dir);
rmSync(wellKnown, { recursive: true, force: true });
if (sourceUrl) {
	mkdirSync(wellKnown, { recursive: true });
	writeFileSync(
		new URL('security.txt', wellKnown),
		[
			`Contact: ${sourceUrl}/security/advisories/new`,
			'Expires: 2027-12-31T00:00:00.000Z',
			'Preferred-Languages: en',
			`Canonical: ${siteUrl}/.well-known/security.txt`,
			`Policy: ${sourceUrl}/blob/main/SECURITY.md`,
			''
		].join('\n')
	);
}
console.log(
	`wrote static/_headers, static/.assetsignore${sourceUrl ? ' and static/.well-known/security.txt' : ''}`
);
