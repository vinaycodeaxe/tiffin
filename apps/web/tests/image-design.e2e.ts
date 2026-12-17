import type { Page } from '@playwright/test';
import {
	activeDownloads,
	captureClipboard,
	expect,
	inReach,
	pageCount,
	pngFile,
	test
} from './fixtures';
import { imagePixels, pdfjsText, pixelPng, pngSize, readZip } from './formats';
import { accessibleStudio, choose, keepShelf, narrow, red, saveImage } from './publishing';

test.beforeEach(narrow);

const coordinates = pngFile(
	'grid.png',
	pixelPng(101, 67, (x, y) => [x, y, 23, 255])
);
const pick = (page: Page) => page.getByRole('main').locator('input[type=file]').first();

async function pixels(page: Page, file: Buffer) {
	return Buffer.from(
		await page.evaluate(async (data) => {
			const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
			const image = await createImageBitmap(new Blob([bytes]));
			const g = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
			g.drawImage(image, 0, 0);
			return [...g.getImageData(0, 0, image.width, image.height).data];
		}, file.toString('base64'))
	);
}

test('print calculator converts pixels, physical units and density without clipping the paper fit', async ({
	page
}) => {
	await page.goto('tools/print-size-and-resolution-calculator');
	const result = page.getByRole('region', { name: 'Print calculation' });
	await expect(result).toContainText('304.8 × 203.2 mm');
	await expect(result).toContainText('3:2');
	const mode = page.getByRole('combobox', { name: 'Calculate' });
	await mode.selectOption('density');
	await page.getByLabel('Length unit').selectOption('in');
	await page.getByRole('spinbutton', { name: 'Print width' }).fill('6');
	await expect(result).toContainText('600 PPI');
	await mode.selectOption('paper');
	await page.getByLabel('Print height').fill('3');
	await expect(result).toContainText('3600 × 1800 px');
	const margin = page.getByLabel('Margin per side');
	await margin.fill('125');
	await expect(page.getByRole('alert')).toContainText('printable space');
	await inReach(margin);
	await margin.fill('10');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(margin).toBeFocused();
	await inReach(margin);
	const [picker] = await Promise.all([
		page.waitForEvent('filechooser'),
		result.getByRole('button', { name: 'Choose reference image' }).click()
	]);
	await picker.setFiles(coordinates);
	await expect(result).toContainText('101:67');
	await accessibleStudio(page);
	await page.getByRole('button', { name: 'Clear reference image' }).click();
	await expect(result).not.toContainText('grid.png');
});

test(
	'a 3 by 2 tile ZIP reconstructs all 6,767 input pixels; handoff, change and clear stay temporary',
	{ tag: '@base' },
	async ({ page }) => {
		await keepShelf(page);
		await page.goto('./');
		await pick(page).setInputFiles(coordinates);
		await choose(page.getByRole('main'), 'Image tile splitter');
		await expect(page.getByText(/6767 pixels included/)).toBeVisible();
		const live = await activeDownloads(page);
		const tiles = readZip(await saveImage(page, 'Download tile ZIP'));
		expect(tiles.map((t) => t.name)).toEqual([
			'tile-001.png',
			'tile-002.png',
			'tile-003.png',
			'tile-004.png',
			'tile-005.png',
			'tile-006.png'
		]);
		const joined = Buffer.alloc(101 * 67 * 4);
		for (const [index, tile] of tiles.entries()) {
			const { width, height } = pngSize(tile.data);
			expect([width, height]).toEqual([index % 3 === 2 ? 33 : 34, index >= 3 ? 33 : 34]);
			const bytes = await pixels(page, tile.data);
			const x = (index % 3) * 34;
			const y = index >= 3 ? 34 : 0;
			for (let j = 0; j < height; j++)
				bytes.copy(joined, ((j + y) * 101 + x) * 4, j * width * 4, (j + 1) * width * 4);
		}
		expect(joined.equals(await pixels(page, coordinates.buffer))).toBe(true);
		expect(await live()).toBe(1);
		await page.getByLabel('Rows').fill('0');
		await expect(page.getByRole('alert')).toContainText('whole');
		expect(await live()).toBe(0);
		await page.getByLabel('Rows').fill('2');
		await accessibleStudio(page);
		await page.getByRole('button', { name: 'Clear image' }).click();
		await expect(page.locator('.publishing canvas')).toHaveCount(0);
		expect(await page.evaluate(() => sessionStorage.getItem('test:shelf-write'))).toBeNull();
	}
);

