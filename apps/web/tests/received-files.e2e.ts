import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	pack,
	signApk,
	writeCode,
	writeXml
} from '../../../packages/tools/src/security/apk/sample';
import { signedV2V3 } from '../../../packages/tools/test/apk-files';
import { locked, oldSheets } from '../../../packages/tools/test/macro-files';
import { captureClipboard, downloaded, expect, readZip, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

// Tools for files and mails that somebody isn't sure about.
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const pick = (page: Page, name: string, data: Uint8Array) =>
	page
		.locator('main .drop input[type=file]')
		.setInputFiles({ name, mimeType: '', buffer: Buffer.from(data) });
const save = async (page: Page, name: string) => {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), data: await downloaded(file) };
};

test.beforeEach(narrow);

test('APK checker shows the signs of a fake app before anybody installs it @smoke', async ({
	page
}) => {
	await page.goto('tools/apk-checker');
	const clipboard = await captureClipboard(page);
	await button(page, 'Try a sample').click();
	const signs = page.getByRole('region', { name: /^Signs of a fake app/ });
	await expect(signs.locator('.signs li')).toHaveCount(5);
	await expect(signs).toContainText('It can read your SMS and use the internet.');
	await expect(signs).toContainText('which it can install later: assets/update.apk');
	await expect(page.getByRole('heading', { name: 'Wedding invitation' })).toBeVisible();
	await expect(signs).toContainText('If that isn’t com.example.invitation, this is another app.');
	await expect(signs).toContainText('In India, call 1930');
	await expect(page.getByRole('region', { name: 'Who signed it' })).toContainText(
		'It hasn’t been changed since it was signed.'
	);
	// Addresses are text that nobody can open by accident.
	const where = page.getByRole('region', { name: 'Where it could connect' });
	await expect(where).toContainText('hxxp://203[.]0[.]113[.]9:8080/upload');
	await expect(page.locator('main .findings a')).toHaveCount(0);
	await button(page, 'Copy SHA-256').click();
	await expect.poll(clipboard).toMatch(/^[\da-f]{64}$/);
	await layout(page);

	const text = await save(page, 'Save as text');
	expect(text.name).toBe('wedding-invitation-report.txt');
	expect(text.data.toString()).toContain(
		'- Read your SMS, with the codes from your bank: READ_SMS'
	);
	const json = JSON.parse((await save(page, 'Save as JSON')).data.toString()) as Record<
		string,
		unknown
	>;
	expect(json).toMatchObject({
		package: 'com.example.invitation',
		changedAfterSigning: false,
		signs: ['sms', 'control', 'inside', 'icon', 'test']
	});
	await nothingStored(page, /invitation/i);
	await button(page, 'Close').click();
	await expect(signs).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'App file' })).toBeFocused();
});

test('APK checker reads an app made with Android’s own tools, and notices a changed copy', async ({
	page
}) => {
	const original = signedV2V3();
	await page.goto('tools/apk-checker');
	await pick(page, 'test.apk', original);
	await expect(page.getByRole('heading', { name: 'Test app' })).toBeVisible();
	const file = page.getByRole('region', { name: 'App file' });
	await expect(file).toContainText('Android 5.0 or newer');
	await expect(file).toContainText('Home name');
	expect(
		await file.locator('.who img').evaluate(async (img: HTMLImageElement) => {
			await img.decode();
			return img.naturalWidth;
		})
	).toBe(192);
	const signed = page.getByRole('region', { name: 'Who signed it' });
	await expect(signed).toContainText('It hasn’t been changed since it was signed.');
	await expect(signed).toContainText('Kinds of signature: v3, v2.');
	await page.getByText('Manifest as XML').click();
	await expect(page.locator('pre')).toContainText('<application android:label="@string/name"');
	await layout(page);

	const changed = original.slice();
	// A letter of a name that Android doesn’t read, so nothing else looks different.
	changed[40]! ^= 1;
	await pick(page, 'changed.apk', changed);
	await expect(signed).toContainText('It was changed after it was signed.');
	await expect(page.locator('.signs li').first()).toContainText('changed after it was signed');

	// Nobody who checks an ordinary app is told to call their bank.
	const launcher = { tag: 'action', attributes: { name: 'android.intent.action.MAIN' } };
	const shown = { tag: 'category', attributes: { name: 'android.intent.category.LAUNCHER' } };
	const main = {
		tag: 'activity',
		attributes: { name: '.Main' },
		children: [{ tag: 'intent-filter', children: [launcher, shown] }]
	};
	const manifest = writeXml({
		tag: 'manifest',
		attributes: { package: 'com.example.notes' },
		children: [{ tag: 'application', attributes: { label: 'Notes' }, children: [main] }]
	});
	const code = writeCode(['com.example.notes.Main'], []);
	const parts = pack({ 'AndroidManifest.xml': manifest, 'classes.dex': code });
	await pick(page, 'notes.apk', await signApk(parts, 'v3', 'Example'));
	const signs = page.getByRole('region', { name: /^Signs of a fake app/ });
	await expect(signs).toContainText('No warning signs found. That doesn’t prove it’s safe.');
	await expect(signs).toContainText('Don’t install it if somebody sent it to you');
	await expect(signs).not.toContainText(/bank|1930/);

	await pick(page, 'photo.apk', readFileSync('static/favicon.ico'));
	await expect(page.getByRole('alert')).toContainText('“photo.apk” isn’t an Android app');
	await expect(signed).toHaveCount(0);
});

