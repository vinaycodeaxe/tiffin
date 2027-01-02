import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
/** 30 small files from other programs, one after the other. */
const parts = gunzipSync(
	readFileSync(new URL('../../../packages/tools/test/fixtures/parts/parts.bin.gz', import.meta.url))
);

test.beforeEach(narrow);

test('hex editor: what bytes mean, files inside, search, changes and a saved copy', async ({
	page
}) => {
	await page.goto('tools/hex-editor');
	const clipboard = await captureClipboard(page);
	await layout(page);
	await button(page, 'Try a sample').click();
	const grid = page.getByRole('application', { name: 'Bytes of example.bin' });
	const chosen = page.locator('.state');
	const go = async (to: string) => {
		const field = page.getByRole('textbox', { name: 'Go to offset' });
		await field.fill(to);
		await field.press('Enter');
	};
	await go('10');
	await expect(page.getByRole('row', { name: /^uint32/ })).toContainText('1798848000');
	await expect(page.getByRole('row', { name: /^Unix \(s\)/ })).toContainText(
		'2027-01-02 00:00:00 UTC'
	);
	await layout(page);

	// Typed digits make bytes, and one step back takes both of them.
	await grid.focus();
	await page.keyboard.type('ff0a');
	await page.keyboard.press('ArrowLeft');
	await expect(page.getByRole('row', { name: /^uint8/ })).toContainText('10');
	await page.keyboard.press('ControlOrMeta+z');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(page.getByRole('row', { name: /^uint8/ })).toContainText('0');
	await go('100-10F');
	await expect(chosen).toContainText('Chosen: 16 bytes');
	await page.getByRole('combobox', { name: 'Notation' }).selectOption('text');
	await button(page, 'Copy').click();
	await expect.poll(clipboard).toBe('This is an examp');

	await tab(page, 'Find');
	await page.getByRole('searchbox', { name: 'Find' }).fill('EXAMPLE');
	await button(page, 'Find').click();
	await expect(page.getByText('Found: 7')).toBeVisible();
	await button(page, 'Next match').click();
	await expect(chosen).toContainText('0x1F4');

	await tab(page, 'Randomness');
	await button(page, /^Compressed or encrypted 3030/).click();
	await expect(chosen).toContainText('0x3030');
	await layout(page);

	await tab(page, 'Files inside');
	const [picture] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save this part: PNG 1480').click()
	]);
	expect(picture.suggestedFilename()).toBe('example-1480.png');
	expect((await downloaded(picture)).subarray(1, 4).toString()).toBe('PNG');

	await tab(page, 'Edit');
	await page.getByRole('textbox', { name: 'New value' }).fill('CAFE');
	await go('1');
	await button(page, 'Insert').click();
	const [copy] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save a copy').click()
	]);
	expect(copy.suggestedFilename()).toBe('example-edited.bin');
	const saved = await downloaded(copy);
	expect([saved.length, saved.subarray(0, 5).toString('hex')]).toEqual([24_578, '45cafe5841']);
});

test('hex editor: a file from other programs, its text, and a second one to compare', async ({
	page
}) => {
	await page.goto('tools/hex-editor');
	await page
		.locator('input[type=file]')
		.setInputFiles({ name: 'canary-disk.bin', mimeType: '', buffer: parts });
	await tab(page, 'Files inside');
	const list = page.getByRole('tabpanel');
	await expect(list.getByRole('listitem').first()).toContainText('PNG');
	for (const name of ['HEIC', 'TAR', 'SQLite', 'PCAP', 'X.509'])
		await expect(list.getByRole('button', { name: `${name} ` }).first()).toBeVisible();
	await tab(page, 'Strings');
	await page.getByRole('searchbox', { name: 'Show only' }).fill('a comment');
	await expect(list.getByRole('option')).toHaveCount(1);
	await layout(page);

	const other = Buffer.from(parts);
	other[40_000]! ^= 255;
	await tab(page, 'Compare');
	await list
		.locator('input[type=file]')
		.setInputFiles({ name: 'canary-copy.bin', mimeType: '', buffer: other });
	await expect(list.getByText('Differences: 1. Bytes that differ: 1')).toBeVisible();
	await button(page, 'Next').click();
	await expect(page.locator('.state')).toContainText('0x9C40');
	await layout(page);

	// Unsaved changes aren't lost by accident.
	await page.getByRole('application').focus();
	await page.keyboard.press('Delete');
	page.once('dialog', (dialog) => void dialog.dismiss());
	await button(page, 'Close').click();
	await expect(page.getByRole('heading', { name: /canary-disk\.bin/ })).toBeVisible();
	await nothingStored(page, /canary/);
	page.once('dialog', (dialog) => void dialog.accept());
	await button(page, 'Close').click();
	await expect(button(page, 'Try a sample')).toBeVisible();
});

