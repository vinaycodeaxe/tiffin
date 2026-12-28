import type { Page } from '@playwright/test';
import { siteUrl } from '../site.config.js';
import {
	captureClipboard,
	downloaded,
	expect,
	inReach,
	jpegSize,
	makePdf,
	openToolMenu,
	pdfFile,
	pngFile,
	pngFrom,
	test
} from './fixtures';
import { expectAccessible, pixelPng, pngSize } from './formats';
import { baseURL } from './hosting';
import { layout } from './layout';

/** A photo with enough detail for a size limit to matter. */
const photo = (name = 'photo.png') =>
	pngFile(
		name,
		pngFrom(1200, 900, (x, y) => {
			const grain = ((x * 7919 + y * 104729) % 23) - 11;
			const at = (value: number) => Math.round(value + grain);
			return [
				at(128 + 90 * Math.sin(x / 37)),
				at(128 + 90 * Math.cos(y / 53)),
				at(140 + 60 * Math.sin((x + y) / 71))
			];
		})
	);

const add = (page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) =>
	page.locator('main input[type=file]').first().setInputFiles(files);
/** The button that runs the tool. It has the tool's name. */
const runs = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const size = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

async function save(page: Page): Promise<Buffer> {
	const button = page.getByRole('button', { name: 'Download', exact: true });
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	return downloaded(download);
}

