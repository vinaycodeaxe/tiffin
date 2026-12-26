import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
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
import { imagePixels, pixelPng } from './formats';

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
		await expect(results.getByText('Copy public tool link')).toHaveCount(0);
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
		await expect(page.getByText('Your signature is ready — add the PDF to sign')).toBeVisible();
	});

	test('makes a 140×60 px, 10–20 KB signature for bank exam forms', async ({ page }) => {
		await page.goto('tools/signature-extractor');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('sig.png', await signaturePhoto(page))]);
		await page.getByLabel('Save as').selectOption('form');
		await page.getByRole('button', { name: 'Signature extractor', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('sig-signature.jpg');
		expect(jpegSize(out.data)).toEqual({ width: 140, height: 60 });
		expect(out.data.length).toBeGreaterThanOrEqual(10 * 1024);
		expect(out.data.length).toBeLessThanOrEqual(20 * 1000);
		const img = await inspectImage(page, out.data, 'image/jpeg', [[1, 1]]);
		expect(Math.min(...img.pixels[0]!.slice(0, 3))).toBeGreaterThan(240);
	});

	test('puts three signatures in one form image, but never one of them three times', async ({
		page
	}) => {
		await page.goto('tools/signature-extractor');
		/** Three signings of one name: the same strokes, never quite in the same place. */
		const sign = (shifts: number[]) =>
			page.evaluate((shifts) => {
				const c = document.createElement('canvas');
				[c.width, c.height] = [900, 420 * shifts.length];
				const g = c.getContext('2d')!;
				g.fillStyle = '#efece4';
				g.fillRect(0, 0, c.width, c.height);
				g.strokeStyle = '#22242c';
				g.lineWidth = 8;
				shifts.forEach((s, row) => {
					const y = 420 * row + 230;
					g.beginPath();
					g.moveTo(120, y);
					g.bezierCurveTo(160, y - 190 - s, 230 + s, y - 180, 250 + s, y);
					g.bezierCurveTo(270 + 2 * s, y + 90 - s, 320, y - 130 + s, 380 + s, y - 20);
					g.bezierCurveTo(430, y + 80, 470 + s, y - 90 - s, 540 + s, y - 10 + s);
					g.bezierCurveTo(600, y + 60 - s, 650 + 2 * s, y - 40, 760 + s, y + 20);
					g.stroke();
				});
				return c.toDataURL('image/png').split(',')[1]!;
			}, shifts);
		const photo = async (name: string, ...shifts: number[]) =>
			pngFile(name, Buffer.from(await sign(shifts), 'base64'));
		const [one, two, three] = [
			await photo('1.png', 0),
			await photo('2.png', 30),
			await photo('3.png', -26)
		];
		const input = page.locator('input[type=file]').first();
		const start = page.getByRole('button', { name: 'Signature extractor', exact: true });
		const refused = page.getByRole('alert').filter({ hasText: "That didn't work" });
		const clear = page.getByRole('button', { name: 'Clear', exact: true });

		await page.getByLabel('Save as').selectOption('three-form');
		await input.setInputFiles([one]);
		await start.click();
		await expect(refused).toContainText('couldn’t see three separate signatures');
		await clear.click();
		await input.setInputFiles([one, two, { ...one, name: 'again.png' }]);
		await start.click();
		await expect(refused).toContainText('Signatures 1 and 3 are copies of the same one');
		await clear.click();

		const check = async () => {
			await start.click();
			await expect(page.getByText('Meets size limit')).toBeVisible();
			const out = await save(page);
			expect(out.name).toBe('signature.jpg');
			expect(jpegSize(out.data)).toEqual({ width: 400, height: 500 });
			expect(out.data.length).toBeGreaterThanOrEqual(20 * 1024);
			expect(out.data.length).toBeLessThanOrEqual(100 * 1000);
			// Ink in each third, and clear paper between them.
			const rows = await page.evaluate(async (b64) => {
				const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
				const image = await createImageBitmap(new Blob([bytes]));
				const g = new OffscreenCanvas(400, 500).getContext('2d')!;
				g.drawImage(image, 0, 0);
				const { data } = g.getImageData(0, 0, 400, 500);
				return Array.from({ length: 500 }, (_, y) =>
					data.subarray(y * 1600, (y + 1) * 1600).some((v, i) => i % 4 === 0 && v < 100)
				);
			}, out.data.toString('base64'));
			const starts = rows.filter((ink, y) => ink && !rows[y - 1]).length;
			expect(starts).toBe(3);
		};
		await input.setInputFiles([one, two, three]);
		await expect(page.getByText('Drag to set the order')).toBeVisible();
		await check();
		await expect(page.getByRole('img', { name: 'Result' })).toBeVisible();
		await clear.click();
		await input.setInputFiles([await photo('sheet.png', 0, 30, -26)]);
		await check();
	});
});