test('hex editor: no byte gets lost or changed when files are compared, cut and pasted', async ({
	page
}) => {
	await page.goto('tools/hex-editor');
	const clipboard = await captureClipboard(page);
	const bytes = Buffer.alloc(1_500_000, 'The canary sings. ');
	bytes.set([0x00, 0xff, 0x41, 0x80], 0x10);
	await page
		.locator('input[type=file]')
		.setInputFiles({ name: 'canary.mobileconfig', mimeType: '', buffer: bytes });
	const grid = page.getByRole('application');
	const panel = page.getByRole('tabpanel');
	const chosen = page.locator('.state');

	// A copy that only goes on further isn't the same.
	await tab(page, 'Compare');
	await panel.locator('input[type=file]').setInputFiles({
		name: 'canary-longer.bin',
		mimeType: '',
		buffer: Buffer.concat([bytes, Buffer.from('added')])
	});
	await expect(panel.getByText('Bytes that only one file has: 5')).toBeVisible();
	await expect(panel.getByText('No differences were found')).toHaveCount(0);

	// What's too much for the clipboard stays in the file.
	await grid.focus();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('ControlOrMeta+x');
	await expect(page.getByText('This is too much to copy.')).toBeVisible();
	await expect(chosen).toContainText('Chosen: 1,500,000 bytes');

	// Places in the list are those of the file as it is now.
	await tab(page, 'Find');
	await page.getByRole('searchbox', { name: 'Find' }).fill('canary');
	await button(page, 'Find').click();
	await panel.getByRole('option').nth(3).click();
	await expect(chosen).toContainText('0x3A');
	const go = async (to: string) => {
		const field = page.getByRole('textbox', { name: 'Go to offset' });
		await field.fill(to);
		await field.press('Enter');
	};
	await go('10-13');
	await page.getByRole('tab', { name: 'Values' }).click();
	await page.getByRole('combobox', { name: 'Notation' }).selectOption('c');
	await grid.focus();
	await page.keyboard.press('ControlOrMeta+c');
	await expect.poll(clipboard).toContain('0x00, 0xff, 0x41, 0x80');
	await tab(page, 'Edit');
	await page.getByRole('checkbox', { name: 'Typing in the file moves the rest along' }).check();
	await go('0');
	await grid.evaluate(
		(place, text) => {
			const clipboardData = new DataTransfer();
			clipboardData.setData('text/plain', text);
			place.dispatchEvent(
				new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
			);
		},
		(await clipboard())!
	);
	await tab(page, 'Find');
	await panel.getByRole('option').nth(3).click();
	await expect(chosen).toContainText('0x3E');
	const [copy] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save a copy').click()
	]);
	expect(copy.suggestedFilename()).toBe('canary-edited.mobileconfig');
	const saved = await downloaded(copy);
	expect(saved.equals(Buffer.concat([Buffer.from([0x00, 0xff, 0x41, 0x80]), bytes]))).toBe(true);
});

const stego = (name: string) =>
	readFileSync(new URL(`../../../packages/tools/test/fixtures/stego/${name}`, import.meta.url));

