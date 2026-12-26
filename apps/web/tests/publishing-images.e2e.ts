import { activeDownloads, expect, inReach, pngFile, test } from './fixtures';
import { imagePixels, pixelPng } from './formats';
import { accessibleStudio, matchesPreview, narrow, red, saveImage } from './publishing';

test.beforeEach(narrow);

test('edits a pasted photo, undoes layers and flattens the native preview @smoke', async ({
	page
}) => {
	await page.goto('tools/photo-editor');
	const huge = Buffer.from(red.buffer);
	huge.writeUInt32BE(20_000, 16);
	huge.writeUInt32BE(20_000, 20);
	await page.locator('input[type=file]').setInputFiles(pngFile('too-big.png', huge));
	await expect(page.getByRole('alert')).toContainText(
		'20000×20000 pixels — too large to open safely on this device. Try a smaller image'
	);
	const grey = pixelPng(128, 96, () => [128, 128, 128, 255]);
	await page.evaluate((data) => {
		const clipboardData = new DataTransfer();
		const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
		clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
		document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
	}, grey.toString('base64'));
	await page.getByRole('slider', { name: 'Exposure' }).press('Home');
	await page.getByRole('slider', { name: 'Warmth' }).press('End');
	await page.getByRole('combobox', { name: 'Effect' }).selectOption('negative');
	await page.getByLabel('Text layer').fill('Ink');
	await page.getByRole('button', { name: 'Add text' }).click();
	await page.getByRole('radio', { name: 'Text', exact: true }).press('ArrowRight');
	const draw = page.getByRole('radio', { name: 'Draw', exact: true });
	await expect(draw).toBeFocused();
	await inReach(draw);
	const add = page.getByRole('button', { name: 'Add line' });
	await add.press('Enter');
	const undo = page.getByRole('button', { name: 'Undo', exact: true });
	await undo.press('Enter');
	await expect(page.getByRole('img', { name: 'Edited photo with 1 layer' })).toBeVisible();
	const tone = [129, 189, 249, 255];
	const active = await activeDownloads(page);
	const sample = await imagePixels(page, await saveImage(page), [[91, 48]]);
	expect(sample.pixels[0]).toEqual(tone);
	await add.focus();
	await inReach(add);
	await page.keyboard.press('Enter');
	await expect(add).toBeFocused();
	await inReach(add);
	// Focus scrolls to Add line on phones. Bring the layer controls clear of the sticky navigation.
	await draw.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
	await draw.click({ trial: true });
	await accessibleStudio(page);
	const canvas = page.locator('.publishing canvas');
	await canvas.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
	await canvas.scrollIntoViewIfNeeded();
	const box = (await canvas.boundingBox())!;
	await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.25);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.25, { steps: 5 });
	await page.mouse.up();
	await expect(page.getByRole('img', { name: 'Edited photo with 3 layers' })).toBeVisible();
	const png = await saveImage(page);
	await matchesPreview(page, png);
	const ink: [number, number][] = [];
	for (let y = 38; y < 58; y++) for (let x = 45; x < 63; x++) ink.push([x, y]);
	const output = await imagePixels(page, png, [[0, 0], [91, 48], [64, 24], ...ink]);
	expect(output).toMatchObject({ width: 128, height: 96 });
	expect(output.pixels.slice(0, 3)).toEqual([tone, [255, 255, 255, 255], [255, 255, 255, 255]]);
	expect(output.pixels.slice(3).some(([r]) => r! > 220)).toBe(true);
	expect(await active()).toBeGreaterThan(0);
	await page.getByRole('button', { name: 'Clear photo' }).click();
	await expect(canvas).toHaveCount(0);
	await expect(page.getByLabel('Text layer')).toHaveCount(0);
	expect(await active()).toBe(0);
});