test('compress image: stays between a minimum and a maximum, and explains a picture too small for it', async ({
	page
}) => {
	let seed = 5;
	const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 60;
	const photo = (side: number) =>
		pixelPng(side, side, (x, y) => [
			100 + 60 * Math.sin(x / 9) + noise(),
			90 + y / 4 + noise(),
			120 + noise(),
			255
		]);
	const start = page.getByRole('button', { name: 'Compress image', exact: true });
	await page.goto('tools/compress-image');
	await page.getByRole('radio', { name: 'Fit a target size' }).click();
	await page.getByLabel('Target size').fill('50');
	await page.getByLabel('Minimum size').fill('20');
	await page.getByLabel('Format').selectOption('jpeg');
	const input = page.locator('input[type=file]').first();
	await input.setInputFiles([pngFile('photo.png', photo(400))]);
	await start.click();
	await expect(page.getByText('Meets size limit')).toBeVisible();
	const { data } = await save(page);
	expect(data.length).toBeGreaterThanOrEqual(20 * 1024);
	expect(data.length).toBeLessThanOrEqual(50 * 1000);
	expect(jpegSize(data)).toEqual({ width: 400, height: 400 });

	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await input.setInputFiles([pngFile('tiny.png', photo(60))]);
	await start.click();
	await expect(page.getByRole('heading', { name: 'Size target missed' })).toBeVisible();
	await expect(page.getByText('too small for a 20 KB minimum')).toBeVisible();
	// The best it can do, with nothing added: the last bytes are still the end of the picture.
	const small = (await save(page)).data;
	expect(small.length).toBeLessThan(20 * 1024);
	expect([...small.subarray(-2)]).toEqual([0xff, 0xd9]);
	expect(small.includes(Buffer.from([0xff, 0xfe]))).toBe(false);
});

test.describe('compress image: a small limit', () => {
	/** A photo of 4.3 megapixels: a plain sky, or with detail of every size on it, like most photos. */
	const photo = async (page: Page, detailed: boolean) => ({
		name: 'photo.jpg',
		mimeType: 'image/jpeg',
		buffer: Buffer.from(
			await page.evaluate((detailed) => {
				const canvas = document.createElement('canvas');
				[canvas.width, canvas.height] = [2400, 1800];
				const g = canvas.getContext('2d')!;
				const sky = g.createLinearGradient(0, 0, 0, 1800);
				sky.addColorStop(0, '#5b83b5');
				sky.addColorStop(1, '#c9b79c');
				g.fillStyle = sky;
				g.fillRect(0, 0, 2400, 1800);
				let seed = 7;
				g.globalAlpha = 0.3;
				for (let size = 64; detailed && size >= 1; size /= 2) {
					const grain = new ImageData(Math.ceil(2400 / size), Math.ceil(1800 / size));
					for (let i = 0; i < grain.data.length; i += 4) {
						seed = (seed * 16807) % 2147483647;
						grain.data.fill(seed % 256, i, i + 3);
						grain.data[i + 3] = 255;
					}
					const layer = new OffscreenCanvas(grain.width, grain.height);
					layer.getContext('2d')!.putImageData(grain, 0, 0);
					g.drawImage(layer, 0, 0, 2400, 1800);
				}
				return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
			}, detailed),
			'base64'
		)
	});
	const results = (page: Page) => page.getByRole('region', { name: 'Results' });
	const files = (page: Page) => page.getByRole('main').locator('input[type=file]').first();
	const button = (page: Page) => page.getByRole('button', { name: 'Compress image', exact: true });
	const start = (page: Page) => button(page).click();

	test('makes a detailed photo smaller until it fits, uses the limit and says so', async ({
		page,
		isMobile
	}) => {
		await page.goto('tools/compress-image');
		await files(page).setInputFiles(await photo(page, true));
		await page.getByRole('radio', { name: 'Fit a target size' }).click();
		let widest = Infinity;
		for (const limit of [50, 20]) {
			await page.getByLabel('Target size KB').fill(String(limit));
			await start(page);
			await expect(results(page)).toContainText(`Max ${limit} KB — Meets size limit`);
			const { data } = await save(page);
			expect(data.length).toBeLessThanOrEqual(limit * 1000);
			expect(data.length).toBeGreaterThan(limit * 900);
			const { width, height } = jpegSize(data);
			await expect(results(page)).toContainText(
				`Made smaller to fit: 2400 × 1800 → ${width} × ${height} pixels`
			);
			expect(width / height).toBeCloseTo(4 / 3, 1);
			expect(width).toBeLessThan(widest);
			// The notice after the first file is beside the button for the next one, not over it.
			if (widest === Infinity && !isMobile) {
				const notice = (await page.getByText('First file done').boundingBox())!;
				expect(notice.x + notice.width).toBeLessThan((await button(page).boundingBox())!.x);
			}
			widest = width;
		}
		await expect(results(page)).toContainText('-99%');
	});

	test('leaves a plain photo its pixels', async ({ page }) => {
		await page.goto('tools/compress-image');
		await files(page).setInputFiles(await photo(page, false));
		await page.getByRole('radio', { name: 'Fit a target size' }).click();
		await page.getByLabel('Target size KB').fill('50');
		await start(page);
		await expect(results(page)).toContainText('Max 50 KB — Meets size limit');
		await expect(results(page)).not.toContainText('Made smaller');
		const { data } = await save(page);
		expect(data.length).toBeLessThanOrEqual(50_000);
		expect(jpegSize(data)).toEqual({ width: 2400, height: 1800 });
	});

	test('keeps exact pixels when asked, in small files and in earlier recipes', async ({ page }) => {
		await page.goto('tools/compress-image');
		const detailed = await photo(page, true);
		await files(page).setInputFiles(detailed);
		await page.getByRole('radio', { name: 'Fit a target size' }).click();
		await page.getByLabel('Target size KB').fill('20');
		await page.getByText('Keep the width and height', { exact: true }).click();
		await start(page);
		await expect(results(page).getByRole('heading', { level: 2 })).toHaveText(
			/Size target missed$/
		);
		await expect(results(page)).toContainText('Too large at this width and height.');
		const poor = (await save(page)).data;
		expect(jpegSize(poor)).toEqual({ width: 2400, height: 1800 });

		// A file that is small enough already isn't made smaller, however poor its quality.
		await page.goto('tools/compress-image');
		await files(page).setInputFiles({ ...detailed, buffer: poor });
		await page.getByRole('radio', { name: 'Fit a target size' }).click();
		await page.getByLabel('Target size KB').fill(String(Math.ceil(poor.length / 1000) + 1));
		await start(page);
		expect((await save(page)).data.equals(poor)).toBe(true);

		const steps = [
			['image.resize', 2, { preset: 'custom', fit: 'cover', width: 600, height: 800 }],
			['image.compress', 2, { mode: 'target', targetKB: 20, format: 'jpeg' }]
		];
		const saved = deflateRawSync(JSON.stringify({ n: 'Form photo', s: steps }));
		await page.goto(`recipes/run#r1.${saved.toString('base64url')}`);
		await files(page).setInputFiles(detailed);
		await page.getByRole('button', { name: 'Run recipe', exact: true }).click();
		expect(jpegSize((await save(page)).data)).toEqual({ width: 600, height: 800 });
	});
});