test('image steganography: a text goes in with a passphrase, and comes out with it only', async ({
	page
}) => {
	await page.goto('tools/image-steganography');
	await layout(page);
	const panel = page.getByRole('region', { name: 'Image steganography' });
	await button(page, 'Try a sample').click();
	await expect(panel.getByText('Room for 47.4 KB')).toBeVisible();
	await page.getByRole('textbox', { name: 'Text to hide' }).fill('The canary sings at nine. नमस्ते');
	await page.getByRole('checkbox', { name: 'Encrypt it with a passphrase' }).check();
	await page.getByLabel('Passphrase', { exact: true }).fill('correct horse battery');
	await button(page, 'Hide it in the picture').click();
	await expect(button(page, /^Save PNG/)).toBeFocused();
	await layout(page);
	const [saved] = await Promise.all([
		page.waitForEvent('download'),
		button(page, /^Save PNG/).click()
	]);
	expect(saved.suggestedFilename()).toBe('evening.png');

	await page.getByRole('radio', { name: 'Look for something' }).click();
	await panel
		.locator('input[type=file]')
		.last()
		.setInputFiles({ name: 'evening.png', mimeType: 'image/png', buffer: await downloaded(saved) });
	await expect(panel.getByText('Found: 1')).toBeVisible();
	const passphrase = panel.getByRole('listitem').locator('input');
	await passphrase.fill('correct horse');
	await button(page, 'Open').click();
	await expect(panel.getByRole('alert')).toContainText('This passphrase doesn’t open it.');
	await passphrase.fill('correct horse battery');
	await button(page, 'Open').click();
	await expect(panel.getByText('The canary sings at nine. नमस्ते')).toBeVisible();
	await nothingStored(page, /canary|correct horse/);
	await button(page, 'Clear').click();
	await expect(panel.getByText('The canary sings')).toHaveCount(0);
});

test('image steganography: finds what a sample and other programs hide', async ({ page }) => {
	await page.goto('tools/image-steganography');
	await page.getByRole('radio', { name: 'Look for something' }).click();
	await button(page, 'Try a sample').click();
	const panel = page.getByRole('region', { name: 'Image steganography' });
	await expect(panel.getByText('Found: 4')).toBeVisible();
	await expect(
		panel.getByText('Its header says 480 × 270, but the file holds 480 × 340.')
	).toBeVisible();
	await page.getByRole('combobox', { name: 'Bit planes' }).selectOption('Red 0');
	await expect
		.poll(() =>
			panel
				.locator('canvas')
				.evaluate((canvas: HTMLCanvasElement) => [
					...new Set(canvas.getContext('2d')!.getImageData(0, 0, 480, 340).data)
				])
		)
		.toHaveLength(2);
	await layout(page);

	const open = (name: string) =>
		panel
			.locator('input[type=file]')
			.last()
			.setInputFiles({ name, mimeType: '', buffer: stego(name) });
	await open('stegano.png');
	await expect(panel.locator('pre')).toHaveText('16:Meet me at nine.');
	await expect(panel.getByText('b1,rgb,lsb,xy')).toBeVisible();
	await open('behind.jpg');
	await expect(panel.locator('pre')).toHaveText('Look behind the picture');
	const [archive] = await Promise.all([
		page.waitForEvent('download'),
		panel.getByRole('button', { name: 'Save', exact: true }).first().click()
	]);
	expect(archive.suggestedFilename()).toBe('behind-hidden.zip');
	expect((await downloaded(archive)).subarray(0, 2).toString()).toBe('PK');

	await button(page, 'Look at its bytes in the hex editor').click();
	await expect(page.getByRole('application', { name: 'Bytes of behind.jpg' })).toBeVisible();
});

const rules = (page: Page) => page.getByRole('textbox', { name: 'YARA rules' });
const match = (page: Page, file: string) =>
	page
		.getByRole('region', { name: 'Results' })
		.getByRole('listitem')
		.filter({ has: page.getByRole('heading', { name: file }) });

