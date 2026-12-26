import type { Page } from '@playwright/test';
import { bigPhoto } from './big-photo';
import { expect, inReach, jpegSize, test } from './fixtures';
import { imagePixels, pngSize, readZip } from './formats';
import { accessibleStudio, narrow, saveImage } from './publishing';

/** An upright photo, stored sideways like a phone does: white and black side by side, grey below. */
const photo = (width: number, height: number) => ({
	name: 'IMG_2041.jpg',
	mimeType: 'image/jpeg',
	buffer: bigPhoto(
		width,
		height,
		(x, y) => (y >= height / 2 ? 128 : x < width / 2 ? 240 : 16),
		true
	)
});
const twelve = photo(3024, 4032);
const fortyEight = photo(6048, 8064);
const halved = 'Made smaller to fit: 6048 × 8064 → 3024 × 4032 pixels';

/**
 * Works like Chrome on a phone with this many gigabytes of memory, in both browsers. It opens a photo with at most a
 * 25th of the memory, or 3 megapixels with 1 GB, and reports the smaller size as the photo's own.
 */
const phone = (page: Page, memory = 4) =>
	page.addInitScript((deviceMemory) => {
		Object.defineProperty(navigator, 'userAgent', { value: 'Android' });
		Object.defineProperty(navigator, 'deviceMemory', { value: deviceMemory });
		const most = deviceMemory > 1 ? (deviceMemory * 2 ** 30) / 100 : 3 * 2 ** 20;
		const image = HTMLImageElement.prototype;
		const real = Object.getOwnPropertyDescriptors(image);
		for (const side of ['naturalWidth', 'naturalHeight'] as const)
			Object.defineProperty(image, side, {
				get(this: HTMLImageElement) {
					const read = (name: 'naturalWidth' | 'naturalHeight') => real[name].get!.call(this);
					const eighths = Math.sqrt(most / (read('naturalWidth') * read('naturalHeight'))) * 8;
					return Math.ceil((read(side) * Math.min(8, Math.floor(eighths))) / 8);
				}
			});
	}, memory);
const pick = (page: Page) => page.getByRole('main').locator('input[type=file]').first();

test.beforeEach(narrow);

for (const [tool, count, shown] of [
	['photo-editor', 1, /3024 × 4032 px/],
	['colour-key-cutout', 1, /IMG_2041\.jpg · 3024 × 4032 px/],
	['image-tile-splitter', 1, /6 tiles · all 12192768 pixels included/],
	['image-to-text-art', 1, /Made smaller to fit: 3024\s×\s4032 → 1732\s×\s2309 pixels/],
	['images-to-gif', 2, /480 × 640 px · 1 s/],
	['contact-sheet', 1, /1 photos on 1 A4 page/],
	['sprite-atlas-builder', 1, /Atlas · 3024 × 4032 px/],
	['local-image-viewer', 1, /3024 × 4032 px · Fit/],
	['image-comparison', 2, /0 of 12,192,768 pixels changed/]
] as const)
	test(`${tool} opens a 12-megapixel photo on a phone`, async ({ page }) => {
		await phone(page);
		await page.goto(`tools/${tool}`);
		const formats = page.getByRole('main').getByText(/JPEG, PNG or WebP.*50 MB/s);
		await expect(formats.filter({ visible: true }).first()).toBeVisible();
		await pick(page).setInputFiles(Array<typeof twelve>(count).fill(twelve));
		await expect(page.getByRole('main').getByText(shown).first()).toBeVisible();
		await expect(page.getByRole('alert')).toHaveCount(0);
		if (tool !== 'image-to-text-art') await expect(page.getByText('Made smaller')).toHaveCount(0);
	});

test('the photo editor works on a preview and saves the whole photo @smoke', async ({ page }) => {
	await phone(page);
	await page.goto('tools/photo-editor');
	await pick(page).setInputFiles(twelve);
	await page.getByRole('combobox', { name: 'Effect' }).selectOption('negative');
	await page.getByLabel('Text layer').fill('■');
	await page.getByRole('button', { name: 'Add text' }).click();
	const canvas = page.locator('.publishing canvas');
	expect(await canvas.evaluate((el: HTMLCanvasElement) => el.width * el.height)).toBeLessThan(4e6);
	// A JPEG comes back as a JPEG.
	const saved = await saveImage(page, 'Download JPEG');
	expect(jpegSize(saved)).toEqual({ width: 3024, height: 4032 });
	const { pixels } = await imagePixels(page, saved, [
		[200, 200],
		[2800, 200],
		[200, 3800],
		[1512, 2016]
	]);
	for (const [i, shade] of [15, 239, 127, 255].entries())
		for (const channel of pixels[i]!.slice(0, 3))
			expect(Math.abs(channel - shade)).toBeLessThanOrEqual(4);
	await page.getByRole('combobox', { name: 'Flattened format' }).selectOption('png');
	expect(pngSize(await saveImage(page))).toEqual({ width: 3024, height: 4032 });
});

