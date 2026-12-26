#!/usr/bin/env node
// Measures how tall every studio opens, on a phone and on a laptop, and writes src/lib/studios/heights.json. A tool page
// keeps that room free while its studio's code loads (StudioHost.svelte), so the text below doesn't jump.
// Usage, after a build: pnpm --filter web heights
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const file = new URL('../src/lib/studios/heights.json', import.meta.url);
const pages = new URL('../build/tools/', import.meta.url);
const port = 4180;
/** A difference this small doesn't show, so the number stays and the file doesn't change for nothing. */
const close = 16;
const screens = [
	{ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
	{ viewport: { width: 1366, height: 768 } }
];

/** Runs in the page: the room between the tool's header and the text below, once nothing has changed it for a while. */
const measure = () =>
	new Promise((done) => {
		const head = document.querySelector('.head');
		const info = document.querySelector('.info');
		const margin = (el, side) => parseFloat(getComputedStyle(el)[side]);
		let height = 0;
		let since = 0;
		const timer = setInterval(() => {
			const top = head.getBoundingClientRect().bottom + margin(head, 'marginBottom');
			const now = Math.round(info.getBoundingClientRect().top - margin(info, 'marginTop') - top);
			if (now !== height || document.querySelector('.skeleton'))
				[height, since] = [now, performance.now()];
			else if (performance.now() - since > 800) {
				clearInterval(timer);
				done(height);
			}
		}, 50);
	});

const slugs = readdirSync(pages)
	.filter((name) => name.endsWith('.html'))
	.filter((name) => /class="[^"]*\bskeleton\b/.test(readFileSync(new URL(name, pages), 'utf8')))
	.map((name) => name.slice(0, -'.html'.length));
const known = JSON.parse(readFileSync(file, 'utf8'));
/** @type {Record<string, number[]>} */
const heights = Object.fromEntries(slugs.map((slug) => [slug, []]));

const server = spawn(
	process.execPath,
	['scripts/serve.mjs', '--mode', 'swa', '--port', String(port)],
	{ cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'] }
);
await new Promise((ready, failed) => {
	server.stdout.once('data', ready);
	server.once('exit', () => failed(new Error(`Port ${port} is in use, or there's no build yet`)));
});
const browser = await chromium.launch();
try {
	for (const [i, screen] of screens.entries()) {
		// Dates, currencies and paper like most visitors', wherever this runs.
		const context = await browser.newContext({
			...screen,
			locale: 'en-IN',
			timezoneId: 'Asia/Kolkata',
			serviceWorkers: 'block'
		});
		const left = [...slugs];
		await Promise.all(
			Array.from({ length: 4 }, async () => {
				const page = await context.newPage();
				for (let slug; (slug = left.pop());) {
					await page.goto(`http://localhost:${port}/tools/${slug}`);
					const height = await page.evaluate(measure);
					const old = known[slug]?.[i];
					heights[slug][i] = Math.abs(height - old) <= close ? old : height;
				}
			})
		);
		await context.close();
	}
} finally {
	await browser.close();
	server.kill();
}

const changed = slugs.filter((slug) => String(heights[slug]) !== String(known[slug]));
const lines = slugs.sort().map((slug) => `\t"${slug}": [${heights[slug].join(', ')}]`);
writeFileSync(file, `{\n${lines.join(',\n')}\n}\n`);
console.log(`heights.json: ${slugs.length} studios, ${changed.length} new or changed`);
if (changed.length < 20)
	for (const slug of changed) console.log(`  ${slug}: ${known[slug] ?? 'new'} → ${heights[slug]}`);
