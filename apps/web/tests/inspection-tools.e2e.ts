import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** As one change, like a real paste. fill() inserts line by line. */
const paste = (box: Locator, text: string) =>
	box.evaluate((el: HTMLTextAreaElement, value) => {
		el.focus();
		el.value = value;
		el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
	}, text);

test.beforeEach(narrow);

test('cURL becomes code, with a warning and placeholders for secrets', async ({ page }) => {
	await page.goto('tools/curl-to-code');
	const clipboard = await captureClipboard(page);
	const command = page.getByRole('textbox', { name: 'cURL command' });
	await command.fill(
		`curl 'https://api.curl-canary.invalid/v1/items?api_key=k3y-canary-9' \\\n  -H 'Authorization: Bearer t0ken-canary-12345678' \\\n  -d '{"name":"Asha"}' --output saved.json`
	);
	const code = page.locator('pre');
	await expect(code).toContainText("await fetch('https://api.curl-canary.invalid/v1/items");
	await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('python');
	await expect(code).toContainText('requests.post(');
	await expect(page.getByRole('alert')).toContainText('sign-in details');
	await expect(page.getByText('The Authorization header: Sign-in token')).toBeVisible();
	const result = page.getByRole('region', { name: 'Code', exact: true });
	await expect(result.getByText(/prints the response instead of saving/)).toBeVisible();
	await page.getByLabel('Replace them with placeholders').check();
	await expect(code).not.toContainText(/canary-9|t0ken/);
	await expect(page.locator('.request')).toContainText('/v1/items?api_key=YOUR_API_KEY');
	await button(page, 'Copy code').click();
	expect(await clipboard()).toContain('requests.post(');
	expect(await clipboard()).not.toMatch(/canary-9|t0ken/);
	await layout(page);

	await command.fill('wget https://example.com');
	await expect(page.getByRole('alert')).toContainText('curl');
	await expect(code).toHaveCount(0);
	// The fixture fails this test if the request, or any other to another site, is ever sent.
	await nothingStored(page, /canary/);
	await button(page, 'Clear').click();
	await expect(command).toHaveValue('');
});

test('HAR cleaner removes secrets everywhere, reports only names and leaves the original', async ({
	page
}) => {
	const pair = (name: string, value: string) => ({ name, value });
	const session = 's3ss10n-Canary-7f8e9d';
	const token = 'q7Zp3LxV9sKd2Wn8Bt5R-canary';
	const har = {
		log: {
			version: '1.2',
			entries: [
				{
					startedDateTime: '2026-01-15T09:30:00.000Z',
					request: {
						method: 'POST',
						url: `https://shop.example/login?next=%2Fhome&access_token=${token}`,
						cookies: [pair('sid', session)],
						headers: [pair('Cookie', `sid=${session}`), pair('X-Shop', 'north')],
						queryString: [pair('access_token', token)],
						postData: { mimeType: 'application/json', text: '{"password":"pa55-canary!"}' }
					},
					response: {
						status: 200,
						headers: [pair('Location', `https://shop.example/u/${token}`)],
						content: { mimeType: 'application/json', text: '{"name":"Asha Canary"}' }
					},
					_initiator: { url: `https://shop.example/app.js?sid=${session}` }
				},
				{
					request: {
						method: 'GET',
						url: 'https://shop.example/orders/550e8400-e29b-41d4-a716-446655440000?filter%5Bphone%5D=98765',
						queryString: [pair('filter%5Bphone%5D', '98765')]
					},
					response: {
						status: 200,
						content: { mimeType: 'image/png', encoding: 'base64', text: 'iVBORw0KGgo=' }
					}
				}
			]
		}
	};
	await page.goto('tools/har-cleaner');
	await layout(page);
	await page.locator('input[type=file]').setInputFiles({
		name: 'shop.har',
		mimeType: '',
		buffer: Buffer.from(JSON.stringify(har))
	});
	const panel = page.getByRole('region', { name: 'Clean a network recording' });
	await expect(panel.getByRole('heading', { name: 'What was removed' })).toBeVisible();
	await expect(panel).toContainText('access_token');
	await expect(panel).not.toContainText(/q7Zp3|s3ss10n|pa55|Asha/);
	const secrets = /q7Zp3|s3ss10n|pa55|Asha/;
	const save = async () => {
		const [file] = await Promise.all([
			page.waitForEvent('download'),
			panel.getByRole('button', { name: /^Download cleaned file/ }).click()
		]);
		expect(file.suggestedFilename()).toBe('shop-cleaned.har');
		return (await downloaded(file)).toString();
	};
	const cleaned = await save();
	expect(cleaned).not.toMatch(secrets);
	const { log } = JSON.parse(cleaned) as { log: { entries: { request: { url: string } }[] } };
	expect(log.entries[0]!.request.url).toBe(
		'https://shop.example/login?next=%2Fhome&access_token=REMOVED'
	);
	await layout(page);

	// Headers with unusual names can go too, one after another, without losing the place.
	await panel.getByText('Unusual headers still in the file').click();
	await button(page, 'Remove x-shop').click();
	await expect(button(page, 'Remove x-shop')).toHaveCount(0);
	await expect(panel.getByRole('heading', { name: 'Search what’s left' })).toBeFocused();
	expect(await save()).not.toContain('north');
	for (const [list, item] of [
		['IDs and codes in addresses still in the file', 'Remove /orders/…'],
		['Address fields still in the file', 'Remove filter[phone]']
	] as const) {
		await panel.getByText(list).click();
		await button(page, item).click();
		await expect(button(page, item)).toHaveCount(0);
	}
	expect(await save()).not.toMatch(/550e8400|98765/);

	// Keeping what the site sent back leaves a name in the file, which searching finds and removes.
	await page.getByRole('checkbox', { name: /^Also remove what the websites sent back/ }).uncheck();
	await expect(panel).toContainText('They can’t be searched');
	const search = page.getByLabel('Your name, email or number');
	await search.fill('asha canary');
	await panel.getByRole('button', { name: 'Search' }).click();
	await expect(panel).toContainText('“asha canary” is still in the file. Times found: 1');
	await button(page, 'Remove it everywhere').click();
	await search.fill('asha canary');
	await panel.getByRole('button', { name: 'Search' }).click();
	await expect(panel).toContainText('“asha canary” wasn’t found in the cleaned file.');
	expect(await save()).toContain('{\\"name\\":\\"REMOVED\\"}');
	await nothingStored(page, /canary/i);
	await button(page, 'Clear').click();
	await expect(panel.getByRole('heading', { name: 'What was removed' })).toHaveCount(0);

	// A long list opens in steps, and says how many names aren't shown yet.
	const fields = Array.from({ length: 230 }, (_, i) => `field${i}`).sort();
	const long = {
		log: { entries: [{ request: { url: `https://a.example/?${fields.join('=x&')}=x` } }] }
	};
	await page.locator('input[type=file]').setInputFiles({
		name: 'long.har',
		mimeType: '',
		buffer: Buffer.from(JSON.stringify(long))
	});
	await panel.getByText('Address fields still in the file').click();
	const rows = panel.getByRole('button', { name: /^Remove field/ });
	await expect(rows).toHaveCount(200);
	await button(page, 'Show 30 more of 30…').click();
	await expect(rows).toHaveCount(230);
	await expect(button(page, `Remove ${fields[200]}`)).toBeFocused();
});