test('resize: changes only the DPI of a PNG or JPG, or sets it on a resized photo', async ({
	page
}) => {
	const png = makePng(120, 80);
	const jpeg = Buffer.from(
		await page.evaluate(() => {
			const c = document.createElement('canvas');
			[c.width, c.height] = [90, 60];
			c.getContext('2d')!.fillRect(20, 10, 30, 30);
			return c.toDataURL('image/jpeg', 0.9).split(',')[1]!;
		}),
		'base64'
	);
	/** The PNG without its resolution, and the resolution per inch. */
	const read = (data: Buffer) => {
		const at = data.indexOf('pHYs') - 4;
		expect(data[at + 16]).toBe(1);
		const perInch = [8, 12].map((o) => Math.round(data.readUInt32BE(at + o) * 0.0254));
		return { perInch, rest: Buffer.concat([data.subarray(0, at), data.subarray(at + 21)]) };
	};
	const start = page.getByRole('button', { name: 'Resize & crop', exact: true });
	const input = page.locator('input[type=file]').first();
	await page.goto('tools/resize-crop');
	await page.getByLabel('Preset').selectOption('dpi');
	await input.setInputFiles([pngFile('scan.png', png)]);
	await start.click();
	await expect(page.getByText('300 DPI, so 120×80 px print at 1.0×0.7 cm')).toBeVisible();
	const first = await save(page);
	expect(first.name).toBe('scan-300dpi.png');
	expect(read(first.data)).toEqual({ perInch: [300, 300], rest: png });

	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await page.getByLabel('DPI', { exact: true }).fill('200');
	await input.setInputFiles([{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: jpeg }]);
	await start.click();
	const second = (await save(page)).data;
	expect(second.subarray(6, 10).toString('latin1')).toBe('JFIF');
	expect([second[13], second.readUInt16BE(14), second.readUInt16BE(16)]).toEqual([1, 200, 200]);
	expect(jpegSize(second)).toEqual({ width: 90, height: 60 });
	// Everything after the header is the picture as it was.
	expect(second.subarray(-200)).toEqual(jpeg.subarray(-200));

	await page.getByLabel('Preset').selectOption('percent');
	await page.getByLabel('Scale').fill('50');
	await page.getByText('More options').click();
	await page.getByLabel('DPI for JPG or PNG').fill('150');
	await start.click();
	const third = await save(page);
	expect(third.name).toBe('photo-45x30.jpg');
	expect(third.data.readUInt16BE(14)).toBe(150);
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