test.describe('on a phone', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 1
	});

	test(
		'a photo gets under 50 KB in three taps, without scrolling or typing',
		{ tag: ['@base', '@smoke'] },
		async ({ page }) => {
			await page.goto('tools/compress-image');
			await add(page, photo());
			const compress = runs(page, 'Compress image');
			await inReach(compress);
			await inReach(size(page, '50 KB'));
			await size(page, '50 KB').tap();
			expect(await page.evaluate(() => scrollY)).toBe(0);
			await compress.tap();
			const download = page.getByRole('button', { name: 'Download', exact: true });
			await inReach(download);
			const [saved] = await Promise.all([page.waitForEvent('download'), download.tap()]);
			const { length } = await downloaded(saved);
			expect(length).toBeLessThanOrEqual(50_000);
			expect(length).toBeGreaterThan(35_000);

			// Any change makes it the main button again, and there is only one of it.
			await size(page, '100 KB').tap();
			await inReach(compress);
			await expect(compress).toHaveCount(1);
			await compress.tap();
			await expect(page.getByRole('region', { name: 'Results' })).toContainText(/100 KB — Meets/);
			expect((await save(page)).length).toBeGreaterThan(50_000);
			await expectAccessible(page);
		}
	);

	test('the main button stays above the tabs, but not above the keyboard', async ({ page }) => {
		await page.goto('tools/watermark-images');
		const run = runs(page, 'Watermark images');
		await add(page, photo());
		// All along the options, which are several screens long.
		for (const y of [0, 300, 600]) {
			await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y);
			await inReach(run);
		}
		/** Android and iOS leave the page as it is and show less of it. */
		const keyboard = (height: number) =>
			page.evaluate((height) => {
				const view = window.visualViewport!;
				Object.defineProperty(view, 'height', { configurable: true, value: innerHeight - height });
				view.dispatchEvent(new Event('resize'));
			}, height);
		const text = page.getByRole('textbox', { name: 'Text', exact: true });
		await text.tap();
		await keyboard(300);
		await expect(run.locator('..')).toHaveCSS('position', 'static');
		await text.fill('Sample');
		await keyboard(0);
		await inReach(run);
		await run.tap();
		await inReach(page.getByRole('button', { name: 'Download', exact: true }));
	});

	test('“Add more” is one small row that still takes a paste', async ({ page }) => {
		await page.goto('tools/merge-pdf');
		await add(page, pdfFile('one.pdf', await makePdf(['One'])));
		const more = page.getByRole('region', { name: 'Add more' });
		await inReach(more.getByRole('button'));
		expect((await more.boundingBox())!.height).toBeLessThan(60);
		await inReach(runs(page, 'Merge PDF'));
		await page.evaluate(
			(b64) => {
				const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
				const clipboardData = new DataTransfer();
				clipboardData.items.add(new File([bytes], 'two.pdf', { type: 'application/pdf' }));
				document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
			},
			(await makePdf(['Two'])).toString('base64')
		);
		await expect(page.getByRole('region', { name: 'Input files' })).toContainText('two.pdf');
		await runs(page, 'Merge PDF').tap();
		await inReach(page.getByRole('button', { name: 'Download', exact: true }));
	});

	test('a recipe runs from a button that is always there', async ({ page }) => {
		await page.goto('recipes/email-ready-pdf');
		await add(
			page,
			pdfFile('one.pdf', await makePdf(['One'])),
			pdfFile('two.pdf', await makePdf(['Two']))
		);
		const run = page.getByRole('button', { name: 'Run on 2 files' });
		await inReach(run);
		await run.tap();
		await inReach(page.getByRole('button', { name: 'Download', exact: true }));
	});

	test('the sizes that forms ask for fit in one row at 320 px, and any other can be typed', async ({
		page
	}) => {
		await page.setViewportSize({ width: 320, height: 568 });
		for (const [path, name, labels, file] of [
			['compress-image', 'Compress image', ['20 KB', '50 KB', '100 KB', '200 KB'], photo()],
			[
				'compress-pdf',
				'Compress PDF',
				['100 KB', '200 KB', '500 KB', '1 MB'],
				pdfFile('one.pdf', await makePdf(['One']))
			]
		] as const) {
			await page.goto(`tools/${path}`);
			const sizes = page.getByRole('radiogroup', { name: 'Maximum size' }).getByRole('radio');
			for (const added of [false, true]) {
				if (added) await add(page, file);
				await expect(sizes).toHaveText([...labels]);
				// None is chosen for the visitor: tools start with the best quality, as before.
				for (const one of await sizes.all()) await expect(one).not.toBeChecked();
				const boxes = await sizes.evaluateAll((all) =>
					all.map((el) => {
						const { top, right, height } = el.getBoundingClientRect();
						return { top, right, height, cut: el.scrollWidth > el.clientWidth };
					})
				);
				expect(new Set(boxes.map((box) => box.top)).size, path).toBe(1);
				for (const { right, height, cut } of boxes) {
					expect(right).toBeLessThanOrEqual(320);
					expect(height).toBeGreaterThanOrEqual(40);
					expect(cut).toBe(false);
				}
			}
			await inReach(runs(page, name));
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			await expectAccessible(page);
			const typed = page.getByRole('spinbutton', { name: /Target size/ });
			await expect(typed).toHaveCount(0);
			await sizes.first().tap();
			await expect(sizes.first()).toBeChecked();
			await expect(typed).toHaveValue(labels[0].split(' ')[0]!);
			await typed.fill('35');
			await typed.press('Tab');
			for (const one of await sizes.all()) await expect(one).not.toBeChecked();
			// The last one of a PDF is in MB, another setting.
			await sizes.last().tap();
			await expect(sizes.last()).toBeChecked();
			await expect(typed).toHaveValue(labels.at(-1)!.split(' ')[0]!);
		}
	});

	test(
		'a page for one size starts with it, and keeps the photo on the way to another size',
		{ tag: ['@base', '@smoke'] },
		async ({ page }) => {
			await page.setViewportSize({ width: 320, height: 568 });
			await page.goto('tools/compress-image-to-50kb');
			await expect(size(page, '50 KB')).toBeChecked();
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			await expectAccessible(page);
			await add(page, photo());
			await page.getByLabel('Format', { exact: true }).selectOption('jpeg');
			const compress = runs(page, 'Compress image');
			await compress.tap();
			const small = await save(page);
			expect(small.length).toBeLessThanOrEqual(50_000);

			await page.getByRole('link', { name: 'Compress image to 100 KB', exact: true }).tap();
			await expect(page.locator('h1')).toHaveText('Compress image to 100 KB');
			await expect(size(page, '100 KB')).toBeChecked();
			await expect(page.getByLabel('Format', { exact: true })).toHaveValue('jpeg');
			await compress.tap();
			const larger = await save(page);
			expect(larger.length).toBeGreaterThan(small.length);
			expect(larger.length).toBeLessThanOrEqual(100_000);
		}
	);

	test('the Privacy center shows its numbers two by two', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await page.goto('privacy');
		const numbers = page.locator('dl.nums > div');
		const tops = await numbers.evaluateAll((all) =>
			all.map((el) => Math.round(el.getBoundingClientRect().bottom))
		);
		expect(tops[0]).toBe(tops[1]);
		expect(tops[2]).toBe(tops[3]);
		expect(tops[2]).toBeGreaterThan(tops[0]!);
		await expect(page.getByText('Loads from Tiffin itself', { exact: true })).toBeVisible();
		await layout(page);
	});
});

