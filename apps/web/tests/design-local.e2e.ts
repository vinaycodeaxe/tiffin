import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { fontFile } from '../../../packages/tools/test/assets';
import { activeDownloads, expect, test } from './fixtures';
import { pngSize } from './formats';
import {
	accessibleStudio,
	choose,
	keepShelf,
	matchesPreview,
	narrow,
	red,
	saveImage
} from './publishing';

const font = (family: string, id: string) => ({
	name: `PrivatePetal-${id}.ttf`,
	mimeType: 'application/octet-stream',
	buffer: readFileSync(fontFile(`/vendor/fonts/${family}-Regular.ttf`))
});
const arimo = font('Arimo', 'A');
const mono = font('Cousine', 'B');
const devanagari = font('NotoSansDevanagari', 'C');
const ns = 'xmlns="http://www.w3.org/2000/svg"';
const svg = `<svg ${ns} width="90px" height="60" viewBox="0 0 90 60">
	<!-- Drawn on this device -->
	<g>
		<rect width="90.0" height="60" fill="#ffffff"></rect>
		<path d="M 10.000,10 L 70 10 L 70 50 L 10 50 Z" fill="#336699" />
		<circle cx="10" cy="10" r="4" transform="translate(10,10)" fill="#ff0000" />
	</g>
</svg>`;
const artwork = { name: 'PrivatePetal.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) };
const pick = (page: Page) => page.getByRole('main').locator('input[type=file]').first();
const faces = (page: Page) =>
	page.evaluate(
		() => [...document.fonts].filter((f) => f.family.startsWith('TiffinSpecimen')).length
	);
const unrelated = (page: Page) =>
	page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]));

test.beforeEach(narrow);

test(
	'two local font faces produce distinct lettering, support other scripts and release on clear or leave',
	{ tag: '@base' },
	async ({ page }) => {
		await keepShelf(page);
		const leaks: string[] = [];
		page.on('request', (r) => {
			if (r.method() !== 'GET' || /PrivatePetal|\.ttf|\.otf|\/vendor\/fonts/.test(r.url()))
				leaks.push(r.url());
		});
		await page.goto('./');
		await pick(page).setInputFiles([arimo, mono]);
		await choose(page.getByRole('main'), 'Local font specimen');
		await expect(page.getByText('Font A and Font B loaded')).toBeVisible();
		expect(await faces(page)).toBe(2);
		const live = await activeDownloads(page);
		const text = page.getByLabel('Sample text');
		await text.fill('iiiiiiiiii');
		const output = await saveImage(page);
		await matchesPreview(page, output);
		// Ink in the downloaded PNG: proportional i's occupy far less width than monospaced ones.
		const widths = await page.evaluate(async (encoded) => {
			const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
			const bmp = await createImageBitmap(new Blob([bytes]));
			const { width, height } = bmp;
			const g = new OffscreenCanvas(width, height).getContext('2d')!;
			g.drawImage(bmp, 0, 0);
			const data = g.getImageData(0, 0, width, height).data;
			const ends = [0, 0];
			for (let y = 0; y < height; y++)
				for (let x = 0; x < width; x++)
					if (data[(y * width + x) * 4]! < 45) {
						const index = y < height / 2 ? 0 : 1;
						ends[index] = Math.max(ends[index]!, x);
					}
			return ends;
		}, output.toString('base64'));
		expect(widths[0]).toBeGreaterThan(95);
		expect(widths[1]! - widths[0]!).toBeGreaterThan(90);
		await accessibleStudio(page);
		await page.getByRole('button', { name: 'Arabic' }).click();
		await expect(page.getByLabel('Right to left')).toBeChecked();
		await expect(text).toHaveValue(/العالم/);
		await page.getByRole('button', { name: 'Clear fonts and sample' }).click();
		expect(await faces(page)).toBe(0);
		expect(await live()).toBe(0);
		await expect(text).toHaveCount(0);
		await pick(page).setInputFiles({ ...mono, buffer: Buffer.from('not a font') });
		await expect(page.getByRole('alert')).toContainText('valid TTF');
		await pick(page).setInputFiles(devanagari);
		await page.getByRole('button', { name: 'Devanagari' }).click();
		await expect(text).toHaveValue(/नमस्ते/);
		await matchesPreview(page, await saveImage(page));
		await text.fill('PrivatePetal');
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /^Responsive type/ })
			.click();
		await expect(page.getByLabel('Grid columns')).toBeVisible();
		expect(await faces(page)).toBe(0);
		expect(await live()).toBe(0);
		expect(await unrelated(page)).not.toMatch(/PrivatePetal|test:shelf-write|dev\.font-specimen/);
		expect(leaks).toEqual([]);
	}
);

