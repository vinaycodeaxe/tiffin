// Renders the SVG app icons and the fallback for browsers that request /favicon.ico directly.
// Usage: node scripts/make-icons.mjs  (needs `playwright install chromium` once)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { encodeIco } from '../../../packages/tools/src/lib/favicon.ts';

const dir = fileURLToPath(new URL('../static/icons/', import.meta.url));
const jobs = [
	{ svg: 'icon.svg', out: 'icon-192.png', size: 192, transparent: true },
	{ svg: 'icon.svg', out: 'icon-512.png', size: 512, transparent: true },
	{ svg: 'maskable.svg', out: 'maskable-512.png', size: 512, transparent: false },
	// iOS masks the corners itself and ignores transparency, so use the full-bleed art.
	{ svg: 'maskable.svg', out: 'apple-touch-icon.png', size: 180, transparent: false }
];

const browser = await chromium.launch();
async function render(file, size, transparent) {
	const page = await browser.newPage({
		viewport: { width: size, height: size },
		deviceScaleFactor: 1
	});
	const svg = readFileSync(dir + file, 'utf8').replace(
		'<svg ',
		`<svg width="${size}" height="${size}" `
	);
	await page.setContent(
		`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`
	);
	const png = await page.screenshot({
		omitBackground: transparent,
		clip: { x: 0, y: 0, width: size, height: size }
	});
	await page.close();
	return png;
}

try {
	for (const j of jobs) {
		writeFileSync(dir + j.out, await render(j.svg, j.size, j.transparent));
		console.log(`icons/${j.out} (${j.size}px)`);
	}
	const icons = [];
	for (const size of [16, 32])
		icons.push({ width: size, height: size, png: await render('../favicon.svg', size, true) });
	writeFileSync(dir + '../favicon.ico', encodeIco(icons));
	console.log('favicon.ico (16px, 32px)');
} finally {
	await browser.close();
}
