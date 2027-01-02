import { activeDownloads, expect, pngFile, test } from './fixtures';
import { imagePixels, pixelPng, readZip } from './formats';
import {
	accessibleStudio,
	choose,
	keepShelf,
	matchesPreview,
	narrow,
	red,
	saveImage
} from './publishing';

test.beforeEach(narrow);

test('browses local images by keyboard, zooms without resampling and clears the set', async ({
	page
}) => {
	await page.goto('tools/local-image-viewer');
	const picker = page.locator('input[type=file]');
	const blue = pngFile(
		'blue.png',
		pixelPng(190, 90, () => [0, 0, 255, 255])
	);
	await picker.setInputFiles([red, blue, pngFile('bad.png', Buffer.from('no pixels'))]);
	const panel = page.getByRole('region', { name: 'Selected images' });
	await expect(panel).toContainText('red.png · 128 × 96 px');
	await page.keyboard.press('ArrowRight');
	await expect(panel).toContainText('blue.png · 190 × 90 px');
	const picture = panel.locator('.viewport img');
	await panel.getByRole('button', { name: 'Zoom in' }).click();
	await expect(panel).toContainText('200%');
	expect(
		await picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.clientWidth])
	).toEqual([190, 380]);
	await accessibleStudio(page);
	await page.keyboard.press('ArrowLeft');
	await expect(panel).toContainText('red.png · 128 × 96 px · Fit');
	await page.keyboard.press('ArrowRight');
	await expect(picture).toHaveJSProperty('naturalWidth', 190);
	await panel.getByRole('button', { name: 'Next', exact: true }).click();
	await expect(panel.getByRole('alert')).toContainText('Choose a still');
	await expect(picture).toHaveCount(0);
	await panel.getByRole('button', { name: 'Previous' }).click();
	await expect(picture).toHaveJSProperty('naturalWidth', 190);
	await picker.setInputFiles(Array.from({ length: 41 }, () => red));
	await expect(panel.getByRole('alert')).toContainText('40 images');
	await expect(picture).toHaveCount(0);
	await panel.getByRole('button', { name: 'Clear set' }).click();
	await expect(panel).toHaveCount(0);
});

test('shows joined characters, invisible boundaries and a local Unicode puzzle @smoke', async ({
	page
}) => {
	await page.goto('tools/unicode-inspector');
	const source = page.getByLabel('Text to inspect');
	const groups = page.getByRole('region', { name: 'Character boundaries' });
	await source.fill('e\u0301👩🏽‍💻\u200b');
	await expect(groups.getByRole('listitem')).toHaveCount(3);
	await expect(groups).toContainText('3 graphemes · 7 code points · 10 UTF-16 units');
	await expect(groups).toContainText('Combining acute accent');
	await expect(groups).toContainText('Zero width joiner');
	await expect(groups).toContainText('\\u{1F4BB}');
	await expect(groups).toContainText('Zero width space');
	await accessibleStudio(page);
	await page.locator('input[type=file]').setInputFiles({
		name: 'spaces.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('\ufeff \r\n\t')
	});
	await expect(groups).toContainText('U+FEFF');
	await expect(groups).toContainText('U+000D');
	await expect(groups).toContainText('Tab');
	await source.fill('🌷'.repeat(2001));
	await expect(page.getByRole('alert')).toContainText('8 KB');
	await page.getByRole('button', { name: 'Try a practice puzzle' }).press('Enter');
	await expect(groups.getByText('Combining dot above')).toHaveCount(4);
	await page.getByText('Show answer', { exact: true }).click();
	await expect(page.locator('.publishing details[open]')).toContainText('MOON.');
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(source).toHaveValue('');
	await expect(groups).toHaveCount(0);
	await expect(page.getByText('Show answer', { exact: true })).toHaveCount(0);
});

