import { execFileSync } from 'node:child_process';
import {
	createHmac,
	generateKeyPairSync,
	pbkdf2Sync,
	sign,
	verify,
	X509Certificate
} from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, makeZip, readZip, test } from './fixtures';
import { baseURL, hostHeaders } from './hosting';
import { layout, nothingStored } from './layout';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const save = async (page: Page, name: string) => {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), text: (await downloaded(file)).toString('utf8') };
};

test.describe('security headers checker', () => {
	// From Apache 2.4.67: curl -sSL -D - -o /dev/null http://localhost:4731/old
	const APACHE = `HTTP/1.1 301 Moved Permanently
Date: Sat, 02 Jan 2027 08:31:07 GMT
Server: Apache/2.4.67 (Unix)
Location: http://localhost:4731/index.html
Content-Type: text/html; charset=iso-8859-1

HTTP/1.1 200 OK
Date: Sat, 02 Jan 2027 08:31:07 GMT
Server: Apache/2.4.67 (Unix)
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
Last-Modified: Sat, 02 Jan 2027 08:20:40 GMT
Content-Type: text/html
`;

	test('says what to do first, and writes the settings @smoke', async ({ page }) => {
		await page.goto('tools/security-headers-checker');
		await page.getByLabel('Address of your site').fill('shop.example/a?b=1');
		await page.getByText('Windows', { exact: true }).click();
		await expect(
			page.getByText('curl.exe -sSL -D - -o NUL "http://shop.example/a?b=1"')
		).toBeVisible();
		await layout(page);

		await button(page, 'Try a sample').click();
		const step = (name: string) => page.getByRole('listitem').filter({ hasText: name });
		await expect(page.getByRole('heading', { name: 'Do this first' })).toBeVisible();
		await expect(page.locator('.report')).toBeFocused();
		await expect(step('Add Strict-Transport-Security')).toContainText('max-age=31536000');
		await page.getByText('Protect the cookie PHPSESSID').click();
		await expect(step('Protect the cookie PHPSESSID')).toContainText('session.cookie_httponly = 1');
		await expect(page.getByRole('heading', { name: 'The policy, line by line' })).toBeVisible();
		await expect(page.getByText('3n8v5k2q7m4t9x1c')).toHaveCount(0);
		await layout(page);

		const report = await save(page, 'Download the report');
		expect(report.name).toBe('headers-shop.example.txt');
		expect(report.text).toContain('> Set-Cookie: PHPSESSID=…; path=/');
		expect(report.text).not.toContain('3n8v5k2q7m4t9x1c');

		await page.getByLabel('What runs your site').selectOption('Apache');
		await page.getByLabel('Google Fonts').check();
		const first = await save(page, 'Download .htaccess');
		expect(first.text).toMatch(
			/Report-Only "default-src 'self';.* https:\/\/fonts\.googleapis\.com/
		);
		await page.getByLabel('The policy only reports at first').uncheck();
		expect((await save(page, 'Download .htaccess')).text).not.toContain('Report-Only');

		// The next answer takes the place of the sample, and isn't from that shop.
		await button(page, 'Paste another answer').click();
		await page.keyboard.insertText('HTTP/2 200\ncontent-type: text/html');
		await button(page, 'Check the headers').click();
		await expect(step('Add Strict-Transport-Security')).toBeVisible();
		await expect(step('Send visitors from http:// to https://')).toHaveCount(0);
		await page.getByLabel('What runs your site').selectOption('Caddy');
		expect((await save(page, 'Download Caddyfile')).text).toMatch(/^example\.com \{/);
		await nothingStored(page, /PHPSESSID|shop\.example|nginx/);
	});

	test('reads what a server and a browser really said', async ({ page, browser }, info) => {
		await captureClipboard(page);
		await page.goto('tools/security-headers-checker');
		const box = page.getByLabel('What the server sent');
		await box.fill('Hello');
		await button(page, 'Check the headers').click();
		await expect(page.getByRole('alert')).toBeVisible();

		await box.fill(APACHE);
		await button(page, 'Check the headers').click();
		await expect(page.getByLabel('There are several answers. This is about:')).toHaveValue('1');
		await expect(page.getByText('Hide the version in Server')).toBeVisible();
		await expect(page.getByText('Already set well: 2')).toBeVisible();
		await button(page, 'Paste another answer').click();
		await expect(box).toBeFocused();

		// A recording of this very site, whose policy allows WebAssembly.
		test.skip(!hostHeaders, 'This host sends no headers.');
		const path = info.outputPath('tiffin.har');
		const context = await browser.newContext({ recordHar: { path } });
		await (await context.newPage()).goto(new URL('tools/uuids', baseURL).href);
		await context.close();
		await page
			.getByRole('main')
			.locator('input[type=file]')
			.setInputFiles({ name: 'tiffin.har', mimeType: '', buffer: readFileSync(path) });
		await page.getByText(/^Already set well: /).click();
		await expect(page.getByText('X-Content-Type-Options', { exact: true })).toBeVisible();
		await expect(
			page.getByText('This allows only WebAssembly, not text as code.').first()
		).toBeVisible();
	});
});

test.describe('secret scanner', () => {
	/** Random-looking signs. The key is put together here, so that no scanner stumbles over this file. */
	const signs = (count: number, seed: number) =>
		Array.from(
			{ length: count },
			(_, i) => 'k7QxZ2mW9rTbV4nHc8PsJ6yLfD3gRa5'[(i * i + seed * (i + 3)) % 31]
		).join('');
	const key = (n: number) => `glpat-${signs(20, n)}`;
	const folder = (page: Page) => page.getByTestId('folder');

	test('shows what is in the sample, masked until somebody wants to see it @smoke', async ({
		page
	}) => {
		await page.goto('tools/secret-scanner');
		await layout(page);
		await button(page, 'Try a sample').click();
		await expect(page.getByRole('heading', { name: 'Secrets found: 6' })).toBeVisible();
		await expect(page.locator('.report')).toBeFocused();
		const stripe = page.getByRole('listitem').filter({ hasText: 'stripe-access-token' });
		await expect(stripe).toContainText('shop/src/payments.js:4');
		await expect(stripe).toContainText("new Stripe('sk_live_•••••')");
		await expect(page.getByText('Only in old versions')).toHaveCount(2);
		await expect(page.getByText(/^commit [0-9a-f]{10}, 2025-03-03$/)).toHaveCount(2);
		await layout(page);
		await stripe.getByRole('button', { name: 'Show', exact: true }).click();
		const shown = await stripe.locator('mark').innerText();
		expect(shown).toMatch(/^sk_live_\w{24}$/);
		for (const name of ['CSV', 'JSON', 'SARIF']) {
			const report = await save(page, `Download ${name}`);
			expect(report.name).toBe(`secrets.${name.toLowerCase()}`);
			expect(report.text).toContain('shop/src/payments.js');
			expect(report.text).not.toContain(shown.slice(8));
		}
		await stripe.getByRole('button', { name: 'Hide', exact: true }).click();
		await expect(stripe).not.toContainText(shown);
		await nothingStored(page, /sk_live_|payments\.js/);
		await button(page, 'Start over').click();
		await expect(button(page, 'Choose folder')).toBeFocused();
	});

	test('reads a folder and the history in its .git', async ({ page, browserName }, info) => {
		const root = info.outputPath('shop');
		const git = (...args: string[]) =>
			execFileSync(
				'git',
				[
					'-C',
					root,
					'-c',
					'user.name=A',
					'-c',
					'user.email=a@a.example',
					'-c',
					'commit.gpgsign=false',
					...args
				],
				{ env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }
			);
		mkdirSync(`${root}/node_modules/a`, { recursive: true });
		git('init', '-q');
		writeFileSync(`${root}/.gitignore`, 'node_modules\n');
		writeFileSync(`${root}/old.js`, `const token = '${key(1)}';\n`);
		git('add', '-A');
		git('commit', '-q', '-m', 'one');
		rmSync(`${root}/old.js`);
		writeFileSync(`${root}/new.js`, `\nconst token = '${key(2)}';\n`);
		git('add', '-A');
		git('commit', '-q', '-m', 'two');
		git('gc', '-q');
		writeFileSync(`${root}/node_modules/a/index.js`, `'${key(3)}'`);

		await page.goto('tools/secret-scanner');
		const all = page.getByRole('heading', { name: 'Secrets found: 2' });
		const note = page.getByText(/Safari leaves them out/);
		await folder(page).setInputFiles(root);
		await expect(page.getByText('shop/new.js:2', { exact: true })).toBeVisible();
		if (browserName === 'webkit') {
			await expect(note).toBeVisible();
			await button(page, 'Start over').click();
			const files = readdirSync(root, { recursive: true, withFileTypes: true })
				.filter((e) => e.isFile())
				.map((e) => join(e.parentPath, e.name));
			await page
				.getByRole('main')
				.locator('input[type=file]')
				.first()
				.setInputFiles({
					name: 'shop.zip',
					mimeType: 'application/zip',
					buffer: makeZip(
						Object.fromEntries(
							files.map((file) => [`shop/${file.slice(root.length + 1)}`, readFileSync(file)])
						)
					)
				});
		}
		await expect(all).toBeVisible();
		await expect(note).toHaveCount(0);
		const old = page.getByRole('listitem').filter({ hasText: 'shop/old.js:1' });
		await expect(old.first()).toContainText('Only in old versions');
		if (browserName !== 'chromium') return;

		// Now only the folder .git, as the browser's own window hands it over.
		const files = readdirSync(`${root}/.git`, { recursive: true, withFileTypes: true })
			.map((e) => [e, join(e.parentPath, e.name)] as const)
			.filter(([e, path]) => e.isFile() && !path.includes('/hooks/'))
			.map(([, path]) => [path.slice(root.length + 1), readFileSync(path).toString('base64')]);
		await button(page, 'Start over').click();
		await page.evaluate(async (files) => {
			const root = await navigator.storage.getDirectory();
			for (const [path, text] of files) {
				let at = root;
				const parts = path!.split('/');
				for (const name of parts.slice(0, -1))
					at = await at.getDirectoryHandle(name, { create: true });
				const file = await at.getFileHandle(parts.at(-1)!, { create: true });
				const out = await file.createWritable();
				await out.write(Uint8Array.from(atob(text!), (c) => c.charCodeAt(0)));
				await out.close();
			}
			Object.assign(window, { showDirectoryPicker: () => root.getDirectoryHandle('.git') });
		}, files);
		await button(page, 'Choose folder').click();
		await expect(page.getByText('old.js:1', { exact: true })).toBeVisible();
		await expect(all).toBeVisible();
	});

	test('reads a folder that the browser hands over, a ZIP and pasted code', async ({
		page,
		browserName
	}) => {
		await page.goto('tools/secret-scanner');
		if (browserName === 'chromium') {
			// Stands in for the browser's own window, with a folder that only this page has.
			await page.evaluate(async (text) => {
				const root = await navigator.storage.getDirectory();
				const write = async (path: string, content: string) => {
					let at = await root.getDirectoryHandle('shop', { create: true });
					const parts = path.split('/');
					for (const name of parts.slice(0, -1))
						at = await at.getDirectoryHandle(name, { create: true });
					const out = await (
						await at.getFileHandle(parts.at(-1)!, { create: true })
					).createWritable();
					await out.write(content);
					await out.close();
				};
				await write('src/a.js', `const a = '${text}';`);
				await write('node_modules/b/b.js', `const b = '${text}2';`);
				await write('.git', 'gitdir: /home/anna/main/.git/worktrees/shop\n');
				Object.assign(window, { showDirectoryPicker: () => root.getDirectoryHandle('shop') });
			}, key(4));
			await button(page, 'Choose folder').click();
			await expect(page.getByText('shop/src/a.js:1')).toBeVisible();
			await expect(page.getByRole('heading', { name: 'Secrets found: 1' })).toBeVisible();
			await expect(page.getByText('The Git history of this project is in another')).toBeVisible();
			await layout(page);
			await button(page, 'Start over').click();
		}
		const files = page.getByRole('main').locator('input[type=file]').first();
		await files.setInputFiles({
			name: 'code.zip',
			mimeType: 'application/zip',
			buffer: makeZip({ 'x/.env': `TOKEN=${key(5)}\n`, 'x/a.png': key(6) })
		});
		await expect(page.getByText('x/.env:1')).toBeVisible();
		await button(page, 'Start over').click();
		await files.setInputFiles({
			name: 'broken.zip',
			mimeType: 'application/zip',
			buffer: Buffer.from('PK')
		});
		await expect(page.getByRole('alert')).toContainText('broken.zip');

		await page.getByLabel('Code', { exact: true }).fill('const password = process.env.PASSWORD;');
		await button(page, 'Check the code').click();
		await expect(page.getByRole('heading', { name: 'No known secrets found' })).toBeVisible();
		await expect(page.getByText(/That doesn’t prove/)).toBeVisible();
	});
});

test.describe('self-signed certificate generator', () => {
	const names = (page: Page) =>
		page.getByRole('textbox', { name: 'Names and IP addresses of the server' });
	const file = (name: string, data: string | Buffer) => ({
		name,
		mimeType: 'application/x-pem-file',
		buffer: Buffer.from(data)
	});
	/** Starts a real server with the files, and visits it. */
	async function visit(files: Record<string, string>, ca: string, servername: string) {
		const server = createServer({ key: files.key, cert: files.crt }, (_, res) => res.end('hello'));
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		const { port } = server.address() as AddressInfo;
		try {
			return await new Promise<string>((done) =>
				get({ host: '127.0.0.1', port, servername, ca, agent: false }, (res) =>
					res.on('data', (data) => done(String(data)))
				).on('error', (error) => done(error.message))
			);
		} finally {
			server.close();
		}
	}

	test('makes an authority and certificates that a real server and its visitors accept @smoke', async ({
		page
	}) => {
		await page.goto('tools/self-signed-certificate-generator');
		await expect(names(page)).toHaveValue('localhost\n127.0.0.1\n::1');
		await layout(page);
		await page.getByRole('radio', { name: 'Your own authority' }).check();
		await names(page).fill('nas.home.arpa\n192.168.1.10');
		const limits = page.getByRole('textbox', { name: 'Only for these names and networks' });
		await expect(limits).toHaveValue('home.arpa\n192.168.1.0/24');
		await page.getByText('More settings').click();
		await page.getByLabel('Passphrase for the key (optional)').fill('Mango 4711');
		await page.getByLabel('Organisation').fill('Tea & Söhne');
		await layout(page);
		await button(page, 'Make the files').click();

		await expect(page.locator('.result')).toBeFocused();
		await expect(page.getByText('Keep it secret')).toHaveCount(2);
		await page.getByLabel('What runs your site').selectOption('Apache');
		await expect(page.getByText('SSLCertificateFile    /etc/ssl/nas.home.arpa.crt')).toBeVisible();
		await page.getByLabel('Device').selectOption('Windows');
		await expect(page.getByText('certutil -addstore -f Root "authority.crt"')).toBeVisible();
		await layout(page);
		const [zip] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Download all as ZIP').click()
		]);
		expect(zip.suggestedFilename()).toBe('nas.home.arpa.zip');
		const files = readZip(await downloaded(zip));
		expect(Object.keys(files)).toEqual([
			'nas.home.arpa.crt',
			'nas.home.arpa.key',
			'authority.crt',
			'authority.key'
		]);
		const ca = files['authority.crt']!.toString();
		await expect(page.getByText(new X509Certificate(ca).fingerprint256)).toBeVisible();
		await page.getByText('One .pfx file for Windows or Java').click();
		await page.getByLabel('Password for the .pfx file').fill('Papaya 12');
		const [pfx] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Download nas.home.arpa.pfx').click()
		]);
		const bytes = await downloaded(pfx);
		expect(() => createSecureContext({ pfx: bytes, passphrase: 'Papaya 12' })).not.toThrow();

		// Later, for the next server.
		await button(page, 'Clear').click();
		await expect(names(page)).toBeFocused();
		await page.getByRole('radio', { name: 'Your own authority' }).check();
		await names(page).fill('bank.example');
		await button(page, 'Use an authority that you already have').click();
		await page
			.locator('form input[type=file]')
			.setInputFiles([
				file('authority.key', files['authority.key']!),
				file('authority.crt', files['authority.crt']!)
			]);
		await expect(page.getByText('This key has a passphrase. Enter it to go on.')).toBeVisible();
		await page.getByLabel('Passphrase', { exact: true }).fill('Mango 4711');
		await button(page, 'Open').click();
		await expect(page.getByText('Uses your authority “Test authority”')).toBeVisible();
		await button(page, 'Make the files').click();
		await expect(page.getByRole('alert')).toContainText('bank.example isn’t among the names');
		await names(page).fill('printer.home.arpa');
		await button(page, 'Make the files').click();
		const next = {
			crt: (await save(page, 'Download printer.home.arpa.crt')).text,
			key: (await save(page, 'Download printer.home.arpa.key')).text
		};
		expect(await visit(next, ca, 'printer.home.arpa')).toBe('hello');
		expect(await visit(next, ca, 'nas.home.arpa')).toContain('does not match certificate');
		await nothingStored(page, /home\.arpa|Mango|Papaya|PRIVATE/);
	});

	test('makes a request, and says what belongs together', async ({ page }) => {
		await page.goto('tools/self-signed-certificate-generator');
		await page.getByRole('radio', { name: 'Request for an authority (CSR)' }).check();
		await button(page, 'Make the files').click();
		await expect(page.getByRole('alert')).toHaveText('Enter at least one name or IP address.');
		await names(page).fill('example.com, www.example.com');
		await button(page, 'Make the files').click();
		await expect(
			page.getByRole('heading', { name: 'Send example.com.csr to the authority' })
		).toBeVisible();
		await layout(page);
		const csr = (await save(page, 'Download example.com.csr')).text;
		const key = (await save(page, 'Download example.com.key')).text;
		expect(csr).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----\n/);

		await button(page, 'Change the details').click();
		await expect(names(page)).toHaveValue('example.com, www.example.com');
		await button(page, 'Try a sample').click();
		await expect(page.getByText('Only some of them.')).toBeVisible();
		await expect(page.getByRole('listitem').filter({ hasText: 'old.crt' })).toHaveCount(1);
		await layout(page);
		const together = page.getByRole('region', { name: 'Do these belong together?' });
		await together.getByRole('button', { name: 'Clear' }).click();
		await together.locator('input[type=file]').setInputFiles([file('a.csr', csr)]);
		await expect(page.getByText('Add another one to compare it with.')).toBeVisible();
		await together.getByRole('textbox').fill(key);
		await expect(page.getByText('Yes. They all belong to the same key.')).toBeVisible();
		// One from another program, with a passphrase as older ones write it.
		const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
			type: 'pkcs1',
			format: 'pem',
			cipher: 'aes-256-cbc',
			passphrase: 'abc'
		});
		await together.getByRole('textbox', { name: 'Or paste them' }).fill(String(other));
		await together.getByLabel('Passphrase', { exact: true }).fill('abd');
		await together.getByRole('button', { name: 'Open' }).click();
		await expect(together.getByRole('alert')).toHaveText('The passphrase doesn’t fit this key.');
		await together.getByLabel('Passphrase', { exact: true }).fill('abc');
		await together.getByRole('button', { name: 'Open' }).click();
		await expect(page.getByText('No. Each belongs to another key.')).toBeVisible();

		// A certificate and its key become one file for Windows.
		await page.getByRole('radio', { name: 'Self-signed certificate' }).check();
		await button(page, 'Make the files').click();
		const files = ['example.com.crt', 'example.com.key'];
		const made: ReturnType<typeof file>[] = [];
		for (const name of files) made.push(file(name, (await save(page, `Download ${name}`)).text));
		await page.getByLabel('What runs your site').selectOption('IIS');
		await expect(page.getByText('Import-PfxCertificate')).toBeVisible();
		await button(page, 'Change the details').click();
		await together.locator('input[type=file]').setInputFiles(made);
		await together.getByText('One .pfx file for Windows or Java').click();
		await together.getByLabel('Password for the .pfx file').fill('Papaya 12');
		const [pfx] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Download example.com.pfx').click()
		]);
		const bytes = await downloaded(pfx);
		expect(() => createSecureContext({ pfx: bytes, passphrase: 'Papaya 12' })).not.toThrow();
	});
});