test('certificate decoder reads a chain, checks a name and refuses private keys', async ({
	page
}) => {
	await page.goto('tools/ssl-certificate-decoder');
	const box = page.getByLabel('Or paste a certificate or signing request');
	await button(page, 'Try a sample').click();
	const chain = page.getByRole('region', { name: 'Chain' });
	await expect(chain.getByRole('listitem')).toHaveCount(3);
	await expect(chain.getByText('Signed by the next')).toHaveCount(2);
	const sample = await box.inputValue();
	const leaf = new X509Certificate(sample);
	const first = page.locator('details.item').first();
	await expect(first).toContainText(leaf.fingerprint256);
	await expect(first).toContainText('EC · P-256 · 256 bits');
	await expect(first).toContainText('Matches certificate 2');
	const site = page.getByLabel('Does it cover this site?');
	await site.fill('https://a.shop.example.com/cart');
	await expect(page.getByText('Yes. www.example.com lists it.')).toBeVisible();
	await site.fill('a.b.shop.example.com');
	await expect(page.getByText('No. www.example.com doesn’t list it.')).toBeVisible();
	await layout(page);
	const [der] = await Promise.all([
		page.waitForEvent('download'),
		first.getByRole('button', { name: 'Save as DER' }).click()
	]);
	expect(new X509Certificate(await downloaded(der)).fingerprint256).toBe(leaf.fingerprint256);

	const { privateKey } = generateKeyPairSync('ec', {
		namedCurve: 'prime256v1',
		publicKeyEncoding: { type: 'spki', format: 'pem' },
		privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
	});
	// A key on its own, in an empty box, has nothing to leave behind.
	await button(page, 'Clear').click();
	await paste(box, privateKey);
	await expect(page.getByRole('alert')).toContainText('private key');
	await expect(box).toHaveValue('');
	// Undo and redo don't bring one back. Unlike paste() above, fill() makes an edit that can be undone.
	await box.fill(privateKey.replace(/-.*-|\s/g, ''));
	await expect(box).toHaveValue('');
	for (const keys of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
		await box.press(keys);
		await expect(box).toHaveValue('');
		await expect(page.getByRole('alert')).toContainText('private key');
	}
	await button(page, 'Clear').click();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await paste(box, privateKey + leaf.toString());
	await expect(page.getByRole('alert')).toContainText('private key');
	await expect(box).toHaveValue(/^-----BEGIN CERTIFICATE-----/);
	await expect(box).not.toHaveValue(/PRIVATE KEY/);
	// Kubernetes keeps both as Base64. Only the certificate may stay.
	const base64 = (text: string) => Buffer.from(text).toString('base64');
	await paste(
		box,
		`data:\n  tls.crt: ${base64(leaf.toString())}\n  tls.key: ${base64(privateKey)}\n`
	);
	await expect(page.getByRole('alert')).toContainText('private key');
	await expect(box).toHaveValue(leaf.toString());
	// The start of a .p12 file.
	await paste(box, 'MIACAQMwgAYJKoZIhvcNAQcBoIAkgASCAQAwggEAAAAAAAAAAAAA');
	await expect(page.getByRole('alert')).toContainText('PKCS #12');
	await expect(box).toHaveValue('');
	await nothingStored(page, /BEGIN CERTIFICATE|PRIVATE KEY|LS0tLS1CRUdJTi|MIACAQM/);

	// A chain added together with one of the files it was made from is still one chain.
	const file = (name: string, text: string) => ({
		name,
		mimeType: '',
		buffer: Buffer.from(text)
	});
	await page
		.locator('input[type=file]')
		.setInputFiles([file('cert.pem', leaf.toString()), file('fullchain.pem', sample)]);
	await expect(chain.getByRole('listitem')).toHaveCount(3);

	await page
		.locator('input[type=file]')
		.setInputFiles(
			file('broken.pem', '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----')
		);
	await expect(page.getByRole('alert')).toContainText('damaged');
});
