import { expect, test } from './fixtures';
import { accessibleStudio, narrow } from './publishing';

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