test('a cutout keeps every pixel of the photo', async ({ page }) => {
	await phone(page);
	await page.goto('tools/colour-key-cutout');
	await pick(page).setInputFiles(twelve);
	await page.getByLabel('X', { exact: true }).fill('3000');
	await page.getByRole('button', { name: 'Sample', exact: true }).click();
	await expect(page.getByLabel('Background HEX')).toHaveValue('#101010');
	const { width, height, pixels } = await imagePixels(page, await saveImage(page), [
		[3000, 100],
		[100, 100],
		[1512, 4000]
	]);
	expect([width, height]).toEqual([3024, 4032]);
	expect(pixels.map(([, , , alpha]) => alpha)).toEqual([0, 255, 255]);
});

test('a photo too large for the device says so before it is edited, and keeps half its size', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await phone(page);
	await page.goto('tools/photo-editor');
	await pick(page).setInputFiles(fortyEight);
	await expect(page.getByRole('status').filter({ hasText: 'IMG_2041.jpg' })).toContainText(halved);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Download JPEG' })).toBeEnabled();
	await accessibleStudio(page);
	expect(jpegSize(await saveImage(page, 'Download JPEG'))).toEqual({ width: 3024, height: 4032 });
});

test('a phone with little memory gets smaller photos, and never an error', async ({ page }) => {
	await phone(page, 1);
	await page.goto('tools/photo-editor');
	await pick(page).setInputFiles(twelve);
	await expect(page.getByText('Made smaller to fit: 3024 × 4032 → 1512 × 2016')).toBeVisible();
	expect(jpegSize(await saveImage(page, 'Download JPEG'))).toEqual({ width: 1512, height: 2016 });
});

test('a tool for exact pixels offers to shrink what the device can’t hold', async ({ page }) => {
	await phone(page);
	await page.goto('tools/image-tile-splitter');
	await pick(page).setInputFiles(fortyEight);
	await expect(page.getByRole('alert')).toContainText('6048×8064 pixels — too large');
	const shrink = page.getByRole('button', { name: 'Shrink to fit' });
	await shrink.press('Enter');
	await expect(page.getByText(halved)).toBeVisible();
	await expect(page.getByText('all 12192768 pixels included')).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
	const replace = page.getByRole('button', { name: 'Replace image' });
	await expect(replace).toBeFocused();
	await inReach(replace);
	// The next one is asked about again.
	await pick(page).setInputFiles(fortyEight);
	await expect(shrink).toBeVisible();
});

test('photos too large for one sprite sheet shrink together when asked', async ({ page }) => {
	await phone(page);
	await page.goto('tools/sprite-atlas-builder');
	await pick(page).setInputFiles([twelve, { ...twelve, name: 'second.jpg' }]);
	await expect(page.getByRole('alert')).toContainText('The sheet must fit 4096 px');
	await page.getByRole('button', { name: 'Shrink to fit' }).click();
	await expect(page.getByText('Made smaller to fit: 3024 × 4032 → 2026 × 2701')).toBeVisible();
	const files = readZip(await saveImage(page, 'Download atlas ZIP'));
	expect(pngSize(files[0]!.data)).toEqual({ width: 4054, height: 2701 });
	expect(JSON.parse(files[1]!.data.toString())).toMatchObject({
		sprites: [
			{ x: 0, y: 0, width: 2026, height: 2701 },
			{ x: 2028, y: 0, width: 2026, height: 2701 }
		]
	});
	const { pixels } = await imagePixels(page, files[0]!.data, [
		[100, 100],
		[1900, 100],
		[2100, 100],
		[3900, 2600]
	]);
	for (const [i, shade] of [240, 16, 240, 128].entries())
		expect(Math.abs(pixels[i]![0]! - shade)).toBeLessThanOrEqual(3);
});

test('the viewer shows a photo of any size whole, on a phone too', async ({ page }) => {
	await phone(page);
	await page.goto('tools/local-image-viewer');
	await pick(page).setInputFiles(fortyEight);
	const panel = page.getByRole('region', { name: 'Selected images' });
	await expect(panel).toContainText('IMG_2041.jpg · 6048 × 8064 px · Fit');
	const picture = panel.getByRole('img', { name: 'IMG_2041.jpg' });
	await expect.poll(() => picture.evaluate((img) => img.clientHeight)).toBeGreaterThan(200);
	await panel.getByRole('button', { name: 'Actual size' }).click();
	await expect(picture).toHaveJSProperty('clientWidth', 6048);
	await expect(picture).toHaveJSProperty('clientHeight', 8064);
	await expect(page.getByText('Made smaller')).toHaveCount(0);
	await accessibleStudio(page);
});

test('a computer opens 48 megapixels whole, even for exact pixels', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Phones get half the size, as tested above.');
	await page.goto('tools/image-tile-splitter');
	await pick(page).setInputFiles(fortyEight);
	await expect(page.getByText('all 48771072 pixels included')).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
});
