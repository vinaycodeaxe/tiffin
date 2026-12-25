import type { Locator, Page } from '@playwright/test';
import {
	activeDownloads,
	captureClipboard,
	downloaded,
	expect,
	openToolMenu,
	test
} from './fixtures';
import { expectAccessible, pdfjsText, pdfText } from './formats';
import { keepShelf, narrow } from './publishing';

test.beforeEach(narrow);

const inputs = (page: Page) => page.locator('section[aria-labelledby="inputs-heading"]');
const output = (page: Page) => page.locator('section[aria-labelledby="output-heading"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const group = (page: Page, name: string) => inputs(page).getByRole('group', { name, exact: true });
const value = (page: Page, label: string) =>
	output(page).getByText(label, { exact: true }).locator('..').locator('dd');
const field = (page: Page, label: string) => inputs(page).getByLabel(label, { exact: true });
const select = (page: Page, name: string) =>
	inputs(page).getByRole('combobox', { name, exact: true });

async function fill(panel: Locator, values: Record<string, string>) {
	for (const [label, text] of Object.entries(values))
		await panel.getByLabel(label, { exact: true }).fill(text);
}

async function open(page: Page, slug: string) {
	await keepShelf(page);
	await page.goto(`tools/${slug}`);
	await expect(inputs(page)).toBeVisible();
}

async function checkUI(page: Page) {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		scrollTo({ top: 0, behavior: 'instant' });
	});
	await expectAccessible(page);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(page.url()).not.toMatch(/[?#]/);
	await expect(output(page)).not.toContainText(/NaN|Infinity/);
}

async function checkPrivate(page: Page) {
	await checkUI(page);
	const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
	expect(storage).not.toMatch(
		/tiffin:(stats|invoice|tool-settings)|test:shelf-write|PrivateOrder|PrivateParcel|7654\.32/
	);
	const { origins } = await page.context().storageState({ indexedDB: true });
	expect(origins).toMatchObject([
		{
			indexedDB: [
				{
					name: 'tiffin',
					stores: expect.arrayContaining([
						expect.objectContaining({ name: 'shelf', records: [] }),
						expect.objectContaining({ name: 'invoices', records: [] })
					])
				}
			]
		}
	]);
}

async function reset(page: Page, name: string) {
	await button(page, 'Reset').click();
	await expect(field(page, name)).toHaveValue('');
	await expect(output(page).getByRole('table')).toHaveCount(0);
	await expect(output(page).getByRole('status')).toHaveCount(0);
	await expect(button(page, 'Download PDF')).toHaveCount(0);
}

async function save(page: Page, filename: string) {
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		button(page, `Download ${filename.endsWith('.csv') ? 'CSV' : 'PDF'}`).click()
	]);
	expect(file.suggestedFilename()).toBe(filename);
	return downloaded(file);
}

async function printable(page: Page) {
	await page.emulateMedia({ media: 'print' });
	await expect(inputs(page)).toBeHidden();
	await expect(page.locator('main h1')).toBeHidden();
	await expect(output(page).getByRole('table')).toBeVisible();
	await expect(output(page).getByRole('button')).toHaveCount(0);
	await page.emulateMedia({ media: 'screen' });
}

test('compares discounted packs, not their sticker prices or unlike quantities', async ({
	page
}) => {
	await open(page, 'shopping-comparison');
	const first = group(page, 'Pack 1');
	const second = group(page, 'Pack 2');
	await fill(first, {
		'Pack size': '750',
		'Pack price': '120',
		'First discount (%)': '10',
		'Extra discount (%)': '20'
	});
	await fill(second, { 'Pack size': '500', 'Pack price': '60' });
	await expect(output(page).getByRole('status')).toContainText('Best value: Pack 1');
	await expect(output(page).locator('tbody tr').first().locator('td')).toHaveText([
		'750 g',
		'33.60',
		'86.40',
		'115.20'
	]);
	await expect(output(page).locator('tbody tr').last()).toContainText('120.00');
	await checkPrivate(page);
	await second.getByLabel('Unit').selectOption('ml');
	await expect(page.getByRole('alert')).toContainText('compatible units');
	await expect(output(page).getByRole('table')).toHaveCount(0);
	await button(page, 'Add pack').click();
	await expect(group(page, 'Pack 3').getByLabel('Pack size')).toBeFocused();
	await button(page, 'Remove pack 3').click();
	await button(page, 'Reset').click();
	await expect(first.getByLabel('Pack size')).toHaveValue('');
	await expect(second.getByLabel('Unit')).toHaveValue('g');
});

