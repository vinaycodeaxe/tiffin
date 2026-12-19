import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	downloaded,
	expect,
	facePhoto,
	inspectImage,
	jpegSize,
	makePng,
	pngFile,
	signaturePhoto,
	test
} from './fixtures';
import { imagePixels } from './formats';

async function save(page: Page, name?: string): Promise<{ name: string; data: Buffer }> {
	const button = name
		? page.getByRole('button', { name: `Download ${name}`, exact: true })
		: page.getByRole('button', { name: 'Download', exact: true });
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	return { name: download.suggestedFilename(), data: await downloaded(download) };
}

test.describe('signature extractor', () => {
	test('cuts out a tight transparent PNG and hands it to Fill & sign', async ({ page }) => {
		await page.goto('tools/signature-extractor');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('sig.png', await signaturePhoto(page))]);
		await page.getByRole('button', { name: 'Signature extractor', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('sig-signature.png');
		const results = page.getByRole('region', { name: 'Results' });
		await expect(results.getByRole('button', { name: 'Copy public tool link' })).toHaveCount(0);
		await expect(results.getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(0);
		const img = await inspectImage(page, out.data, 'image/png', [[1, 1]]);
		// The strokes span about 670 × 230 px of the 900 × 500 photo; the dust speck is gone.
		expect(img.width).toBeGreaterThan(640);
		expect(img.width).toBeLessThan(760);
		expect(img.height).toBeGreaterThan(150);
		expect(img.height).toBeLessThan(330);
		expect(img.pixels[0]![3]).toBe(0);
		expect(img.opaque).toBeGreaterThan(2000);
		expect(img.inkRgb[2]!).toBeGreaterThan(img.inkRgb[0]! + 60);

		await page.getByRole('button', { name: 'Fill & sign PDF' }).click();
		await expect(page.getByText('Your signature is ready — drop the PDF to sign')).toBeVisible();
	});

	test('makes a 140×60 px, 10–20 KB signature for bank exam forms', async ({ page }) => {
		await page.goto('tools/signature-extractor');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('sig.png', await signaturePhoto(page))]);
		await page.getByRole('radio', { name: /Bank exam form/ }).click();
		await page.getByRole('button', { name: 'Signature extractor', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('sig-signature.jpg');
		expect(jpegSize(out.data)).toEqual({ width: 140, height: 60 });
		expect(out.data.length).toBeGreaterThanOrEqual(10 * 1024);
		expect(out.data.length).toBeLessThanOrEqual(20 * 1000);
		const img = await inspectImage(page, out.data, 'image/jpeg', [[1, 1]]);
		expect(Math.min(...img.pixels[0]!.slice(0, 3))).toBeGreaterThan(240);
	});
});

test.describe('watermark', () => {
	test('tiles text across a photo, with a live preview @smoke', async ({ page }) => {
		await page.goto('tools/watermark-images');
		const input = makePng(480, 360);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('photo.png', input)]);
		await page.getByLabel('Text', { exact: true }).fill('FOR KYC ONLY');
		await page.getByLabel('Position').selectOption('tile');
		await expect(
			page.getByRole('img', { name: 'Preview of photo.png with the watermark' })
		).toBeVisible();
		await page.getByRole('button', { name: 'Watermark images', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('photo-watermarked.png');
		const before = await inspectImage(page, input, 'image/png');
		const after = await inspectImage(page, out.data, 'image/png');
		expect([after.width, after.height]).toEqual([480, 360]);
		expect(after.inkRgb).not.toEqual(before.inkRgb);
	});

	test('stamps a logo in the corner', async ({ page }) => {
		await page.goto('tools/watermark-images');
		const input = makePng(480, 360);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('photo.png', input)]);
		await page.getByRole('radio', { name: 'Logo or image' }).click();
		await page
			.locator('input[type=file][accept^="image/png"]')
			.setInputFiles([pngFile('logo.png', makePng(64, 64))]);
		await expect(page.getByRole('img', { name: 'Chosen logo' })).toBeVisible();
		await page.getByRole('button', { name: 'Watermark images', exact: true }).click();
		const out = await save(page);
		const after = await inspectImage(page, out.data, 'image/png');
		const before = await inspectImage(page, input, 'image/png');
		expect([after.width, after.height]).toEqual([480, 360]);
		expect(after.inkRgb).not.toEqual(before.inkRgb);
	});
});