test.describe('SSH key generator', () => {
	/** The same as in a terminal. Passphrases are made for this test only. */
	const keygen = (cwd: string, ...args: string[]) =>
		execFileSync('ssh-keygen', args, { cwd, encoding: 'utf8' }).trim();

	test('makes a key that ssh-keygen opens @smoke', async ({ page }, info) => {
		await page.goto('tools/ssh-key-generator');
		await page.getByLabel('Name for the key (optional)').fill('anna@laptop');
		await page.getByLabel('Passphrase for the key (optional)').fill('Mango 4711');
		await layout(page);
		await button(page, 'Make the SSH key').click();
		await expect(page.locator('.result')).toBeFocused();
		await expect(page.getByText('Keep it secret')).toHaveCount(2);
		await layout(page);
		const secret = await save(page, 'Download id_ed25519');
		const open = (await save(page, 'Download id_ed25519.pub')).text.trim();
		expect((await save(page, 'Download id_ed25519.ppk')).text).toContain(
			'Key-Derivation: Argon2id'
		);
		await expect(page.getByRole('region', { name: 'Public key' })).toHaveText(open);
		const folder = info.outputPath();
		writeFileSync(join(folder, secret.name), secret.text, { mode: 0o600 });
		expect(keygen(folder, '-y', '-P', 'Mango 4711', '-f', secret.name)).toBe(open);
		writeFileSync(join(folder, 'open.pub'), open);
		const print = /SHA256:\S+/.exec(keygen(folder, '-l', '-f', 'open.pub'))![0];
		await expect(page.getByText(print)).toBeVisible();
		await page.getByText('Windows', { exact: true }).click();
		await expect(page.getByText('Move-Item "$HOME\\Downloads\\id_ed25519"')).toBeVisible();
		await nothingStored(page, /anna@laptop|Mango|PRIVATE/);
		await button(page, 'Change the details').click();
		await expect(page.getByLabel('Kind of key')).toBeFocused();
	});

	test('looks at keys, and turns one into another form', async ({ page }, info) => {
		await page.goto('tools/ssh-key-generator');
		await button(page, 'Try a sample').click();
		await expect(page.getByText('Keys found: 5')).toBeVisible();
		const list = page.getByRole('region', { name: 'Look at keys that you have' });
		const entry = (name: string) => list.getByRole('listitem').filter({ hasText: name });
		await expect(entry('anna@old-computer')).toContainText('RSA 1024');
		await expect(entry('anna@phone')).toContainText('The key is cut short or was changed');
		await layout(page);
		const table = await save(page, 'Download CSV');
		expect(table.text).toContain('RSA 1024,anna@old-computer');

		await list.getByRole('button', { name: 'Clear' }).click();
		const folder = info.outputPath();
		keygen(folder, '-q', '-t', 'rsa', '-b', '2048', '-N', 'Papaya', '-C', 'nas', '-f', 'id_rsa');
		const open = readFileSync(join(folder, 'id_rsa.pub'), 'utf8').trim();
		const input = list.locator('input[type=file]');
		await input.setInputFiles(join(folder, 'id_rsa'));
		await expect(entry('RSA 2048')).toContainText('SHA256:');
		await list.getByLabel('Passphrase', { exact: true }).fill('Mango');
		await list.getByRole('button', { name: 'Open', exact: true }).click();
		await expect(list.getByRole('alert')).toHaveText('The passphrase doesn’t fit this key.');
		await list.getByLabel('Passphrase', { exact: true }).fill('Papaya');
		await list.getByRole('button', { name: 'Open', exact: true }).click();
		await expect(list.getByRole('region', { name: 'Public key' })).toHaveText(open);
		await list.getByText('Save it in another form').click();
		await list.getByLabel('File format').selectOption('PuTTY (.ppk)');
		await layout(page);
		const ppk = await save(page, 'Download id_rsa.ppk');
		expect(ppk.text).toMatch(/^PuTTY-User-Key-File-3: ssh-rsa\nEncryption: none\nComment: nas\n/);

		await list.getByRole('button', { name: 'Clear' }).click();
		await input.setInputFiles({ name: 'nas.ppk', mimeType: '', buffer: Buffer.from(ppk.text) });
		await expect(entry('nas')).toContainText('It has no passphrase');
		await list.getByText('Save it in another form').click();
		await list.getByLabel('New passphrase (optional)').fill('Guava 9');
		const back = await save(page, 'Download nas');
		writeFileSync(join(folder, 'back'), back.text, { mode: 0o600 });
		expect(keygen(folder, '-y', '-P', 'Guava 9', '-f', 'back')).toBe(open);
	});
});

