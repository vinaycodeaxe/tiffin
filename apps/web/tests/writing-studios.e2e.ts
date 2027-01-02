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
	await expect(list).toHaveValue(
		'hello@example.test\nhttps://example.test/sky\nhttps://example.test/sky?draft=1'
	);
	await page.getByLabel('Web links', { exact: true }).uncheck();
	await page.getByLabel('Hashtags', { exact: true }).check();
	const expected = '#Sun\nhello@example.test';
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
	await pick(Buffer.alloc(1_000_001, 65));
	await expect(page.getByRole('alert')).toContainText('1000 KB');
	await pick(Buffer.from([0xff, 0xff]));
	await expect(page.getByRole('alert')).toContainText('UTF-8');
	await expect(page.getByRole('button', { name: 'Download TXT' })).toHaveCount(0);
});

test('collects addresses, hashes and CVE numbers, and writes addresses safely @smoke', async ({
	page
}) => {
	await page.goto('tools/text-list-extractor');
	const clipboard = await captureClipboard(page);
	const list = page.getByLabel('Unique items', { exact: true });
	await page.getByRole('button', { name: 'Try a sample' }).click();
	// There's no phone number in the sample.
	for (const kind of ['IP addresses', 'Domains', 'File hashes', 'CVE numbers', 'Phone numbers'])
		await page.getByLabel(kind, { exact: true }).check();
	await expect(list).toHaveValue(
		[
			'billing@parcel-fee.example.net',
			'parcel-fee.example.net',
			'https://parcel-fee.example.net/pay?id=4471',
			'203.0.113.7',
			'2001:db8::7',
			'login.parcel-fee.example.net',
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
			'CVE-2014-0160',
			'security@example.org',
			'example.org',
			'https://example.org/report#phishing'
		].join('\n')
	);
	await accessibleStudio(page);
	await page.getByLabel('Write addresses so that nobody opens them by accident').check();
	await page.getByRole('button', { name: 'Copy result' }).click();
	const safe = (await clipboard())!;
	expect(safe.split('\n').slice(0, 4)).toEqual([
		'billing[@]parcel-fee[.]example[.]net',
		'parcel-fee[.]example[.]net',
		'hxxps://parcel-fee[.]example[.]net/pay?id=4471',
		'203[.]0[.]113[.]7'
	]);
	// And back: a list like that is read like ordinary addresses.
	await page.getByLabel('Your notes').fill(safe);
	await page.getByLabel('Write addresses so that nobody opens them by accident').uncheck();
	await expect(list).toHaveValue(/^billing@parcel-fee\.example\.net\n.*\nhttps:\/\/parcel-fee/);

	// Part of a page brings the addresses behind its links along. Cells of a spreadsheet also come as a picture.
	const paste = (types: Record<string, string>, isPicture = false) =>
		page.getByLabel('Your notes').evaluate(
			(el: HTMLTextAreaElement, [types, isPicture]) => {
				el.select();
				const clipboardData = new DataTransfer();
				for (const [type, data] of Object.entries(types)) clipboardData.setData(type, data);
				if (isPicture) clipboardData.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
				const event = new ClipboardEvent('paste', {
					clipboardData,
					bubbles: true,
					cancelable: true
				});
				return el.dispatchEvent(event);
			},
			[types, isPicture] as const
		);
	await page.getByLabel('Domains', { exact: true }).uncheck();
	const html =
		'<p>See <a href="https://example.org/a?b=1&amp;c=2">our page</a> or <a href="mailto:asha@example.com?subject=Hi">write</a></p>';
	expect(await paste({ 'text/html': html, 'text/plain': 'See our page or write' })).toBe(false);
	await expect(list).toHaveValue('https://example.org/a?b=1&c=2\nasha@example.com');
	expect(await paste({ 'text/plain': 'asha@example.com\t12' }, true)).toBe(true);
	await expect(page.getByRole('alert')).toHaveCount(0);
});