test(
	'prices from cost or a target and copies only a public link',
	{ tag: '@base' },
	async ({ page }) => {
		await open(page, 'pricing-calculator');
		await fill(inputs(page), { 'Cost per unit': '80', 'Selling price': '100' });
		await expect(value(page, 'Profit margin')).toHaveText('20%');
		await expect(value(page, 'Markup')).toHaveText('25%');
		await select(page, 'Solve for').selectOption('price');
		await field(page, 'Target margin (%)').fill('100');
		await expect(page.getByRole('alert')).toContainText('not possible');
		await field(page, 'Target margin (%)').fill('20');
		await expect(output(page).getByRole('status')).toHaveText('Minimum price: 100.00');
		await select(page, 'Solve for').selectOption('cost');
		await select(page, 'Target basis').selectOption('markup');
		await field(page, 'Target markup (%)').fill('25');
		await expect(value(page, 'Cost per unit')).toHaveText('80.00');
		await checkPrivate(page);
		const copied = await captureClipboard(page);
		await openToolMenu(page);
		await button(page, 'Copy tool link').click();
		expect(await copied()).toMatch(/\/tools\/pricing-calculator$/);
		await reset(page, 'Cost per unit');
	}
);

test('finds a whole-unit break-even and explains a zero contribution', async ({ page }) => {
	await open(page, 'break-even-planner');
	await fill(inputs(page), {
		'Fixed costs': '1000',
		'Selling price per unit': '3.45',
		'Variable cost per unit': '1.80',
		'Planned sales in units (optional)': '606'
	});
	await expect(output(page).getByRole('status')).toHaveText('607 units');
	await expect(value(page, 'Profit at 606 planned units')).toHaveText('-0.10');
	await checkPrivate(page);
	await field(page, 'Variable cost per unit').fill('3.45');
	await expect(output(page)).toContainText('No finite break-even point');
	await field(page, 'Fixed costs').fill('0');
	await expect(output(page).getByRole('status')).toHaveText('0 units');
	await reset(page, 'Fixed costs');
});

test('converts gross pay with a sales threshold and commission-only work', async ({ page }) => {
	await open(page, 'pay-and-commission-calculator');
	await select(page, 'Pay per').selectOption('Hour');
	await select(page, 'Commission').selectOption('above');
	await fill(inputs(page), {
		'Base pay': '25',
		'Paid hours per week': '20',
		'Paid weeks per year': '48',
		'Annual sales amount': '75000',
		'Annual threshold': '55000',
		'Commission rate (%)': '5'
	});
	await expect(output(page).getByRole('status')).toHaveText('25,000.00 per year');
	await expect(output(page).getByRole('row', { name: /Month/ }).getByRole('cell')).toHaveText([
		'2,000.00',
		'83.33',
		'2,083.33'
	]);
	await checkPrivate(page);
	await select(page, 'Commission').selectOption('flat');
	await fill(inputs(page), {
		'Base pay': '0',
		'Annual sales count': '3',
		'Commission per sale': '1.25'
	});
	await expect(output(page).getByRole('status')).toHaveText('3.75 per year');
	await reset(page, 'Base pay');
});

test('plans an hourly rate after non-billable hours and costs', async ({ page }) => {
	await open(page, 'freelance-rate-planner');
	await fill(inputs(page), {
		'Annual income target before tax': '50000',
		'Monthly overhead': '250',
		'Other annual expenses': '1000',
		'Working weeks per year': '50',
		'Non-billable hours per week': '40'
	});
	await expect(page.getByRole('alert')).toContainText('Leave some billable hours');
	await field(page, 'Non-billable hours per week').fill('11');
	await expect(output(page).getByRole('status')).toHaveText('37.25 per billable hour');
	await expect(value(page, 'Billable hours per year')).toHaveText('1,450');
	await checkPrivate(page);
	await reset(page, 'Annual income target before tax');
});

