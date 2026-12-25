import type { Page } from '@playwright/test';
import {
	captureClipboard,
	downloaded,
	expect,
	inReach,
	pngFile,
	showToolShortcuts,
	test
} from './fixtures';
import { expectAccessible, icoImages, imagePixels, pixelPng, pngSize, readZip } from './formats';

const BLUE: [number, number, number, number] = [30, 120, 200, 255];

test.describe('creator tools', () => {
	async function png(page: Page) {
		const [file] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download PNG' }).click()
		]);
		return downloaded(file);
	}

	test('frames a pasted screenshot and can keep its original pixels', async ({ page }) => {
		await page.goto('tools/screenshot-beautifier');
		const save = page.getByRole('button', { name: 'Download PNG' });
		await expect(save).toBeDisabled();
		const huge = pixelPng(1, 1, () => BLUE);
		huge.writeUInt32BE(20000, 16);
		huge.writeUInt32BE(20000, 20);
		await page.locator('input[type=file]').setInputFiles(pngFile('oversized.png', huge));
		await expect(page.getByRole('alert')).toContainText('too large');
		await expect(save).toBeDisabled();

		const input = pixelPng(600, 400, (x) => (x < 300 ? BLUE : [255, 255, 255, 255]));
		await page.evaluate((data) => {
			const clipboardData = new DataTransfer();
			const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
			clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
			document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
		}, input.toString('base64'));
		await expect(save).toBeEnabled();
		await expectAccessible(page);
		const framed = await imagePixels(page, await png(page), [
			[2, 2],
			[300, 70],
			[120, 250],
			[520, 250]
		]);
		expect(framed).toMatchObject({ width: 712, height: 541 });
		expect(framed.pixels[0]).not.toEqual(BLUE);
		expect(framed.pixels[1]).toEqual([28, 30, 39, 255]);
		expect(framed.pixels[2]).toEqual(BLUE);
		expect(framed.pixels[3]).toEqual([255, 255, 255, 255]);

		await page.getByRole('radio', { name: 'Dark' }).press('End');
		await expect(page.getByRole('radio', { name: 'None' })).toBeChecked();
		for (const name of ['Padding', 'Corners', 'Shadow'])
			await page.getByRole('slider', { name }).press('Home');
		const plain = await imagePixels(page, await png(page), [
			[0, 0],
			[599, 399]
		]);
		expect(plain).toEqual({ width: 600, height: 400, pixels: [BLUE, [255, 255, 255, 255]] });
		await page.getByRole('button', { name: 'Remove image' }).click();
		await expect(save).toBeDisabled();
	});

	test('renders the headline over a centre-cropped photo and also works without a photo', async ({
		page
	}) => {
		await page.goto('tools/social-card-maker');
		const headline = page.getByLabel('Headline', { exact: true });
		await headline.fill('  ');
		await expect(page.getByRole('alert')).toContainText('Enter a headline');
		await expect(page.getByRole('button', { name: 'Download PNG' })).toBeDisabled();
		await headline.fill('Field notes');
		await page.getByLabel('Supporting line').fill('');
		expect(pngSize(await png(page))).toEqual({ width: 1200, height: 630 });
		await page.getByLabel('Output size').selectOption('square');
		const image = pixelPng(480, 240, (x) => (x < 100 || x >= 380 ? [255, 0, 0, 255] : BLUE));
		await page.locator('input[type=file]').setInputFiles(pngFile('coast.png', image));
		await page.getByRole('slider', { name: 'Photo overlay' }).press('Home');
		await expectAccessible(page);
		const grid: [number, number][] = [];
		for (let y = 470; y <= 610; y += 10) for (let x = 100; x < 950; x += 10) grid.push([x, y]);
		const card = await imagePixels(page, await png(page), [[0, 0], [1079, 1079], ...grid]);
		expect(card).toMatchObject({ width: 1080, height: 1080 });
		expect(card.pixels.slice(0, 2)).toEqual([BLUE, BLUE]);
		expect(
			card.pixels.filter(([r, g, b]) => r! > 240 && g! > 240 && b! > 240).length
		).toBeGreaterThan(20);
	});

	test('linear, radial and mesh PNGs match the copied CSS in a non-square box', async ({
		page
	}) => {
		await page.goto('tools/gradient-generator');
		const clipboard = await captureClipboard(page);
		await page.getByLabel('Output size').selectOption('custom');
		await page.getByLabel('Width (px)').fill('4096');
		await page.getByLabel('Height (px)').fill('4096');
		await expect(page.getByRole('alert')).toContainText('8 megapixels');
		await expect(page.getByRole('button', { name: 'Download PNG' })).toBeDisabled();
		await page.getByLabel('Width (px)').fill('320');
		await page.getByLabel('Height (px)').fill('256');
		await page.getByLabel('Start colour HEX').fill('#123');
		await expect(page.getByRole('button', { name: 'Copy CSS' })).toBeDisabled();
		await page.getByLabel('Start colour HEX').fill('#142cff');
		await page.getByRole('slider', { name: 'Stop position' }).press('ArrowLeft');
		await showToolShortcuts(page);
		await expectAccessible(page);
		for (const kind of ['linear', 'radial', 'mesh']) {
			if (kind === 'radial') {
				await page.getByRole('radio', { name: 'Radial' }).click();
				await page.getByRole('slider', { name: 'Centre X' }).press('Home');
				await page.getByRole('checkbox', { name: 'Middle stop' }).uncheck();
			} else if (kind === 'mesh') {
				await page.getByRole('radio', { name: 'Mesh' }).click();
				await page.getByRole('slider', { name: 'Middle Y' }).press('End');
				await page.getByRole('slider', { name: 'Spread' }).press('End');
			}
			await page.getByRole('button', { name: 'Copy CSS' }).click();
			const css = await clipboard();
			expect(css).toContain(`background: ${kind === 'mesh' ? 'radial' : kind}-gradient(`);
			if (kind === 'mesh') expect(css?.match(/radial-gradient/g)).toHaveLength(2);
			expect(css).toContain('#142cff 0%');
			expect(css!.includes('49%')).toBe(kind === 'linear');
			const output = await png(page);
			expect(pngSize(output)).toEqual({ width: 320, height: 256 });
			// Render the clipboard declaration independently, with the browser's CSS engine.
			await page.evaluate((background) => {
				const div = document.createElement('div');
				div.id = 'reference';
				div.style.cssText = `position:fixed;left:0;top:0;z-index:1000;width:320px;height:256px;${background}`;
				document.body.append(div);
			}, css);
			const reference = await page.locator('#reference').screenshot({ scale: 'css' });
			await page.locator('#reference').evaluate((el) => el.remove());
			const points: [number, number][] = [
				[4, 6],
				[315, 8],
				[85, 190],
				[160, 128],
				[290, 230]
			];
			const actual = await imagePixels(page, output, points);
			const expected = await imagePixels(page, reference, points);
			for (let i = 0; i < points.length; i++)
				for (let c = 0; c < 4; c++)
					expect(Math.abs(actual.pixels[i]![c]! - expected.pixels[i]![c]!)).toBeLessThanOrEqual(3);
		}
	});
});

