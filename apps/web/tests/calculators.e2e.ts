import { PDFDocument } from '@cantoo/pdf-lib';
import type { Page, TestInfo } from '@playwright/test';
import { downloaded, expect, test } from './fixtures';
import { expectAccessible } from './formats';

// The maths is unit-tested (packages/tools/test/calc.test.ts, every number here included). These follow one
// path through each calculator and one edge or error, with what only a browser shows: results as you type,
// the shareable URL, exports, print, and axe on the filled-in page.

/** Axe in Chromium, and in WebKit only on phones (as playwright.config.ts does for accessibility tests). */
async function accessible(page: Page, info: TestInfo) {
	if (info.project.name !== 'webkit') await expectAccessible(page);
}

test.describe('calculators', () => {
	test('age: exact age on a cut-off date and exam limits, from a shareable link', async ({
		page
	}, info) => {
		await page.goto('tools/age-calculator');
		await page.getByLabel('Date of birth').fill('1995-08-15');
		await page.getByLabel('Age on').fill('2026-08-01');
		await page.getByLabel('Minimum age').fill('21');
		await page.getByLabel('Maximum age').fill('32');
		const result = page.getByTestId('age-result');
		await expect(result).toHaveText(/30\s*years\s*11\s*months\s*17\s*days/);
		await expect(page.getByText('Tuesday', { exact: true })).toBeVisible();
		await expect(page.getByText('Within the age limit')).toBeVisible();
		await expect(page.getByText(/2 August 1993 to 1 August 2005/)).toBeVisible();
		await accessible(page, info);

		await expect(page).toHaveURL(/dob=1995-08-15/);
		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		await expect(result).toHaveText(/30\s*years\s*11\s*months\s*17\s*days/);
		await expect(page.getByText('Within the age limit')).toBeVisible();
	});

	test('EMI: a loan typed in lakh, prepayment savings, CSV and PDF schedules, and print', async ({
		page
	}, info) => {
		await page.goto('tools/emi-calculator');
		await page.getByLabel('Loan amount', { exact: true }).fill('10 lakh');
		await expect(page.getByText('= 10 lakh')).toBeVisible();
		await page.getByLabel('Interest rate (% a year)', { exact: true }).fill('8.5');
		await page.getByLabel('Tenure', { exact: true }).fill('20');
		await expect(page.getByTestId('emi')).toHaveText('₹8,678');
		await expect(page).toHaveURL(/a=1000000/);

		const [csv] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'CSV' }).click()
		]);
		expect(csv.suggestedFilename()).toBe('emi-schedule.csv');
		// A header and one line per monthly instalment.
		expect((await downloaded(csv)).toString('utf8').trim().split('\n')).toHaveLength(241);
		const [pdf] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'PDF' }).click()
		]);
		expect((await PDFDocument.load(await downloaded(pdf))).getTitle()).toBe('Loan EMI schedule');

		await page.getByText('Prepayments (optional)').click();
		await page.getByRole('button', { name: 'Add a part-payment' }).click();
		await expect(page.getByTestId('emi-saved')).toBeVisible();
		await expect(page.getByText(/sooner/)).toBeVisible();
		await accessible(page, info);

		await page.emulateMedia({ media: 'print' });
		await expect(page.locator('header.top')).toBeHidden();
		await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
		await expect(page.getByTestId('emi')).toBeVisible();
	});

	test('GST: GST added and split, an invoice of several items, and a slab that no longer applies', async ({
		page
	}, info) => {
		await page.goto('tools/gst-calculator');
		await page.getByLabel('Amount (₹)').fill('1000');
		await page.getByRole('button', { name: '18%', exact: true }).click();
		await expect(page.getByTestId('gst-total')).toHaveText('₹1,180.00');
		await expect(page.getByTestId('gst-cgst')).toHaveText('₹90.00');

		await page.getByLabel('Amount (₹)').fill('500');
		await page.getByRole('button', { name: 'Add an item' }).click();
		await page.getByRole('button', { name: 'Add an item' }).click();
		await page.getByLabel('GST', { exact: true }).nth(1).selectOption('5');
		await expect(page.getByTestId('gst-invoice-total')).toHaveText('₹1,115.00');
		await page.getByLabel('Round the total to the nearest rupee').check();
		await expect(page).toHaveURL(/ro=1/);
		await accessible(page, info);

		await page.getByLabel('Invoice date').fill('2026-03-31');
		await page.getByLabel('Custom rate (%)').fill('28');
		await expect(page.getByText(/28% isn't a GST slab on 31 March 2026/)).toBeVisible();
	});

	// @smoke: WebKit runs it on every push (and every calculator weekly).
	test(
		'percentages: answers as you type, a shareable link, and none for a change from zero',
		{ tag: '@smoke' },
		async ({ page }, info) => {
			await page.goto('tools/percentage-calculator');
			await page.getByRole('textbox', { name: 'Percentage' }).first().fill('12.5');
			await page.getByRole('textbox', { name: 'Number' }).first().fill('640');
			await expect(page.getByTestId('pct-of')).toHaveText('80');
			await page.getByRole('textbox', { name: 'Old value' }).fill('80');
			await page.getByRole('textbox', { name: 'New value' }).fill('60');
			await expect(page.getByTestId('pct-change')).toHaveText('-25%');
			await expect(page).toHaveURL(/ch=80_60/);
			await accessible(page, info);

			await page.getByRole('textbox', { name: 'Old value' }).fill('0');
			await expect(page.getByTestId('pct-change')).toHaveText('—');
		}
	);

	test('SIP: the standard projection with its chart, then a lump sum', async ({ page }, info) => {
		await page.goto('tools/sip-calculator');
		await expect(page.getByTestId('sip-value')).toHaveText('₹23,23,391');
		await expect(
			page.getByRole('img', { name: /Growth of the investment over 10 years/ })
		).toBeVisible();
		await accessible(page, info);

		await page.getByRole('radio', { name: 'Lump sum' }).click();
		await page.getByLabel('One-time investment (₹)', { exact: true }).fill('1,00,000');
		await expect(page.getByTestId('sip-value')).toHaveText('₹3,10,585');
		await expect(page).toHaveURL(/mode=lump/);
	});

	test('units: kilograms to pounds, lakh/crore in words, and an impossible temperature', async ({
		page
	}, info) => {
		await page.goto('tools/unit-converter');
		await page.getByRole('button', { name: 'Weight' }).click();
		await page.getByLabel('Value', { exact: true }).fill('1');
		await expect(page.getByTestId('unit-result')).toHaveText('2.204623');

		await page.getByRole('button', { name: 'Numbers (lakh/crore)' }).click();
		await page.getByLabel('Value', { exact: true }).fill('2.5');
		await expect(page.getByTestId('unit-result')).toHaveText('25');
		await expect(page.getByTestId('num-indian')).toHaveText('2,50,00,000');
		await expect(page.getByTestId('num-words')).toHaveText('two crore fifty lakh');
		await expect(page).toHaveURL(/c=numbers/);
		await accessible(page, info);

		await page.getByRole('button', { name: 'Temperature' }).click();
		await page.getByLabel('Value', { exact: true }).fill('-300');
		await expect(page.getByText("That's below absolute zero (−273.15 °C).")).toBeVisible();
		await expect(page.getByTestId('unit-result')).toHaveCount(0);
	});
});
