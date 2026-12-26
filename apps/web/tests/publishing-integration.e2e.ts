import type { Page } from '@playwright/test';
import { activeDownloads, expect, pngFile, test } from './fixtures';
import { imagePixels, pixelPng, pngSize } from './formats';
import { choose, keepShelf, narrow, red, saveImage } from './publishing';

const studios = [
	['edit photo', 'Photo editor', 'photo-editor'],
	['compare images', 'Image comparison', 'image-comparison'],
	['gif maker', 'Images to GIF', 'images-to-gif'],
	['png to gif', 'Images to GIF', 'images-to-gif'],
	['video to gif', 'Video to GIF', 'video-to-gif'],
	['color blindness simulator', 'Colour-vision preview', 'colour-vision-preview'],
	['code screenshot', 'Code snapshot', 'code-snapshot'],
	['unicode inspector', 'Unicode inspector', 'unicode-inspector'],
	['gif to png', 'GIF frame explorer', 'gif-frame-explorer'],
	['photo viewer', 'Local image viewer', 'local-image-viewer'],
	['repeated phrases', 'Repetition finder', 'repetition-finder'],
	['word frequency', 'Repetition finder', 'repetition-finder'],
	['fancy text', 'Styled text converter', 'styled-text-converter'],
	['readable hashtags', 'Caption formatter', 'caption-formatter'],
	['lorem ipsum', 'Placeholder copy generator', 'placeholder-copy-generator'],
	['extract links', 'Text list extractor', 'text-list-extractor'],
	['url slug', 'Case converter', 'case-converter'],
	['remove line numbers', 'Clean & sort text', 'clean-sort-text'],
	['markdown outline', 'Markdown editor', 'markdown-editor'],
	['writing statistics', 'Word counter', 'word-counter'],
	['split tweets', 'Thread splitter', 'thread-splitter']
] as const;
const blue = pngFile(
	'blue.png',
	pixelPng(128, 96, () => [0, 0, 255, 255])
);
const settings = 'tiffin:tool-settings:';

test.beforeEach(narrow);

test(
	'both searches and related links find the canonical image and writing tools',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		await page.goto('tools');
		const hit = page.getByRole('region', { name: 'Search results' }).getByRole('link').first();
		for (const [query, title, slug] of studios) {
			await page.getByRole('searchbox').fill(query);
			await expect(hit).toContainText(title);
			await expect(hit).toHaveAttribute('href', new URL(`tools/${slug}`, baseURL).pathname);
		}
		await page.keyboard.press('ControlOrMeta+k');
		const palette = page.getByRole('dialog');
		const search = palette.getByRole('combobox');
		for (const [query, title] of studios) {
			await search.fill(query);
			await expect(palette.getByRole('option').first()).toContainText(title);
		}
		await search.press('Enter');
		await expect(page.getByLabel('Thread text')).toBeVisible();
		const related = page.getByRole('region', { name: 'Related tools' });
		await related.getByRole('link', { name: /^Code snapshot/ }).click();
		await expect(page).toHaveURL(`${baseURL}tools/code-snapshot`);
		await expect(page.getByRole('textbox', { name: 'Source code' })).toHaveValue('');
		const active = await activeDownloads(page);
		await page.getByRole('textbox', { name: 'Source code' }).fill('const sample = 12;');
		await saveImage(page);
		expect(await active()).toBe(1);
		await related.getByRole('link', { name: /^Thread splitter/ }).click();
		await expect(page.getByLabel('Thread text')).toBeVisible();
		expect(await active()).toBe(0);
	}
);

async function saved(page: Page) {
	return page.evaluate(
		(prefix) =>
			Object.fromEntries(
				Object.keys(localStorage)
					.filter((key) => key.startsWith(prefix))
					.map((key) => [
						key.slice(prefix.length),
						JSON.parse(localStorage.getItem(key)!) as unknown
					])
			),
		settings
	);
}

