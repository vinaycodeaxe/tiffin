import type { Page } from '@playwright/test';
import { captureClipboard, expect, overflow, test } from './fixtures';
import { expectAccessible } from './formats';

const calculator = 'tools/rsa-calculator';
const field = (page: Page, name: string) =>
	page.getByRole('textbox', { name: new RegExp(`^${name} · `) });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const section = (page: Page, name: string) =>
	page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('works out the keys from typed primes, and writes each step', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto(calculator);
	await field(page, 'p').pressSequentially('51');
	await field(page, 'q').pressSequentially('53');
	await expect(page.getByText('p must be a prime number, but 51 = 3 × 17.')).toBeVisible();
	await field(page, 'p').press('ControlOrMeta+a');
	await field(page, 'p').pressSequentially('61');
	const keys = section(page, 'Public and private key');
	await expect(keys).toContainText('φ(n) = 3120');
	await field(page, 'e').pressSequentially('15');
	await expect(keys).toContainText('15 divides both e and φ(n) = 3120.');
	await button(page, '17').click();
	await expect(keys).toContainText('d = 2753');

	const message = page.getByRole('textbox', { name: 'A number or a text' });
	await message.pressSequentially('65');
	const result = section(page, 'Message').getByRole('status');
	await expect(result).toHaveText('2790');
	const steps = section(page, 'Step by step');
	await expect(steps).toContainText('3120 = 183 × 17 + 9');
	await expect(steps).toContainText('1 ≡ −367 × 17');
	await expect(steps).toContainText('d = −367 + 3120 = 2753');
	await expect(steps).toContainText('c = 65^17 mod 3233 = 2790');
	await expect(steps).toContainText('1547² × 65');
	await expect(steps).toContainText('m = 2790^2753 mod 3233 = 65');
	expect(await overflow(page)).toBeLessThanOrEqual(0);
	await expectAccessible(page);

	const copied = await captureClipboard(page);
	await keys.getByRole('button', { name: 'Copy' }).click();
	expect(await copied()).toBe('p = 61\nq = 53\nn = 3233\nφ(n) = 3120\ne = 17\nd = 2753');

	// A text and back.
	await message.press('ControlOrMeta+a');
	await message.pressSequentially('चाय');
	await expect(page.getByText('224 164 154')).toBeVisible();
	await button(page, 'Decrypt it again').click();
	await expect(result).toContainText('As text: चाय');
	await expect(page.getByRole('textbox', { name: 'Encrypted numbers' })).not.toHaveValue('');
});

test('splits a small n, and says why a long one is safe', async ({ page }) => {
	await page.goto(calculator);
	await page.getByText('From n and e', { exact: true }).click();
	await button(page, 'Try a sample').click();
	await expect(section(page, 'Step by step')).toContainText('n = 3233 = 53 × 61');
	await expect(section(page, 'Message').getByRole('status')).toContainText('As text: TEA');

	await field(page, 'n').press('ControlOrMeta+a');
	await field(page, 'n').pressSequentially('99999999100000000017');
	const keys = section(page, 'Public and private key');
	await expect(keys).toContainText('n must be the product of two different primes');
	await field(page, 'n').fill('1234567890123456789012');
	await expect(keys).toContainText(
		'This n has 22 digits. This page splits up to 20, as in lessons.'
	);
	await expect(section(page, 'Step by step')).toBeHidden();

	// Whoever has d needs no primes.
	await field(page, 'n').fill('3233');
	await field(page, 'e').fill('');
	await field(page, 'd').pressSequentially('2753');
	const message = page.getByRole('textbox', { name: 'Encrypted numbers' });
	await message.press('ControlOrMeta+a');
	await message.pressSequentially('2790, 2790');
	await expect(section(page, 'Message').getByRole('status')).toContainText('As text: AA');
	await field(page, 'e').pressSequentially('19');
	await expect(keys).toContainText('This e and this d don’t belong together.');

	// What's wrong with p doesn't matter here.
	await page.getByText('From p and q', { exact: true }).click();
	await field(page, 'p').fill('abc');
	await expect(keys).toContainText('p must be a whole number.');
	await page.getByText('From n and e', { exact: true }).click();
	await field(page, 'd').fill('');
	await field(page, 'n').fill('10403');
	await field(page, 'e').fill('7');
	await expect(keys).toContainText('d = 8743');

	await button(page, 'Other numbers').click();
	await expect(section(page, 'Message').getByRole('status')).toContainText('As text: TEA');
	await expectAccessible(page);
});
