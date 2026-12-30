import type { Page } from '@playwright/test';
import { downloaded, expect, makePng, pageCount, pngFile, test, textImage } from './fixtures';
import { expectAccessible, icoImages, imagePixels, pdfjsText, pixelPng, readZip } from './formats';
import { keepShelf } from './publishing';

const results = (page: Page) => page.getByRole('region', { name: 'Results', exact: true });
const selected = (page: Page) => page.getByRole('list', { name: 'Selected files' });

async function replaceSample(page: Page) {
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Use my own files' }).click()
	]);
	return chooser;
}

async function save(page: Page, name = 'Download') {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name, exact: true }).click()
	]);
	return downloaded(download);
}

async function sampleStayedLocal(page: Page) {
	expect(
		await page.evaluate(() => [
			sessionStorage.getItem('test:shelf-write'),
			localStorage.getItem('tiffin:stats')
		])
	).toEqual([null, null]);
	await expect(results(page).getByText('Next step')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
	await keepShelf(page);
	await page.setViewportSize({ width: 320, height: 740 });
});

test('brand batches keep artwork, palette and site paths together even with identical names', async ({
	page
}) => {
	await page.goto('recipes/brand-kit');
	await page.getByRole('button', { name: 'Try a sample logo' }).click();
	await expect(results(page).getByRole('img', { name: 'icon-192.png' })).toBeVisible();
	await sampleStayedLocal(page);
	const first = [231, 16, 90, 255] as const;
	const second = [19, 184, 139, 255] as const;
	const logos = [first, second].map((colour) =>
		pngFile(
			'mark-palette.png',
			pixelPng(512, 512, (_, y) => (y < 256 ? [...colour] : [0, 0, 0, 255]))
		)
	);
	await (await replaceSample(page)).setFiles(logos);
	await expect(selected(page).getByRole('listitem')).toHaveCount(2);
	await expect(selected(page)).not.toContainText('sample-logo');
	await expect(results(page)).toHaveCount(0);
	await page.getByRole('button', { name: 'Run on 2 files' }).click();
	const picker = results(page).getByRole('combobox', { name: 'Files in ZIP' });
	await picker.selectOption({ index: 1 });
	await expect(results(page).getByRole('img', { name: 'logo-2/icon-192.png' })).toBeVisible();
	await expect(results(page).getByRole('list', { name: 'Dominant colours' })).toContainText(
		'#13b88b'
	);
	const entries = readZip(await save(page));
	expect(entries).toHaveLength(24);
	const files = new Map(entries.map((e) => [e.name, e.data]));
	expect(files.size).toBe(24);
	for (const [i, colour] of [first, second].entries()) {
		const folder = `logo-${i + 1}/`;
		const get = (name: string) => files.get(folder + name)!;
		expect(get('mark-palette-palette.png')).toBeDefined();
		const html = get('favicon-snippet.html').toString();
		for (const link of ['favicon.ico', 'apple-touch-icon.png', 'site.webmanifest'])
			expect(html).toContain(`href="/${folder}${link}"`);
		const manifest = JSON.parse(get('site.webmanifest').toString()) as { icons: { src: string }[] };
		expect(manifest.icons.map((icon) => icon.src)).toEqual(
			['icon-192.png', 'icon-512.png', 'icon-maskable-512.png'].map((file) => `/${folder}${file}`)
		);
		for (const [size, bytes] of [
			[16, icoImages(get('favicon.ico'))[0]!.data],
			[192, get('icon-192.png')],
			[512, get('icon-512.png')]
		] as const) {
			const pixels = await imagePixels(page, bytes, [
				[size / 2, size / 4],
				[size / 2, (3 * size) / 4]
			]);
			expect(pixels).toEqual({ width: size, height: size, pixels: [colour, [0, 0, 0, 255]] });
		}
	}
});

