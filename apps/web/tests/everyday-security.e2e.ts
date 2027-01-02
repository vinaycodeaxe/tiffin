import type { Locator, Page } from '@playwright/test';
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
	await expect(parts).toHaveText([/^••••••\s*A word/, /^•\s*A symbol\s*$/, /^••••\s*A year/]);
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
	for (const piece of ['A name', 'A symbol', 'A year']) await button(page, piece).click();
	await expect(field).toHaveValue(/^[A-Z][a-z]+[^\w\s]?_?(?:19|20)\d\d$/);
	await expect(parts).toHaveText([/A name/, /A symbol/, /A year/]);
	// What comes all at once is somebody's own, and nobody should read it over their shoulder.
	await expect(field).toHaveAttribute('type', 'text');
	await field.fill('Own-Secret-77');
	await expect(field).toHaveAttribute('type', 'password');
	await button(page, 'A name').click();
	await expect(field).toHaveValue(/^[A-Z][a-z]+$/);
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

test('CVSS calculator scores an answer at a time, and reads vectors back @smoke', async ({
	page
}) => {
	await page.goto('tools/cvss-calculator');
	await layout(page);
	const clipboard = await captureClipboard(page);
	const score = page.locator('.score');
	const vector = page.getByRole('textbox', { name: 'Vector' });
	await expect(score).toContainText('0.0');
	await page
		.getByRole('group', { name: 'Can the attacker read data? Confidentiality (VC)' })
		.getByRole('radio', { name: /^High/ })
		.check();
	await expect(score).toContainText(/8\.7\s*High\s*CVSS-B/);
	await expect(vector).toHaveValue(
		'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N'
	);
	// With the keyboard, and in a part that's closed at first.
	await page.getByRole('heading', { name: 'What’s known today' }).click();
	// It stays open while the choices above it change.
	await page.getByRole('radio', { name: /^Passive/ }).check();
	await page.getByRole('radio', { name: /^Attacked/ }).focus();
	await page.keyboard.press('ArrowDown');
	await expect(score).toContainText(/CVSS-BT/);
	await expect(vector).toHaveValue(/\/E:P$/);
	await button(page, 'Copy score and vector').click();
	expect(await clipboard()).toMatch(/^CVSS 4\.0: \d\.\d \(\w+\)\nCVSS:4\.0\/AV:N.*\/E:P$/);
	await layout(page);

	// Pasting another version switches to it.
	await vector.fill('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N/E:F/RL:O/RC:C');
	await expect(page.getByRole('radio', { name: 'CVSS 3.1' })).toBeChecked();
	await expect(score).toContainText('7.0');
	await expect(score).toContainText('Base Score 7.5 · Temporal Score 7.0');
	await expect(page.locator('pre')).toContainText('Harm where it’s greatest');
	await expect(page.locator('pre')).toContainText(
		'- Can the attacker read data? Everything, or what matters most.'
	);
	await layout(page);
	await vector.fill('CVSS:3.1/AV:N');
	await expect(page.getByRole('alert')).toHaveText(
		'The vector isn’t complete. Missing: AC, PR, UI, S, C, I, A'
	);
	await expect(score).toContainText('7.0');

	await expect(page).toHaveURL(/vector=CVSS%3A3\.1%2FAV%3AN/);
	await page.reload();
	await expect(score).toContainText('7.0');
	await button(page, 'Reset').click();
	await expect(score).toContainText('0.0');
	await button(page, 'Try a sample').click();
	await expect(
		page.getByText('This is Heartbleed (CVE-2014-0160), as FIRST scores it.')
	).toBeVisible();
});

test('Browser fingerprint test reads everything on the device @smoke', async ({
	page,
	context,
	baseURL,
	isMobile
}) => {
	const elsewhere: string[] = [];
	context.on('request', (request) => {
		const url = new URL(request.url());
		if (/^https?:$/.test(url.protocol) && url.origin !== new URL(baseURL!).origin)
			elsewhere.push(url.href);
	});
	await page.goto('tools/browser-fingerprint-test');
	const code = page.locator('.code');
	await expect(code).toHaveText(/^([0-9A-F]{4} ){3}[0-9A-F]{4}$/);
	const first = await code.innerText();
	const row = (name: string) =>
		page.locator('dl > div').filter({ has: page.getByText(name, { exact: true }) });
	const size = await page.evaluate(() => `${screen.width} × ${screen.height}`);
	await expect(row('Screen')).toContainText(size);
	await expect(row('How it introduces itself')).toContainText('Mozilla/5.0');
	await expect(row('Time zone')).toContainText('UTC');
	await expect(row('Found on this device').locator('bdi')).not.toBeEmpty();
	await expect(row('Code of a picture').locator('canvas')).toBeVisible();
	await expect(page.getByText('…', { exact: true })).toHaveCount(0);
	await layout(page);

	const clipboard = await captureClipboard(page);
	await button(page, 'Copy result').click();
	const copied = await clipboard();
	expect(copied).toContain(`Your browser’s code: ${first}`);
	expect(copied).toContain(`- Screen: ${size}`);

	// The same again, in another window, and after a repeat.
	await button(page, 'Check again').click();
	await expect(button(page, 'Check again')).toBeEnabled();
	await expect(code).toHaveText(first);
	const other = await context.newPage();
	// The size of the screen is part of the code.
	await narrow({ page: other, isMobile });
	await other.goto('tools/browser-fingerprint-test');
	await expect(other.locator('.code')).toHaveText(first);
	expect(elsewhere).toEqual([]);
});

