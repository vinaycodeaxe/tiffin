import { PDFDocument } from '@cantoo/pdf-lib';
import { downloaded, expect, test } from './fixtures';
import { expectAccessible, pdfjsText, pdfText } from './formats';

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
		await expect(page.getByRole('alert')).toContainText('can’t print “🙏”');
	});
});
