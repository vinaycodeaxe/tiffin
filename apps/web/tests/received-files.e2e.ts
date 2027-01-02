import { readFileSync } from 'node:fs';
import { PDFDocument, PDFString } from '@cantoo/pdf-lib';
import type { Page } from '@playwright/test';
import {
	pack,
	signApk,
	writeCode,
	writeXml
} from '../../../packages/tools/src/security/apk/sample';
import { compound } from '../../../packages/tools/src/security/macros/sample';
import { signedV2V3 } from '../../../packages/tools/test/apk-files';
import { locked, oldSheets } from '../../../packages/tools/test/macro-files';
import { msg } from '../../../packages/tools/test/make-files';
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
	await expect(signs).toContainText('It can read your SMS and pass them on.');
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
		children: [
			{ tag: 'uses-sdk', attributes: { minSdkVersion: 24, targetSdkVersion: 36 } },
			{ tag: 'application', attributes: { label: 'Notes' }, children: [main] }
		]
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
	await button(page, 'Go back').click();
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

	// Nobody can say what's in one whose contents are locked, or in a file of another kind.
	const sheets = Uint8Array.from([9, 8, 4, 0, 0, 6, 5, 0, 0x2f, 0, 2, 0, 0, 0]);
	await pick(page, 'sealed.xls', await compound({ Workbook: sheets }));
	await expect(file).toContainText('Not everything in it could be checked');
	await expect(file).toContainText('so old Excel 4 macros in it can’t be seen here.');
	await expect(page.getByRole('region', { name: /^Signs of a harmful file/ })).toContainText(
		'Part of it couldn’t be looked at.'
	);
	await layout(page);
	await pick(page, 'invoice.doc', Buffer.from('{\\rtf1\\ansi Pay now}'));
	await expect(page.getByRole('alert')).toContainText(
		'“invoice.doc” is another kind of file, such as RTF or a web page.'
	);
	await expect(file).not.toContainText('could be checked');

	await pick(page, 'photo.docm', readFileSync('static/favicon.ico'));
	await expect(page.getByRole('alert')).toContainText('“photo.docm” isn’t a Word, Excel or');
	await expect(file).not.toContainText('No macros found');
});

test('Email header analyser says who really sent a mail @smoke', async ({ page }) => {
	await page.goto('tools/email-header-analyser');
	await button(page, 'Try a sample').click();
	const who = page.getByRole('region', {
		name: 'It says bank.example, but mailer.example sent it'
	});
	await expect(who).toContainText('Example Bank <service@bank.example>');
	await expect(who).toContainText('out7.mailer.example (203.0.113.24)');
	const odd = page.getByRole('region', { name: /^What doesn’t fit/ });
	await expect(odd.locator('.signs li')).toHaveText([
		'Answers don’t go to bank.example, but to bank-help.example.'
	]);
	const found = page.getByRole('region', { name: 'What the mail provider found out' });
	await expect(found).toContainText('Written by mx1.mail.example');
	await expect(found).toContainText('Neither the server nor the signature belongs to bank.example');
	const signature = page.getByRole('region', { name: 'Check the signature here' });
	await expect(signature).toContainText('The text is still the one that was signed.');
	await expect(signature).toContainText(
		'The signature fits. mailer.example signed these lines, and nobody changed them: From, '
	);
	await expect(page.locator('main .findings a')).toHaveCount(0);
	await layout(page);

	const text = (await save(page, 'Save as text')).data.toString();
	expect(text).toMatch(/^It says bank\.example, but mailer\.example sent it\n/);
	expect(text).toContain('- DMARC fail: Neither the server nor the signature belongs to');
	const json = JSON.parse((await save(page, 'Save as JSON')).data.toString()) as object;
	expect(json).toMatchObject({ state: 'other', same: [true], signatureChecks: ['yes'] });

	const key = signature.getByRole('textbox');
	await key.fill((await key.inputValue()).slice(0, -30));
	await expect(signature).toContainText('This key can’t be read. Copy the whole TXT record again.');

	// One word is enough to notice that somebody changed the text.
	const input = page.getByLabel('Paste the headers');
	await input.fill((await input.inputValue()).replace('with your phone', 'with your card'));
	await expect(signature).toContainText('The text doesn’t match what was signed. If you copied it');
	// A part may be missing in what somebody pasted, so nobody is accused.
	await expect(odd.locator('.signs li')).toHaveCount(1);
	await nothingStored(page, /bank\.example/i);
	await button(page, 'Clear').click();
	await expect(who).toHaveCount(0);
	await expect(input).toBeFocused();
	await expect(input).toHaveValue('');
});

