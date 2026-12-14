#!/usr/bin/env node
// Writes generated host files into static/ before each build, so the adapter copies them to build/.
// Don't edit them by hand:
// - `_headers` (from security.config.js) and `.assetsignore` for Cloudflare;
// - `.well-known/security.txt`, only when SOURCE_URL is set: its contacts live in the source repository.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cloudflareHeaders, securityHeaders } from '../security.config.js';
import { connectOrigins, siteUrl, sourceUrl } from '../site.config.js';

const dir = new URL('../static/', import.meta.url);
writeFileSync(new URL('_headers', dir), cloudflareHeaders(securityHeaders(connectOrigins)));
// Model files are served from R2 by worker/index.ts (some exceed the 25 MiB static-asset limit).
writeFileSync(new URL('.assetsignore', dir), 'models\n');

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
