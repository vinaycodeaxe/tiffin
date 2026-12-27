#!/usr/bin/env node
// After a deployment: does the site serve every page exactly as it was built? The edge may compress pages, so
// nothing there may add to them or change them unnoticed (a script for statistics, say). This unpacks and
// compares them all, and checks that they arrive compressed and with the headers that isolate them.
// Usage: node .github/scripts/live-pages.mjs https://tiffin.tools apps/web/build
// Offline checks: node --test .github/scripts/live-pages.test.mjs
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join, sep } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

/** As when a browser opens a page: what an edge adds to pages, it may add only then. (fetch() can't say this.) */
const OPENING = {
	Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
	'Accept-Encoding': 'br, gzip',
	'Sec-Fetch-Dest': 'document',
	'Sec-Fetch-Mode': 'navigate',
	'Sec-Fetch-Site': 'none',
	'Upgrade-Insecure-Requests': '1',
	'User-Agent': 'Mozilla/5.0 (compatible; Tiffin CI)'
};

const HEADERS = {
	'content-encoding': /^(br|gzip)$/,
	'cache-control': /\bno-cache\b/,
	'cross-origin-embedder-policy': /^require-corp$/,
	'cross-origin-opener-policy': /^same-origin$/,
	'strict-transport-security': /^max-age=\d/
};
const AT_ONCE = 8;

const agents = {
	http: new http.Agent({ keepAlive: true }),
	https: new https.Agent({ keepAlive: true })
};

/**
 * @param {string} url
 * @returns {Promise<{ status?: number, headers: http.IncomingHttpHeaders, body: Buffer }>} unpacked
 */
function get(url) {
	const [client, agent] = url.startsWith('https:') ? [https, agents.https] : [http, agents.http];
	return new Promise((resolve, reject) => {
		const signal = AbortSignal.timeout(10_000);
		const request = client.get(url, { headers: OPENING, agent, signal }, async (res) => {
			try {
				const packed = Buffer.concat(await res.toArray());
				const encoding = res.headers['content-encoding'];
				const body =
					encoding === 'br'
						? brotliDecompressSync(packed)
						: encoding === 'gzip'
							? gunzipSync(packed)
							: packed;
				resolve({ status: res.statusCode, headers: res.headers, body });
			} catch (error) {
				reject(error);
			}
		});
		request.on('error', reject);
	});
}

/** Every page's path on the site, with its file in the build. An unknown path gets the 404 page. */
function pagesIn(/** @type {string} */ build) {
	return readdirSync(build, { recursive: true, encoding: 'utf8' })
		.filter((name) => name.endsWith('.html'))
		.map((name) => {
			const file = join(build, name);
			if (name === '404.html') return { path: '/no-such-page', file, status: 404 };
			const path = `/${name.split(sep).join('/').slice(0, -'.html'.length)}`;
			return { path: path === '/index' ? '/' : path, file, status: 200 };
		});
}

/**
 * What's wrong with a page on the site, or null.
 * @param {string} site
 * @param {{ path: string, file: string, status: number }} page
 */
async function problem(site, page) {
	try {
		const { status, headers, body: got } = await get(site + page.path);
		if (status !== page.status) return `HTTP ${status}`;
		for (const [name, expected] of Object.entries(HEADERS)) {
			const value = headers[name];
			if (!expected.test(String(value ?? ''))) return `${name}: ${value ?? 'missing'}`;
		}
		const want = readFileSync(page.file);
		if (got.equals(want)) return null;
		let at = 0;
		while (got[at] === want[at]) at++;
		const from = (/** @type {Buffer} */ text) =>
			JSON.stringify(text.toString('utf8', at, at + 120));
		return `differs from the build at byte ${at}: ${from(got)} instead of ${from(want)}`;
	} catch (error) {
		return String(error);
	}
}

/**
 * Compares until everything is right. An edge's servers switch one after the other: for some seconds, one answers
 * with the new version and the next with an old page. So what's wrong is asked for again until the time is up.
 * @param {{ site: string, build: string, minutes?: number, pause?: number }} options
 * @returns {Promise<{ pages: number, wrong: string[] }>}
 */
export async function livePages({ site, build, minutes = 5, pause = 10_000 }) {
	const until = Date.now() + minutes * 60_000;
	const version = readFileSync(join(build, '_app/version.json'), 'utf8');
	const pages = pagesIn(build);
	let left = pages;
	for (;;) {
		/** @type {string[]} */
		let wrong = [];
		const live = await get(`${site}/_app/version.json?ci=${Date.now()}`)
			.then(({ body }) => String(body))
			.catch(String);
		if (live !== version) wrong = [`the site serves ${live.slice(0, 120)} instead of ${version}`];
		else {
			const queue = [...left];
			const stop = Math.max(until, Date.now() + 30_000);
			/** @type {typeof pages} */
			const again = [];
			await Promise.all(
				Array.from({ length: AT_ONCE }, async () => {
					for (let page = queue.shift(); page; page = queue.shift()) {
						const why = Date.now() > stop ? 'no time left' : await problem(site, page);
						if (!why) continue;
						wrong.push(`${page.path}: ${why}`);
						again.push(page);
					}
				})
			);
			left = again;
		}
		if (!wrong.length || Date.now() + pause > until) return { pages: pages.length, wrong };
		await wait(pause);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [site, build] = process.argv.slice(2);
	const { pages, wrong } = await livePages({ site: site.replace(/\/$/, ''), build });
	for (const line of wrong.slice(0, 20)) console.log(`::error::${line}`);
	if (wrong.length > 20) console.log(`… and ${wrong.length - 20} more`);
	if (wrong.length) process.exit(1);
	console.log(`${site}: all ${pages} pages are the build's, compressed and isolated`);
}
