#!/usr/bin/env node
// Puts dates in build/sitemap.xml just before a deployment, for the pages whose own words are new (src/lib/page-dates.ts).
// The live sitemap is the only record of what each page said and since when, so it's asked for several times. If it can't be
// read, pages have no dates until their words change again: a wrong date would be worse, and it's no reason not to deploy.
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { siteUrl } from '../site.config.js';
import { readPageDates, withPageDates } from '../src/lib/page-dates.ts';

const built = new URL('../build/sitemap.xml', import.meta.url);
// The site has no such record before the first deployment with this script. After it, delete this file.
const first = new URL('first-page-dates.json', import.meta.url);

async function liveSitemap() {
	for (let wait = 5000; ; wait += 5000) {
		try {
			const response = await fetch(`${siteUrl}/sitemap.xml`, {
				cache: 'no-store',
				redirect: 'error',
				signal: AbortSignal.timeout(20_000)
			});
			const text = await response.text();
			if (response.ok && text.includes('<urlset')) return text;
			throw new Error(`HTTP ${response.status}`);
		} catch (error) {
			if (wait > 20_000) throw error;
			await setTimeout(wait);
		}
	}
}

try {
	const known = readPageDates(await liveSitemap());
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