test('campaign costs separate missing impressions, zero clicks and actual zero spend', async ({
	page
}) => {
	await open(page, 'campaign-metrics');
	await fill(inputs(page), {
		'Ad spend': '100',
		'Other campaign costs': '50',
		'Attributed revenue': '300',
		Clicks: '0',
		Conversions: '10',
		'New customers': '5'
	});
	await expect(value(page, 'Cost per click (CPC)')).toHaveText('No clicks');
	await expect(value(page, 'Cost per 1,000 impressions (CPM)')).toHaveText('Enter impressions');
	await fill(inputs(page), { Clicks: '100', Impressions: '10000' });
	await expect(value(page, 'Cost per click (CPC)')).toHaveText('1.00');
	await expect(value(page, 'Cost per 1,000 impressions (CPM)')).toHaveText('10.00');
	await expect(value(page, 'Customer acquisition cost (CAC)')).toHaveText('30.00');
	await expect(value(page, 'Return on total cost (ROI)')).toHaveText('100%');
	await checkPrivate(page);
	await field(page, 'Ad spend').fill('0');
	await expect(value(page, 'Cost per click (CPC)')).toHaveText('0.00');
	await expect(value(page, 'Return on ad spend (ROAS)')).toHaveText('No ad spend');
	await reset(page, 'Ad spend');
});

test('projects editable sales scenarios and downloads monthly units and revenue', async ({
	page
}) => {
	await open(page, 'revenue-projection');
	await field(page, 'Months (1–60)').fill('3');
	for (const [index, growth] of ['10', '-10'].entries()) {
		await fill(group(page, `Scenario ${index + 1}`), {
			'First month units': '100',
			'Price per unit': '2.50',
			'Monthly volume growth (%)': growth
		});
	}
	const totals = page.getByRole('table', { name: 'Scenario totals' });
	await expect(totals.locator('tbody tr').first().locator('td')).toHaveText([
		'331',
		'827.50',
		'0.00'
	]);
	await expect(totals.locator('tbody tr').last().locator('td')).toHaveText([
		'271',
		'677.50',
		'-150.00'
	]);
	await button(page, 'Copy last scenario').click();
	await group(page, 'Scenario 3').getByLabel('Price per unit').fill('0');
	await checkPrivate(page);
	const active = await activeDownloads(page);
	const csv = (await save(page, 'revenue-projection.csv')).toString().trim().split('\r\n');
	expect(csv).toHaveLength(10);
	expect(csv[3]).toBe('INR,Scenario 1,3,121,302.50,827.50');
	expect(csv[9]).toBe('INR,Scenario 3,3,81,0.00,0.00');
	expect(await active()).toBe(1);
	await button(page, 'Reset').click();
	await expect(group(page, 'Scenario 1').getByLabel('Price per unit')).toHaveValue('');
	await expect(group(page, 'Scenario 3')).toHaveCount(0);
	expect(await active()).toBe(0);
});

test('compares simple, compound and observed returns with deposit timing', async ({ page }) => {
	await open(page, 'investment-return-comparison');
	await fill(inputs(page), {
		'Starting balance': '1000',
		'Rate per month (%)': '1',
		'Deposit per month': '100',
		'Actual ending value (optional)': '1100'
	});
	await expect(output(page).getByRole('status')).toHaveText('Compound: 2,395.08');
	const comparison = page.getByRole('table', { name: 'Returns', exact: true });
	await expect(comparison.getByRole('row', { name: /Actual/ })).toContainText('-50%');
	await expect(comparison.getByRole('row', { name: /Compound/ })).toContainText('12.6825%');
	await checkPrivate(page);
	const csv = (await save(page, 'investment-returns.csv')).toString().trim().split('\r\n');
	expect(csv[1]).toBe('INR,1,1100.00,1110.00,1110.00');
	expect(csv[12]).toBe('INR,12,2200.00,2386.00,2395.08');
	await select(page, 'Deposit timing').selectOption('start');
	await expect(output(page).getByRole('status')).toHaveText('Compound: 2,407.76');
	await reset(page, 'Starting balance');
});

test('solves a savings goal in either direction, including no growth', async ({ page }) => {
	await open(page, 'savings-goal-planner');
	await fill(inputs(page), {
		'Savings goal': '3000',
		'Starting balance': '1000',
		'Rate per month (%)': '1'
	});
	const answer = output(page).getByRole('status');
	await expect(answer).toHaveText('147.70 per month');
	await checkPrivate(page);
	const schedule = (await save(page, 'savings-goal.csv')).toString().trim().split('\r\n');
	expect(schedule[12]).toBe('INR,12,2772.40,227.63,3000.03');
	await field(page, 'Rate per month (%)').fill('0');
	await expect(answer).toHaveText('166.67 per month');
	await select(page, 'Solve for').selectOption('time');
	await expect(page.getByRole('alert')).toContainText('Unreachable goal');
	await field(page, 'Deposit per month').fill('166.66');
	await expect(answer).toHaveText('13 months');
	await reset(page, 'Savings goal');
});