/** Include the rotation controls above the canvas, not underneath the sticky header. */
async function showCropArea(page: Page) {
	const area = page.getByRole('region', { name: 'Crop area' });
	await area.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
	await area.getByRole('button', { name: 'Rotate left' }).click({ trial: true });
}

test.describe('crop image', () => {
	test('scales the upright image or crop by percentage with transparent rounded corners', async ({
		page
	}) => {
		for (const crop of [false, true]) {
			await page.goto(crop ? 'tools/crop-image' : 'tools/resize-crop');
			await page
				.locator('input[type=file]')
				.first()
				.setInputFiles(
					pngFile(
						'wide.png',
						pixelPng(101, 67, () => BLUE)
					)
				);
			if (crop) {
				await page.getByLabel('Aspect ratio').selectOption('1:1');
				await page.getByRole('radio', { name: 'Rounded' }).click();
				await page.getByRole('radio', { name: 'Percentage' }).click();
			} else {
				await page.getByLabel('Preset').selectOption('percent');
			}
			await page.getByRole('spinbutton', { name: 'Scale' }).fill('50');
			await page.getByRole('slider', { name: 'Round corners' }).press('End');
			await page
				.getByRole('button', { name: crop ? 'Crop image' : 'Resize & crop', exact: true })
				.click();
			const [file] = await Promise.all([
				page.waitForEvent('download'),
				page.getByRole('button', { name: 'Download', exact: true }).click()
			]);
			const output = await imagePixels(page, await downloaded(file), [
				[0, 0],
				[16, 16]
			]);
			expect(output).toMatchObject({ width: crop ? 34 : 51, height: 34 });
			expect(output.pixels[0]![3]).toBe(0);
			expect(output.pixels[1]).toEqual(BLUE);
		}
	});

	test('circle crop in 1:1, resized with the keyboard, applied to a batch', async ({ page }) => {
		await page.goto('tools/crop-image');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pngFile(
					'wide.png',
					pixelPng(600, 400, () => BLUE)
				),
				pngFile(
					'tall.png',
					pixelPng(300, 500, () => BLUE)
				)
			]);
		const assist = page.getByRole('region', { name: 'Crop area' });
		await expect(assist.getByRole('heading')).toHaveText('Crop · 600 × 400 px');
		await page.getByLabel('Aspect ratio').selectOption('1:1');
		await expect(assist.getByRole('heading')).toHaveText('Crop · 400 × 400 px');
		await page.getByRole('radio', { name: 'Circle' }).click();

		// Keyboard: Shift+arrow on a corner handle resizes in 5% steps, keeping the ratio.
		await assist.getByRole('button', { name: /bottom-right corner/ }).press('Shift+ArrowLeft');
		await expect(assist.getByRole('heading')).toHaveText('Crop · 370 × 370 px');
		await showCropArea(page);
		await expectAccessible(page);

		await page.getByRole('button', { name: 'Crop image · 2 files' }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download all (.zip)' }).click()
		]);
		const images = readZip(await downloaded(download));
		expect(images).toHaveLength(2);
		for (const { name, data } of images) {
			expect(name).toMatch(/\.png$/);
			const { width, height } = pngSize(data);
			expect(width, name).toBe(height);
			const { pixels } = await imagePixels(page, data, [
				[0, 0],
				[Math.floor(width / 2), Math.floor(height / 2)]
			]);
			expect(pixels[0]![3], `${name}: corner outside the circle is transparent`).toBe(0);
			expect(pixels[1], `${name}: centre keeps the photo`).toEqual(BLUE);
		}
		expect(pngSize(images.find((i) => i.name.startsWith('wide'))!.data)).toEqual({
			width: 370,
			height: 370
		});
	});

	test('rotating a quarter turn swaps the frame; a tiny box keeps its handles usable', async ({
		page
	}) => {
		await page.goto('tools/crop-image');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pngFile(
					'photo.png',
					pixelPng(600, 400, () => BLUE)
				)
			]);
		const heading = page.getByRole('region', { name: 'Crop area' }).getByRole('heading');
		await expect(heading).toHaveText('Crop · 600 × 400 px');
		await page.getByRole('button', { name: 'Rotate right' }).click();
		await expect(heading).toHaveText('Crop · 400 × 600 px');
		await page.getByRole('button', { name: 'Crop image', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		expect(pngSize(await downloaded(download))).toEqual({ width: 400, height: 600 });

		// Shrunk as far as it goes, the box keeps every handle a full-size target that overlaps no other.
		const corner = page.getByRole('button', { name: /bottom-right corner/ });
		await corner.focus();
		await inReach(corner);
		for (let i = 0; i < 20; i++) await corner.press('Shift+ArrowLeft');
		for (let i = 0; i < 20; i++) await corner.press('Shift+ArrowUp');
		await expect(heading).not.toHaveText('Crop · 400 × 600 px');
		await expect(corner).toBeFocused();
		await inReach(corner);
		await showCropArea(page);
		const handles = await page
			.getByRole('region', { name: 'Crop area' })
			.locator('.handle')
			.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
		for (const r of handles) expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(24);
		for (const [i, a] of handles.entries())
			for (const b of handles.slice(i + 1))
				expect(
					a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
				).toBe(true);
		await expectAccessible(page);
	});
});