test('a cancelled split or rejected drop cannot finish a previous download', async ({ page }) => {
	await page.goto('tools/image-tile-splitter');
	await pick(page).setInputFiles([coordinates, red]);
	await expect(page.getByRole('alert')).toContainText('one image');
	await pick(page).setInputFiles(coordinates);
	const live = await activeDownloads(page);
	const resume = await page.evaluateHandle(() => {
		let next: (() => void) | undefined;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- only hold the first encode across cancellation
		const blob = HTMLCanvasElement.prototype.toBlob;
		HTMLCanvasElement.prototype.toBlob = function (...args) {
			HTMLCanvasElement.prototype.toBlob = blob;
			next = () => blob.call(this, ...args);
		};
		return () => next?.();
	});
	await page.getByRole('button', { name: 'Download tile ZIP' }).click();
	await expect(page.getByText('Cutting tile 1 of 6…')).toBeVisible();
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await resume.evaluate((fn) => fn());
	await expect(page.getByText('Cancelled. No file saved.')).toBeVisible();
	await pick(page).setInputFiles(pngFile('invalid.png', Buffer.from('bad')));
	await expect(page.getByRole('alert')).toContainText('still JPEG');
	expect(await live()).toBe(0);
});

test('atlas JSON addresses every original pixel, even with duplicate names and a transparent gap', async ({
	page
}) => {
	await page.goto('tools/sprite-atlas-builder');
	await pick(page).setInputFiles([coordinates, { ...red, name: 'grid.png' }]);
	await page.getByLabel('Maximum atlas width').fill('100');
	await expect(page.getByRole('alert')).toContainText('width');
	await page.getByLabel('Maximum atlas width').fill('140');
	await page.getByLabel('Transparent gap').fill('4');
	await accessibleStudio(page);
	const files = readZip(await saveImage(page, 'Download atlas ZIP'));
	const map = JSON.parse(files.find((f) => f.name === 'atlas.json')!.data.toString()) as {
		image: string;
		width: number;
		height: number;
		sprites: { index: number; name: string; x: number; y: number; width: number; height: number }[];
	};
	const png = files.find((f) => f.name === map.image)!.data;
	expect(pngSize(png)).toEqual({ width: map.width, height: map.height });
	expect(map.sprites).toEqual([
		{ index: 0, name: 'grid.png', x: 0, y: 100, width: 101, height: 67 },
		{ index: 1, name: 'grid.png', x: 0, y: 0, width: 128, height: 96 }
	]);
	const data = await pixels(page, png);
	for (const s of map.sprites) {
		const original = await pixels(page, (s.index ? red : coordinates).buffer);
		const out = Buffer.alloc(original.length);
		for (let y = 0; y < s.height; y++) {
			const start = ((s.y + y) * map.width + s.x) * 4;
			data.copy(out, y * s.width * 4, start, start + s.width * 4);
		}
		expect(out.equals(original)).toBe(true);
	}
	expect(data[map.width * 98 * 4 + 3]).toBe(0);
	await page.getByRole('button', { name: 'Remove image 2' }).click();
	await expect(page.getByRole('heading', { name: 'Atlas · 101 × 67 px' })).toBeVisible();
	await page.getByRole('button', { name: 'Clear all' }).click();
	await expect(page.getByLabel('JSON index')).toHaveCount(0);
});