// Two-pixel patches on a four-pixel screen. Each LZW stream is clear, first, second, end.
function patches() {
	const frame = (x: number, a: number, b: number, dispose: number, delay: number) => [
		0x21,
		0xf9,
		4,
		(dispose << 2) | 1,
		delay,
		0,
		0,
		0,
		0x2c,
		x,
		0,
		0,
		0,
		2,
		0,
		1,
		0,
		0,
		2,
		2,
		4 | (a << 3) | (b << 6),
		10,
		0
	];
	return Buffer.from([
		...Buffer.from('GIF89a'),
		4,
		0,
		1,
		0,
		0x81,
		0,
		0,
		0,
		0,
		0,
		255,
		0,
		0,
		0,
		255,
		0,
		0,
		0,
		255,
		...frame(0, 1, 3, 1, 12),
		...frame(0, 2, 0, 3, 23),
		...frame(1, 3, 2, 2, 34),
		...frame(2, 0, 2, 1, 0),
		0x3b
	]);
}

test('composites transparent GIF patches and exports the original full pixels to PNG and ZIP @smoke', async ({
	page
}) => {
	await page.goto('tools/gif-frame-explorer');
	const panel = page.getByRole('region', { name: 'GIF frames' });
	await page
		.locator('input[type=file]')
		.setInputFiles({ name: 'tiles.gif', mimeType: 'image/gif', buffer: patches() });
	await expect(panel).toContainText('Frame 1 of 4');
	await expect(panel).toContainText('Original delay: 120 ms');
	await accessibleStudio(page);
	await expect(panel).toContainText('Frame 1 of 4');
	await page.getByRole('button', { name: 'Next frame' }).press('Enter');
	await expect(panel).toContainText('Original delay: 230 ms');
	await expect(panel).toContainText('Disposal 3: Restore previous');
	const active = await activeDownloads(page);
	const png = await saveImage(page);
	await matchesPreview(page, png);
	await page.getByRole('slider', { name: 'Frame number' }).press('ArrowRight');
	await expect(panel).toContainText('Disposal 2: Restore background');
	await expect(panel).toContainText('Original delay: 340 ms');
	const files = readZip(await saveImage(page, 'Download all as ZIP'));
	expect(files.map((f) => f.name)).toEqual([
		'frame-001.png',
		'frame-002.png',
		'frame-003.png',
		'frame-004.png'
	]);
	const r = [255, 0, 0, 255],
		g = [0, 255, 0, 255],
		b = [0, 0, 255, 255],
		t = [0, 0, 0, 0];
	const expected = [
		[r, b, t, t],
		[g, b, t, t],
		[r, b, g, t],
		[r, t, t, g]
	];
	const points: [number, number][] = [
		[0, 0],
		[1, 0],
		[2, 0],
		[3, 0]
	];
	expect((await imagePixels(page, png, points)).pixels).toEqual(expected[1]);
	for (const [i, file] of files.entries()) {
		expect(await imagePixels(page, file.data, points)).toEqual({
			width: 4,
			height: 1,
			pixels: expected[i]
		});
	}
	await page.getByRole('button', { name: 'Next frame' }).click();
	await expect(panel).toContainText('Original delay: 0 ms');
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	expect(await active()).toBe(0);
	await page.getByRole('button', { name: 'Try a practice puzzle' }).click();
	await expect(panel).toContainText('Letter S');
	await page.getByRole('button', { name: 'Play once' }).press('Enter');
	await expect(panel).toContainText('Letter N');
	await expect(page.getByRole('button', { name: 'Play once' })).toBeVisible();
	await page.getByText('Show answer', { exact: true }).click();
	await expect(page.locator('.publishing details[open]')).toContainText('SUN.');
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(panel).toHaveCount(0);
	await expect(page.getByText('Show answer', { exact: true })).toHaveCount(0);
});

test('rejects invalid replacements, including oversized logical screens', async ({ page }) => {
	await page.goto('tools/gif-frame-explorer');
	await page.getByRole('button', { name: 'Try a practice puzzle' }).click();
	await expect(page.locator('.publishing canvas')).toBeVisible();
	const pick = (buffer: Buffer) =>
		page
			.locator('input[type=file]')
			.setInputFiles({ name: 'bad.gif', mimeType: 'image/gif', buffer });
	await pick(Buffer.from('not an image'));
	await expect(page.getByRole('alert')).toContainText('Choose a GIF');
	await expect(page.getByRole('button', { name: 'Download PNG' })).toHaveCount(0);
	const large = patches();
	large.writeUInt16LE(4097, 6);
	await pick(large);
	await expect(page.getByRole('alert')).toContainText('GIF too large');
	await expect(page.locator('.publishing canvas')).toHaveCount(0);
});