test.describe('pixelate or blur areas', () => {
	test('drawn and added boxes are filled; everything else is untouched', async ({ page }) => {
		await page.goto('tools/pixelate-or-blur-areas');
		const white: [number, number, number, number] = [255, 255, 255, 255];
		const green: [number, number, number, number] = [0, 128, 0, 255];
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pngFile(
					'screenshot.png',
					pixelPng(400, 300, (x) => (x < 200 ? white : green))
				)
			]);
		const assist = page.getByRole('region', { name: 'Areas to hide' });
		const stage = assist.locator('.stage');
		await expect.poll(async () => (await stage.boundingBox())?.width ?? 0).toBeGreaterThan(100);
		await stage.scrollIntoViewIfNeeded();
		const box = (await stage.boundingBox())!;
		await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.05);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.15, { steps: 4 });
		await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25, { steps: 4 });
		await page.mouse.up();
		await assist.getByRole('button', { name: 'Add box' }).click();
		await expect(assist.getByRole('heading')).toHaveText('Areas to hide · 2');
		// Boxes are keyboard-operable: arrow keys move the focused box.
		await assist.getByRole('button', { name: /^Box 2\./ }).press('ArrowRight');
		await page.getByRole('radio', { name: 'Solid fill' }).click();
		await expectAccessible(page);

		await page.getByRole('button', { name: 'Pixelate or blur areas', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		const { width, height, pixels } = await imagePixels(page, await downloaded(download), [
			[60, 45],
			[204, 150],
			[395, 295],
			[150, 270],
			[5, 5]
		]);
		expect([width, height]).toEqual([400, 300]);
		expect(pixels[0], 'inside the drawn box').toEqual([0, 0, 0, 255]);
		expect(pixels[1], 'inside the added box').toEqual([0, 0, 0, 255]);
		expect(pixels[2], 'outside, right').toEqual(green);
		expect(pixels[3], 'outside, bottom left').toEqual(white);
		expect(pixels[4], 'outside, top-left corner').toEqual(white);
	});

	test('pixelate changes the covered pixels', async ({ page }) => {
		await page.goto('tools/pixelate-or-blur-areas');
		const checker = (x: number, y: number): [number, number, number, number] =>
			(x + y) % 2 ? [0, 0, 0, 255] : [255, 255, 255, 255];
		const input = pixelPng(200, 200, checker);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('pattern.png', input)]);
		await page.getByRole('button', { name: 'Add box' }).click();
		await page.getByRole('button', { name: 'Pixelate or blur areas', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		const out = await downloaded(download);
		const { pixels } = await imagePixels(page, out, [
			[100, 100],
			[101, 100],
			[10, 10],
			[11, 10]
		]);
		// A 1-px checkerboard averages to grey inside the box and stays crisp outside it.
		expect(pixels[0]).toEqual(pixels[1]);
		expect(pixels[0]![0]).toBeGreaterThan(60);
		expect(pixels[0]![0]).toBeLessThan(200);
		expect(pixels[2]).toEqual([255, 255, 255, 255]);
		expect(pixels[3]).toEqual([0, 0, 0, 255]);
	});
});

