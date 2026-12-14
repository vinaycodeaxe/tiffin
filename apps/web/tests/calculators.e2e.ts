import AxeBuilder from '@axe-core/playwright';
import { PDFDocument } from '@cantoo/pdf-lib';
import { downloaded, expect, test } from './fixtures';

const CALCULATORS = [
	'tools/age-calculator',
	'tools/emi-calculator',
	'tools/gst-calculator',
	'tools/percentage-calculator',
	'tools/sip-calculator',
	'tools/unit-converter'
];

test.describe('calculators', () => {
	test('age: exact age as on a cut-off date, limits, and a shareable link', async ({ page }) => {
		await page.goto('tools/age-calculator');
		await page.getByLabel('Date of birth').fill('1995-08-15');
		await page.getByLabel('Age on').fill('2026-08-01');
		await expect(page.getByTestId('age-result')).toHaveText(/30\s*years\s*11\s*months\s*17\s*days/);
		await expect(page.getByText('Tuesday', { exact: true })).toBeVisible();
		await page.getByLabel('Minimum age').fill('21');
		await page.getByLabel('Maximum age').fill('32');
		await expect(page.getByText('Within the age limit')).toBeVisible();
		await expect(page.getByText(/2 August 1993 to 1 August 2005/)).toBeVisible();

		await expect(page).toHaveURL(/dob=1995-08-15/);
		await expect(page).toHaveURL(/min=21/);
		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		await expect(page.getByTestId('age-result')).toHaveText(/30\s*years\s*11\s*months\s*17\s*days/);

		await page.getByLabel('Date of birth').fill('2000-02-29');
		await page.getByLabel('Age on').fill('2001-02-28');
		await expect(page.getByText(/happy birthday/i)).toBeVisible();
	});

	test('EMI: bank-table EMI, prepayment savings, CSV and PDF export', async ({ page }) => {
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
		const lines = (await downloaded(csv)).toString('utf8').trim().split('\n');
		expect(lines).toHaveLength(241);
		expect(lines[0]).toContain('Opening balance');
		expect(lines.at(-1)).toMatch(/,0\.00$/);

		await page.getByText('Prepayments (optional)').click();
		await page.getByRole('button', { name: 'Add a part-payment' }).click();
		await expect(page.getByTestId('emi-saved')).toBeVisible();
		await expect(page.getByText(/sooner/)).toBeVisible();

		await page.getByRole('radio', { name: 'Monthly' }).click();
		await expect(page.getByRole('region', { name: 'Amortisation schedule table' })).toContainText(
			'₹8,678'
		);
		const [pdf] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'PDF' }).click()
		]);
		const doc = await PDFDocument.load(await downloaded(pdf));
		expect(doc.getPageCount()).toBeGreaterThan(1);
		expect(doc.getTitle()).toBe('Loan EMI schedule');
	});

	test('GST: add, remove, IGST and a multi-item summary', async ({ page }) => {
		await page.goto('tools/gst-calculator');
		await page.getByLabel('Amount (₹)').fill('1000');
		await page.getByRole('button', { name: '18%', exact: true }).click();
		await expect(page.getByTestId('gst-total')).toHaveText('₹1,180.00');
		await expect(page.getByTestId('gst-cgst')).toHaveText('₹90.00');

		await page.getByRole('radio', { name: 'Includes GST (remove)' }).click();
		await page.getByLabel('Amount (₹)').fill('999');
		await expect(page.getByTestId('gst-total')).toHaveText('₹846.61');
		await expect(page.getByTestId('gst-tax')).toHaveText('₹152.39');

		await page.getByRole('radio', { name: 'Other state (IGST)' }).click();
		await expect(page.getByTestId('gst-igst')).toHaveText('₹152.39');

		await page.getByRole('radio', { name: 'Excludes GST (add)' }).click();
		await page.getByLabel('Invoice date').fill('2025-03-31');
		await expect(page.getByRole('button', { name: '28%', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: '40%', exact: true })).toHaveCount(0);
		await page.getByLabel('Invoice date').fill('2026-03-31');
		await page.getByLabel('Custom rate (%)').fill('28');
		await expect(page.getByText(/28% isn't a GST slab on 31 March 2026/)).toBeVisible();
		await page.getByRole('button', { name: '18%', exact: true }).click();
		await page.getByLabel('Amount (₹)').fill('500');
		await page.getByRole('button', { name: 'Add an item' }).click();
		await page.getByRole('button', { name: 'Add an item' }).click();
		await page.getByLabel('GST', { exact: true }).nth(1).selectOption('5');
		await expect(page.getByTestId('gst-invoice-total')).toHaveText('₹1,115.00');
		await page.getByLabel('Round the total to the nearest rupee').check();
		await expect(page).toHaveURL(/ro=1/);
	});

	test('percentages answer as you type @smoke', async ({ page }) => {
		await page.goto('tools/percentage-calculator');
		await expect(page.getByTestId('pct-of')).toHaveText('30');
		await page.getByRole('textbox', { name: 'Percentage' }).first().fill('12.5');
		await page.getByRole('textbox', { name: 'Number' }).first().fill('640');
		await expect(page.getByTestId('pct-of')).toHaveText('80');
		await page.getByRole('textbox', { name: 'Old value' }).fill('80');
		await page.getByRole('textbox', { name: 'New value' }).fill('60');
		await expect(page.getByTestId('pct-change')).toHaveText('-25%');
		await expect(page.getByTestId('pct-before')).toHaveText('1,000');
		await expect(page).toHaveURL(/ch=80_60/);
	});

	test('SIP: standard projection, step-up and an accessible chart', async ({ page }) => {
		await page.goto('tools/sip-calculator');
		await expect(page.getByTestId('sip-value')).toHaveText('₹23,23,391');
		await expect(page.getByTestId('sip-invested')).toHaveText('₹12,00,000');
		await expect(
			page.getByRole('img', { name: /Growth of the investment over 10 years/ })
		).toBeVisible();
		await page.getByRole('radio', { name: 'Step-up SIP' }).click();
		await expect(page.getByTestId('sip-invested')).not.toHaveText('₹12,00,000');
		await page.getByRole('radio', { name: 'Lump sum' }).click();
		await page.getByLabel('One-time investment (₹)', { exact: true }).fill('1,00,000');
		await expect(page.getByTestId('sip-value')).toHaveText('₹3,10,585');
		await expect(page).toHaveURL(/mode=lump/);
	});

	test('units: conversions, temperatures and lakh/crore in words', async ({ page }) => {
		await page.goto('tools/unit-converter');
		await page.getByRole('button', { name: 'Weight' }).click();
		await page.getByLabel('Value', { exact: true }).fill('1');
		await expect(page.getByTestId('unit-result')).toHaveText('2.204623');
		await page.getByRole('button', { name: 'Temperature' }).click();
		await page.getByLabel('Value', { exact: true }).fill('100');
		await expect(page.getByTestId('unit-result')).toHaveText('212');
		await page.getByRole('button', { name: 'Swap units' }).click();
		await expect(page.getByTestId('unit-result')).toHaveText('37.777778');
		await page.getByRole('button', { name: 'Numbers (lakh/crore)' }).click();
		await page.getByLabel('Value', { exact: true }).fill('2.5');
		await expect(page.getByTestId('unit-result')).toHaveText('25');
		await expect(page.getByTestId('num-indian')).toHaveText('2,50,00,000');
		await expect(page.getByTestId('num-words')).toHaveText('two crore fifty lakh');
		await expect(page).toHaveURL(/c=numbers/);
	});

	test('calculators print without the site chrome', async ({ page }) => {
		await page.goto('tools/emi-calculator');
		await page.emulateMedia({ media: 'print' });
		await expect(page.locator('header.top')).toBeHidden();
		await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
		await expect(page.getByTestId('emi')).toBeVisible();
	});

	for (const path of CALCULATORS) {
		test(`${path} has no detectable accessibility violations`, async ({ page }) => {
			await page.goto(path);
			await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
			const results = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze();
			expect(
				results.violations.map(
					(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
				)
			).toEqual([]);
		});
	}
});
