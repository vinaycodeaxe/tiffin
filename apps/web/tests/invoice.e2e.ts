import { PDFDocument } from '@cantoo/pdf-lib';
import { downloaded, expect, test } from './fixtures';
import { expectAccessible, pdfText } from './formats';

test.describe('invoice generator', () => {
	test('GST invoice: CGST + SGST in the same state, IGST across states, in the PDF', async ({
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
	});

	test('GST rates are checked against the invoice date', async ({ page }) => {
		await page.goto('tools/invoice-generator');
		const tax = page.locator('#inv-item-0-tax');
		const note = page.getByRole('status').filter({ hasText: '%' });
		await expect(tax).toHaveValue('18');
		await page.getByLabel('Date', { exact: true }).fill('2025-10-01');
		await tax.fill('12');
		await expect(note).toContainText('12% was replaced on 22 Sep 2025');
		await page.getByLabel('Date', { exact: true }).fill('2025-09-01');
		await expect(note).toHaveCount(0);
		await tax.fill('40');
		await expect(note).toHaveText('40% only applies to invoices dated from 22 Sep 2025.');
		await tax.fill('7');
		await expect(note).toContainText('7% isn’t a GST slab — check the rate.');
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

	test('a quotation in US dollars uses international words and no GST', async ({ page }) => {
		await page.goto('tools/invoice-generator');
		await page.getByRole('radio', { name: 'Quotation' }).click();
		await page.getByLabel('Currency').selectOption('USD');
		await page.getByLabel(/Indian GST/).uncheck();
		await page.getByLabel('Tax name').fill('VAT');
		await page.locator('#inv-buyer-name').fill('Acme Corp');
		await page.locator('#inv-item-0-desc').fill('Website redesign');
		await page.locator('#inv-item-0-rate').fill('1250000');
		await page.locator('#inv-item-0-tax').fill('0');
		await expect(page.locator('#inv-total')).toHaveText('$1,250,000.00');
		// Other currencies switch the words to million/billion.
		await expect(page.getByLabel('Amount in words')).toHaveValue('international');
		await expect(page.locator('#inv-words')).toContainText(
			'One Million Two Hundred Fifty Thousand'
		);

		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download PDF' }).click()
		]);
		expect(download.suggestedFilename()).toMatch(/^Quotation-/);
		const text = pdfText(await downloaded(download));
		expect(text).toContain('QUOTATION');
		expect(text).toContain('1,250,000.00');
		expect(text).not.toContain('GSTIN');
	});

	test('text the PDF font cannot print is reported, not replaced with "?"', async ({ page }) => {
		await page.goto('tools/invoice-generator');
		await page.locator('#inv-buyer-name').fill('प्रिया');
		await expect(page.getByRole('alert')).toContainText("The PDF font can't print");
	});
});
