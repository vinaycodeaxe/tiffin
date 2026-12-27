#!/usr/bin/env node
// After a deployment: does the site serve every page exactly as it was built? The edge may compress pages, so
// nothing there may add to them or change them unnoticed (a script for statistics, say). This unpacks and
// compares them all, and checks that they arrive compressed and with the headers that isolate them. It also
// checks what browsers may keep.
// Usage: node .github/scripts/live-pages.mjs https://tiffin.tools apps/web/build
// Offline checks: node --test .github/scripts/live-pages.test.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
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
	'cross-origin-embedder-policy': /^require-corp$/,
	'cross-origin-opener-policy': /^same-origin$/,
	'strict-transport-security': /^max-age=\d/
};
const ASK_AGAIN = /\bno-cache\b/;
const KEEP = /\bmax-age=31536000, immutable\b/;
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

/**
 * What to ask for, with its file in the build: every page, and from each folder of files that browsers keep for a
 * year, one that's there and one that isn't. Browsers must not keep the answer that a file is missing: Chrome
 * believes it for that whole year, even after a reload. A rule in Cloudflare sees to that (apps/web/wrangler.jsonc).
 * @param {string} build
 */
function answersIn(build) {
	const names = readdirSync(build, { recursive: true, encoding: 'utf8' }).map((name) =>
		name.split(sep).join('/')
	);
	const answer = (/** @type {string} */ path, /** @type {string} */ name, cache = ASK_AGAIN) => ({
		path,
		file: join(build, name),
		status: name === '404.html' ? 404 : 200,
		cache
	});
	return [
		answer('/', 'index.html'),
		answer('/no-such-page', '404.html'),
		...names
			.filter((name) => name.endsWith('.html') && !/^(index|404)\.html$/.test(name))
			.map((name) => answer(`/${name.slice(0, -'.html'.length)}`, name)),
		...['_app/immutable/', 'vendor/'].flatMap((folder) => {
			const script = names.find(
				(name) =>
					name.startsWith(folder) && name.endsWith('.js') && statSync(join(build, name)).size > 1024
			);
			if (!script) throw new Error(`No script in ${folder} to check`);
			return [answer(`/${script}`, script, KEEP), answer(`/${folder}no-such-file.js`, '404.html')];
		})
	];
}

/**
 * What's wrong with an answer of the site, or null.
 * @param {string} site
 * @param {{ path: string, file: string, status: number, cache: RegExp }} right
 */
async function problem(site, right) {
	try {
		const { status, headers, body: got } = await get(site + right.path);
		if (status !== right.status) return `HTTP ${status}`;
		for (const [name, expected] of Object.entries({ ...HEADERS, 'cache-control': right.cache })) {
			const value = headers[name];
			if (!expected.test(String(value ?? ''))) return `${name}: ${value ?? 'missing'}`;
		}
		const want = readFileSync(right.file);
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
 * @returns {Promise<{ answers: number, wrong: string[] }>}
 */
export async function livePages({ site, build, minutes = 5, pause = 10_000 }) {
	const until = Date.now() + minutes * 60_000;
	const version = readFileSync(join(build, '_app/version.json'), 'utf8');
	const answers = answersIn(build);
	let left = answers;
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
			/** @type {typeof answers} */
			const again = [];
			await Promise.all(
				Array.from({ length: AT_ONCE }, async () => {
					for (let right = queue.shift(); right; right = queue.shift()) {
						const why = Date.now() > stop ? 'no time left' : await problem(site, right);
						if (!why) continue;
						wrong.push(`${right.path}: ${why}`);
						again.push(right);
					}
				})
			);
			left = again;
		}
		if (!wrong.length || Date.now() + pause > until) return { answers: answers.length, wrong };
		await wait(pause);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [site, build] = process.argv.slice(2);
	const { answers, wrong } = await livePages({ site: site.replace(/\/$/, ''), build });
	for (const line of wrong.slice(0, 20)) console.log(`::error::${line}`);
	if (wrong.length > 20) console.log(`… and ${wrong.length - 20} more`);
	if (wrong.length) process.exit(1);
	console.log(
		`${site}: all ${answers} answers are right. Every page is the build's, compressed and isolated`
	);
}