test(
	'CSV example and real imports show actual removals, output types and syntax scope',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('recipes/csv-to-api-json');
		const check = results(page).getByRole('region', { name: 'Review output' });
		await page.getByRole('button', { name: 'Try a sample CSV' }).click();
		await expect(check).toContainText('Ticket ID,Team Name');
		await expect(check).toContainText('2 rows kept · 1 empty and 1 duplicate removed');
		await expect(check).toContainText('mixed strings and numbers in ticket_id');
		await expect(check).toContainText('JSON syntax checked, not your import schema.');
		expect(JSON.parse((await save(page)).toString())).toEqual([
			{ ticket_id: '0042', team_name: 'North' },
			{ ticket_id: 42, team_name: 'South' }
		]);
		await sampleStayedLocal(page);
		await expectAccessible(page);
		const real = {
			name: 'orders.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from('Order Code,Product\n01, Coral\n01, Coral\n02,Teal\n')
		};
		await (await replaceSample(page)).setFiles(real);
		await expect(results(page)).toHaveCount(0);
		await page.getByRole('button', { name: 'Run recipe' }).click();
		await expect(check).toContainText('2 rows kept · 0 empty and 1 duplicate removed');
		await expect(check).not.toContainText('mixed strings');
		await expect(results(page)).not.toContainText('ticket_id');
		expect(JSON.parse((await save(page)).toString())).toEqual([
			{ order_code: '01', product: 'Coral' },
			{ order_code: '02', product: 'Teal' }
		]);
	}
);

test(
	'product photos wait for Run and ZIP consent, then preserve each reviewed JPG on partial failure',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
		test.setTimeout(240_000);
		const engines: string[] = [];
		context.on('request', (r) => {
			if (/\/models\/|\/ort-[^/]+\/|u2netp/.test(r.url())) engines.push(r.url());
		});
		const downloads: string[] = [];
		page.on('download', (d) => downloads.push(d.suggestedFilename()));
		await page.goto('recipes/product-photo-pack');
		await expect(page.getByRole('main')).toContainText('The first run downloads 7.6 MB once.');
		await page.getByRole('button', { name: 'Load sample files' }).click();
		await expect(selected(page)).toContainText('berry.png');
		expect(engines).toEqual([]);
		const review = page.getByRole('region', { name: 'Files in ZIP', exact: true });
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		await expect(review).toContainText('ZIP: 2 of 2 photos', { timeout: 150_000 });
		// For somebody in another tab.
		await expect(page).toHaveTitle(/^Review before saving · /);
		expect(engines.some((url) => url.includes('u2netp'))).toBe(true);
		await expect(results(page)).toHaveCount(0);
		expect(downloads).toEqual([]);
		await sampleStayedLocal(page);
		const stopped = page.getByRole('heading', { name: 'Stopped' });
		const stop = async () => {
			const button = page.getByRole('button', { name: 'Stop', exact: true });
			// It asks when the work before took a while.
			const sure = page.getByRole('button', { name: 'Keep going' });
			// In the first half second a tap doesn't count: it could be the second one of a double tap.
			await expect(async () => {
				await button.click();
				await expect(stopped.or(sure)).toBeVisible({ timeout: 500 });
			}).toPass();
			if (await sure.isVisible()) await button.click();
			await expect(stopped).toBeVisible();
			await expect(review).toHaveCount(0);
		};
		await stop();
		// The cutouts are kept, so this leads back to the review.
		await page.getByRole('button', { name: 'Go on with step 4' }).click();
		await expect(review).toContainText('ZIP: 2 of 2 photos');
		await stop();
		await page.getByRole('button', { name: 'Clear', exact: true }).click();
		const discard = page.getByRole('group', { name: 'Clear' }).getByRole('button').first();
		const start = page.getByRole('button', { name: 'Load sample files' });
		await expect(start.or(discard)).toBeVisible();
		if (await discard.isVisible()) await discard.click();
		const image = makePng(480, 360);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pngFile('sku.png', image),
				// An unreadable photo without an <img> thumbnail (tracing tries to fetch broken blob: URLs).
				{ name: 'broken.tif', mimeType: 'image/tiff', buffer: Buffer.from([73, 73, 42, 0]) },
				pngFile('sku.png', makePng(360, 480))
			]);
		await page.getByRole('button', { name: 'Run on 3 files' }).click();
		await expect(review).toContainText('ZIP: 2 of 3 photos · 0 size warnings');
		await expect(page.getByRole('region', { name: 'Batch queue' })).toContainText('broken.tif');
		const names = ['sku-cutout-1080x1080.jpg', 'sku-cutout-1080x1080 (2).jpg'];
		await review.getByRole('button', { name: `Preview ${names[1]}` }).click();
		await expect(review.getByText(/Photo preview/)).toContainText(names[1]!);
		await expect(review.getByText(/Meets size limit/)).toHaveCount(2);
		await expectAccessible(page);
		expect(downloads).toEqual([]);
		const jpg = await save(page, `Download ${names[1]}`);
		const photo = await imagePixels(page, jpg, [[0, 0]]);
		expect(photo).toEqual({ width: 1080, height: 1080, pixels: [[255, 255, 255, 255]] });
		expect(jpg.length).toBeLessThanOrEqual(300 * 1024);
		const archive = readZip(await save(page, 'Download ZIP'));
		expect(archive.map((entry) => entry.name)).toEqual(names);
		expect(archive[1]!.data.equals(jpg)).toBe(true);
		expect(downloads).toEqual([names[1], 'product-photos.zip']);
		await expect(results(page).getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(0);
	}
);

