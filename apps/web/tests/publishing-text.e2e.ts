import { activeDownloads, captureClipboard, expect, test } from './fixtures';
import { imagePixels, pngSize } from './formats';
import { accessibleStudio, matchesPreview, narrow, saveImage } from './publishing';

test.beforeEach(narrow);

test('renders plain, indented code without loading its links or running the text', async ({
	page
}) => {
	const requests: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('fictional-preview')) requests.push(r.url());
	});
	await page.goto('tools/code-snapshot');
	const title = await page.title();
	const source = page.getByRole('textbox', { name: 'Source code' });
	const save = page.getByRole('button', { name: 'Download PNG' });
	await expect(save).toBeDisabled();
	await page.locator('input[type=file]').setInputFiles({
		name: 'bad.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from([0xff, 0xfe, 0xff])
	});
	await expect(page.getByRole('alert')).toContainText('UTF-8');
	const code = `Hello\n    Hello\n\tHello\n\ndocument.title = 'Fictional preview';\n<img src="fictional-preview.png">`;
	await source.evaluate((element, value) => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File([value], 'example.txt', { type: 'text/plain' }));
		element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
	}, code);
	await expect(source).toHaveValue(code);
	await expect(page.getByText(/6 rows/)).toBeVisible();
	const active = await activeDownloads(page);
	const numbered = await saveImage(page);
	await matchesPreview(page, numbered);
	await page.getByRole('checkbox', { name: 'Line numbers' }).uncheck();
	const png = await saveImage(page);
	await matchesPreview(page, png);
	const columns: [number, number][] = [];
	for (const y of [45, 79, 113]) for (let x = 10; x < 160; x++) columns.push([x, y]);
	const plain = await imagePixels(page, png, columns);
	const firstInk = (row: number) =>
		plain.pixels.slice(row * 150, (row + 1) * 150).findIndex(([r]) => r! > 180);
	expect(firstInk(0)).toBeGreaterThan(0);
	expect(firstInk(1) - firstInk(0)).toBeGreaterThan(35);
	expect(firstInk(2)).toBe(firstInk(1));
	expect((await imagePixels(page, numbered, [])).width).toBeGreaterThan(plain.width);
	expect(await page.title()).toBe(title);
	expect(requests).toEqual([]);
	const wrap = page.getByRole('checkbox', { name: 'Wrap long lines' });
	await wrap.uncheck();
	await source.fill('x');
	await expect(page.getByText(/\b1 row\b/)).toBeVisible();
	const single = pngSize(await saveImage(page));
	await source.fill('x'.repeat(500));
	await expect(page.getByRole('alert')).toContainText('too wide');
	await expect(save).toBeDisabled();
	await wrap.check();
	await expect(save).toBeEnabled();
	const wrapped = await saveImage(page);
	await matchesPreview(page, wrapped);
	const { width, height } = pngSize(wrapped);
	expect(height).toBeGreaterThan(single.height);
	// Font widths vary. Check for ink with room on both sides of the first and last rows.
	for (const y of [single.height / 2, height - single.height / 2]) {
		const row = await imagePixels(
			page,
			wrapped,
			Array.from({ length: width }, (_, x) => [x, y])
		);
		const ink = row.pixels.map(([r]) => r! > 180);
		expect(ink.indexOf(true)).toBeGreaterThan(0);
		expect(ink.lastIndexOf(true)).toBeLessThan(width - 1);
	}
	expect(await active()).toBeGreaterThan(0);
	await accessibleStudio(page);
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(page.locator('.publishing canvas')).toHaveCount(0);
	await expect(source).toHaveValue('');
	await expect(save).toBeDisabled();
	expect(await active()).toBe(0);
});

test('keeps links and graphemes intact and copies numbered edits without posting', async ({
	page
}) => {
	await page.goto('tools/thread-splitter');
	const clipboard = await captureClipboard(page);
	const source = page.getByRole('textbox', { name: 'Thread text' });
	const limit = page.getByRole('spinbutton', { name: 'Character limit per post' });
	const split = page.getByRole('button', { name: 'Split thread' });
	const url = 'https://example.test/rose';
	const text = `${'👩🏽‍💻'.repeat(24)} Read ${url}  today.`;
	await source.fill(text);
	await limit.fill('24');
	await split.click();
	await expect(page.getByRole('alert')).toContainText('A link cannot fit');
	await expect(source).toHaveValue(text);
	await limit.fill('34');
	await split.press('Enter');
	const posts = page.getByRole('region', { name: 'Numbered posts' }).getByRole('textbox');
	await expect(posts).toHaveCount(3);
	const bodies = await posts.evaluateAll((els: HTMLTextAreaElement[]) => els.map((el) => el.value));
	expect(bodies.join('')).toBe(text);
	expect(bodies[1]).toContain(url);
	await posts.first().fill('🌱'.repeat(31));
	await expect(page.getByRole('alert')).toContainText('1 over the limit');
	const copy = page.getByRole('button', { name: 'Copy post 1' });
	await expect(copy).toBeDisabled();
	const all = page.getByRole('button', { name: 'Copy all' });
	await expect(all).toBeDisabled();
	await posts.first().fill('🌱'.repeat(30));
	await expect(source).toHaveValue('🌱'.repeat(30) + bodies.slice(1).join(''));
	await accessibleStudio(page);
	await copy.click();
	expect(await clipboard()).toBe(`1/3 ${'🌱'.repeat(30)}`);
	await all.click();
	expect(await clipboard()).toBe(`1/3 ${'🌱'.repeat(30)}\n\n2/3 ${bodies[1]}\n\n3/3 ${bodies[2]}`);
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(posts).toHaveCount(0);
	await expect(source).toHaveValue('');
});

test('preserves whitespace but never copies a numbering-only post, including after an edit', async ({
	page
}) => {
	await page.goto('tools/thread-splitter');
	const source = page.getByRole('textbox', { name: 'Thread text' });
	const original = 'Hello     world';
	await source.fill(original);
	await page.getByRole('spinbutton').fill('9');
	await page.getByRole('button', { name: 'Split thread' }).click();
	const second = page.getByRole('textbox', { name: 'Post 2 text' });
	await expect(source).toHaveValue(original);
	await expect(second).toHaveValue('     ');
	const copy = page.getByRole('button', { name: 'Copy post 2' });
	const all = page.getByRole('button', { name: 'Copy all' });
	await expect(page.getByRole('alert')).toContainText('Post 2 is blank or only whitespace');
	await expect(copy).toBeDisabled();
	await expect(all).toBeDisabled();
	await second.fill(' new ');
	await expect(copy).toBeEnabled();
	await expect(all).toBeEnabled();
	await second.fill(' \n\t ');
	await expect(page.getByText(/Review posts before copying/)).toBeVisible();
	await expect(page.getByRole('alert')).toContainText('Post 2 is blank or only whitespace');
	await expect(source).toHaveValue('Hello \n\t world');
	await expect(copy).toBeDisabled();
	await expect(all).toBeDisabled();
});