test(
	'consumes temporary Home handoffs once, without shelf writes, recents or puzzle URLs',
	{ tag: '@base' },
	async ({ page }) => {
		await keepShelf(page);
		const sent: string[] = [];
		const downloads: string[] = [];
		page.on('request', (r) => {
			if (r.method() !== 'GET' || /QuietCanal|local-proof|MOON|Slow.letters/.test(r.url()))
				sent.push(r.url());
		});
		page.on('download', (d) => downloads.push(d.suggestedFilename()));
		const main = page.getByRole('main');
		const pick = main.locator('input[type=file]').first();
		const note = '#QuietCanal 👩🏽‍💻';
		for (const [title, label] of [
			['Repetition finder', 'Writing to review'],
			['Styled text converter', 'Plain or styled text'],
			['Caption formatter', 'Original caption'],
			['Text list extractor', 'Your notes'],
			['Unicode inspector', 'Text to inspect']
		] as const) {
			await page.goto('./');
			await pick.setInputFiles({
				name: 'local-proof.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from(note)
			});
			await choose(main, title);
			await expect(page.getByLabel(label)).toHaveValue(note);
			expect(new URL(page.url()).search + new URL(page.url()).hash).toBe('');
		}
		await page.getByRole('button', { name: 'Try a practice puzzle' }).click();
		await page.getByText('Show answer', { exact: true }).click();
		await expect(page).toHaveURL(/\/tools\/unicode-inspector$/);
		await page.goto('./');
		await pick.setInputFiles([{ ...red, name: 'local-proof.png' }, red]);
		await choose(main, 'Local image viewer');
		await expect(page.getByRole('img', { name: 'local-proof.png' })).toBeVisible();
		await page.reload();
		await expect(page.getByText('Add images', { exact: true })).toBeVisible();
		await expect(page.getByRole('img', { name: 'local-proof.png' })).toHaveCount(0);
		await page.goto('./');
		await pick.setInputFiles({ name: 'local-proof.gif', mimeType: 'image/gif', buffer: patches() });
		await choose(main, 'GIF frame explorer');
		await expect(page.getByRole('heading', { name: 'Frame 1 of 4' })).toBeVisible();
		await page.getByRole('button', { name: 'Clear', exact: true }).click();
		await page.getByRole('button', { name: 'Try a practice puzzle' }).click();
		await page.getByRole('button', { name: 'Next frame' }).click();
		await expect(page).toHaveURL(/\/tools\/gif-frame-explorer$/);
		expect(downloads).toEqual([]);
		const active = await activeDownloads(page);
		await saveImage(page);
		expect(await active()).toBe(1);
		const related = page.getByRole('region', { name: 'Related tools' });
		await related.getByRole('link', { name: /^Unicode inspector/ }).click();
		await expect(page.getByLabel('Text to inspect')).toHaveValue('');
		expect(await active()).toBe(0);
		await related.getByRole('link', { name: /^Audio visualiser/ }).click();
		await expect(page.getByRole('button', { name: 'Try a puzzle' })).toBeVisible();
		await related.getByRole('link', { name: /^GIF frame explorer/ }).click();
		await expect(page.getByRole('button', { name: 'Try a practice puzzle' })).toBeVisible();
		await expect(page.locator('.publishing canvas')).toHaveCount(0);
		await related.getByRole('link', { name: /^Images to GIF/ }).click();
		await related.getByRole('link', { name: /^GIF frame explorer/ }).click();
		await expect(page).toHaveURL(/\/tools\/gif-frame-explorer$/);
		await page.goto('tools/placeholder-copy-generator');
		await page.getByRole('button', { name: 'Generate copy' }).click();
		expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
			/QuietCanal|local-proof|MOON|Slow letters|painted houses|blob:|data:image/
		);
		expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
		expect(await page.evaluate(() => sessionStorage.getItem('test:shelf-write'))).toBeNull();
		expect(sent).toEqual([]);
	}
);

