import AxeBuilder from '@axe-core/playwright';
import { downloaded, expect, test } from './fixtures';

// RFC 4226/6238 reference secret "12345678901234567890" in Base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test.describe('2FA code generator', () => {
	test('shows RFC 6238 codes, steps HOTP counters, and only remembers on request', async ({
		page
	}) => {
		// T = 59 s → time step 1, whose SHA-1 HOTP value is 287082 (RFC 4226 appendix D).
		await page.clock.setFixedTime(new Date(59_000));
		await page.goto('tools/2fa-code-generator');
		await page.getByLabel('Secret key or otpauth:// link').fill(RFC_SECRET);
		await page.getByLabel('Name (optional)').fill('RFC test');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		const codes = page.getByTestId('otp-code');
		await expect(codes.first()).toHaveText('287 082');
		await expect(page.getByText('1 s', { exact: true })).toBeVisible();

		await page
			.getByLabel('Secret key or otpauth:// link')
			.fill(`otpauth://hotp/Bank:me@example.com?secret=${RFC_SECRET}&counter=0`);
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(codes.nth(1)).toHaveText('755 224');
		await page.getByRole('button', { name: 'Next code' }).click();
		await expect(codes.nth(1)).toHaveText('287 082');

		await page.getByLabel('Secret key or otpauth:// link').fill('not base32!');
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByText(/isn't a valid secret-key character/)).toBeVisible();

		// The key may be nowhere else, so one press doesn't remove it.
		await page.getByRole('button', { name: 'Remove RFC test' }).click();
		await expect(page.getByRole('button', { name: 'Delete for good' })).toBeVisible();
		await expect(codes).toHaveCount(2);

		// Nothing is stored until the user opts in.
		expect(await page.evaluate(() => localStorage.getItem('tiffin:totp'))).toBeNull();
		await page.getByLabel('Remember these accounts on this device').check();
		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		await expect(codes).toHaveCount(2);
		await expect(codes.first()).toHaveText('287 082');

		await page.goto('privacy');
		await expect(page.getByText(/2 remembered/)).toBeVisible();
		await page.goto('tools/2fa-code-generator');
		await page.getByLabel('Remember these accounts on this device').uncheck();
		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		await expect(codes).toHaveCount(0);
	});

	test('imports an account from a QR code image @smoke', async ({ page }) => {
		const link = `otpauth://totp/Tiffin:qr@example.com?secret=${RFC_SECRET}&issuer=Tiffin`;
		await page.goto('tools/qr-codes');
		await page.getByLabel('Link or text').fill(link);
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'PNG' }).click()
		]);
		const png = await downloaded(download);
		await page.goto('tools/2fa-code-generator');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'setup.png', mimeType: 'image/png', buffer: png }]);
		await expect(page.getByText('Added 1 account.')).toBeVisible();
		await expect(page.getByText('qr@example.com')).toBeVisible();
		await expect(page.getByTestId('otp-code')).toHaveText(/^\d{3} \d{3}$/);
	});
});

test.describe('encrypted note', () => {
	test('a link opens the note on another visit, and can be forgotten', async ({ page }) => {
		await page.goto('tools/encrypted-note');
		await page.getByLabel('Note', { exact: true }).fill('Locker 42 · code 7719\nसुरक्षित 🔐');
		await page.getByRole('button', { name: 'Create encrypted link' }).click();
		const link = await page.getByTestId('note-link').inputValue();
		expect(link).toMatch(/\/tools\/encrypted-note#[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
		expect(link).not.toContain('Locker');

		await page.goto('./');
		await page.goto(link);
		await expect(
			page.getByRole('heading', { name: /Someone sent you an encrypted note/ })
		).toBeVisible();
		await page.getByRole('button', { name: 'Show the note' }).click();
		await expect(page.getByTestId('note-text')).toHaveText('Locker 42 · code 7719\nसुरक्षित 🔐');
		await page.getByRole('button', { name: 'Hide and forget the link' }).click();
		await expect(page).not.toHaveURL(/#/);
		await expect(page.getByLabel('Note', { exact: true })).toBeVisible();

		// A changed link is refused instead of showing garbage.
		const [base, frag] = link.split('#') as [string, string];
		const flipped = frag[20] === 'A' ? 'B' : 'A';
		const broken = `${base}#${frag.slice(0, 20)}${flipped}${frag.slice(21)}`;
		await page.goto('./');
		await page.goto(broken);
		await page.getByRole('button', { name: 'Show the note' }).click();
		await expect(page.getByRole('alert')).toContainText(/changed or cut short/);
	});

	test('a passphrase is required and checked', async ({ page }) => {
		test.setTimeout(90_000);
		await page.goto('tools/encrypted-note');
		await page.getByLabel('Note', { exact: true }).fill('meet at the usual place');
		// A link made without a passphrase is withdrawn once one is asked for, rather than said to need it.
		await page.getByRole('button', { name: 'Create encrypted link' }).click();
		await expect(page.getByText(/Anyone with the full link can read the note/)).toBeVisible();
		await page.getByLabel('Also require a passphrase').check();
		await expect(page.getByTestId('note-link')).toHaveCount(0);
		await expect(page.getByText(/and the passphrase can read/)).toHaveCount(0);
		await expect(page.getByText(/changed since the link was made/)).toBeVisible();
		await page.getByLabel('Passphrase', { exact: true }).fill('short');
		await expect(page.getByRole('button', { name: 'Create encrypted link' })).toBeDisabled();
		await page.getByLabel('Passphrase', { exact: true }).fill('tiffin tastes better shared');
		await page.getByRole('button', { name: 'Create encrypted link' }).click();
		const link = await page.getByTestId('note-link').inputValue({ timeout: 30_000 });
		expect(link.split('#')[1]).not.toContain('.');
		await expect(
			page.getByText('Anyone with the full link and the passphrase can read the note.')
		).toBeVisible();

		await page.goto('./');
		await page.goto(link);
		await page.getByLabel('Passphrase').fill('wrong words entirely');
		await page.getByRole('button', { name: 'Show the note' }).click();
		await expect(page.getByRole('alert')).toContainText(/Wrong passphrase/, { timeout: 30_000 });
		await page.getByLabel('Passphrase').fill('tiffin tastes better shared');
		await page.getByRole('button', { name: 'Show the note' }).click();
		await expect(page.getByTestId('note-text')).toHaveText('meet at the usual place', {
			timeout: 30_000
		});
	});
});

for (const path of ['tools/2fa-code-generator', 'tools/encrypted-note']) {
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