test.describe('password hash generator', () => {
	const WORD = 'Grüße 4711';
	const check = (page: Page) =>
		page.getByRole('form', { name: 'Does this password fit this hash?' });
	const password = (page: Page) => page.getByLabel('Password', { exact: true });
	const made = (page: Page) => page.getByRole('region', { name: 'Password hash', exact: true });

	test('makes hashes that other programs accept, and checks them @smoke', async ({ page }) => {
		await page.goto('tools/password-hash-generator');
		await layout(page);
		await button(page, 'Try a sample').click();
		await expect(made(page)).toHaveText(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$\S{22}\$\S{43}$/);
		await expect(page.getByText('PASSWORD_ARGON2ID')).toBeVisible();
		await page.getByText('Python', { exact: true }).click();
		await expect(page.getByText('PasswordHasher(memory_cost=19456')).toBeVisible();
		await layout(page);

		// Django's form, worked out again with OpenSSL.
		await page.getByLabel('Hash method').selectOption('PBKDF2');
		await password(page).fill(WORD);
		await button(page, 'Make the hash').click();
		await expect(made(page)).toHaveText(/^pbkdf2_sha256\$600000\$/);
		const hash = await made(page).innerText();
		const [, rounds, salt, sum] = hash.trim().split('$');
		expect(pbkdf2Sync(WORD, salt!, Number(rounds), 32, 'sha256').toString('base64')).toBe(sum);
		await button(page, 'Use the new hash').click();
		await check(page).getByLabel('Password to check').fill(WORD);
		await button(page, 'Check the password').click();
		await expect(check(page).getByText('Yes. The password fits this hash.')).toBeVisible();
		await layout(page);

		// From Python's bcrypt, and with the wrong password.
		await check(page)
			.getByLabel('Password hash')
			.fill('$2b$04$v8N.lqIxo3C4DNaQWg.lrOdZQfmOdx5tz.Tj3sXqBFWOP85Y2Qzgq');
		await button(page, 'Check the password').click();
		await expect(check(page)).toContainText('bcrypt, cost 4');
		await expect(check(page)).toContainText('Yes. The password fits this hash.');
		await expect(check(page)).toContainText('No longer good enough');
		await check(page).getByLabel('Password to check').fill('Mango');
		await button(page, 'Check the password').click();
		await expect(check(page).getByText('No. The password doesn’t fit this hash.')).toBeVisible();
		await check(page).getByLabel('Password hash').fill('hello');
		await button(page, 'Check the password').click();
		await expect(check(page).getByRole('alert')).toContainText('isn’t a password hash');
		await nothingStored(page, /4711|pbkdf2|Mango/);
	});

	test('writes a password file for several people, and measures', async ({ page }) => {
		await page.goto('tools/password-hash-generator');
		await page.getByRole('radio', { name: 'A password file for a web server' }).check();
		await password(page).fill('Mango');
		await button(page, 'Make the hash').click();
		await expect(page.getByRole('alert')).toContainText('Enter a username');
		for (const name of ['anna', 'bob']) {
			await page.getByLabel('Username').fill(name);
			await button(page, 'Make the hash').click();
			await expect(page.getByRole('region', { name: '.htpasswd' })).toContainText(
				`${name}:$2y$10$`
			);
		}
		await expect(page.getByText('Your .htpasswd file, people: 2')).toBeVisible();
		await layout(page);
		const file = await save(page, 'Download .htpasswd');
		expect(file.text).toMatch(/^anna:\$2y\$10\$\S{53}\nbob:\$2y\$10\$\S{53}\n$/);
		await page.getByText('Caddy', { exact: true }).click();
		await expect(page.getByText('basic_auth {')).toBeVisible();

		await page.getByRole('radio', { name: 'An account on Linux' }).check();
		await button(page, 'Make the hash').click();
		await expect(page.getByText(/^echo 'bob:\$6\$/)).toBeVisible();
		await page.getByRole('radio', { name: 'Your own app or website' }).check();
		await page.getByText('How long does each setting take here?').click();
		await button(page, 'Measure on this device').click();
		await expect(page.getByText(/^\d+ ms$/)).toHaveCount(5);
		await layout(page);
	});
});

test.describe('JWT decoder', () => {
	const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const token = (page: Page) => page.getByRole('textbox', { name: 'JSON Web Token' });
	const check = (page: Page) => page.getByRole('form', { name: 'Check the signature' });

	test('checks signatures, and says what could be better @smoke', async ({ page }) => {
		await page.goto('tools/jwt-decoder');
		await expect(page.getByText('It never ends.')).toBeVisible();
		await layout(page);
		await check(page).getByLabel('Shared secret').fill('your-256-bit-secret');
		await button(page, 'Check the signature').click();
		await expect(check(page).getByText('Signature valid')).toBeVisible();
		await expect(check(page)).toContainText('This secret stands in many examples');

		// A token from Node's OpenSSL, with a list of keys as sign-in services publish them.
		const [own, other] = [1, 2].map(() => generateKeyPairSync('rsa', { modulusLength: 2048 }));
		const keys = [other!, own!].map(({ publicKey }, i) => ({
			...publicKey.export({ format: 'jwk' }),
			kid: `key-${i}`,
			use: 'sig'
		}));
		const data = `${part({ alg: 'RS256', kid: 'key-1' })}.${part({ email: 'anna@example.com', exp: 1 })}`;
		const sum = sign('sha256', Buffer.from(data), own!.privateKey).toString('base64url');
		await token(page).fill(`Authorization: Bearer ${data}.${sum}`);
		await expect(page.getByText(/Expired\s+\d+ years ago/)).toBeVisible();
		await expect(page.getByText('can read email')).toBeVisible();
		const key = check(page).getByLabel('Public key, certificate, JWK or JWKS');
		await key.fill(JSON.stringify({ keys }));
		await button(page, 'Check the signature').click();
		await expect(check(page).getByText('Signature valid')).toBeVisible();
		await layout(page);
		await key.fill(other!.publicKey.export({ type: 'spki', format: 'pem' }).toString());
		await expect(check(page).getByText('Signature valid')).toHaveCount(0);
		await button(page, 'Check the signature').click();
		await expect(check(page).getByText('Signature does not match')).toBeVisible();

		await token(page).fill(`${part({ alg: 'dir', enc: 'A256GCM' })}..aXY.ZGF0YQ.dGFn`);
		await expect(page.getByText('This token is encrypted (JWE).')).toBeVisible();
		await token(page).fill('hello');
		await expect(page.getByRole('alert')).toHaveText('A JWT has three parts separated by dots.');
		await nothingStored(page, /anna@example|eyJhbGciOi/);
	});

	test('makes test tokens and strong secrets that other programs accept', async ({ page }) => {
		await page.goto('tools/jwt-decoder');
		await page.getByText('Make a test token or a strong secret').click();
		const payload = page.getByLabel('Payload of the new token');
		await expect(payload).toHaveValue(/"name": "John Doe"[^]*"exp": \d{10}/);
		await button(page, 'Make the token').click();
		await expect(page.getByRole('alert')).toContainText('make a strong one');
		await button(page, 'Make a strong secret').click();
		const secret = await page.getByRole('region', { name: 'Shared secret' }).innerText();
		expect(Buffer.from(secret.trim(), 'base64url')).toHaveLength(32);
		// One that somebody types stays hidden.
		const typed = page.getByLabel('Shared secret to sign with');
		await typed.fill('Mango');
		await expect(page.getByRole('region', { name: 'Shared secret' })).toHaveCount(0);
		await typed.fill(secret.trim());
		await page.getByRole('checkbox', { name: 'The secret is written in Base64' }).check();
		await button(page, 'Make the token').click();
		await expect(check(page).getByText('Signature valid')).toBeVisible();
		await expect(check(page)).toContainText('It fits when the secret is read as Base64.');
		await layout(page);
		const [head, body, sum] = (await token(page).inputValue()).split('.');
		const bytes = Buffer.from(secret.trim(), 'base64url');
		expect(createHmac('sha256', bytes).update(`${head}.${body}`).digest('base64url')).toBe(sum);

		await page.getByLabel('Signing method').selectOption('ES256');
		await payload.fill('{"sub": "42"}');
		await button(page, 'Make a new pair of keys').click();
		const open = await page.getByRole('region', { name: 'Public key' }).innerText();
		await button(page, 'Make the token').click();
		await expect(check(page).getByText('Signature valid')).toBeVisible();
		await expect(page.getByRole('group', { name: 'JSON Web Token' })).toBeFocused();
		const made = (await token(page).inputValue()).split('.');
		const fits = verify(
			'sha256',
			Buffer.from(`${made[0]}.${made[1]}`),
			{ key: open, dsaEncoding: 'ieee-p1363' },
			Buffer.from(made[2]!, 'base64url')
		);
		expect(fits).toBe(true);
		await layout(page);
		await nothingStored(page, /PRIVATE KEY|John Doe/);
	});
});