test(
	'keeps handoffs and drafts temporary; only explicit display choices survive',
	{ tag: '@base' },
	async ({ page }) => {
		await keepShelf(page);
		const requests: string[] = [];
		page.on('request', (r) => {
			if (r.method() !== 'GET' || /PrivateOrchid|private-proof|example\.test/.test(r.url()))
				requests.push(r.url());
		});
		const privatePhoto = { ...red, name: 'private-proof.png' };
		const main = page.getByRole('main');
		const pick = main.locator('input[type=file]').first();
		const save = page.getByRole('button', { name: 'Save settings', exact: true });
		await page.goto('./');
		await pick.setInputFiles([privatePhoto, blue]);
		await choose(main, 'Image comparison');
		await expect(page.getByRole('region', { name: 'Pixel differences' })).toContainText(
			'12,288 of 12,288 pixels changed'
		);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /^Photo editor/ })
			.click();
		await expect(page.getByRole('region', { name: 'Add a photo' })).toBeVisible();
		// There's nothing to export yet.
		await expect(page.getByRole('combobox', { name: 'Flattened format' })).toHaveCount(0);
		await pick.setInputFiles(privatePhoto);
		await page.getByLabel('Text layer').fill('PrivateOrchid');
		await page.getByRole('button', { name: 'Add text' }).click();
		await page.getByRole('combobox', { name: 'Flattened format' }).selectOption('jpeg');
		const jpeg = await saveImage(page, 'Download JPEG');
		expect(await imagePixels(page, jpeg, [])).toMatchObject({ width: 128, height: 96 });
		expect(await saved(page)).toEqual({});
		await save.click();
		await page.goto('tools/colour-vision-preview');
		await pick.setInputFiles(privatePhoto);
		await page.getByLabel(/Up to 12 HEX/).fill('#bead12');
		await expect(page.getByText('Protanopia preview ready')).toBeVisible();
		await page.goto('tools/images-to-gif');
		await pick.setInputFiles([privatePhoto, blue]);
		await page.getByLabel('Frame 1 delay (ms)').fill('730');
		await page.getByLabel('Loop forever').uncheck();
		await page.getByRole('button', { name: 'Make GIF' }).click();
		await expect(page.getByText(/GIF ready/)).toBeVisible();
		await save.click();
		await page.goto('./');
		const note = 'PrivateOrchid https://example.test/local';
		await pick.setInputFiles({
			name: 'private-proof.txt',
			mimeType: 'text/plain',
			buffer: Buffer.from(note)
		});
		await choose(main, 'Code snapshot');
		await expect(page.getByRole('textbox', { name: 'Source code' })).toHaveValue(note);
		await page.getByRole('radio', { name: 'Light', exact: true }).click();
		await page.getByLabel('Line numbers').uncheck();
		await page.getByLabel('Wrap long lines').uncheck();
		await save.click();
		expect(await saved(page)).toEqual({
			'image.photo-editor': { format: 'jpeg' },
			'image.to-gif': { loop: false },
			'dev.code-snapshot': { palette: 'light', lineNumbers: false, wrap: false }
		});
		await page.reload();
		await expect(page.getByRole('textbox', { name: 'Source code' })).toHaveValue('');
		await expect(page.getByRole('radio', { name: 'Light', exact: true })).toBeChecked();
		await expect(page.getByLabel('Line numbers')).not.toBeChecked();
		await expect(page.getByLabel('Wrap long lines')).not.toBeChecked();
		await page.getByRole('button', { name: 'Remove saved settings' }).click();
		expect(Object.keys(await saved(page))).toHaveLength(2);
		await page.goto('tools/photo-editor');
		await expect(page.getByRole('region', { name: 'Add a photo' })).toBeVisible();
		await pick.setInputFiles(privatePhoto);
		await expect(page.getByRole('combobox', { name: 'Flattened format' })).toHaveValue('jpeg');
		await page.goto('tools/images-to-gif');
		await expect(page.getByRole('region', { name: 'Frame sequence' })).toHaveCount(0);
		await pick.setInputFiles([privatePhoto, blue]);
		await expect(page.getByLabel('Loop forever')).not.toBeChecked();
		await page.goto('tools/thread-splitter');
		await page.getByLabel('Thread text').fill(note);
		await page.getByRole('button', { name: 'Split thread' }).click();
		await page.getByLabel('Post 1 text').fill(`Edited ${note}`);
		expect(new URL(page.url()).search + new URL(page.url()).hash).toBe('');
		expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
			/PrivateOrchid|private-proof|example\.test|bead12|blob:|data:image/
		);
		expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
		expect(await page.evaluate(() => sessionStorage.getItem('test:shelf-write'))).toBeNull();
		await page.goto('privacy');
		const shelf = page.getByRole('listitem').filter({ hasText: 'Shelf' });
		await expect(shelf).toContainText('Kept between visits');
		await expect(shelf).toContainText('(0,');
		await page.getByRole('button', { name: 'Clear saved tool settings' }).click();
		expect(await saved(page)).toEqual({});
		expect(requests).toEqual([]);
	}
);