test('yara rule tester: mistakes at their line, a sample, and results to save', async ({
	page
}) => {
	await page.goto('tools/yara-rule-tester');
	await layout(page);
	await rules(page).fill(
		'rule canary : bird {\n  strings:\n    $a = "sing"\n  condition: $a and $b\n}'
	);
	await expect(page.getByText('The rules can’t run yet. Problems: 1')).toBeVisible();
	await expect(page.getByText('unknown pattern `$b`')).toBeVisible();
	await layout(page);
	await button(page, 'Line 4').click();
	await expect(rules(page)).toBeFocused();
	// The wrong word is chosen, so typing takes its place.
	await page.keyboard.type('filesize < 99');
	await expect(page.getByText('The rules can run.')).toBeVisible();
	await page
		.locator('input[type=file][multiple]')
		.first()
		.setInputFiles([
			{ name: 'song.txt', mimeType: 'text/plain', buffer: Buffer.from('They sing, and sing.') },
			{ name: 'quiet.txt', mimeType: 'text/plain', buffer: Buffer.from('They rest.') }
		]);
	await button(page, 'Run on 2 files').click();
	await expect(page.getByText('Files with a match: 1 of 2')).toBeVisible();
	await expect(match(page, 'song.txt')).toContainText('canary');
	await expect(match(page, 'song.txt').getByText('0xF')).toBeVisible();
	const [csv] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save as CSV').click()
	]);
	expect((await downloaded(csv)).toString().split('\r\n').slice(0, 3)).toEqual([
		'File,Rule,Tags,Pattern,Offset,Length,Bytes,Problem',
		'song.txt,canary,bird,$a,5,4,73 69 6E 67,',
		'song.txt,canary,bird,$a,15,4,73 69 6E 67,'
	]);
	await nothingStored(page, /canary|sing/);

	page.once('dialog', (dialog) => void dialog.accept());
	await page.goto('tools/yara-rule-tester');
	await button(page, 'Try a sample').click();
	await expect(page.getByText('Files with a match: 4 of 5')).toBeVisible();
	await expect(match(page, 'notes.txt')).toContainText('wrong_extension');
	await expect(match(page, 'noise.bin')).toContainText('looks_packed');
	await layout(page);
});

test('yara rule tester: a ZIP with a password, and a rule without an end', async ({ page }) => {
	await page.goto('tools/yara-rule-tester');
	await button(page, 'Words in a text').click();
	await page
		.locator('input[type=file][multiple]')
		.first()
		.setInputFiles({
			name: 'menus.zip',
			mimeType: 'application/zip',
			buffer: readFileSync(
				new URL('../../../packages/tools/test/fixtures/yara/menus.zip', import.meta.url)
			)
		});
	await button(page, 'Run on 3 files').click();
	await expect(match(page, 'menus.zip')).toContainText('“menus.zip” is password-protected.');
	await page.getByLabel('Password (only if the ZIP has one)').fill('open sesame');
	await page.keyboard.press('Enter');
	await expect(match(page, 'menus.zip/menus/monday.txt')).toContainText('lunch_menu');
	await expect(page.getByText('Files with a match: 1 of 3')).toBeVisible();

	await rules(page).fill(
		// WebKit can only end a loop that leaves WebAssembly now and then, as for reading a byte.
		'rule endless { condition: for any i in (0..100000000000) : ( uint8(i) == 300 ) }'
	);
	await expect(page.getByText('The rules or files have changed since.')).toBeVisible();
	await rules(page).press('ControlOrMeta+Enter');
	await button(page, 'Cancel').click();
	await expect(page.getByText('Cancelled.')).toBeVisible();
	await rules(page).fill('rule quick { condition: filename == "sunday.txt" }');
	await rules(page).press('ControlOrMeta+Enter');
	await expect(match(page, 'menus.zip/menus/sunday.txt')).toContainText('quick');
});

test('hash identifier: names one or many, and says how well they keep passwords', async ({
	page
}) => {
	await page.goto('tools/hash-identifier');
	await layout(page);
	const field = page.getByRole('textbox', { name: 'Hashes, one on each line' });
	const card = (name: string) =>
		page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
	// htpasswd -nbB of Apache, with its usual cost.
	await field.fill('canary:$2y$05$H2N7uMsXi6.o3eMzG8jYZ.yF5x.hwR3z4QKCXjokK8UV.ie3wCLwi');
	await expect(card('bcrypt')).toContainText('It starts with $2y$.');
	await expect(card('bcrypt')).toContainText('OWASP advises: a cost factor of 10');
	await field.fill('6d0412ab6feb77b9b87dae2c8512cbc0');
	await expect(card('MD5')).toContainText('so this is a guess');
	await expect(card('MD5')).toContainText('NTLM');
	await nothingStored(page, /canary|6d0412ab/);

	await button(page, 'Clear').click();
	await expect(field).toBeFocused();
	await button(page, 'Try a sample').click();
	await expect(card('Argon2id')).toContainText('A good choice today.');
	await expect(card('UUID')).toContainText('This isn’t a hash.');
	await layout(page);
	const [csv] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save as CSV').click()
	]);
	const lines = (await downloaded(csv)).toString().split('\r\n');
	expect(lines).toHaveLength(9);
	expect(lines[2]).toMatch(/^2,\$2y\$05\$.+,bcrypt,yes,$/);
});
