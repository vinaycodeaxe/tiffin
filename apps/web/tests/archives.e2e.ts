import { createHash } from 'node:crypto';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { downloaded, expect, pngFile, test } from './fixtures';
import { expectAccessible, fixture, makeTar, pixelPng, readZip } from './formats';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const archive = (name: string, buffer: Buffer, mimeType = 'application/octet-stream') => ({
	name,
	mimeType,
	buffer
});

/** Run the current tool and return the downloaded result (a ZIP of all results when there are several). */
async function runAndDownload(page: Page, button: string, all = false): Promise<Buffer> {
	await page.getByRole('button', { name: button, exact: true }).click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page
			.getByRole('button', { name: all ? 'Download all (.zip)' : 'Download', exact: true })
			.click()
	]);
	return downloaded(download);
}

test.describe('password-protected ZIP', () => {
	const notes = Buffer.from('Quarterly numbers — confidential\n'.repeat(40));
	const photo = pixelPng(48, 48, (x) => [x * 5, 90, 160, 255]);
	const inputs = [
		{ name: 'notes.txt', mimeType: 'text/plain', buffer: notes },
		pngFile('photo.png', photo)
	];

	test('AES-256 ZIP that a standard reader decrypts, and Extract ZIP opens with the password', async ({
		page
	}) => {
		await page.goto('tools/password-protect-zip');
		await page.locator('input[type=file]').first().setInputFiles(inputs);
		await expect(page.getByText(/Windows File Explorer and macOS Finder/)).toBeVisible();

		await page.getByLabel('Password', { exact: true }).fill('short');
		await page.getByRole('button', { name: 'Password-protect ZIP', exact: true }).click();
		await expect(page.getByRole('alert')).toContainText('at least 8 characters');

		await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
		const zip = await runAndDownload(page, 'Password-protect ZIP');

		// Encrypted with WinZip AES-256 (what 7-Zip, WinRAR and Keka read); contents intact.
		const entries = readZip(zip, 'correct horse battery');
		expect(entries.map((e) => [e.name, e.encrypted, e.aes])).toEqual([
			['notes.txt', true, 3],
			['photo.png', true, 3]
		]);
		expect(entries[0]!.data.equals(notes)).toBe(true);
		expect(entries[1]!.data.equals(photo)).toBe(true);
		expect(() => readZip(zip, 'wrong password')).toThrow('wrong password');
		expect(() => readZip(zip)).toThrow('is encrypted');
		expect(zip.includes(Buffer.from('Quarterly numbers'))).toBe(false);

		// Round trip through Extract ZIP.
		await page.goto('tools/extract-zip');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('protected.zip', zip, 'application/zip')]);
		await page.getByLabel(/^Password/).fill('not the password');
		await page.getByRole('button', { name: 'Extract ZIP', exact: true }).click();
		await expect(page.getByRole('alert')).toContainText('Wrong password');
		await page.getByLabel(/^Password/).fill('correct horse battery');
		const out = readZip(await runAndDownload(page, 'Extract ZIP', true));
		expect(new Map(out.map((e) => [e.name, sha(e.data)]))).toEqual(
			new Map([
				['notes.txt', sha(notes)],
				['photo.png', sha(photo)]
			])
		);

		// The RAR/7z extractor opens AES ZIPs too, honouring the ticked files.
		await page.goto('tools/extract-rar-7z-tar');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('protected.zip', zip, 'application/zip')]);
		const contents = page.getByRole('region', { name: 'Archive contents' });
		await expect(contents).toContainText(
			'This archive is password-protected — enter its password in Options.'
		);
		await contents.getByRole('checkbox', { name: 'photo.png' }).uncheck();
		await page.getByLabel(/^Password/).fill('correct horse battery');
		const single = await runAndDownload(page, 'Extract RAR, 7z & TAR');
		expect(sha(single)).toBe(sha(notes));
	});

	test('legacy ZipCrypto is opt-in and comes with a warning', async ({ page }) => {
		await page.goto('tools/password-protect-zip');
		await page.locator('input[type=file]').first().setInputFiles(inputs);
		await page.getByLabel('Password', { exact: true }).fill('legacy-pass-123');
		await page.getByRole('radio', { name: 'ZipCrypto (weak, legacy)' }).click();
		await expect(page.getByText(/ZipCrypto can be cracked in minutes/).first()).toBeVisible();
		await expectAccessible(page);
		const zip = await runAndDownload(page, 'Password-protect ZIP');
		const entries = readZip(zip, 'legacy-pass-123');
		expect(entries.map((e) => [e.name, e.encrypted, e.aes])).toEqual([
			['notes.txt', true, undefined],
			['photo.png', true, undefined]
		]);
		expect(entries[0]!.data.equals(notes)).toBe(true);
		await expect(page.getByText(/use it only when the receiver/)).toBeVisible();
	});
});