test('on a small laptop, the main button stays beside options longer than the screen', async ({
	page
}) => {
	await page.setViewportSize({ width: 1366, height: 657 });
	for (const [path, name] of [
		['resize-crop', 'Resize & crop'],
		['watermark-images', 'Watermark images']
	] as const) {
		await page.goto(`tools/${path}`);
		await add(page, photo());
		await inReach(runs(page, name));
		// Scrolling the page brings the last option out from behind the button.
		const options = page.getByRole('region', { name: 'Options' });
		await options.locator('button, select, input:visible').last().click({ trial: true });
		await inReach(runs(page, name));
	}
	await runs(page, 'Watermark images').click();
	await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
});

test.describe('links with settings', () => {
	test('a copied link opens the tool the way it was set', { tag: '@base' }, async ({ page }) => {
		await page.goto('tools/compress-image');
		const copy = page.getByRole('button', { name: 'Copy link with settings' });
		await openToolMenu(page);
		await expect(page.getByRole('button', { name: 'Copy tool link' })).toBeVisible();
		await expect(copy).toHaveCount(0);
		await size(page, '50 KB').click();
		await page.getByLabel('Format', { exact: true }).selectOption('jpeg');
		await openToolMenu(page);
		const copied = await captureClipboard(page);
		await copy.click();
		await expect(page.getByText(/Files and typed text are not included/)).toBeVisible();
		const settings = '#mode=target&targetKB=50&format=jpeg';
		expect(await copied()).toBe(`${siteUrl}/tools/compress-image${settings}`);

		await page.goto('about');
		await page.goto(`tools/compress-image${settings}`);
		await expect(size(page, '50 KB')).toBeChecked();
		await expect(page.getByLabel('Format', { exact: true })).toHaveValue('jpeg');
		// Another link in the same tab, without loading the page again.
		await page.goto('tools/compress-image#mode=target&targetKB=20');
		await expect(size(page, '20 KB')).toBeChecked();
		await expect(page.getByLabel('Format', { exact: true })).toHaveValue('keep');
	});

	test('unknown and impossible values change nothing', async ({ page }) => {
		await page.goto(
			'tools/compress-image#mode=target&targetKB=99999999&format=gif&minKB=1e3&quality=%00&nothing=1&background=red'
		);
		await expect(size(page, '200 KB')).toBeChecked();
		await expect(page.getByRole('spinbutton', { name: /Minimum size/ })).toHaveValue('0');
		await expect(page.getByLabel('Format', { exact: true })).toHaveValue('keep');
		await page.getByRole('button', { name: /More options/ }).click();
		await expect(page.getByLabel('Background for JPG')).toHaveValue('#ffffff');

		// A password in a link is never used, and what protects somebody can only be made stricter.
		await page.goto('tools/protect-pdf#password=open-sesame&strip=false&printing=false');
		await expect(page.getByLabel('Allow printing')).not.toBeChecked();
		await expect(page.getByLabel('Remove metadata')).toBeChecked();
		await expect(page.getByLabel('Password to open')).toHaveValue('');
	});

	test('one that reaches an open tool keeps what was typed and what protects', async ({ page }) => {
		await page.goto('tools/protect-pdf');
		await page.getByLabel('Password to open').fill('open-sesame');
		await page.getByRole('button', { name: /More options/ }).click();
		await page.getByText('Allow printing', { exact: true }).click();
		await expect(page.getByLabel('Allow printing')).not.toBeChecked();
		await page.goto('tools/protect-pdf#copying=false');
		await expect(page.getByLabel('Allow copying text')).not.toBeChecked();
		await expect(page.getByLabel('Allow printing')).not.toBeChecked();
		await expect(page.getByLabel('Password to open')).toHaveValue('open-sesame');
	});
});