test(
	'ordered study photos become one searchable PDF and edits invalidate the text review',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'OCR is exercised once, in Chromium');
		test.setTimeout(240_000);
		const engines: string[] = [];
		context.on('request', (r) => {
			if (/\/tesseract-|eng\.traineddata|pdf\.worker/.test(r.url())) engines.push(r.url());
		});
		await page.goto('recipes/scan-to-searchable-pdf');
		await expect(page.getByRole('main')).toContainText('Printed English only');
		await page.getByRole('button', { name: 'Load sample files' }).click();
		await page.getByRole('button', { name: 'Move plants.png up' }).click();
		await expect(selected(page).getByRole('listitem').first()).toContainText('plants.png');
		expect(engines).toEqual([]);
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		const review = results(page).getByRole('region', { name: 'Review PDF' });
		await expect(review).toContainText('Pages with text: 2/2', { timeout: 150_000 });
		expect(engines.some((url) => url.includes('eng.traineddata'))).toBe(true);
		await expect(review.locator('pre')).toContainText(/Plant/i);
		await review.getByRole('searchbox').fill('cycle');
		await expect(review.getByRole('img', { name: 'PDF page 2' })).toBeVisible();
		await expect(review.locator('pre')).toContainText(/water/i);
		await sampleStayedLocal(page);
		await expectAccessible(page);
		const pdf = await save(page);
		expect(await pageCount(pdf)).toBe(2);
		expect(await pdfjsText(pdf)).toMatch(/plant[\s\S]+water cycle/i);
		await page.getByRole('button', { name: 'Move plants.png down' }).click();
		await expect(results(page)).toHaveCount(0);
		await (
			await replaceSample(page)
		).setFiles([
			pngFile('class.png', await textImage(page, 'CLASS NOTES')),
			pngFile(
				'blank.png',
				pixelPng(400, 600, () => [255, 255, 255, 255])
			)
		]);
		const name = selected(page).getByTitle('class.png');
		await expect(name).toBeVisible();
		expect((await name.boundingBox())!.width).toBeGreaterThan(90);
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		await expect(review).toContainText('Pages with text: 1/2');
		await expect(review.locator('pre')).toContainText(/CLASS/i);
		await expect(review).not.toContainText('plants.png');
		await review
			.getByRole('combobox', { name: 'Go to page', exact: true })
			.selectOption({ index: 1 });
		await expect(review).toContainText('No selectable text on this page.');
	}
);
