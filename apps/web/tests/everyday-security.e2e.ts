import type { Page } from '@playwright/test';
import { captureClipboard, expect, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(narrow);

test('Phishing link checker shows where links and codes lead, and opens none of them @smoke', async ({
	page
}) => {
	await page.goto('tools/phishing-link-checker');
	await layout(page);
	const clipboard = await captureClipboard(page);
	await button(page, 'Try a sample').click();
	const panel = page.getByRole('region', { name: 'Phishing link checker', exact: true });
	const [link, payment] = [panel.getByRole('article').first(), panel.getByRole('article').nth(1)];
	await expect(link.getByRole('heading', { level: 2 })).toHaveText('login-check.example');
	await expect(link).toContainText('Looks like State Bank of India');
	await expect(payment.getByRole('heading')).toHaveText(
		'This asks you to pay ₹4,999 to KYC Refund.'
	);
	// Nothing here can be opened with one click, apart from where to report a fraud.
	await expect(panel.getByRole('link')).toHaveText([
		'1930',
		'cybercrime.gov.in',
		'sancharsaathi.gov.in'
	]);
	await layout(page);
	await button(page, 'Copy result').click();
	expect(await clipboard()).toContain('hxxp://sbi[.]co[.]in[.]login-check[.]example/kyc');

	// A mail brings its links along. What its words say isn't where they lead.
	const box = page.getByRole('textbox', { name: 'Link or message' });
	await button(page, 'Clear').click();
	await expect(box).toBeFocused();
	await box.evaluate((el) => {
		const clipboardData = new DataTransfer();
		clipboardData.setData('text/plain', 'Sign in at https://sbi.co.in');
		clipboardData.setData(
			'text/html',
			'<p>Sign in at <a href="https://canary.top/sbi">https://sbi.co.in</a></p>'
		);
		el.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
		);
	});
	await expect(box).toHaveValue('Sign in at https://sbi.co.in <https://canary.top/sbi>');
	await expect(link).toContainText('The message shows sbi.co.in, but the link goes to canary.top.');

	// An honest address isn't called safe either.
	await box.fill('https://canary.bank.in/login');
	await expect(link).toContainText('No warning signs found. That doesn’t prove it’s safe.');
	await nothingStored(page, /canary/);
});

test('Phishing link checker reads a payment code from a picture, and says when there is none', async ({
	page
}) => {
	// Made by the QR code tool, as somebody would send it.
	await page.goto('tools/qr-codes');
	await page.getByRole('radio', { name: 'UPI payment' }).click();
	await page.getByLabel('UPI ID to pay').fill('canary.desk@ybl');
	await page.getByLabel('Payee name').fill('Refund Desk');
	await page.getByLabel(/^Amount/).fill('750');
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'PNG' }).click()
	]);
	const path = await file.path();

	await page.goto('tools/phishing-link-checker');
	const input = page.locator('input[type=file]').first();
	await input.setInputFiles(path);
	await expect(page.getByRole('article').getByRole('heading')).toHaveText(
		'This asks you to pay ₹750 to Refund Desk.'
	);
	await expect(page.getByRole('article')).toContainText('canary.desk@ybl');

	await input.setInputFiles({
		name: 'chat.png',
		mimeType: 'image/png',
		buffer: await page.locator('main h1').screenshot()
	});
	await expect(page.getByRole('alert')).toContainText('No QR code or barcode found in “chat.png”');
	await expect(
		page.getByRole('alert').getByRole('link', { name: 'Image to text (OCR)' })
	).toHaveAttribute('href', /\/tools\/image-to-text-ocr$/);
	await nothingStored(page, /canary/);
});

test('Password strength checker marks what makes a password easy, and keeps nothing @smoke', async ({
	page
}) => {
	await page.goto('tools/password-strength-checker');
	await layout(page);
	const panel = page.getByRole('region', { name: 'Password strength checker', exact: true });
	const field = page.getByLabel('Password to check');
	await expect(field).toHaveAttribute('type', 'password');
	await field.fill('Canary@1995');
	await expect(panel.getByText('Weak', { exact: true })).toBeVisible();
	const parts = panel.getByRole('listitem').filter({ has: page.locator('.text') });
	await expect(parts).toHaveText([/^••••••\s*Word/, /^•\s*Symbol\s*$/, /^••••\s*Year/]);
	await expect(panel).not.toContainText('Canary');
	await expect(panel).toContainText('From a stolen list, badly protected');
	await layout(page);
	await button(page, 'Show password').click();
	await expect(parts.first()).toContainText('Canary');
	await nothingStored(page, /canary/i);

	// Whoever leaves and comes back finds it empty.
	await panel.getByRole('link', { name: 'Password generator' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Password generator');
	await page.goBack();
	await expect(field).toHaveValue('');

	// One that's built like it, so that nobody has to type their own.
	for (const piece of ['Name', 'Symbol', 'Year']) await button(page, piece).click();
	await expect(field).toHaveValue(/^[A-Z][a-z]+[^\w\s]?_?(?:19|20)\d\d$/);
	await expect(parts).toHaveText([/Name/, /Symbol/, /Year/]);
	await field.press('ControlOrMeta+a');
	await field.pressSequentially('m9');
	await expect(field).toHaveAttribute('type', 'password');
	await button(page, 'Clear').click();
	await expect(field).toBeFocused();
	await expect(field).toHaveValue('');
});