test.describe('photo size increaser', () => {
	/** A photo saved by the browser at the best quality for this many bytes. More grain leaves more to win back. */
	async function jpeg(page: Page, width: number, height: number, bytes: number, grain = 0) {
		const url = await page.evaluate(
			({ width, height, bytes, grain }) => {
				const canvas = document.createElement('canvas');
				[canvas.width, canvas.height] = [width, height];
				const draw = canvas.getContext('2d')!;
				const sky = draw.createLinearGradient(0, 0, width, height);
				sky.addColorStop(0, '#f2b38a');
				sky.addColorStop(1, '#3a5a80');
				draw.fillStyle = sky;
				draw.fillRect(0, 0, width, height);
				const image = draw.getImageData(0, 0, width, height);
				if (grain) image.data.forEach((v, i, all) => (all[i] = v + ((i * 7919) % grain)));
				draw.putImageData(image, 0, 0);
				let quality = 0.95;
				let url: string;
				do url = canvas.toDataURL('image/jpeg', (quality -= 0.05));
				while (quality > 0.1 && url.length * 0.75 > bytes);
				return url;
			},
			{ width, height, bytes, grain }
		);
		const buffer = Buffer.from(url.split(',')[1]!, 'base64');
		expect(buffer.length).toBeLessThanOrEqual(bytes);
		return { name: 'me.jpg', mimeType: 'image/jpeg', buffer };
	}
	const start = (page: Page) => runs(page, 'Photo size increaser').click();
	const results = (page: Page) => page.getByRole('region', { name: 'Results' });
	const between = ({ length }: Buffer, min: number, max: number) => {
		expect(length).toBeGreaterThanOrEqual(min * 1024);
		expect(length).toBeLessThanOrEqual(max * 1000);
	};

	test(
		'takes over a photo that stays below a minimum and reaches it, first by quality',
		{ tag: '@smoke' },
		async ({ page }) => {
			// Compress image saves at a higher quality, but never enlarges.
			await page.goto('tools/compress-image#mode=target&targetKB=50&minKB=20');
			await add(page, await jpeg(page, 120, 150, 10_000));
			await runs(page, 'Compress image').click();
			await expect(results(page)).toContainText('Below minimum');
			await results(page).locator('.next-chip').first().click();
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Photo size increaser');
			await expect(page.getByRole('region', { name: 'Input files' })).toContainText('me');
			await expect(size(page, '20 KB')).toBeChecked();
			await start(page);
			await expect(results(page)).toContainText(
				/Made larger to reach the minimum: 120 × 150 → \d+ × \d+ pixels\. This adds no detail/
			);
			await expect(results(page)).toContainText('Meets size limit');
			const larger = await save(page);
			between(larger, 20, 50);
			const { width, height } = jpegSize(larger);
			expect(width).toBeGreaterThan(120);
			expect(width / height).toBeCloseTo(0.8, 1);
			await expectAccessible(page);

			await page.getByRole('button', { name: 'Clear', exact: true }).click();
			await add(page, await jpeg(page, 400, 500, 14_000, 40));
			await start(page);
			await expect(results(page)).toContainText('Saved at a higher quality to reach the minimum');
			const better = await save(page);
			between(better, 20, 50);
			expect(jpegSize(better)).toEqual({ width: 400, height: 500 });

			// It has enough now: the very same file comes back.
			await page.getByRole('button', { name: 'Clear', exact: true }).click();
			await add(page, { name: 'ready.jpg', mimeType: 'image/jpeg', buffer: better });
			await start(page);
			await expect(results(page)).toContainText('kept the original');
			expect((await save(page)).equals(better)).toBe(true);
		}
	);

	test('keeps a signature transparent, or its width and height, and says what that costs', async ({
		page
	}) => {
		await page.goto('tools/photo-size-increaser');
		const ink = (x: number, y: number) => Math.abs(y - 30 - 18 * Math.sin(x / 9)) < 3;
		const signature = pixelPng(140, 60, (x, y) => (ink(x, y) ? [24, 40, 120, 255] : [0, 0, 0, 0]));
		await add(page, pngFile('signature.png', signature));
		await size(page, '10 KB').click();
		await start(page);
		await expect(results(page)).toContainText(/Made larger to reach the minimum: 140 × 60 →/);
		const png = await save(page);
		between(png, 10, 20);
		expect(pngSize(png).width).toBeGreaterThan(140);
		// Its corner is as empty as before, and no block of the file is just filler.
		const corner = await page.evaluate(async (b64) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
			const draw = new OffscreenCanvas(1, 1).getContext('2d')!;
			draw.drawImage(image, 0, 0);
			return draw.getImageData(0, 0, 1, 1).data[3];
		}, png.toString('base64'));
		expect(corner).toBe(0);
		expect(png.subarray(-12).toString('latin1')).toContain('IEND');

		// A switch is its label: that is what people tap.
		await page.getByText('Keep the width and height', { exact: true }).click();
		await expect(page.getByLabel('Keep the width and height')).toBeChecked();
		await start(page);
		await expect(results(page)).toContainText(/This PNG is only .*no quality to raise/);
		await page.getByLabel('Format', { exact: true }).selectOption('jpeg');
		await start(page);
		await expect(results(page)).toContainText(
			/At full quality this is only .*Turn off “Keep the width and height” to reach 10 KB/
		);
		expect(jpegSize(await save(page))).toEqual({ width: 140, height: 60 });
	});
});

