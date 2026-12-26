import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { expectAccessible } from './formats';
import { keepShelf, narrow } from './publishing';

test.beforeEach(narrow);

const result = (page: Page) => page.locator('section[aria-labelledby="output-heading"]');
async function fill(page: Page, values: Record<string, string>) {
	for (const [name, value] of Object.entries(values))
		await page.getByLabel(name, { exact: true }).fill(value);
}

test('gratuity: shows the amount, what counts, and where the rules are open @smoke', async ({
	page
}) => {
	await keepShelf(page);
	await page.goto('tools/gratuity-calculator');
	await expect(result(page)).toContainText('Complete the details');
	await fill(page, {
		'Basic pay and dearness allowance': '30,000',
		'House rent and travel allowances': '15000',
		'Employer’s PF and pension share': '3000',
		'Other allowances': '42000',
		'Start date': '2019-04-01',
		'End date': '2026-12-31'
	});
	// Half of 90,000 counts: 45,000 ÷ 26 × 15 × 8 years, as nine months of the last year make a whole one.
	await expect(result(page).locator('.answer')).toHaveText('₹2,07,692.31');
	await expect(result(page)).toContainText('₹45,000 ÷ 26 × 15 × 8 = ₹2,07,692.31');
	await expect(result(page).locator('dd')).toHaveText([
		'₹45,000',
		'7 years, 9 months',
		'8',
		'30 January 2027'
	]);
	await expect(result(page)).toContainText('The last 9 months count as a whole year');
	await expect(result(page)).toContainText('If they count in full, this is ₹3,32,307.69.');
	await expect(result(page)).toContainText('only ₹1,05,000 is free of tax');
	await expectAccessible(page);
	await result(page).getByText('Official sources').click();
	const sources = result(page).getByRole('link');
	await expect(sources).toHaveCount(6);
	for (const link of await sources.all())
		await expect(link).toHaveAttribute(
			'href',
			/^https:\/\/(?:egazette|www\.labour|www\.pib)\.gov\.in\//
		);

	await page.getByRole('combobox', { name: 'Kind of job', exact: true }).selectOption('fixed');
	await fill(page, { 'Start date': '2026-02-01' });
	await expect(result(page).locator('.answer')).toHaveText('Not enough service yet');
	await expect(result(page)).toContainText(
		'It takes 1 year of service, reached on 31 January 2027.'
	);
	await page.getByRole('checkbox', { name: 'It ended by death or disablement' }).check();
	await expect(result(page).locator('.answer')).toHaveText('₹25,961.54');
	await expect(result(page)).toContainText('By the exact time worked, this is ₹23,756.59.');

	await fill(page, { 'End date': '2025-11-20' });
	await expect(page.getByRole('alert')).toContainText('The end date must be on or after');
	await fill(page, { 'Start date': '2015-02-01' });
	await expect(page.getByRole('alert')).toContainText('on or after 21 November 2025');
	await expectAccessible(page);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(page.url()).not.toMatch(/[?#]/);
	const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
	expect(kept).not.toMatch(/test:shelf-write|15000|42000/);
	await page.getByRole('button', { name: 'Reset', exact: true }).click();
	await expect(page.getByLabel('Basic pay and dearness allowance')).toHaveValue('');
});