test.describe('extract RAR, 7z & TAR', () => {
	test('Magic Drop recognises a RAR by its bytes and offers the extractor first', async ({
		page
	}) => {
		await page.goto('./');
		// Many systems report no type for .rar files: the bytes decide.
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('bins.rar', fixture('rar5.rar'), '')]);
		const first = page
			.getByRole('region', { name: 'What should we do with “bins.rar”?' })
			.locator('button.opt:not(.recipe)')
			.first();
		await expect(first).toContainText('Extract RAR, 7z & TAR');
		await first.click();
		await expect(page).toHaveURL(/tools\/extract-rar-7z-tar$/);
		await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
			'4 of 4 files'
		);
	});
	test('RAR 5: browse the contents and extract only the ticked files', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		// The engine is a separate program: a worker of its own, started for each job and closed after.
		const engine = { started: 0, closed: 0 };
		page.on('worker', (w) => {
			if (!/libarchive/.test(w.url())) return;
			engine.started++;
			w.on('close', () => engine.closed++);
		});
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('bins.rar', fixture('rar5.rar'), 'application/vnd.rar')]);
		const contents = page.getByRole('region', { name: 'Archive contents' });
		await expect(contents.getByRole('heading')).toContainText('4 of 4 files');
		await expect.poll(() => ({ ...engine })).toEqual({ started: 1, closed: 1 });
		const tree = contents.getByRole('list', { name: 'Files in the archive' });
		await expect(tree.getByRole('checkbox')).toHaveCount(4);
		await tree.getByRole('checkbox', { name: 'test2.bin' }).uncheck();
		await expect(contents.getByRole('heading')).toContainText('3 of 4 files');
		await expectAccessible(page);

		const out = readZip(await runAndDownload(page, 'Extract RAR, 7z & TAR', true));
		expect(new Map(out.map((e) => [e.name, sha(e.data)]))).toEqual(
			new Map([
				['test1.bin', '7d89f86f9f69d744'],
				['test3.bin', '5e621f2b6ce8fed7'],
				['test4.bin', '2627f40180217252']
			])
		);
		await expect.poll(() => ({ ...engine })).toEqual({ started: 2, closed: 2 });
	});

	test('RAR 4 with folders keeps the paths', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('docs.rar', fixture('rar4.rar'), 'application/vnd.rar')]);
		const tree = page.getByRole('list', { name: 'Files in the archive' });
		await expect(tree.getByRole('button', { name: 'Collapse testdir' })).toBeVisible();
		await expect(tree.getByRole('checkbox', { name: 'test.txt' })).toHaveCount(2);
		await tree.getByRole('button', { name: 'Collapse testdir' }).click();
		await expect(tree.getByRole('checkbox', { name: 'test.txt' })).toHaveCount(1);

		const out = readZip(await runAndDownload(page, 'Extract RAR, 7z & TAR', true));
		const files = new Map(out.map((e) => [e.name, e.data.toString('latin1')]));
		expect(files.get('test.txt')).toBe('test text document\r\n');
		expect(files.get('testdir/test.txt')).toBe('test text document\r\n');
	});

	test('7z (LZMA2)', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('licence.7z', fixture('lzma2.7z'), 'application/x-7z-compressed')]);
		await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
			'1 of 1 file'
		);
		const out = await runAndDownload(page, 'Extract RAR, 7z & TAR');
		expect(out.length).toBe(2844);
		expect(sha(out)).toBe('ea4bf20fca5f0768');
	});

	for (const [name, mimeType] of [
		['sample.tar.xz', 'application/x-xz'],
		['sample.tar.bz2', 'application/x-bzip2']
	] as const) {
		test(`${name}`, async ({ page }) => {
			await page.goto('tools/extract-rar-7z-tar');
			await page
				.locator('input[type=file]')
				.first()
				.setInputFiles([archive(name, fixture(name), mimeType)]);
			await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
				'2 of 2 files'
			);
			const out = readZip(await runAndDownload(page, 'Extract RAR, 7z & TAR', true));
			expect(new Map(out.map((e) => [e.name, e.data.toString()]))).toEqual(
				new Map([
					['notes/hello.txt', 'Hello from Tiffin\n'],
					['data/numbers.csv', 'n\n1\n2\n3\n']
				])
			);
		});
	}

	test('.tgz and a single-file .gz', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		const tgz = gzipSync(
			makeTar([
				['site/index.html', '<h1>Hi</h1>\n'],
				['site/css/app.css', 'h1{color:red}\n']
			])
		);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('site.tgz', tgz, 'application/gzip')]);
		await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
			'2 of 2 files'
		);
		const out = readZip(await runAndDownload(page, 'Extract RAR, 7z & TAR', true));
		expect(new Map(out.map((e) => [e.name, e.data.toString()]))).toEqual(
			new Map([
				['site/index.html', '<h1>Hi</h1>\n'],
				['site/css/app.css', 'h1{color:red}\n']
			])
		);

		await page.goto('tools/extract-rar-7z-tar');
		const json = '{"orders":[1,2,3]}\n';
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('orders.json.gz', gzipSync(json), 'application/gzip')]);
		await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
			'This gzip file holds one file: orders.json'
		);
		const single = await runAndDownload(page, 'Extract RAR, 7z & TAR');
		expect(single.toString()).toBe(json);
	});

	test('non-Latin file names survive, in 7z and in a Zstandard tarball', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('names.7z', fixture('names.7z'), 'application/x-7z-compressed')]);
		const tree = page.getByRole('list', { name: 'Files in the archive' });
		await expect(tree.getByRole('checkbox', { name: 'नमस्ते.txt' })).toBeVisible();
		await expect(tree.getByRole('checkbox', { name: '日本語.txt' })).toBeVisible();
		const out = readZip(await runAndDownload(page, 'Extract RAR, 7z & TAR', true));
		expect(new Map(out.map((e) => [e.name, e.data.toString()]))).toEqual(
			new Map([
				['café.txt', 'cafe\n'],
				['फ़ोल्डर/नमस्ते.txt', 'namaste\n'],
				['日本語.txt', 'konnichiwa\n']
			])
		);

		await page.goto('tools/extract-rar-7z-tar');
		const zst = zstdCompressSync(makeTar([['रसीदें/मार्च.csv', 'amount\n450\n']]));
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('receipts.tar.zst', zst, 'application/zstd')]);
		await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
			'1 of 1 file'
		);
		const csv = await runAndDownload(page, 'Extract RAR, 7z & TAR');
		expect(csv.toString()).toBe('amount\n450\n');
	});

	test('a password-protected RAR says so instead of failing silently', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('secret.rar', fixture('encrypted.rar'), 'application/vnd.rar')]);
		const message =
			'“secret.rar” is password-protected. Tiffin can’t decrypt RAR or 7z archives yet — 7-Zip, WinRAR, PeaZip or Keka can open it.';
		await expect(
			page.getByRole('region', { name: 'Archive contents' }).getByRole('alert')
		).toHaveText(message);
		await page.getByRole('button', { name: 'Extract RAR, 7z & TAR', exact: true }).click();
		await expect(page.getByRole('alert').last()).toContainText(message);
	});

	test('a damaged archive gets a friendly error, not an empty result', async ({ page }) => {
		await page.goto('tools/extract-rar-7z-tar');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				archive(
					'broken.rar',
					Buffer.from('Rar!\u001a\u0007\u0000 not really'),
					'application/vnd.rar'
				),
				archive('cut.rar', fixture('rar5.rar').subarray(0, 900), 'application/vnd.rar')
			]);
		await expect(
			page.getByRole('region', { name: 'Archive contents' }).getByRole('alert')
		).toHaveText("Couldn't read “broken.rar” — it may be damaged. Try downloading it again.");
		await page
			.getByRole('button', { name: 'Extract RAR, 7z & TAR · 2 files', exact: true })
			.click();
		// Each file of a batch fails with its own reason.
		await expect(
			page.getByText(/Couldn't read “broken\.rar” — it may be damaged\./).first()
		).toBeVisible();
		await expect(page.getByText(/“cut\.rar” is incomplete\./).first()).toBeVisible();
	});
});
