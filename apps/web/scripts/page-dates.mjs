#!/usr/bin/env node
// Puts dates in build/sitemap.xml just before a deployment, for the pages whose own words are new (src/lib/page-dates.ts).
// The live sitemap is the record of what each page said and since when. If it can't be read, no page gets a date this time:
// a wrong one would be worse than none, and it's no reason to stop a deployment.
import { readFileSync, writeFileSync } from 'node:fs';
import { siteUrl } from '../site.config.js';
import { readPageDates, withPageDates } from '../src/lib/page-dates.ts';

const built = new URL('../build/sitemap.xml', import.meta.url);
// The site has no such record before the first deployment with this script. After it, delete this file.
const first = new URL('first-page-dates.json', import.meta.url);

try {
	const response = await fetch(`${siteUrl}/sitemap.xml`, {
		cache: 'no-store',
		redirect: 'error',
		signal: AbortSignal.timeout(20_000)
	});
	const live = await response.text();
	if (!response.ok || !live.includes('<urlset')) throw new Error(`HTTP ${response.status}`);
	const known = readPageDates(live);
	if (!known.size)
		for (const [path, [words, date]] of Object.entries(JSON.parse(readFileSync(first, 'utf8'))))
			known.set(siteUrl + path, { words, date });
	const sitemap = withPageDates(
		readFileSync(built, 'utf8'),
		known,
		new Date().toISOString().slice(0, 10)
	);
	writeFileSync(built, sitemap);
	const pages = [...readPageDates(sitemap)];
	const changed = pages.filter(([address, { words }]) => known.get(address)?.words !== words);
	console.log(`sitemap: ${changed.length} of ${pages.length} pages have new words`);
} catch (error) {
	console.warn(
		`::warning title=Sitemap without dates::${error instanceof Error ? error.message : error}`
	);
}
