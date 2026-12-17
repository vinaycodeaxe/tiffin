import { activeDownloads, expect, test } from './fixtures';
import { imagePixels, readZip } from './formats';
import { accessibleStudio, matchesPreview, narrow, saveImage } from './publishing';

test.beforeEach(narrow);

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
	await expect(page.getByText(/^MOON\./)).toBeVisible();
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(source).toHaveValue('');
	await expect(groups).toHaveCount(0);
	await expect(page.getByText(/^MOON\./)).toHaveCount(0);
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
	await page.getByRole('button', { name: 'Try a practice puzzle' }).click();
	expect(await active()).toBe(0);
	await expect(panel).toContainText('Letter S');
	await page.getByRole('button', { name: 'Play once' }).press('Enter');
	await expect(panel).toContainText('Letter N');
	await expect(page.getByRole('button', { name: 'Play once' })).toBeVisible();
	await page.getByText('Show answer', { exact: true }).click();
	await expect(page.getByText(/^SUN\./)).toBeVisible();
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(panel).toHaveCount(0);
	await expect(page.getByText(/^SUN\./)).toHaveCount(0);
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