test('Email header analyser opens files, and says when there’s nothing to see', async ({
	page
}) => {
	const headers = [
		'Received-SPF: pass (mx.b.example: domain of a@shop.example designates it) client-ip=203.0.113.9',
		'Received: from mail.shop.example (mail.shop.example [203.0.113.9]) by mx.b.example with ESMTPS; Sat, 2 Jan 2027 04:10:08 +0000',
		'From: Shop <a@shop.example>'
	].join('\r\n');
	await page.goto('tools/email-header-analyser');
	await pick(page, 'mail.eml', Buffer.from(`${headers}\r\n\r\nHello\r\n`));
	const who = page.getByRole('region', { name: 'It comes from shop.example' });
	await expect(who).toContainText('mail.shop.example (203.0.113.9)');
	await expect(page.getByRole('region', { name: /^What doesn’t fit/ })).toContainText(
		'Nothing was found. That doesn’t prove that the mail is honest.'
	);
	await expect(page.getByText('mail.eml', { exact: true })).toBeVisible();
	await layout(page);

	await pick(page, 'mail.msg', msg({ '007D001F': headers }));
	await expect(page.getByText('mail.msg', { exact: true })).toBeVisible();
	await expect(who).toBeVisible();
	await pick(page, 'inside.msg', msg({ '0037001F': 'Hello' }));
	await expect(page.getByRole('alert')).toContainText('“inside.msg” has no headers.');
	await expect(who).toHaveCount(0);
	await pick(page, 'photo.eml', readFileSync('static/favicon.ico'));
	await expect(page.getByRole('alert')).toContainText('“photo.eml” isn’t an email file.');
	await page.getByLabel('Paste the headers').fill('Hello, is this mail real?');
	await expect(page.getByRole('alert')).toContainText('There are no email headers in this text.');
});

test('PDF inspector shows what a PDF would do before anybody opens it @smoke', async ({ page }) => {
	await page.goto('tools/pdf-inspector');
	await button(page, 'Try a sample').click();
	const signs = page.getByRole('region', { name: /^Signs of a harmful file/ });
	// What the links say takes another engine, and comes a moment later.
	await expect(signs.locator('.signs li')).toHaveText([
		'Files inside it can run a program when somebody opens them: invoice-4821.pdf.js',
		'A script runs by itself and can contact the internet: hxxps://files[.]sign-in[.]example/late',
		'One link covers most of page 1. Wherever somebody clicks there, files[.]sign-in[.]example opens.',
		'A link says “Pay at www.power.example”, but it opens pay[.]cheap-host[.]example.'
	]);
	await expect(signs).toContainText('What to do now');
	const itself = page.getByRole('region', { name: 'What it does by itself' });
	await expect(itself).toContainText('When it’s opened');
	await itself.getByText('Show the code').click();
	await expect(itself.getByRole('region', { name: 'Code' })).toContainText(
		"app.alert('Your invoice is overdue.');"
	);
	const links = page.getByRole('region', { name: /^Where its links go/ }).getByRole('listitem');
	await expect(links).toHaveCount(2);
	await expect(links.first()).toContainText('Its text names another address');
	await expect(links.last()).toContainText('Covers most of a page');
	await expect(page.getByRole('region', { name: /^Files inside it/ })).toContainText(
		'Can run something'
	);
	await expect(page.locator('main .findings a')).toHaveCount(0);
	await layout(page);

	const text = (await save(page, 'Save as text')).data.toString();
	expect(text).toMatch(
		/^invoice-4821\.pdf\nIt has signs of a harmful file\nSHA-256: [\da-f]{64}\n\nSigns/
	);
	expect(text).toContain(
		'- hxxps://pay[.]cheap-host[.]example/now | Pay at www.power.example | Page 1 | Its text names another address'
	);
	const json = JSON.parse((await save(page, 'Save as JSON')).data.toString()) as object;
	expect(json).toMatchObject({
		signs: ['runs', 'net', 'cover', 'other'],
		actions: [{ kind: 'script', when: 'open', byItself: true, can: ['net', 'message'] }],
		links: [{ says: ['Pay at www.power.example'], namesAnotherSite: true }, { pages: [1] }],
		files: [{ name: 'invoice-4821.pdf.js', size: 36, runs: true }]
	});
	await nothingStored(page, /invoice-4821|sign-in\.example/i);
	await button(page, 'Clear').click();
	await expect(signs).toHaveCount(0);
});