test('contact sheets paginate actual photo thumbnails and searchable captions in selection order', async ({
	page
}) => {
	await page.goto('tools/contact-sheet');
	await pick(page).setInputFiles([coordinates, red, { ...red, name: 'last.png' }]);
	await page.getByLabel('Columns').fill('2');
	await page.getByLabel('Rows').fill('1');
	await page.getByRole('button', { name: 'Move image 2 up' }).click();
	await expect(page.locator('figcaption')).toHaveText(['1. red.png', '2. grid.png']);
	await page.getByRole('button', { name: 'Next', exact: true }).click();
	await expect(page.locator('figcaption')).toHaveText(['3. last.png']);
	await accessibleStudio(page);
	const pdf = await saveImage(page, 'Download contact sheet PDF');
	expect(await pageCount(pdf)).toBe(2);
	expect(await pdfjsText(pdf)).toMatch(
		/Page 1 of 2.*1\. red\.png.*2\. grid\.png.*Page 2 of 2.*3\. last\.png/s
	);
	expect(pdf.toString('latin1').match(/\/Subtype\s*\/Image/g)).toHaveLength(3);
	await page.getByLabel('Include filenames').uncheck();
	const numbered = await pdfjsText(await saveImage(page, 'Download contact sheet PDF'));
	expect(numbered).toContain('Photo 3');
	expect(numbered).not.toContain('.png');
});

test('colour key samples a background, shows an alpha mask and only cuts matching pixels', async ({
	page
}) => {
	await page.goto('tools/colour-key-cutout');
	const input = pixelPng(90, 60, (x) =>
		x < 30 ? [200, 20, 60, 255] : x < 60 ? [0, 255, 0, 255] : [0, 0, 255, 100]
	);
	await pick(page).setInputFiles(pngFile('key.png', input));
	await page.getByLabel('X', { exact: true }).fill('42');
	await page.getByRole('button', { name: 'Sample', exact: true }).click();
	await expect(page.getByLabel('Background HEX')).toHaveValue('#00ff00');
	await page.getByRole('slider', { name: 'Tolerance' }).press('Home');
	await page.getByRole('slider', { name: 'Soften edge' }).press('Home');
	await page.getByLabel('Preview background').selectOption('mask');
	await accessibleStudio(page);
	const output = await imagePixels(page, await saveImage(page), [
		[1, 1],
		[42, 1],
		[89, 59]
	]);
	expect(output).toMatchObject({
		width: 90,
		height: 60,
		pixels: [
			[200, 20, 60, 255],
			[0, 0, 0, 0],
			[0, 0, 255, 100]
		]
	});
	await page.getByLabel('Background HEX').fill('#12');
	await expect(page.getByRole('button', { name: 'Download PNG' })).toBeDisabled();
	await page.getByRole('button', { name: 'Clear image', exact: true }).click();
	await expect(page.locator('.publishing canvas')).toHaveCount(0);
});

test('text art keeps the chosen width, contrast and spaces through copy and download', async ({
	page
}) => {
	await page.goto('tools/photo-collage');
	await page
		.getByRole('region', { name: 'Related tools' })
		.getByRole('link', { name: /^Image to text art/ })
		.click();
	await expect(page).toHaveURL(/\/tools\/image-to-text-art$/);
	const clipboard = await captureClipboard(page);
	await pick(page).setInputFiles(
		pngFile(
			'ink.png',
			pixelPng(8, 4, (x) => (x < 4 ? [0, 0, 0, 255] : [0, 0, 0, 0]))
		)
	);
	await page.getByLabel('Width in characters').fill('8');
	await page.getByLabel('Character palette').selectOption('');
	await page.getByLabel('Dark to light').fill('x ');
	await page.getByRole('slider', { name: 'Contrast' }).press('End');
	const text = 'xxxx    \nxxxx    ';
	await expect(page.getByLabel('8 characters × 2 lines')).toHaveValue(text);
	await accessibleStudio(page);
	await page.getByRole('button', { name: 'Copy TXT' }).click();
	expect(await clipboard()).toBe(text);
	expect((await saveImage(page, 'Download TXT')).toString()).toBe(text);
	await page.getByLabel('Width in characters').fill('999');
	await expect(page.getByRole('alert')).toContainText('8–240');
});