test('Chmod calculator keeps boxes, number, letters and command together @smoke', async ({
	page
}) => {
	await page.goto('tools/chmod-calculator');
	await layout(page);
	const [number, letters, command] = ['Number', 'Letters and dashes', 'Command'].map((name) =>
		page.getByRole('textbox', { name, exact: true })
	) as [Locator, Locator, Locator];
	const box = (name: string) => page.getByRole('checkbox', { name });
	const shows = async (...[a, b, c]: string[]) => {
		await expect(number).toHaveValue(a!);
		await expect(letters).toHaveValue(b!);
		await expect(command).toHaveValue(c!);
	};
	await shows('755', 'rwxr-xr-x', 'chmod 755 file');
	await box('Group Can run').uncheck();
	await shows('745', 'rwxr--r-x', 'chmod 745 file');

	await number.fill('4777');
	await shows('4777', 'rwsrwxrwx', 'chmod 4777 file');
	await expect(box('setuid')).toBeChecked();
	await expect(page.getByText('Risky', { exact: true })).toHaveCount(2);
	await number.fill('789');
	await expect(page.getByRole('alert')).toContainText('digits from 0 to 7');
	await expect(letters).toHaveValue('rwsrwxrwx');

	// A line of ls -l also says that it's a folder.
	await letters.fill('drwxrwxrwt  12 root  wheel  384 Jan  2 10:00 tmp');
	await letters.blur();
	await shows('1777', 'rwxrwxrwt', 'chmod 1777 folder');
	await expect(page.getByText('chmod -R a=rwX,+t folder', { exact: true })).toBeVisible();
	await expect(page.getByRole('radio', { name: 'A folder' })).toBeChecked();
	await expect(page.getByText('Risky', { exact: true })).toHaveCount(0);

	// Changes in letters start from what's there, however somebody types them.
	await command.pressSequentially(' ');
	await command.fill('');
	await command.pressSequentially('chmod -R g-w,o= "My folder"');
	await expect(page.getByText('It makes 750 out of 1777.')).toBeVisible();
	await shows('750', 'rwxr-x---', 'chmod -R g-w,o= "My folder"');
	await layout(page);
	// It's copied as it was typed: as a number, it would do something else to the files inside.
	const clipboard = await captureClipboard(page);
	await button(page, 'Copy command').click();
	expect(await clipboard()).toBe('chmod -R g-w,o= "My folder"');
	await box('Group Can write').check();
	await shows('770', 'rwxrwx---', 'chmod -R 770 "My folder"');
	// macOS leaves the sticky bit unless it's named.
	await expect(page.getByText('chmod -R ug=rwX,o=,-t "My folder"', { exact: true })).toBeVisible();
	await button(page, 'Copy command').click();
	expect(await clipboard()).toBe('chmod -R 770 "My folder"');

	await expect(page).toHaveURL(/\?mode=770&kind=folder$/);
	await page.reload();
	await shows('770', 'rwxrwx---', 'chmod 770 folder');
	await page.getByRole('button', { name: /^600/ }).click();
	await shows('600', 'rw-------', 'chmod 600 file');
	// Linux takes setgid from a folder only with five digits, and macOS with any number.
	await page.getByRole('button', { name: /^2775/ }).click();
	await shows('2775', 'rwxrwsr-x', 'chmod 2775 folder');
	await box('setgid').uncheck();
	await shows('775', 'rwxrwxr-x', 'chmod 00775 folder');
	await expect(page.getByText('chmod ug=rwx,o=rx,g-s folder', { exact: true })).toBeVisible();
	await box('setgid').check();
	await command.fill('chmod 755 folder');
	await expect(page.getByText('It makes 2755 out of 2775.')).toBeVisible();
	// The one from before is gone with the old page.
	await captureClipboard(page);
	await button(page, 'Copy command').click();
	expect(await clipboard()).toBe('chmod 2755 folder');
	await button(page, 'Reset').click();
	await shows('755', 'rwxr-xr-x', 'chmod 755 file');
});