test('purchasing power follows calendar dates and user-entered rates', async ({ page }) => {
	await open(page, 'purchasing-power-calculator');
	await fill(inputs(page), {
		'Original cost': '100',
		'Original date': '2024-02-29',
		'Comparison date': '2026-02-28',
		'Annual inflation (%)': '10'
	});
	await expect(output(page).getByRole('status')).toHaveText('Equivalent cost: 121.00');
	await expect(value(page, 'Cumulative price change')).toHaveText('21%');
	await checkPrivate(page);
	await field(page, 'Annual inflation (%)').fill('-100');
	await expect(page.getByRole('alert')).toContainText('Annual inflation');
	await reset(page, 'Original cost');
});

async function shipment(page: Page) {
	await fill(inputs(page), {
		'Shipment reference': 'PrivateParcel',
		Sender: 'Tea store',
		'Ship to': 'Dock 2',
		'Item description or SKU': 'Mint tea',
		Quantity: '9',
		'Parcel (optional)': 'Box 3'
	});
}

test(
	'a packing checklist prints quantities and parcels without prices',
	{ tag: '@base' },
	async ({ page }) => {
		await open(page, 'packing-list');
		await shipment(page);
		await group(page, 'Item 1').getByLabel('Packed').check();
		await button(page, 'Add item').click();
		await fill(group(page, 'Item 2'), { 'Item description or SKU': 'Black tea', Quantity: '3' });
		await expect(value(page, 'Lines packed')).toHaveText('1 of 2');
		await expect(inputs(page).getByLabel(/price|currency|tax/i)).toHaveCount(0);
		await checkPrivate(page);
		await printable(page);
		const active = await activeDownloads(page);
		const text = pdfText(await save(page, 'packing-list.pdf'));
		for (const part of ['Packing list', 'PrivateParcel', '9 pcs', 'Box 3', '[x]', '[ ]', '3 pcs'])
			expect(text).toContain(part);
		expect(text).not.toMatch(/price|amount|currency|tax|subtotal|invoice/i);
		expect(await active()).toBe(1);
		await reset(page, 'Shipment reference');
		expect(await active()).toBe(0);
	}
);

test(
	'a purchase order is an itemised request to a supplier, not a bill',
	{ tag: '@base' },
	async ({ page }) => {
		await open(page, 'purchase-order');
		await fill(inputs(page), {
			'Purchase order number': 'PrivateOrder',
			Date: '2026-05-01',
			Buyer: 'Acme',
			Supplier: 'चाय',
			'Deliver to': 'East warehouse',
			'Requested delivery date': '2026-05-14',
			'Item description or SKU': 'Tea 724',
			Quantity: '1.5',
			Unit: 'kg',
			'Unit price': '3.33',
			Freight: '0.10',
			'Tax amount': '0.25',
			'Order terms': 'Net 30'
		});
		await button(page, 'Add item').click();
		await fill(group(page, 'Item 2'), {
			'Item description or SKU': 'Tin',
			Quantity: '3',
			'Unit price': '0.10'
		});
		await expect(value(page, 'Subtotal')).toHaveText('5.30');
		await expect(value(page, 'Order total')).toHaveText('5.65');
		await checkPrivate(page);
		await printable(page);
		const active = await activeDownloads(page);
		const text = await pdfjsText(await save(page, 'purchase-order.pdf'));
		for (const part of [
			'Purchase order',
			'PrivateOrder',
			'चाय',
			'East warehouse',
			'2026-05-14',
			'Tea 724',
			'5.30',
			'5.65',
			'Net 30'
		])
			expect(text).toContain(part);
		expect(text).not.toMatch(/invoice|balance due|paid|UPI/i);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /Packing list/ })
			.click();
		await expect(field(page, 'Shipment reference')).toHaveValue('');
		expect(await active()).toBe(0);
		await page.goBack();
		await expect(field(page, 'Purchase order number')).toHaveValue('');
	}
);

const workspace = (page: Page, name: string) =>
	page.getByRole('radiogroup', { name: 'Invoice workspace' }).getByRole('radio', { name });