test('compares independent inputs without scaling away a one-pixel change', async ({ page }) => {
	await page.goto('tools/image-comparison');
	// Each is called just “Before” or “After” until it has a picture.
	const [a, b] = [/^before( input)?$/i, /^after( input)?$/i].map((name) =>
		page.getByRole('region', { name }).locator('input[type=file]')
	);
	await a!.setInputFiles(red);
	await b!.setInputFiles(
		pngFile(
			'narrow.png',
			pixelPng(127, 96, () => [255, 0, 0, 255])
		)
	);
	await expect(page.getByRole('alert')).toContainText(
		'Different dimensions: before is 128 × 96 px; after is 127 × 96 px'
	);
	const slider = page.getByRole('slider', { name: 'Before and after comparison' });
	await expect(slider).toHaveCount(0);
	await b!.setInputFiles(
		pngFile(
			'changed.png',
			pixelPng(128, 96, (x, y) => [x === 37 && y === 41 ? 254 : 255, 0, 0, 255])
		)
	);
	const status = page.getByRole('region', { name: 'Pixel differences' }).getByRole('status');
	await expect(status).toContainText('1 of 12,288 pixels changed. First difference: x=37, y=41');
	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuenow', '55');
	await slider.press('Home');
	await expect(slider).toHaveAttribute('aria-valuetext', '0% before, 100% after');
	await slider.press('End');
	await expect(slider).toHaveAttribute('aria-valuenow', '100');
	const heights = await slider
		.locator('img')
		.evaluateAll((images) => images.map((image) => image.clientHeight));
	expect(heights[0]).toBe(heights[1]);
	await accessibleStudio(page);
	const active = await activeDownloads(page);
	const mask = await imagePixels(page, await saveImage(page), [
		[37, 41],
		[38, 41]
	]);
	expect(mask).toEqual({
		width: 128,
		height: 96,
		pixels: [
			[255, 255, 255, 255],
			[0, 0, 0, 255]
		]
	});
	expect(await active()).toBe(1);
	await b!.setInputFiles(red);
	await expect(status).toContainText('0 of 12,288 pixels changed');
	expect(await active()).toBe(0);
	const strip = pngFile(
		'strip.png',
		pixelPng(128, 1, () => [0, 0, 0, 0])
	);
	await a!.setInputFiles([strip, strip]);
	await expect(status).toContainText('0 of 128 pixels changed');
	expect((await slider.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await page.getByRole('button', { name: 'Clear before' }).click();
	await expect(slider).toHaveCount(0);
	await expect(page.locator('.publishing canvas')).toHaveCount(0);
});

test('simulates vision with labelled HEX and independently decoded sRGB swatches', async ({
	page
}) => {
	await page.goto('tools/colour-vision-preview');
	const palette = page.getByLabel(/Up to 12 HEX/);
	await palette.fill('#badhex');
	await expect(page.getByRole('alert')).toContainText('Use up to 12');
	await palette.fill('#F00, #808080');
	await page.locator('input[type=file]').setInputFiles(
		pngFile(
			'swatches.png',
			pixelPng(128, 96, (x) => (x < 64 ? [255, 0, 0, 255] : [128, 128, 128, 255]))
		)
	);
	for (const [mode, label, hex, rgb] of [
		['protan', 'Protanopia', '#6d5f00', [109, 95, 0, 255]],
		['deutan', 'Deuteranopia', '#a39000', [163, 144, 0, 255]],
		['tritan', 'Tritanopia', '#ff000f', [255, 0, 15, 255]]
	] as const) {
		await page.getByRole('combobox', { name: 'Simulation' }).selectOption(mode);
		await expect(page.getByText(`${label} preview ready`)).toBeVisible();
		await expect(page.getByRole('region', { name: 'Palette simulation' })).toContainText(hex);
		const out = await imagePixels(page, await saveImage(page), [
			[1, 1],
			[125, 94]
		]);
		expect(out.pixels).toEqual([rgb, [128, 128, 128, 255]]);
	}
	await accessibleStudio(page);
	await page.getByRole('button', { name: 'Clear image' }).click();
	await expect(page.locator('.publishing canvas')).toHaveCount(0);
	await page.getByRole('button', { name: 'Clear palette' }).click();
	await expect(palette).toHaveValue('');
});