test('results transfer the whole pair once without duplicating or clearing existing shelf files', async ({
	page,
	browserName
}) => {
	await keepShelf(page);
	await page.goto('tools/convert-image');
	await page.locator('input[type=file]').first().setInputFiles([red, blue]);
	await page.getByRole('radio', { name: 'PNG' }).click();
	await page.getByRole('button', { name: 'Convert image · 2 files' }).click();
	const results = page.getByRole('region', { name: 'Results' });
	await choose(results, 'Images to GIF');
	await expect(page.getByRole('spinbutton')).toHaveCount(2);
	await page.getByRole('button', { name: 'Clear all' }).click();
	await expect(page.getByRole('spinbutton')).toHaveCount(0);
	await page
		.getByRole('navigation', { name: 'Footer' })
		.getByRole('link', { name: 'Privacy center' })
		.click();
	const shelf = page.getByRole('listitem').filter({ hasText: 'Shelf' });
	await expect(shelf).toContainText('(4,');
	if (browserName === 'chromium') {
		await page.reload();
		await expect(shelf).toContainText('(4,');
	}
});

test('blocked settings storage is visible and does not prevent a local download', async ({
	page
}) => {
	await page.addInitScript(() => {
		Object.defineProperty(window, 'localStorage', {
			get: () => {
				throw new DOMException('Blocked', 'SecurityError');
			}
		});
	});
	await page.goto('tools/code-snapshot');
	await expect(page.getByRole('alert')).toContainText('Could not read saved settings');
	await page.getByRole('button', { name: 'Save settings' }).click();
	await expect(page.getByRole('alert')).toContainText('Could not save settings');
	await page.getByRole('textbox', { name: 'Source code' }).fill('const flower = "orchid";');
	expect(pngSize(await saveImage(page)).height).toBeGreaterThan(0);
});

test(
	'all six studios work again from the service worker after clearing the HTTP cache',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(
			browserName !== 'chromium',
			'Clearing the ordinary browser cache requires Chromium CDP.'
		);
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		const pick = page.locator('input[type=file]').first();
		const png = page.getByRole('button', { name: 'Download PNG' });
		async function useStudios() {
			await page.goto('tools/photo-editor');
			await pick.setInputFiles(red);
			await expect(png).toBeEnabled();
			await page.goto('tools/image-comparison');
			await pick.setInputFiles([red, blue]);
			await expect(page.getByRole('region', { name: 'Pixel differences' })).toContainText(
				'12,288 of 12,288 pixels changed'
			);
			await page.goto('tools/images-to-gif');
			await pick.setInputFiles([red, blue]);
			await page.getByRole('button', { name: 'Make GIF' }).click();
			await expect(page.getByText(/GIF ready · 2 frames/)).toBeVisible();
			await page.goto('tools/colour-vision-preview');
			await pick.setInputFiles(red);
			await expect(page.getByText('Protanopia preview ready')).toBeVisible();
			await page.goto('tools/code-snapshot');
			await page.getByRole('textbox', { name: 'Source code' }).fill('let local = true;');
			await expect(png).toBeEnabled();
			await page.goto('tools/thread-splitter');
			await page.getByLabel('Thread text').fill('An offline draft.');
			await page.getByRole('button', { name: 'Split thread' }).click();
			await expect(page.getByLabel('Post 1 text')).toHaveValue('An offline draft.');
		}
		await useStudios();
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await context.setOffline(true);
		await useStudios();
		await context.setOffline(false);
	}
);