test.describe('colour palette', () => {
	test('finds the dominant colours in order and exports them all', async ({ page }) => {
		await page.goto('tools/colour-palette-from-image');
		// Far wider than the 160 px it's sampled at, with an edge at an odd x: smoothing would blend the
		// stripes into colours that aren't in the image (and WebKit's cubic filter on Linux overshoots).
		const stripes = pixelPng(1000, 100, (x) =>
			x < 501 ? [29, 78, 216, 255] : x < 801 ? [245, 158, 11, 255] : [16, 185, 129, 255]
		);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('brand.png', stripes)]);
		const list = page.getByRole('list', { name: 'Dominant colours' });
		await expect(list.locator('.hex')).toHaveText(['#1d4ed8', '#f59e0b', '#10b981']);
		await expect(list).toContainText('50%');
		await expectAccessible(page);

		await page.getByLabel('Export').selectOption('all');
		await page.getByRole('button', { name: 'Colour palette from image', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download all (.zip)' }).click()
		]);
		// The formats themselves are unit-tested (packages/tools/test/design.test.ts).
		const files = new Map(readZip(await downloaded(download)).map((e) => [e.name, e.data]));
		expect([...files.keys()].sort()).toEqual(
			['ase', 'css', 'gpl', 'json', 'png'].map((ext) => `brand-palette.${ext}`)
		);
		expect(files.get('brand-palette.css')!.toString()).toContain('--palette-2: #f59e0b;');
		expect(pngSize(files.get('brand-palette.png')!).width).toBeGreaterThan(100);
	});
});

