import type { Page } from '@playwright/test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { codeWith, downloaded, expect, holdBack, holdFrames, PDF_WRITER, test } from './fixtures';
import { expectAccessible, pdfjsText, pdfText } from './formats';
import { holdOpen } from './storage';

const saved = (tab: Page, count: number) => tab.getByText(`Saved documents (${count})`);
/** On a phone the preview is below the form, and is drawn once somebody gets there. */
const toPreview = (tab: Page) =>
	tab.getByRole('img', { name: 'Preview of page 1 of the PDF' }).scrollIntoViewIfNeeded();

async function saveInvoice(tab: Page, buyer: string, count = 1) {
	await tab.locator('#inv-buyer-name').fill(buyer);
	await expect(saved(tab, count)).toBeVisible();
}

test.describe('invoice generator', () => {
	test('GST invoice: CGST + SGST in the same state, IGST across states, in the PDF @smoke', async ({
		page
	}) => {
		await page.goto('tools/invoice-generator');
		await page.locator('#inv-seller-name').fill('Annapurna Caterers');
		await page.getByLabel('GSTIN', { exact: true }).fill('27AAPFU0939F1ZV');
		// A valid GSTIN fills in the seller's state (27 = Maharashtra).
		await expect(page.getByRole('combobox', { name: /^State\b/ })).toHaveValue('27');
		await page.locator('#inv-buyer-name').fill('Priya Kulkarni');
		await page.getByRole('combobox', { name: /^Customer state/ }).selectOption('27');
		await page.locator('#inv-item-0-desc').fill('Thali catering (per plate)');
		await page.locator('#inv-item-0-qty').fill('20');
		await page.locator('#inv-item-0-rate').fill('100');

		await expect(page.getByText('Same state: GST is split into CGST + SGST.')).toBeVisible();
		await expect(page.locator('#inv-total')).toHaveText('₹2,360.00');
		await expect(page.getByText('CGST @ 9%')).toBeVisible();
		await expect(page.getByText('SGST @ 9%')).toBeVisible();
		await expect(page.locator('#inv-words')).toHaveText(
			'Rupees Two Thousand Three Hundred Sixty Only'
		);

		await page.locator('#inv-pos').selectOption('29');
		await expect(page.getByText('Different state or export: IGST applies.')).toBeVisible();
		await expect(page.getByText('IGST @ 18%')).toBeVisible();
		await expect(page.locator('#inv-total')).toHaveText('₹2,360.00');
		await expectAccessible(page);

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download PDF' }).click()
		]);
		expect(download.suggestedFilename()).toMatch(/^Tax-Invoice-INV-\d{4}-\d{2}-\d{3}\.pdf$/);
		const pdf = await downloaded(download);
		expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
		const text = pdfText(pdf);
		for (const s of [
			'TAX INVOICE',
			'Annapurna Caterers',
			'GSTIN: 27AAPFU0939F1ZV',
			'Priya Kulkarni',
			'Thali catering (per plate)',
			'Karnataka (29)',
			'IGST @ 18%',
			'2,360.00',
			'Rupees Two Thousand Three Hundred Sixty Only'
		])
			expect(text, s).toContain(s);
		expect(text).not.toContain('CGST');

		// Rates are checked against the invoice date, and other currencies switch the amount in words to
		// million/billion (every case, and the quotation PDF in dollars, is unit-tested in invoice.test.ts).
		await page.getByLabel('Date', { exact: true }).fill('2025-10-01');
		await page.locator('#inv-item-0-tax').fill('12');
		await expect(page.getByRole('status').filter({ hasText: '%' })).toContainText(
			'12% was replaced on 22 Sep 2025'
		);
		await page.getByLabel('Currency').selectOption('USD');
		await expect(page.getByLabel('Amount in words')).toHaveValue('international');
	});

	test('drafts are saved in the browser, business details are remembered, JSON round-trips', async ({
		page
	}) => {
		await page.goto('tools/invoice-generator');
		await page.locator('#inv-seller-name').fill('Konkan Spices');
		await page.locator('#inv-buyer-name').fill('Rahul Menon');
		await page.locator('#inv-item-0-desc').fill('Kokum, 1 kg');
		await page.locator('#inv-item-0-rate').fill('450');
		await expect(page.getByText('Saved in this browser only.')).toBeVisible();
		await expect(page.getByText('Saved documents (1)')).toBeVisible();

		const [exported] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Export JSON' }).click()
		]);
		const json = (await downloaded(exported)).toString();
		expect(JSON.parse(json)).toMatchObject({
			schema: 'tiffin-invoice/1',
			seller: { name: 'Konkan Spices' },
			buyer: { name: 'Rahul Menon' }
		});

		// Let lazy chunks (e.g. next steps after a run) finish: leaving mid-download makes WebKit report the
		// aborted import.
		await page.waitForLoadState('networkidle');
		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		// A fresh document, with the seller remembered from last time.
		await expect(page.locator('#inv-seller-name')).toHaveValue('Konkan Spices');
		await expect(page.locator('#inv-buyer-name')).toHaveValue('');
		await page.getByText('Saved documents (1)').click();
		await page.getByRole('button', { name: /Rahul Menon/ }).click();
		await expect(page.locator('#inv-buyer-name')).toHaveValue('Rahul Menon');
		await expect(page.locator('#inv-item-0-desc')).toHaveValue('Kokum, 1 kg');

		await page.getByRole('button', { name: 'New', exact: true }).click();
		await expect(page.locator('#inv-buyer-name')).toHaveValue('');
		await page.locator('input[type=file][accept*="json"]').setInputFiles({
			name: 'invoice.json',
			mimeType: 'application/json',
			buffer: Buffer.from(json)
		});
		await expect(page.locator('#inv-buyer-name')).toHaveValue('Rahul Menon');
	});

	test('keeps a change made just before leaving, and asks before deleting', async ({ page }) => {
		await page.goto('tools/invoice-generator');
		await saveInvoice(page, 'Asha Rao');
		await page.locator('#inv-item-0-rate').fill('1500');
		await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy center' }).click();
		const row = page.getByRole('listitem').filter({ hasText: 'Invoice generator' });
		await expect(row).toContainText('1 saved');
		await page.goBack();
		await saved(page, 1).click();
		await page.getByRole('button', { name: /Asha Rao/ }).click();
		await expect(page.locator('#inv-item-0-rate')).toHaveValue('1500');

		// The same when another document is opened that soon.
		await page.locator('#inv-seller-name').fill('Konkan Spices');
		await page.locator('#inv-buyer-name').fill('Asha Rao Stores');
		await page.getByRole('button', { name: 'New', exact: true }).click();
		await expect(page.locator('#inv-seller-name')).toHaveValue('Konkan Spices');
		const asha = page.getByRole('button', { name: /Asha Rao Stores/ });
		await expect(asha).toBeVisible();

		const bin = page.getByRole('button', { name: /^Delete [A-Z]/ });
		const sure = page.getByRole('button', { name: 'Delete for good' });
		await bin.click();
		await expect(sure).toBeEnabled();
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect(asha).toBeVisible();
		await bin.click();
		await sure.click();
		await expect(page.getByText('Saved documents')).toHaveCount(0);
	});

	test('“Erase everything” deletes saved documents, whatever other tabs have open', async ({
		page,
		context
	}) => {
		await page.goto('tools/invoice-generator');
		await saveInvoice(page, 'Rahul Menon');
		const other = await context.newPage();
		await other.goto('tools/invoice-generator');
		await saved(other, 1).click();
		await other.getByRole('button', { name: /Rahul Menon/ }).click();
		const drafts = await holdOpen(context, 'tiffin', 'invoices');
		expect(await drafts()).toBe(1);

		// Without a reload, so this tab has the database open as well.
		await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy center' }).click();
		const row = page.getByRole('listitem').filter({ hasText: 'Invoice generator' });
		await expect(row).toContainText('1 saved. Also your business and bank details');
		await page.getByRole('button', { name: 'Erase everything' }).click();
		await expect(page.getByRole('alert')).toHaveText(
			'This also deletes: Invoice generator (1). Nobody can recover it.'
		);
		expect(await drafts()).toBe(1);
		await page.getByRole('button', { name: 'Erase everything' }).click();
		await expect(page.getByText('Everything erased from this browser')).toBeVisible();
		expect(await drafts()).toBe(0);
		await expect(row).toContainText('0 saved');
		await expect(row).not.toContainText('bank details');
		// The other tab lists it no more. What's open there stays on the screen.
		await expect(other.getByText('Saved documents')).toHaveCount(0);
		await expect(other.getByText('Not saved', { exact: true })).toBeVisible();
		await expect(other.locator('#inv-buyer-name')).toHaveValue('Rahul Menon');

		// Nothing waits for the older tab to close: saving works again at once.
		await page.goBack();
		await expect(page.locator('#inv-seller-name')).toHaveValue('');
		await saveInvoice(page, 'Asha Rao');
		// By now the other tab would have stored its invoice again. It does so only after an edit.
		expect(await drafts()).toBe(1);
		await saveInvoice(other, 'Meera Iyer', 2);
		await other.reload();
		await saved(other, 2).click();
		await expect(other.getByRole('button', { name: /Asha Rao|Meera Iyer/ })).toHaveCount(2);
		await expect(other.getByRole('button', { name: /Rahul Menon/ })).toHaveCount(0);
	});

	test('nothing comes back from another tab after “Erase everything”', async ({
		page,
		context
	}) => {
		const kept = () => page.evaluate(() => Object.keys(localStorage).sort());
		const recipe = { v: 1, id: 'a', name: 'Lunch', steps: [], created: 1, updated: 1, runs: 0 };
		await page.goto('tools/2fa-code-generator');
		await page.evaluate((recipe) => {
			localStorage.setItem('tiffin:prefs', JSON.stringify({ theme: 'dark', keepShelf: true }));
			localStorage.setItem('tiffin:recipes', JSON.stringify([recipe]));
		}, recipe);
		await page.reload();
		await page.getByLabel(/^Secret key/).fill('JBSW Y3DP EHPK 3PXP');
		await page.getByText('Settings for a bare secret key').click();
		await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('hotp');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await page.getByRole('checkbox', { name: /Remember/ }).check();
		await expect.poll(kept).toEqual(expect.arrayContaining(['tiffin:totp', 'tiffin:recipes']));

		const other = await context.newPage();
		await other.goto('privacy');
		await expect(other.locator('html')).toHaveAttribute('data-ready', 'true');
		await other.getByRole('button', { name: 'Erase everything' }).click();
		await expect(other.getByRole('alert')).toContainText('Your recipes (1) and 2FA accounts (1)');
		await other.getByRole('button', { name: 'Erase everything' }).click();
		await expect(other.getByText('Everything erased from this browser')).toBeVisible();
		await page.getByRole('button', { name: 'Next code' }).click();
		// The header's theme button isn't on phones.
		await page.getByRole('link', { name: 'Settings', exact: true }).click();
		await page.getByRole('radio', { name: 'Day' }).click();
		await expect.poll(kept).toEqual(['tiffin:prefs']);
		const prefs = await page.evaluate(() => localStorage.getItem('tiffin:prefs'));
		expect(JSON.parse(prefs!)).toMatchObject({ keepShelf: false });
	});

	test('“Erase everything” says so when saved documents could not be erased', async ({
		page,
		context
	}) => {
		await page.goto('tools/invoice-generator');
		await saveInvoice(page, 'Rahul Menon');
		const drafts = await holdOpen(context, 'tiffin', 'invoices');
		await page.goto('privacy');
		await page.evaluate(() => {
			IDBObjectStore.prototype.clear = () => {
				throw new DOMException('The disk is full.', 'UnknownError');
			};
		});
		await page.getByRole('button', { name: 'Erase everything' }).click();
		await page.getByRole('button', { name: 'Erase everything' }).click();
		await expect(page.getByText('Could not erase browser storage')).toBeVisible();
		await expect(page.getByText('Everything erased from this browser')).toHaveCount(0);
		expect(await drafts()).toBe(1);
	});

	test('names in India’s scripts print; what no font has is reported, not replaced with "?"', async ({
		page
	}) => {
		await page.goto('tools/invoice-generator');
		await page.locator('#inv-buyer-name').fill('प्रिया क्षत्रिय');
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download PDF' }).click()
		]);
		expect(await pdfjsText(await downloaded(download))).toContain('प्रिया क्षत्रिय');
		await page.locator('#inv-buyer-name').fill('Priya 🙏');
		await toPreview(page);
		await expect(page.getByRole('alert')).toContainText('can’t print “🙏”');
	});

	test('the PDF can be asked for before the code that writes it is there', async ({ page }) => {
		const arrive = await holdBack(page, codeWith(PDF_WRITER));
		// Code that never arrives can hold back WebKit's load event.
		await page.goto('tools/invoice-generator', { waitUntil: 'commit' });
		await page.locator('#inv-buyer-name').fill('Priya');
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Download PDF' }).click();
		await expect(page.getByText('Preparing…')).toBeVisible();
		arrive();
		expect(await pdfjsText(await downloaded(await download))).toContain('Priya');
		await expect(page.getByText('Preparing…')).toHaveCount(0);
	});

	test('a slow preview that is out of date causes no error and hides no newer one', async ({
		page
	}) => {
		const { held, release } = await holdFrames(page);
		const name = page.locator('#inv-buyer-name');
		const problem = page.getByRole('alert');
		const type = async (text: string) => {
			await name.fill(text);
			await toPreview(page);
		};
		await page.goto('tools/invoice-generator');
		await toPreview(page);
		await expect.poll(held).toBeGreaterThan(0);
		const first = await held();
		await type('Priya');
		// Both are being drawn now.
		await expect.poll(held).toBeGreaterThan(first);
		await expect(problem).toHaveCount(0);
		await type('Priya 🙏');
		await expect(problem).toContainText('can’t print “🙏”');
		await release();
		await page.waitForTimeout(500);
		await expect(problem).toContainText('can’t print “🙏”');
		await type('Priya');
		await expect(problem).toHaveCount(0);
	});
});