test.describe('AI assistants of browsers', () => {
	// Every script then comes from the server, where the test sees it.
	test.use({ serviceWorkers: 'block' });

	interface Offered {
		name: string;
		naturalLanguageProperties?: object;
		execute(input: object): Promise<object>;
	}
	type Place = 'document' | 'window';

	/** Stands in for what such a browser gives to pages, and keeps the tools a page offers. */
	const assistant = (page: Page, place: Place) =>
		page.addInitScript((place) => {
			const offered = new Map<string, unknown>();
			const host = {
				registerTool(tool: { name: string }) {
					offered.set(tool.name, tool);
					return Promise.resolve();
				}
			};
			Object.defineProperty(window, 'offered', { value: offered });
			const [owner, key] =
				place === 'window' ? [window, 'toolManager'] : [document, 'modelContext'];
			Object.defineProperty(owner, key, { configurable: true, value: host });
		}, place);
	const tools = (page: Page) =>
		page.evaluate(() => [
			...(window as unknown as { offered: Map<string, Offered> }).offered.keys()
		]);
	const ask = (page: Page, name: string, input: object) =>
		page.evaluate(
			([name, input]) =>
				(window as unknown as { offered: Map<string, Offered> }).offered
					.get(name)!
					.execute(input) as Promise<Record<string, unknown>>,
			[name, input] as const
		);

	for (const place of ['document', 'window'] as const)
		test(
			`can find and open a tool through ${place}, and nothing more`,
			{ tag: '@base' },
			async ({ page }) => {
				await assistant(page, place);
				await page.goto('./');
				await expect.poll(() => tools(page)).toEqual(['find_tool', 'open_tool']);
				const address = new URL('tools/compress-image', baseURL).href;
				const found = await ask(page, 'find_tool', { task: 'make a photo smaller than 50 KB' });
				expect((found.tools as object[])[0]).toMatchObject({
					name: 'Compress image',
					address,
					settings: { mode: 'quality | target' }
				});
				const opened = await ask(page, 'open_tool', {
					tool: address,
					settings: { mode: 'target', targetKB: 50, format: 'gif' }
				});
				expect(opened).toEqual({
					opened: 'Compress image',
					address: `${address}#mode=target&targetKB=50`,
					settings: { mode: 'target', targetKB: 50 },
					ignored: ['format'],
					next: expect.stringMatching(/stays on their device/)
				});
				await expect(page).toHaveURL(`${address}#mode=target&targetKB=50`);
				await expect(size(page, '50 KB')).toBeChecked();

				// The person goes on. The assistant's two tools tell it nothing about that.
				await add(page, photo('passport-of-priya.png'));
				await runs(page, 'Compress image').click();
				await expect(page.getByRole('region', { name: 'Results' })).toBeVisible();
				expect(await tools(page)).toEqual(['find_tool', 'open_tool']);
				const answers = [
					await ask(page, 'find_tool', { task: 'passport of priya' }),
					await ask(page, 'open_tool', { tool: address })
				];
				expect(JSON.stringify(answers)).not.toMatch(/passport-of-priya/);
			}
		);

	test('get no code where the browser has none, and can’t break a page', async ({ page }) => {
		const scripts: Promise<string>[] = [];
		page.on('response', (response) => {
			if (response.request().resourceType() === 'script')
				scripts.push(response.text().catch(() => ''));
		});
		await page.addInitScript(() => {
			for (const owner of [Document.prototype, Navigator.prototype])
				Reflect.deleteProperty(owner, 'modelContext');
			Reflect.deleteProperty(window, 'toolManager');
		});
		await page.goto('tools/compress-image');
		await page.waitForLoadState('networkidle');
		const code = await Promise.all(scripts);
		expect(code.length).toBeGreaterThan(5);
		expect(code.filter((text) => text.includes('find_tool'))).toEqual([]);

		// One whose interface has changed. The page's own problems would fail this test (fixtures.ts).
		await page.addInitScript(() => {
			const no = () => {
				throw new TypeError('Not like this any more');
			};
			Object.defineProperty(document, 'modelContext', {
				value: { registerTool: no, waitForToolsUntil: no }
			});
		});
		await page.goto('tools/merge-pdf');
		await page.waitForLoadState('networkidle');
		await expect(runs(page, 'Merge PDF')).toBeVisible();
	});
});