async function hours(page: Page) {
	await workspace(page, 'Hourly invoice').click();
	await fill(inputs(page), {
		'Invoice number': 'PrivateTime-015',
		Business: 'PrivateStudio',
		Customer: 'New customer',
		'Work description': 'PrivateResearch',
		Hours: '3',
		Minutes: '45',
		'Hourly rate': '250.25'
	});
	await expect(value(page, 'Amount due')).toHaveText('938.44');
}

test(
	'hourly billing and linked credits do not update the original draft, business profile or numbering',
	{ tag: '@base' },
	async ({ page }) => {
		await keepShelf(page);
		await page.goto('tools/invoice-generator');
		await expect(workspace(page, 'Standard documents')).toHaveAttribute('aria-checked', 'true');
		await page.locator('#inv-number').fill('INV-123');
		await page.locator('#inv-seller-name').fill('Original supplier');
		await page.locator('#inv-buyer-name').fill('Original customer');
		await page.locator('#inv-item-0-desc').fill('Standard services');
		await page.locator('#inv-item-0-rate').fill('1000');
		await expect(page.getByText('Saved documents (1)')).toBeVisible();
		await save(page, 'Tax-Invoice-INV-123.pdf');
		await expect
			.poll(() => page.evaluate(() => localStorage.getItem('tiffin:invoice-numbers')))
			.toContain('INV-123');
		const stored = async () => (await page.context().storageState({ indexedDB: true })).origins;
		const before = await stored();
		expect(JSON.stringify(before)).toContain('Original supplier');
		const active = await activeDownloads(page);
		await hours(page);
		await expect(page.getByText(/Private workspace: no draft/)).toBeVisible();
		await expect(button(page, 'Export JSON')).toBeHidden();
		await field(page, 'Minutes').fill('60');
		await expect(inputs(page).getByRole('alert')).toContainText('59');
		await field(page, 'Minutes').fill('45');
		await button(page, 'Add time entry').click();
		await fill(group(page, 'Time entry 2'), {
			'Work description': 'Review',
			Minutes: '15',
			'Hourly rate': '300'
		});
		await expect(value(page, 'Total time')).toHaveText('4h 00m');
		await checkUI(page);
		await printable(page);
		const time = pdfText(await save(page, 'hourly-invoice.pdf'));
		for (const part of [
			'PrivateTime-015',
			'PrivateStudio',
			'3h 45m',
			'250.25',
			'938.44',
			'4h 00m',
			'1,013.44'
		])
			expect(time).toContain(part);
		expect(time).not.toContain('Original supplier');
		expect(await active()).toBe(1);

		await workspace(page, 'Credit note').click();
		await expect(field(page, 'Original invoice number')).toHaveValue('');
		expect(await active()).toBe(0);
		await button(page, 'Use open invoice').click();
		await expect(field(page, 'Original invoice number')).toHaveValue('INV-123');
		await expect(field(page, 'Original invoice total')).toHaveValue('1180.00');
		await fill(inputs(page), {
			'Credit note number': 'PrivateCredit-4',
			'Previous credits': '30',
			'Reason for adjustment': 'PrivateReturn',
			'Credit amount': '1180'
		});
		await expect(inputs(page).getByRole('alert')).toContainText('cannot exceed');
		await expect(button(page, 'Download PDF')).toBeHidden();
		await field(page, 'Credit amount').fill('150.05');
		await expect(value(page, 'Adjusted invoice value')).toHaveText('999.95');
		await checkUI(page);
		const credit = pdfText(await save(page, 'credit-note.pdf'));
		for (const part of [
			'PrivateCredit-4',
			'Original invoice',
			'INV-123',
			'PrivateReturn',
			'-150.05',
			'-30.00',
			'999.95'
		])
			expect(credit).toContain(part);
		expect(credit).not.toContain('PrivateTime');
		await reset(page, 'Original invoice number');
		expect(await active()).toBe(0);
		await workspace(page, 'Hourly invoice').click();
		await expect(field(page, 'Work description')).toHaveValue('');
		await workspace(page, 'Standard documents').click();
		await expect(page.locator('#inv-number')).toHaveValue('INV-123');
		await expect(page.locator('#inv-total')).toHaveText('₹1,180.00');
		expect(await stored()).toEqual(before);
		const [backup] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Export JSON').click()
		]);
		const json = (await downloaded(backup)).toString();
		expect(json).toContain('Standard services');
		expect(json).not.toMatch(/Private|New customer/);
		await button(page, 'New').click();
		await expect(page.locator('#inv-number')).toHaveValue('INV-124');
		await expect(page.locator('#inv-seller-name')).toHaveValue('Original supplier');
	}
);