test('photo collage arranges photos in a grid', async ({ page }) => {
	await page.goto('tools/photo-collage');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([pngFile('a.png', makePng(400, 300)), pngFile('b.png', makePng(300, 400))]);
	await page.getByRole('button', { name: 'Photo collage', exact: true }).click();
	const out = await save(page);
	expect(out.name).toBe('collage.jpg');
	// Two 982 px cells at the median 4:3 shape, 12 px apart and from the edges.
	expect(jpegSize(out.data)).toEqual({ width: 2000, height: 761 });
});

test('passport photo: framed on white at the exact size, with a print sheet', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
	test.setTimeout(240_000);
	await page.goto('tools/passport-photo-maker');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([pngFile('me.png', await facePhoto(page))]);
	await page.getByRole('radio', { name: '4×6 in photo print (JPG)' }).click();
	await page.getByRole('button', { name: 'Passport photo maker', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Download me-passport-photo.jpg' })).toBeVisible({
		timeout: 200_000
	});
	const photo = await save(page, 'me-passport-photo.jpg');
	expect(jpegSize(photo.data)).toEqual({ width: 630, height: 810 });
	expect(photo.data.length).toBeLessThanOrEqual(250_000);
	// 630 px across 35 mm prints at 457 dpi.
	expect([...photo.data.subarray(13, 18)]).toEqual([1, 1, 201, 1, 201]);
	const centre: [number, number][] = Array.from({ length: 8 }, (_, i) => [315, 300 + i * 40]);
	const img = await inspectImage(page, photo.data, 'image/jpeg', [[10, 10], [620, 10], ...centre]);
	// A white background in the top corners, and the face (skin, not wall) down the middle.
	for (const corner of img.pixels.slice(0, 2))
		expect(Math.min(...corner.slice(0, 3))).toBeGreaterThan(235);
	const skin = img.pixels.slice(2).filter(([r, , b]) => r! > 150 && r! - b! > 30);
	expect(skin.length).toBeGreaterThanOrEqual(4);
	const sheet = await save(page, 'me-print-4x6.jpg');
	expect(jpegSize(sheet.data)).toEqual({ width: 1800, height: 1200 });
});

test('HEIC photos open in a tool that previews them on the page, and convert in a worker', async ({
	page
}) => {
	// 64 × 48 px in four colour blocks (tests/assets/quadrants.heic, made with macOS sips from a PNG). Browsers
	// other than Safari can't decode HEIC: libheif does, the same file for the page and the worker.
	const heic = {
		name: 'quadrants.heic',
		mimeType: 'image/heic',
		buffer: readFileSync(new URL('./assets/quadrants.heic', import.meta.url))
	};
	await page.goto('tools/crop-image');
	await page.locator('input[type=file]').first().setInputFiles([heic]);
	await expect(page.getByRole('region', { name: 'Crop area' }).getByRole('heading')).toHaveText(
		'Crop · 64 × 48 px'
	);

	await page.goto('tools/convert-image');
	await page.locator('input[type=file]').first().setInputFiles([heic]);
	await page.getByRole('radio', { name: 'PNG' }).click();
	await page.getByRole('button', { name: 'Convert image', exact: true }).click();
	const { name, data } = await save(page);
	expect(name).toBe('quadrants.png');
	const blocks: [number, number][] = [
		[8, 8],
		[56, 8],
		[8, 40],
		[56, 40]
	];
	const { width, height, pixels } = await imagePixels(page, data, blocks);
	expect([width, height]).toEqual([64, 48]);
	const want = [
		[220, 40, 90],
		[30, 40, 90],
		[220, 200, 90],
		[30, 200, 90]
	];
	pixels.forEach((p, i) =>
		expect(
			want[i]!.every((v, c) => Math.abs(p[c]! - v) <= 24),
			`block ${i}: ${p.join(',')}`
		).toBe(true)
	);
});
