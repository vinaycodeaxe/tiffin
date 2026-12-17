import type { Page } from '@playwright/test';
import { activeDownloads, captureClipboard, downloaded, expect, test } from './fixtures';
import { accessibleStudio, narrow } from './publishing';

test.beforeEach(narrow);

async function saveText(page: Page) {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download TXT' }).click()
	]);
	return (await downloaded(download)).toString('utf8');
}

test('finds repeated words and phrases in the original context and applies minimum length', async ({
	page
}) => {
	await page.goto('tools/repetition-finder');
	await page
		.getByLabel('Writing to review')
		.fill('Small steps lead home. Small steps add up. A small plan.');
	const find = page.getByRole('button', { name: 'Find repetitions' });
	const results = page.getByRole('region', { name: 'Repeated passages' });
	await find.click();
	await expect(results).toContainText('Small · 3 matches');
	await page.getByLabel('Look for').selectOption({ label: '2-word phrases' });
	await expect(results).toHaveCount(0);
	await find.press('Enter');
	await expect(results.locator('mark')).toHaveText(['Small steps', 'Small steps']);
	await expect(results.locator('p').last()).toContainText('home. Small steps add up');
	await accessibleStudio(page);
	await page.getByLabel('Minimum length in characters').fill('11');
	await find.click();
	await expect(results).toContainText('No repetitions found');
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(results).toHaveCount(0);
});

test('converts and restores styled text, with explicit clipboard and file actions', async ({
	page
}) => {
	await page.goto('tools/styled-text-converter');
	const clipboard = await captureClipboard(page);
	const source = page.getByLabel('Plain or styled text');
	const converted = page.getByLabel('Converted text');
	await source.fill('ABc 1 👩🏽‍💻 क्षि');
	const styled = '𝐀𝐁𝐜 𝟏 👩🏽‍💻 क्षि';
	await expect(converted).toHaveValue(styled);
	await expect(page.getByText(/Screen readers may skip/)).toBeVisible();
	await accessibleStudio(page);
	expect(await clipboard()).toBeNull();
	await page.getByRole('button', { name: 'Copy result' }).press('Enter');
	expect(await clipboard()).toBe(styled);
	await source.fill(styled);
	await page.getByRole('combobox', { name: 'Alphabet' }).selectOption('Plain text');
	expect(await saveText(page)).toBe('ABc 1 👩🏽‍💻 क्षि');
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(converted).toHaveValue('');
});

test('formats caption newlines and readable tags without posting or loading links', async ({
	page
}) => {
	await page.goto('tools/caption-formatter');
	const sent: string[] = [];
	page.on('request', (r) => {
		if (r.method() !== 'GET' || r.url().includes('river.example')) sent.push(r.url());
	});
	await page
		.getByLabel('Original caption')
		.fill('Hello   again\n#night_walk #NightWalk\nhttps://river.example/#NightWalk');
	await page.getByLabel('Line spacing').selectOption('spaced');
	const text = 'Hello again\n\n#NightWalk\n\nhttps://river.example/#NightWalk';
	await expect(page.getByLabel('Formatted caption')).toHaveValue(text);
	await accessibleStudio(page);
	expect(await saveText(page)).toBe(text);
	await page.getByLabel('Remove duplicate hashtags').uncheck();
	await expect(page.getByLabel('Formatted caption')).toHaveValue(
		text.replace('#NightWalk', '#NightWalk #NightWalk')
	);
	expect(sent).toEqual([]);
});

test('generates the chosen word and paragraph counts and refuses impossible ones', async ({
	page
}) => {
	await page.goto('tools/placeholder-copy-generator');
	const words = page.getByLabel('Total words');
	const paragraphs = page.getByLabel('Paragraphs', { exact: true });
	const generate = page.getByRole('button', { name: 'Generate copy' });
	await words.fill('31');
	await paragraphs.fill('3');
	await generate.click();
	const copy = await saveText(page);
	expect(copy.split('\n\n').map((p) => p.split(/\s+/).length)).toEqual([11, 10, 10]);
	await expect(page.getByLabel('Placeholder text')).toHaveValue(copy);
	await accessibleStudio(page);
	await words.fill('2');
	await generate.click();
	await expect(page.getByRole('alert')).toContainText('at least one word');
	await expect(page.getByRole('button', { name: 'Download TXT' })).toHaveCount(0);
});

test('reviews only selected note categories, revokes exports and rejects bad files', async ({
	page
}) => {
	await page.goto('tools/text-list-extractor');
	const active = await activeDownloads(page);
	const clipboard = await captureClipboard(page);
	const input = page.locator('input[type=file]');
	const list = page.getByLabel('Unique items', { exact: true });
	const notes =
		'#Sun hello@example.test #sun 2024-01-26\nhttps://example.test/sky\nhttps://example.test/sky?draft=1';
	const pick = (buffer: Buffer) =>
		input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer });
	await pick(Buffer.from(notes));
	await expect(list).toHaveValue('#Sun');
	await page.getByLabel('Web links', { exact: true }).check();
	await page.getByLabel('Email addresses', { exact: true }).check();
	const expected = '#Sun\nhello@example.test\nhttps://example.test/sky';
	await expect(list).toHaveValue(expected);
	await expect(page.getByText(/Duplicates removed: 1/)).toBeVisible();
	await accessibleStudio(page);
	expect(await active()).toBe(0);
	expect(await clipboard()).toBeNull();
	expect(await saveText(page)).toBe(expected);
	expect(await active()).toBe(1);
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(list).toHaveValue('');
	expect(await active()).toBe(0);
	await pick(Buffer.alloc(64_001, 65));
	await expect(page.getByRole('alert')).toContainText('64 KB');
	await pick(Buffer.from([0xff, 0xff]));
	await expect(page.getByRole('alert')).toContainText('UTF-8');
	await expect(page.getByRole('button', { name: 'Download TXT' })).toHaveCount(0);
});