test('quotation and receipt retain their own number series and full-payment default', async ({
	page
}) => {
	await page.goto('tools/invoice-generator');
	const kind = page.getByRole('radiogroup', { name: 'Document type' });
	await kind.getByRole('radio', { name: 'Quotation' }).click();
	await expect(page.locator('#inv-number')).toHaveValue(/^QT-.*-001$/);
	await page.locator('#inv-number').fill('Q-17');
	await page.locator('#inv-item-0-desc').fill('Consultation');
	await page.locator('#inv-item-0-rate').fill('100');
	await workspace(page, 'Credit note').click();
	await expect(button(page, 'Use open invoice')).toHaveCount(0);
	await workspace(page, 'Standard documents').click();
	await expect(page.getByLabel('Valid until')).toBeVisible();
	expect(pdfText(await save(page, 'Quotation-Q-17.pdf'))).toContain('QUOTATION');
	await kind.getByRole('radio', { name: 'Receipt' }).click();
	await expect(page.locator('#inv-number')).toHaveValue(/^RCPT-.*-001$/);
	await page.locator('#inv-number').fill('R-12');
	await expect(page.getByLabel('Valid until')).toHaveCount(0);
	const receipt = pdfText(await save(page, 'Payment-Receipt-R-12.pdf'));
	expect(receipt).toContain('PAYMENT RECEIPT');
	expect(receipt).toMatch(/Amount received\s+118\.00/);
	await kind.getByRole('radio', { name: 'Quotation' }).click();
	await expect(page.locator('#inv-number')).toHaveValue('Q-18');
});

test('private work and export still work with storage denied', async ({ page }) => {
	await page.addInitScript(() => {
		const denied = () => {
			throw new DOMException('Blocked', 'SecurityError');
		};
		Storage.prototype.getItem = denied;
		Storage.prototype.setItem = denied;
		IDBFactory.prototype.open = denied;
	});
	await page.goto('tools/packing-list');
	await shipment(page);
	expect(pdfText(await save(page, 'packing-list.pdf'))).toContain('PrivateParcel');
	await page.goto('tools/invoice-generator');
	await hours(page);
	expect(pdfText(await save(page, 'hourly-invoice.pdf'))).toContain('938.44');
	await page.waitForLoadState('networkidle');
	await page.goto('tools/savings-goal-planner');
	await fill(inputs(page), {
		'Starting balance': '0',
		'Savings goal': '1200',
		'Rate per month (%)': '0'
	});
	expect((await save(page, 'savings-goal.csv')).toString()).toContain(
		'INR,12,1200.00,0.00,1200.00'
	);
});

const related = [
	['bill-splitter', ['shopping-comparison', 'pricing-calculator']],
	['expense-report', ['break-even-planner', 'pay-and-commission-calculator']],
	['statistics-calculator', ['campaign-metrics', 'revenue-projection']],
	[
		'sip-calculator',
		['investment-return-comparison', 'savings-goal-planner', 'purchasing-power-calculator']
	],
	['invoice-generator', ['freelance-rate-planner', 'packing-list', 'purchase-order']]
] as const;

