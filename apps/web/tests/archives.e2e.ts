import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { downloaded, expect, pngFile, test } from './fixtures';
import { expectAccessible, fixture, pixelPng, readZip } from './formats';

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
	// Otherwise a phone's page glides to the field that is filled in. The button waits at the bottom edge until its own
	// place comes, then moves with the page, and a press at that moment lands beside it.
	test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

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
		// Let lazy chunks (e.g. next steps after a run) finish: leaving mid-download makes WebKit report the
		// aborted import.
		await page.waitForLoadState('networkidle');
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
	test('Magic Drop recognises a RAR by its bytes, and its folders open as a tree', async ({
		page
	}) => {
		await page.goto('./');
		// Many systems report no type for .rar files: the bytes decide.
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([archive('docs.rar', fixture('rar4.rar'), '')]);
		const first = page
			.getByRole('region', { name: 'What should we do with “docs.rar”?' })
			.locator('button.opt:not(.recipe)')
			.first();
		await expect(first).toContainText('Extract RAR, 7z & TAR');
		await first.click();
		await expect(page).toHaveURL(/tools\/extract-rar-7z-tar$/);
		await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
			'2 of 2 files'
		);
		const tree = page.getByRole('list', { name: 'Files in the archive' });
		await expect(tree.getByRole('checkbox', { name: 'test.txt' })).toHaveCount(2);
		await tree.getByRole('button', { name: 'Collapse testdir' }).click();
		await expect(tree.getByRole('checkbox', { name: 'test.txt' })).toHaveCount(1);
	});
	test('RAR 5: browse the contents and extract only the ticked files @smoke', async ({ page }) => {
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

	test('a single-file .gz shows the file inside and saves it', async ({ page }) => {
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
});