test.describe('favicon generator', () => {
	test('renders a local monogram or emoji and exports the chosen launcher sizes', async ({
		page
	}) => {
		await page.goto('tools/favicon-generator');
		await page.getByRole('button', { name: 'Use initials or emoji' }).click();
		const mark = page.getByLabel('Icon text');
		await mark.fill('FOUR');
		await expect(page.getByRole('alert')).toContainText('one to three');
		await mark.fill('AB');
		await page.getByText('Add launcher PNGs', { exact: true }).click();
		await expect(page.getByRole('switch', { name: 'Add launcher PNGs' })).toBeChecked();
		const icons = async () => {
			await page.getByRole('button', { name: 'Generate icons' }).click();
			const [file] = await Promise.all([
				page.waitForEvent('download'),
				page.getByRole('button', { name: 'Download site-favicons.zip' }).click()
			]);
			return new Map(readZip(await downloaded(file)).map((e) => [e.name, e.data]));
		};
		const files = await icons();
		for (const size of [48, 72, 96, 144, 192, 120, 152, 167, 180, 1024]) {
			const system = [48, 72, 96, 144, 192].includes(size) ? 'android' : 'ios';
			expect(pngSize(files.get(`${system}-${size}.png`)!)).toEqual({ width: size, height: size });
		}
		const points: [number, number][] = [];
		for (let y = 1; y < 192; y += 8) for (let x = 1; x < 192; x += 8) points.push([x, y]);
		const drawn = async (set: Map<string, Buffer>) =>
			(await imagePixels(page, set.get('icon-192.png')!, points)).pixels;
		const letters = await drawn(files);
		expect(letters.some((p) => p[3] === 255)).toBeTruthy();
		await mark.fill('🌿');
		await expect(page.getByRole('button', { name: 'Download site-favicons.zip' })).toHaveCount(0);
		const emoji = await drawn(await icons());
		expect(emoji.some((p) => p[3] === 255)).toBeTruthy();
		expect(emoji).not.toEqual(letters);
		await page.getByRole('button', { name: 'Clear & return to logos' }).click();
		await expect(mark).toHaveCount(0);
	});

	test('a PNG logo becomes a complete favicon set in one ZIP @smoke', async ({ page }) => {
		await page.goto('tools/favicon-generator');
		const logo = pixelPng(256, 256, (x, y) =>
			(x - 128) ** 2 + (y - 128) ** 2 < 100 ** 2 ? [220, 60, 40, 255] : [0, 0, 0, 0]
		);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('logo.png', logo)]);
		await page.getByLabel('App name').fill('Tiffin Test Kitchen');
		await page.getByRole('button', { name: 'Favicon generator', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		expect(download.suggestedFilename()).toBe('logo-favicons.zip');
		const files = new Map(readZip(await downloaded(download)).map((e) => [e.name, e.data]));
		expect([...files.keys()].sort()).toEqual(
			[
				'apple-touch-icon.png',
				'favicon-snippet.html',
				'favicon.ico',
				'icon-192.png',
				'icon-512.png',
				'icon-maskable-512.png',
				'site.webmanifest'
			].sort()
		);

		const ico = icoImages(files.get('favicon.ico')!);
		expect(ico.map((i) => [i.width, i.height])).toEqual([
			[16, 16],
			[32, 32],
			[48, 48]
		]);
		for (const i of ico) expect(pngSize(i.data)).toEqual({ width: i.width, height: i.height });
		expect(pngSize(files.get('apple-touch-icon.png')!)).toEqual({ width: 180, height: 180 });
		expect(pngSize(files.get('icon-192.png')!)).toEqual({ width: 192, height: 192 });
		expect(pngSize(files.get('icon-512.png')!)).toEqual({ width: 512, height: 512 });

		// Browser icons keep the transparency; Apple and maskable icons get a solid background.
		const corner = (name: string) =>
			imagePixels(page, files.get(name)!, [[1, 1]]).then((r) => r.pixels[0]![3]);
		expect(await corner('icon-512.png')).toBe(0);
		expect(await corner('apple-touch-icon.png')).toBe(255);
		expect(await corner('icon-maskable-512.png')).toBe(255);

		const manifest = JSON.parse(files.get('site.webmanifest')!.toString()) as {
			name: string;
			short_name: string;
			icons: { src: string; sizes: string; purpose?: string }[];
		};
		expect(manifest.name).toBe('Tiffin Test Kitchen');
		expect(manifest.short_name.length).toBeLessThanOrEqual(12);
		expect(manifest.icons.map((i) => [i.src, i.sizes, i.purpose ?? 'any'])).toEqual([
			['/icon-192.png', '192x192', 'any'],
			['/icon-512.png', '512x512', 'any'],
			['/icon-maskable-512.png', '512x512', 'maskable']
		]);
		const html = files.get('favicon-snippet.html')!.toString();
		expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">');
		expect(html).toContain('<link rel="manifest" href="/site.webmanifest">');
	});

	test('an SVG logo is kept as favicon.svg and linked first', async ({ page }) => {
		await page.goto('tools/favicon-generator');
		const svg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#1d4ed8"/></svg>'
		);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'mark.svg', mimeType: 'image/svg+xml', buffer: svg }]);
		await page.getByRole('button', { name: 'More options (3)' }).click();
		await page.getByLabel('Icon folder on your site').fill('/static/icons');
		await page.getByRole('button', { name: 'Favicon generator', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		const files = new Map(readZip(await downloaded(download)).map((e) => [e.name, e.data]));
		expect(files.get('favicon.svg')!.equals(svg)).toBe(true);
		const html = files.get('favicon-snippet.html')!.toString();
		expect(html).toContain(
			'<link rel="icon" href="/static/icons/favicon.svg" type="image/svg+xml">'
		);
		const { pixels } = await imagePixels(page, files.get('icon-512.png')!, [[256, 256]]);
		expect(pixels[0]).toEqual([29, 78, 216, 255]);
	});
});