async function offlineExample(page: Page, slug: string) {
	switch (slug) {
		case 'shopping-comparison':
			for (const i of [1, 2])
				await fill(group(page, `Pack ${i}`), { 'Pack size': '100', 'Pack price': String(i) });
			await expect(output(page)).toContainText('Best value: Pack 1');
			break;
		case 'break-even-planner':
			await fill(inputs(page), {
				'Fixed costs': '10',
				'Selling price per unit': '4',
				'Variable cost per unit': '1'
			});
			await expect(output(page).getByRole('status')).toHaveText('4 units');
			break;
		case 'pay-and-commission-calculator':
			await field(page, 'Base pay').fill('7654.32');
			await expect(output(page).getByRole('status')).toHaveText('7,654.32 per year');
			break;
		case 'campaign-metrics':
			await fill(inputs(page), { 'Ad spend': '7', Clicks: '2' });
			await expect(value(page, 'Cost per click (CPC)')).toHaveText('3.50');
			break;
		case 'revenue-projection':
			for (const i of [1, 2])
				await fill(group(page, `Scenario ${i}`), {
					'First month units': '1',
					'Price per unit': '5'
				});
			expect((await save(page, 'revenue-projection.csv')).toString()).toContain(
				'INR,Scenario 1,12,1,5.00,60.00'
			);
			break;
		case 'savings-goal-planner':
			await fill(inputs(page), {
				'Savings goal': '12',
				'Starting balance': '0',
				'Rate per month (%)': '0'
			});
			await expect(output(page).getByRole('status')).toHaveText('1.00 per month');
			break;
		case 'purchasing-power-calculator':
			await fill(inputs(page), {
				'Original cost': '20',
				'Original date': '2024-01-01',
				'Comparison date': '2025-01-01',
				'Annual inflation (%)': '10'
			});
			await expect(output(page).getByRole('status')).toHaveText('Equivalent cost: 22.00');
			break;
		case 'freelance-rate-planner':
			await field(page, 'Annual income target before tax').fill('1440');
			await expect(output(page).getByRole('status')).toHaveText('1.00 per billable hour');
			break;
		case 'purchase-order':
			await fill(inputs(page), {
				'Purchase order number': 'OFF-1',
				Date: '2026-01-10',
				Buyer: 'Shop',
				Supplier: 'Farm',
				'Deliver to': 'Store',
				'Requested delivery date': '2026-01-20',
				'Item description or SKU': 'Tea',
				'Unit price': '5.25',
				'Order terms': 'Net 7'
			});
			expect(pdfText(await save(page, 'purchase-order.pdf'))).toContain('5.25');
	}
}

test(
	'earlier tools offer direct public links to every business task',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		for (const [earlier, slugs] of related) {
			await page.goto(`tools/${earlier}`);
			const links = page.getByRole('region', { name: 'Related tools' }).getByRole('link');
			const hrefs = await links.evaluateAll((items) => items.map((el) => el.getAttribute('href')));
			for (const slug of slugs) expect(hrefs).toContain(new URL(`tools/${slug}`, baseURL).pathname);
		}
	}
);

test(
	'the visited tools and private PDFs reopen offline after clearing the HTTP cache',
	{ tag: '@base' },
	async ({ page, browserName, context }) => {
		test.skip(
			browserName !== 'chromium',
			'Clearing the HTTP cache requires the Chromium protocol.'
		);
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		for (const offline of [false, true]) {
			if (offline) {
				const cdp = await context.newCDPSession(page);
				await cdp.send('Network.clearBrowserCache');
				await cdp.detach();
				await context.setOffline(true);
			}
			for (const slug of related.flatMap(([, slugs]) => [...slugs])) {
				await page.goto(`tools/${slug}`);
				await expect(inputs(page).getByRole('button', { name: 'Reset' })).toBeVisible();
				if (slug === 'packing-list') {
					await shipment(page);
					expect(pdfText(await save(page, 'packing-list.pdf'))).toContain('Box 3');
				}
				if (slug === 'pricing-calculator') {
					await fill(inputs(page), { 'Cost per unit': '5', 'Selling price': '10' });
					await expect(value(page, 'Markup')).toHaveText('100%');
				}
				if (slug === 'investment-return-comparison') {
					await fill(inputs(page), {
						'Starting balance': '1000',
						'Rate per month (%)': '1',
						'Deposit per month': '100'
					});
					expect((await save(page, 'investment-returns.csv')).toString()).toContain('2395.08');
				}
				if (offline) await offlineExample(page, slug);
			}
			await page.goto('tools/invoice-generator');
			await hours(page);
			expect(pdfText(await save(page, 'hourly-invoice.pdf'))).toContain('PrivateTime-015');
			if (offline) {
				await workspace(page, 'Credit note').click();
				await fill(inputs(page), {
					'Credit note number': 'C-1',
					Date: '2026-04-17',
					Business: 'Studio',
					Customer: 'Shop',
					'Original invoice number': 'PrivateTime-015',
					'Original invoice date': '2026-04-16',
					'Original invoice total': '938.44',
					'Reason for adjustment': 'Discount',
					'Credit amount': '10'
				});
				expect(pdfText(await save(page, 'credit-note.pdf'))).toContain('928.44');
			}
			await page.waitForLoadState('networkidle');
		}
		await context.setOffline(false);
	}
);
