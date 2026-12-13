// Renders the SVG app icons to the PNG sizes browsers and iOS expect.
// Usage: node scripts/make-icons.mjs  (needs `playwright install chromium` once)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const dir = fileURLToPath(new URL('../static/icons/', import.meta.url));
const jobs = [
	{ svg: 'icon.svg', out: 'icon-192.png', size: 192, transparent: true },
	{ svg: 'icon.svg', out: 'icon-512.png', size: 512, transparent: true },
	{ svg: 'maskable.svg', out: 'maskable-512.png', size: 512, transparent: false },
	// iOS masks the corners itself and ignores transparency, so use the full-bleed art.
	{ svg: 'maskable.svg', out: 'apple-touch-icon.png', size: 180, transparent: false }
];

const browser = await chromium.launch();
try {
	for (const j of jobs) {
		const page = await browser.newPage({
			viewport: { width: j.size, height: j.size },
			deviceScaleFactor: 1
		});
		const svg = readFileSync(dir + j.svg, 'utf8').replace(
			'<svg ',
			`<svg width="${j.size}" height="${j.size}" `
		);
		await page.setContent(
			`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`
		);
		writeFileSync(
			dir + j.out,
			await page.screenshot({
				omitBackground: j.transparent,
				clip: { x: 0, y: 0, width: j.size, height: j.size }
			})
		);
		await page.close();
		console.log(`icons/${j.out} (${j.size}px)`);
	}
} finally {
	await browser.close();
}