test('Macro viewer shows what a document would do, and saves it without its macros @smoke', async ({
	page
}) => {
	await page.goto('tools/macro-viewer');
	await button(page, 'Try a sample').click();
	const signs = page.getByRole('region', { name: /^Signs of a harmful file/ });
	await expect(signs.locator('.signs li')).toHaveCount(3);
	const file = page.getByRole('region', { name: 'Office file' });
	await expect(file).toContainText('It has macros that run by themselves');
	await expect(
		page.getByRole('region', { name: 'When its macros run by themselves' })
	).toContainText('Start other programs · Fetch something from the internet');
	// Put together from pieces, and written so that nobody opens it by accident.
	await expect(page.getByRole('region', { name: 'Texts in pieces, put together' })).toContainText(
		'hxxps://prices[.]example/list'
	);
	await expect(page.locator('main .findings a')).toHaveCount(0);
	await layout(page);

	// From what it can do to the line in the code, and back.
	const place = page.getByRole('button', { name: /^Prices, line 12/ });
	await place.click();
	const code = page.getByRole('region', { name: 'Code of Prices' });
	await expect(code.locator('li.marked')).toHaveText('Shell program, vbHide');
	await expect(code.locator('li.marked')).toBeFocused();
	await button(page, 'Back').click();
	await expect(place).toBeFocused();
	await page.getByRole('searchbox', { name: 'Search the code' }).fill('tax');
	await expect(page.getByText('Lines found: 2')).toBeVisible();
	await page.getByRole('button', { name: /^Prices, line 16/ }).click();
	await expect(code.locator('li.marked')).toHaveText('WithTax = price * 1.18');

	const copy = await save(page, 'Save a copy without macros');
	expect(copy.name).toBe('price-list-without-macros.xlsx');
	expect(Object.keys(readZip(copy.data)).join()).not.toMatch(/vba|macro/i);
	await expect(file.getByRole('status').filter({ hasText: copy.name })).toContainText(
		'has no macros any more. Everything else is as it was.'
	);
	const saved = await save(page, 'Save the code');
	expect(saved.name).toBe('price-list-macros.zip');
	expect(Object.keys(readZip(saved.data))).toEqual(['ThisWorkbook.cls', 'Prices.bas', 'Data.txt']);
	const text = (await save(page, 'Save as text')).data.toString();
	expect(text).toContain('- The file is opened: Workbook_Open, Auto_Open (Data!$A$1) → Start');
	const json = JSON.parse((await save(page, 'Save as JSON')).data.toString()) as object;
	expect(json).toMatchObject({ signs: ['acts', 'hidden', 'sheet'], program: 'excel' });
	await nothingStored(page, /price-list|ShowPrices/i);

	await button(page, 'Close').click();
	await expect(signs).toHaveCount(0);
	await expect(file).toBeFocused();
});

test('Macro viewer opens old and locked workbooks, and says what it can’t do', async ({ page }) => {
	await page.goto('tools/macro-viewer');
	await pick(page, 'old.xls', oldSheets());
	const file = page.getByRole('region', { name: 'Office file' });
	await expect(file).toContainText('This one has the format from before 2007.');
	await expect(button(page, 'Save a copy without macros')).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'Code of Macro1' })).toContainText(
		'A1: =ALERT("This is a sample Excel 4 macro")'
	);

	await pick(page, 'locked.xlsx', locked());
	const password = page.getByLabel('Password', { exact: true });
	await expect(password).toBeFocused();
	await expect(page.getByRole('region', { name: 'Code of Macro1' })).toHaveCount(0);
	await password.fill('wrong');
	await button(page, 'Open').click();
	await expect(page.getByRole('alert')).toContainText('That password didn');
	await layout(page);
	await password.fill('tiffin');
	await password.press('Enter');
	await expect(file).toContainText('No macros found');
	await expect(page.getByRole('region', { name: /^Signs of a harmful file/ })).toContainText(
		'No warning signs found. That doesn’t prove it’s safe.'
	);

	await pick(page, 'photo.docm', readFileSync('static/favicon.ico'));
	await expect(page.getByRole('alert')).toContainText('“photo.docm” isn’t a Word, Excel or');
	await expect(file).not.toContainText('No macros found');
});