test('SVG output is smaller, keeps the dimensions and independently renders like both previews', async ({
	page
}) => {
	await keepShelf(page);
	await page.goto('tools/svg-optimiser');
	const live = await activeDownloads(page);
	await pick(page).setInputFiles(artwork);
	const compare = page.getByRole('region', { name: 'Rendering comparison' });
	await expect(compare).toContainText('90 × 60 px');
	await expect(compare).toContainText('Preview pixels match');
	await accessibleStudio(page);
	const data = await saveImage(page, 'Download optimised SVG');
	expect(data.length).toBeLessThan(artwork.buffer.length);
	expect(data.toString()).not.toContain('<!--');
	expect(data.toString()).toContain('M10 10L70 10L70 50L10 50Z');
	expect(data.toString()).toContain('fill="#369"');
	const samples = await compare
		.locator('img')
		.evaluateAll(async (images: HTMLImageElement[], text) => {
			const vector = new Image();
			vector.src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
			try {
				return await Promise.all(
					[...images, vector].map(async (image) => {
						await image.decode();
						const g = new OffscreenCanvas(90, 60).getContext('2d')!;
						g.drawImage(image, 0, 0);
						return [
							image.naturalWidth,
							image.naturalHeight,
							...[2, 20, 40].map((x) => [...g.getImageData(x, 20, 1, 1).data])
						];
					})
				);
			} finally {
				URL.revokeObjectURL(vector.src);
			}
		}, data.toString());
	expect(samples).toEqual(
		Array(3).fill([90, 60, [255, 255, 255, 255], [255, 0, 0, 255], [51, 102, 153, 255]])
	);
	await page.getByLabel('SVG source').fill(data.toString());
	await page.getByRole('button', { name: 'Optimise and compare' }).click();
	await expect(compare).toContainText('No safe savings');
	await expect(page.getByRole('button', { name: 'Download optimised SVG' })).toHaveCount(0);
	expect(await live()).toBe(0);
	await page.getByRole('button', { name: 'Clear SVG' }).click();
	await expect(page.getByLabel('SVG source')).toHaveValue('');
	await expect(compare).toHaveCount(0);
	expect(await unrelated(page)).not.toMatch(/PrivatePetal|test:shelf-write|image\.svg-optimiser/);
});

test('unsupported SVG never reaches a render or creates a stale download', async ({ page }) => {
	await page.goto('tools/svg-optimiser');
	const count = await page.evaluateHandle(() => {
		let rendered = 0;
		const create = URL.createObjectURL.bind(URL);
		URL.createObjectURL = (blob) => {
			if (blob instanceof Blob && blob.type === 'image/svg+xml') rendered++;
			return create(blob);
		};
		return () => rendered;
	});
	for (const shape of [
		'<script/>',
		'<image href="https://example.test/image.png"/>',
		'<style/>',
		'<rect onclick=""/>',
		'<use href="#square"/>',
		'<animate/>',
		'<circle fill="url(#paint)"/>',
		'<path d="M1"/>'
	]) {
		await page.getByLabel('SVG source').fill(`<svg ${ns} viewBox="0 0 10 10">${shape}</svg>`);
		await page.getByRole('button', { name: 'Optimise and compare' }).click();
		await expect(page.getByRole('alert')).toContainText('Unsupported SVG');
	}
	await pick(page).setInputFiles({ ...artwork, buffer: Buffer.from('<!DOCTYPE svg>' + svg) });
	await expect(page.getByRole('alert')).toContainText('declarations');
	expect(await count.evaluate((fn) => fn())).toBe(0);
	await expect(page.locator('.publishing img')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Download optimised SVG' })).toHaveCount(0);
});

test(
	'design tools reopen and export offline without writing to the shelf or recent tools',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		await keepShelf(page);
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		async function exercise() {
			for (const [slug, label] of [
				['image-tile-splitter', 'Download tile ZIP'],
				['sprite-atlas-builder', 'Download atlas ZIP'],
				['contact-sheet', 'Download contact sheet PDF'],
				['image-to-text-art', 'Download TXT'],
				['colour-key-cutout', 'Download PNG']
			] as const) {
				await page.goto(`tools/${slug}`);
				await pick(page).setInputFiles(red);
				expect((await saveImage(page, label)).length).toBeGreaterThan(0);
			}
			await page.goto('tools/print-size-and-resolution-calculator');
			await expect(page.getByRole('region', { name: 'Print calculation' })).toContainText(
				'304.8 × 203.2 mm'
			);
			for (const slug of [
				'palette-builder',
				'css-component-designer',
				'responsive-type-and-spacing-scale',
				'pattern-and-texture-designer'
			]) {
				await page.goto(`tools/${slug}`);
				expect((await saveImage(page, 'Download CSS')).toString()).toContain(';');
			}
			await page.goto('tools/placeholder-image-maker');
			expect(pngSize(await saveImage(page))).toEqual({ width: 1200, height: 630 });
			await page.goto('tools/local-font-specimen');
			await pick(page).setInputFiles([arimo, mono]);
			expect(pngSize(await saveImage(page)).width).toBe(960);
			await page.goto('tools/svg-optimiser');
			await pick(page).setInputFiles(artwork);
			expect((await saveImage(page, 'Download optimised SVG')).length).toBeLessThan(
				artwork.buffer.length
			);
			expect(await unrelated(page)).not.toMatch(/PrivatePetal|test:shelf-write/);
			expect(await page.evaluate(() => localStorage.getItem('tiffin:stats') ?? '')).not.toMatch(
				/image\.|dev\./
			);
		}
		await exercise();
		// Only Chromium exposes a separate HTTP cache purge to Playwright.
		if (browserName === 'chromium') {
			const session = await context.newCDPSession(page);
			await session.send('Network.clearBrowserCache');
			await session.detach();
		}
		await context.setOffline(true);
		try {
			await exercise();
		} finally {
			await context.setOffline(false);
		}
	}
);