async function pdfWithLink(words: string, address: string) {
	const doc = await PDFDocument.create();
	const sheet = doc.addPage([400, 600]);
	sheet.drawText(words, { x: 50, y: 500, size: 14 });
	const link = { Type: 'Annot', Subtype: 'Link', Rect: [48, 496, 200, 516] };
	const action = { S: 'URI', URI: PDFString.of(address) };
	sheet.node.addAnnot(doc.context.register(doc.context.obj({ ...link, A: action })));
	return doc;
}

test('PDF inspector opens locked PDFs, and alarms nobody about ordinary ones', async ({ page }) => {
	const doc = await pdfWithLink('Read the terms', 'https://fine.example/terms');
	doc.encrypt({ userPassword: 'open me' });
	await page.goto('tools/pdf-inspector');
	await pick(page, 'terms.pdf', await doc.save());
	const password = page.getByLabel('Password');
	await expect(password).toBeFocused();
	await password.fill('open you');
	await password.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(/^That password didn't work/);
	await expect(password).toBeFocused();
	await layout(page);
	await password.fill('open me');
	await password.press('Enter');
	await expect(page.getByText('It does nothing by itself')).toBeVisible();
	const signs = page.getByRole('region', { name: 'Signs of a harmful file' });
	await expect(signs).toContainText('No warning signs found. That doesn’t prove it’s safe.');
	await expect(signs).not.toContainText('What to do now');
	const links = page.getByRole('region', { name: /^Where its links go/ });
	await expect(links.getByRole('listitem')).toHaveText(
		'Read the terms hxxps://fine[.]example/terms Page 1'
	);
	await nothingStored(page, /fine\.example|open me/i);
});

test('PDF inspector calls nothing harmless before it knows what the links say', async ({
	page
}) => {
	// Everything that the page says in the meantime.
	await page.addInitScript(() => {
		const said = ((window as unknown as { said: string[] }).said = []) as string[];
		new MutationObserver(() => {
			const text = document.querySelector('main')?.textContent ?? '';
			for (const one of [
				'No warning signs found',
				'It does nothing by itself',
				'Checking the file…'
			])
				if (text.includes(one) && !said.includes(one)) said.push(one);
		}).observe(document, { subtree: true, childList: true, characterData: true });
	});
	await page.goto('tools/pdf-inspector');
	const doc = await pdfWithLink('www.mybank.example', 'https://xn--pypal-4ve.example/');
	await pick(page, 'bank.pdf', await doc.save());
	const signs = page.getByRole('region', { name: /^Signs of a harmful file/ });
	await expect(signs.locator('.signs li')).toHaveText([
		'A link says “www.mybank.example”, but it opens xn--pypal-4ve[.]example.',
		'Letters from another alphabet These only look like ordinary letters: а (Cyrillic). For the browser, it’s another address: xn--pypal-4ve.example.',
		'Looks like PayPal At first glance it reads like PayPal, but some letters are different. PayPal is at paypal.com.'
	]);
	await expect(page.getByRole('status').filter({ hasText: 'bank.pdf' })).toContainText(
		'It has signs of a harmful file'
	);
	const link = page.getByRole('region', { name: /^Where its links go/ }).getByRole('listitem');
	await expect(link).toContainText('hxxps://xn--pypal-4ve[.]example/ (pаypal.example)');
	await expect(link).toContainText('Letters from another alphabet');
	expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([
		'Checking the file…'
	]);
	await layout(page);
});