test.describe('colour converter & contrast checker', () => {
	test('converts any CSS colour and suggests the nearest passing one', async ({ page }) => {
		await page.goto('tools/colour-converter-contrast-checker');
		await page.locator('#color-input').fill('hsv(120 100% 100%)');
		await expect(page.getByText('color(srgb-linear 0 1 0)', { exact: true })).toBeVisible();
		await page.locator('#color-input').fill('rebeccapurple');
		const formats = page.getByRole('region', { name: 'Convert a colour' });
		// Every notation is unit-tested; these show the converter is wired up.
		for (const value of ['#663399', 'oklch(44.03% 0.1603 303.37)'])
			await expect(formats).toContainText(value);
		await page.locator('#color-input').fill('not a colour');
		await expect(formats).toContainText("That isn't a colour yet");
		await expect(formats).toContainText('#663399');

		const contrast = page.getByRole('region', { name: 'Contrast checker (WCAG 2.2)' });
		await expect(contrast.locator('.ratio')).toHaveText('Contrast ratio5.98:1');
		await page.locator('#fg-input').fill('#999999');
		await expect(contrast.locator('.ratio')).toHaveText('Contrast ratio2.84:1');
		await expect(contrast.getByRole('row', { name: /^AA · normal text/ })).toContainText('Fail');
		await expect(contrast).toContainText('#767676');
		await contrast.getByRole('button', { name: 'Use' }).first().click();
		await expect(page.locator('#fg-input')).toHaveValue('#767676');
		await expect(contrast.locator('.ratio')).toHaveText('Contrast ratio4.54:1');
		await expect(contrast).toContainText('These colours already reach 4.5:1.');
		await expectAccessible(page);
	});
});