test('uses a text result in the inspector without duplicating or clearing the source shelf', async ({
	page
}) => {
	await keepShelf(page);
	await page.goto('tools/case-converter');
	await page.getByLabel('Your text').fill('blue sky 🌤️');
	await page.getByRole('button', { name: 'Case converter', exact: true }).click();
	await choose(page.getByRole('region', { name: 'Results' }), 'Unicode inspector');
	await expect(page.getByLabel('Text to inspect')).toHaveValue('Blue Sky 🌤️');
	await expect(page.getByText('Variation selector', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await page
		.getByRole('navigation', { name: 'Footer' })
		.getByRole('link', { name: 'Privacy center' })
		.click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(1,');
});

test(
	'repeats file puzzles and writing tasks offline with only the service-worker cache',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Clearing the browser cache requires Chromium CDP.');
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		const practice = page.getByRole('button', { name: 'Try a practice puzzle' });
		async function useTools() {
			await page.goto('tools/unicode-inspector');
			await practice.click();
			await expect(page.getByText('Combining dot above', { exact: true })).toHaveCount(4);
			await page.goto('tools/gif-frame-explorer');
			await practice.click();
			expect(readZip(await saveImage(page, 'Download all as ZIP'))).toHaveLength(5);
			await page.goto('tools/local-image-viewer');
			await page.locator('input[type=file]').setInputFiles(red);
			await expect(page.locator('.viewport img')).toHaveJSProperty('naturalWidth', 128);
			await page.goto('tools/repetition-finder');
			await page.getByLabel('Writing to review').fill('morning morning');
			await page.getByRole('button', { name: 'Find repetitions' }).click();
			await expect(page.locator('.publishing mark')).toHaveCount(2);
			await page.goto('tools/styled-text-converter');
			await page.getByLabel('Plain or styled text').fill('AB');
			await expect(page.getByLabel('Converted text')).toHaveValue('𝐀𝐁');
			await page.goto('tools/caption-formatter');
			await page.getByLabel('Original caption').fill('#blue_sky #BlueSky');
			await expect(page.getByLabel('Formatted caption')).toHaveValue('#BlueSky');
			await page.goto('tools/placeholder-copy-generator');
			await page.getByRole('button', { name: 'Generate copy' }).click();
			await expect(page.getByLabel('Placeholder text')).toHaveValue(/painted houses/);
			await page.goto('tools/text-list-extractor');
			await page.getByLabel('Your notes').fill('memo #Blue #blue');
			await page.getByLabel('Hashtags', { exact: true }).check();
			await expect(page.getByLabel('Unique items')).toHaveValue('#Blue');
			await page.goto('tools/clean-sort-text');
			await page.getByLabel('Your text').fill('“clean”');
			await page.getByRole('button', { name: /More options/ }).click();
			await page.getByText('Replace smart quotes with straight quotes').click();
			await expect(page.getByLabel('Result preview')).toHaveValue('"clean"');
			await page.goto('tools/case-converter');
			await page.getByLabel('Your text').fill('River path');
			await page.getByRole('button', { name: 'path/case', exact: true }).click();
			await expect(page.getByLabel('Result preview')).toHaveValue('river/path');
			await page.goto('tools/word-counter');
			await page.getByLabel('Your text').fill('River\npath');
			await page.getByRole('button', { name: /More options/ }).click();
			await page.getByText('Line and paragraph detail', { exact: true }).click();
			await expect(page.getByRole('region', { name: 'Live counts' })).toContainText(
				'2 lines · 0 blank'
			);
			await page.goto('tools/markdown-editor');
			await page.getByLabel(/^Markdown/).fill('## Offline notes');
			await page.getByText('Outline & links', { exact: true }).click();
			await expect(page.getByRole('navigation', { name: 'Document outline' })).toContainText(
				'Offline notes'
			);
		}
		await useTools();
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await context.setOffline(true);
		await useTools();
		await context.setOffline(false);
	}
);
