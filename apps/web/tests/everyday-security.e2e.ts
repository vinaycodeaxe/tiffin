import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, test } from './fixtures';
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

test('Subnet calculator works out a network, splits it, and its link brings everything back @smoke', async ({
	page
}) => {
	await page.goto('tools/subnet-calculator');
	await layout(page);
	const fact = (label: string) =>
		page.locator('dl > div').filter({ hasText: label }).getByRole('definition');
	const address = page.getByLabel('Address and size');
	await address.fill('10.0.1.77/22');
	await expect(fact('Network')).toHaveText('10.0.0.0/22');
	await expect(fact('For devices').first()).toHaveText('10.0.0.1 – 10.0.3.254');
	await expect(fact('Left for devices')).toHaveText('1,022 = 2¹⁰ − 2');
	await expect(
		page.getByRole('img', { name: 'The first 22 bits name the network, the other 10 the device.' })
	).toBeVisible();
	await page.getByLabel('Used in').selectOption('AWS');
	await expect(page.getByText('AWS keeps 5 addresses of every subnet for itself')).toBeVisible();
	await expect(fact('Left for devices')).toHaveText('1,019 = 2¹⁰ − 5');

	await page.getByRole('radio', { name: 'By number of devices' }).click();
	await page.getByLabel('Devices in each part').fill('Office 200, Guests 60, 20');
	const rows = page.getByRole('region', { name: 'Parts' }).getByRole('row');
	await expect(rows).toHaveCount(4);
	await expect(rows.nth(1)).toContainText('10.0.0.0/24');
	await expect(rows.nth(2)).toContainText('10.0.1.0/25');
	await expect(page.getByText('Still free: 10.0.1.160/27')).toBeVisible();
	await layout(page);
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Download CSV').click()
	]);
	expect((await downloaded(file)).toString()).toContain(
		'Office,200,10.0.0.0/24,10.0.0.4 – 10.0.0.254,10.0.0.255,251\r\n'
	);

	// The link has all of it.
	await expect(page).toHaveURL(/net=10\.0\.1\.77%2F22&cloud=aws&by=need&needs=Office\+200/);
	await page.reload();
	await expect(address).toHaveValue('10.0.1.77/22');
	await expect(rows).toHaveCount(4);

	await address.fill('10.0.1.300/22');
	await expect(page.getByRole('alert')).toContainText('In “10.0.1.300”, a number is over 255.');
	await button(page, 'Reset').click();
	await expect(address).toHaveValue('192.168.1.10/24');
	// The slider does the same as the number, with a keyboard, too.
	await page.getByRole('slider').focus();
	await page.keyboard.press('ArrowRight');
	await expect(address).toHaveValue('192.168.1.10/25');
});

test('Subnet calculator merges ranges and lists, and finds overlaps', async ({ page }) => {
	await page.goto('tools/subnet-calculator');
	await page.getByRole('radio', { name: 'Ranges and lists' }).click();
	const list = page.getByLabel('Networks, addresses or ranges, one on each line');
	await list.fill('10.0.0.5 - 10.0.0.20\n10.0.0.16/29\n2001:db8::/33\n2001:db8:8000::/33');
	await expect(page.locator('.chips li')).toHaveText([
		'10.0.0.5/32',
		'10.0.0.6/31',
		'10.0.0.8/29',
		'10.0.0.16/29',
		'2001:db8::/32'
	]);
	await expect(
		page.getByText('10.0.0.5 - 10.0.0.20 and 10.0.0.16/29 have some addresses in common.')
	).toBeVisible();
	await page.getByLabel('Is this address in the list?').fill('2001:db8:9000::1');
	await expect(page.getByText('Yes, in 2001:db8:8000::/33.')).toBeVisible();
	await layout(page);
});
