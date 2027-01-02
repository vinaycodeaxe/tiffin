import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
/** 30 small files from other programs, one after the other. */
const parts = gunzipSync(
	readFileSync(new URL('../../../packages/tools/test/fixtures/parts/parts.bin.gz', import.meta.url))
);

test.beforeEach(narrow);

test('hex editor: what bytes mean, files inside, search, changes and a saved copy', async ({
	page
}) => {
	await page.goto('tools/hex-editor');
	const clipboard = await captureClipboard(page);
	await layout(page);
	await button(page, 'Try a sample').click();
	const grid = page.getByRole('application', { name: 'Bytes of example.bin' });
	const chosen = page.locator('.state');
	const go = async (to: string) => {
		const field = page.getByRole('textbox', { name: 'Go to offset' });
		await field.fill(to);
		await field.press('Enter');
	};
	await go('10');
	await expect(page.getByRole('row', { name: /^uint32/ })).toContainText('1798848000');
	await expect(page.getByRole('row', { name: /^Unix \(s\)/ })).toContainText(
		'2027-01-02 00:00:00 UTC'
	);
	await layout(page);

	// Typed digits make bytes, and one step back takes both of them.
	await grid.focus();
	await page.keyboard.type('ff0a');
	await page.keyboard.press('ArrowLeft');
	await expect(page.getByRole('row', { name: /^uint8/ })).toContainText('10');
	await page.keyboard.press('ControlOrMeta+z');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(page.getByRole('row', { name: /^uint8/ })).toContainText('0');
	await go('100-10F');
	await expect(chosen).toContainText('Chosen: 16 bytes');
	await page.getByRole('combobox', { name: 'Format' }).selectOption('text');
	await button(page, 'Copy').click();
	await expect.poll(clipboard).toBe('This is an examp');

	await tab(page, 'Find');
	await page.getByRole('searchbox', { name: 'Find' }).fill('EXAMPLE');
	await button(page, 'Find').click();
	await expect(page.getByText('Found: 7')).toBeVisible();
	await button(page, 'Next match').click();
	await expect(chosen).toContainText('0x1F4');

	await tab(page, 'Randomness');
	await button(page, /^Compressed or encrypted 3030/).click();
	await expect(chosen).toContainText('0x3030');
	await layout(page);

	await tab(page, 'Files inside');
	const [picture] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save this part: PNG 1480').click()
	]);
	expect(picture.suggestedFilename()).toBe('example-1480.png');
	expect((await downloaded(picture)).subarray(1, 4).toString()).toBe('PNG');

	await tab(page, 'Edit');
	await page.getByRole('textbox', { name: 'New value' }).fill('CAFE');
	await go('1');
	await button(page, 'Insert').click();
	const [copy] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save a copy').click()
	]);
	expect(copy.suggestedFilename()).toBe('example-edited.bin');
	const saved = await downloaded(copy);
	expect([saved.length, saved.subarray(0, 5).toString('hex')]).toEqual([24_578, '45cafe5841']);
});

test('hex editor: a file from other programs, its text, and a second one to compare', async ({
	page
}) => {
	await page.goto('tools/hex-editor');
	await page
		.locator('input[type=file]')
		.setInputFiles({ name: 'canary-disk.bin', mimeType: '', buffer: parts });
	await tab(page, 'Files inside');
	const list = page.getByRole('tabpanel');
	await expect(list.getByRole('listitem').first()).toContainText('PNG');
	for (const name of ['HEIC', 'TAR', 'SQLite', 'PCAP', 'X.509'])
		await expect(list.getByRole('button', { name: `${name} ` }).first()).toBeVisible();
	await tab(page, 'Strings');
	await page.getByRole('searchbox', { name: 'Show only' }).fill('a comment');
	await expect(list.getByRole('option')).toHaveCount(1);
	await layout(page);

	const other = Buffer.from(parts);
	other[40_000]! ^= 255;
	await tab(page, 'Compare');
	await list
		.locator('input[type=file]')
		.setInputFiles({ name: 'canary-copy.bin', mimeType: '', buffer: other });
	await expect(list.getByText('Differences: 1. Bytes that differ: 1')).toBeVisible();
	await button(page, 'Next').click();
	await expect(page.locator('.state')).toContainText('0x9C40');
	await layout(page);

	// Unsaved changes aren't lost by accident.
	await page.getByRole('application').focus();
	await page.keyboard.press('Delete');
	page.once('dialog', (dialog) => void dialog.dismiss());
	await button(page, 'Close').click();
	await expect(page.getByRole('heading', { name: /canary-disk\.bin/ })).toBeVisible();
	await nothingStored(page, /canary/);
	page.once('dialog', (dialog) => void dialog.accept());
	await button(page, 'Close').click();
	await expect(button(page, 'Try a sample')).toBeVisible();
});
