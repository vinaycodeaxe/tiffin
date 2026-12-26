import type { Page } from '@playwright/test';
import {
	captureClipboard,
	DOCX_MIME,
	downloaded,
	expect,
	makeDocx,
	makeZip,
	readZip,
	test
} from './fixtures';
import { accessibleStudio, keepShelf, narrow } from './publishing';

test.beforeEach(narrow);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const box = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const option = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const group = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

/** A Word file with Hindi in Kruti Dev beside English in Arial. */
function letter(): Buffer {
	const run = (font: string, text: string, more = '') =>
		`<w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/>${more}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
	const body = `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run('Kruti Dev 010', 'Hkkjr ljdkj', '<w:b/><w:sz w:val="28"/>')}</w:p><w:p>${run('Kruti Dev 010', "vkns'k ")}${run('Arial', 'No. 12/2026')}</w:p>`;
	return makeZip({
		...readZip(makeDocx()),
		'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
	});
}
const choose = (page: Page, name: string, buffer: Buffer, mimeType = DOCX_MIME) =>
	page.locator('input[type=file]').first().setInputFiles({ name, mimeType, buffer });
async function save(page: Page, name: string) {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), data: await downloaded(file) };
}

test('converts pasted Kruti Dev text, keeps English on request, and goes back @smoke', async ({
	page
}) => {
	await keepShelf(page);
	await page.goto('tools/kruti-dev-and-unicode-converter');
	const copied = await captureClipboard(page);
	const input = box(page, 'Text in Kruti Dev');
	const output = box(page, 'Hindi in Unicode');
	await input.fill("vkns'k RTI ds rgr www.example.gov.in ij ns[ksaA");
	// Addresses stay by themselves. Other English is only pointed out: it could be Hindi.
	await expect(output).toHaveValue('आदेश त्ज्प् के तहत www.example.gov.in पर देखें।');
	await expect(group(page, 'Kept as it is')).toContainText('www.example.gov.in');
	await button(page, 'Keep “RTI” as it is').press('Enter');
	await expect(output).toHaveValue('आदेश RTI के तहत www.example.gov.in पर देखें।');
	await expect(group(page, 'This may be English')).toHaveCount(0);
	// The keyboard goes on from where the button was.
	await expect(group(page, 'Kept as it is').getByRole('button').first()).toBeFocused();
	// An address can be converted after all, and kept again.
	await button(page, 'Convert “www.example.gov.in”').click();
	await expect(output).toHaveValue(/ण्मगंउचसमण्/);
	await button(page, 'Keep “www.example.gov.in” as it is').click();
	await expect(output).toHaveValue('आदेश RTI के तहत www.example.gov.in पर देखें।');

	await input.evaluate((el: HTMLTextAreaElement) => {
		el.focus();
		el.setSelectionRange(1, 3);
	});
	await input.press('Shift+ArrowRight');
	await button(page, 'Keep the selected text').click();
	await expect(group(page, 'Kept as it is')).toContainText('vkns');
	await button(page, 'Convert “vkns”').click();
	await expect(output).toHaveValue(/^आदेश RTI/);

	await button(page, 'Copy result').click();
	await expect.poll(copied).toContain('आदेश RTI के तहत');
	const file = await save(page, 'Download TXT');
	expect(file.name).toBe('hindi-unicode.txt');
	expect(file.data.toString()).toBe('आदेश RTI के तहत www.example.gov.in पर देखें।');
	await accessibleStudio(page);

	await button(page, 'Clear').click();
	await expect(input).toBeFocused();
	// Hindi letters can only go the other way.
	await input.fill('शिक्षा विभाग, Class 10');
	await expect(option(page, 'To Kruti Dev')).toBeChecked();
	await expect(output).toHaveCount(1);
	await expect(box(page, 'Text in Kruti Dev')).toHaveValue("f'k{kk foHkkx] Class 10");
	await expect(page.getByText('It only looks right where the Kruti Dev 010 font')).toBeVisible();
	const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
	expect(kept).not.toMatch(/test:shelf-write|RTI|शिक्षा/);
	expect(page.url()).not.toMatch(/[?#]/);
});

test('converts only the parts of a Word file that are in the old font, also offline', async ({
	page,
	browserName
}) => {
	await keepShelf(page);
	await page.goto('tools/kruti-dev-and-unicode-converter');
	if (browserName === 'chromium') {
		// What it needs for Word files is there after one visit, before any has been opened.
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.waitForLoadState('networkidle');
		await page.reload();
		await page.waitForLoadState('networkidle');
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await page.context().setOffline(true);
		await page.reload();
	}
	await choose(page, 'letter.docx', letter());
	await expect(page.getByText('3 words converted')).toBeVisible();
	await expect(page.getByText('Words left in their own font: Arial (2)')).toBeVisible();
	await accessibleStudio(page);

	let file = await save(page, 'Download letter-unicode.docx');
	expect(file.name).toBe('letter-unicode.docx');
	let xml = readZip(file.data)['word/document.xml']!.toString();
	expect(xml).toContain('<w:t>भारत सरकार</w:t>');
	expect(xml).toContain('<w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI" w:cs="Nirmala UI"/>');
	// 14 points in Kruti Dev look like 12. The English run is as it was.
	expect(xml).toContain('<w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/>');
	expect(xml).toContain(
		'<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr><w:t xml:space="preserve">No. 12/2026</w:t>'
	);

	await page.getByRole('combobox', { name: 'Font', exact: true }).selectOption('Mangal');
	const resize = page.getByRole('checkbox', { name: /Match the letter size/ });
	await resize.press('Space');
	await expect(resize).toBeFocused();
	file = await save(page, 'Download letter-unicode.docx');
	xml = readZip(file.data)['word/document.xml']!.toString();
	expect(xml).toContain('w:cs="Mangal"/><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/>');

	// The result opened again goes back, without being told which way.
	await choose(page, 'letter-unicode.docx', file.data);
	await expect(option(page, 'To Kruti Dev')).toBeChecked();
	file = await save(page, 'Download letter-unicode-krutidev.docx');
	xml = readZip(file.data)['word/document.xml']!.toString();
	expect(xml).toContain('<w:t>Hkkjr ljdkj</w:t>');
});

test('says what is wrong with files it can’t convert, and passes old ones on', async ({ page }) => {
	await page.goto('tools/kruti-dev-and-unicode-converter');
	const alert = page.getByRole('alert');
	await choose(page, 'notes.docx', makeDocx('Only English here'));
	await expect(alert).toContainText('There is nothing to convert in “notes.docx”.');
	await choose(page, 'broken.docx', letter().subarray(0, 400));
	await expect(alert).toContainText('can’t be read as an Office file');
	await choose(page, 'old.txt', Buffer.from('\x96f"V vkSj Hkkjr', 'latin1'), 'text/plain');
	await expect(box(page, 'Hindi in Unicode')).toHaveValue('दृष्टि और भारत');
	const old = Buffer.concat([
		Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
		Buffer.alloc(2000)
	]);
	await choose(page, 'old.doc', old, 'application/msword');
	await expect(alert).toContainText('is an older Office file');
	await button(page, 'DOC to DOCX').click();
	await expect(page).toHaveURL(/\/tools\/doc-to-docx$/);
	await expect(page.getByText('old.doc', { exact: true })).toBeVisible();
});
