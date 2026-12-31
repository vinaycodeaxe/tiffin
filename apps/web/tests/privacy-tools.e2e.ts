import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
	activeDownloads,
	captureClipboard,
	downloaded,
	expect,
	makePng,
	makeZip,
	openMore,
	test
} from './fixtures';

const inspect = 'tools/file-type-inspector';
const redact = 'tools/text-redactor';
const clean = 'tools/tracking-link-cleaner';
const spreadsheet = 'tools/spreadsheet-privacy-review';
const mask = 'tools/structured-data-masker';
const backup = 'tools/backup-integrity-checker';
const preference = 'tiffin:tool-settings:security.text-redactor';
const email = 'alpha@example.invalid';
const original = `Nori at ${email}\nKeep beta@example.invalid`;
const url =
	'https://example.invalid/p%2f?tag=red%20blue&tag=~&utm_source=sample&plain=one+two&%75tm_source=two#section';
const file = (name: string, data: string | Buffer, mimeType = 'text/plain') => ({
	name,
	buffer: Buffer.from(data),
	mimeType
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const picker = (page: Page) =>
	page.getByRole('region', { name: /^(Add|Choose|Drop|Open) / }).locator('input[type=file]');
const base = { tag: '@base' };

function workbook() {
	const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
	const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
	return file(
		'private-review.xlsx',
		makeZip({
			'[Content_Types].xml':
				'<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
			'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>
			<sheet name="Public" r:id="a"/><sheet name="HiddenSample" state="hidden" r:id="b"/><sheet name="Other" state="veryHidden" r:id="c"/>
		</sheets></workbook>`,
			'xl/_rels/workbook.xml.rels':
				'<Relationships>' +
				['a', 'b', 'c']
					.map(
						(id) =>
							`<Relationship Type="${rel}/worksheet" Id="${id}" Target="worksheets/${id}.xml"/>`
					)
					.join('') +
				'</Relationships>',
			'xl/worksheets/a.xml': `<worksheet xmlns="${main}"><cols><col min="2" max="4" hidden="1"/></cols>
			<sheetData><row r="1" hidden="true"><c><f>WEBSERVICE("https://example.invalid/HiddenSample")</f><v>HiddenSample</v></c></row></sheetData>
			<autoFilter ref="A1:B2"><filterColumn colId="0"><filters><filter val="HiddenSample"/></filters></filterColumn></autoFilter></worksheet>`,
			'xl/worksheets/b.xml': `<worksheet xmlns="${main}"><sheetData/></worksheet>`,
			'xl/worksheets/c.xml': `<worksheet xmlns="${main}"><sheetData/></worksheet>`,
			'xl/worksheets/_rels/a.xml.rels': `<Relationships><Relationship Type="${rel}/comments" Id="n" Target="../comments1.xml"/></Relationships>`,
			'xl/comments1.xml': `<comments xmlns="${main}"><commentList><comment ref="A1"><text>HiddenSample</text></comment></commentList></comments>`
		}),
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	);
}

async function save(page: Page, name: string) {
	const [output] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return (await downloaded(output)).toString('utf8');
}

async function shelfKeys(page: Page) {
	return page.evaluate(
		() =>
			new Promise<IDBValidKey[]>((resolve, reject) => {
				const db = indexedDB.open('tiffin');
				db.onerror = () => reject(new Error('Could not open the shelf'));
				db.onsuccess = () => {
					const keys = db.result.transaction('shelf').objectStore('shelf').getAllKeys();
					keys.onsuccess = () => resolve(keys.result);
					keys.onerror = () => reject(new Error('Could not read the shelf'));
					db.result.close();
				};
			})
	);
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem(
			'tiffin:prefs',
			JSON.stringify({ keepShelf: true, calm: true, theme: 'system' })
		);
	});
});

test(
	'Magic Drop preserves the declared MIME under a renamed image and direct drops stay temporary @smoke',
	base,
	async ({ page }) => {
		await page.goto('./');
		const png = makePng(128, 42);
		await picker(page).setInputFiles(file('private-picture.pdf', png, 'application/pdf'));
		await page.getByText('More tools for these files').click();
		await button(page, 'File type inspector').click();
		await expect(page).toHaveURL(/\/tools\/file-type-inspector$/);
		const panel = page.getByRole('region', { name: 'File evidence' });
		await expect(panel).toContainText('Mismatch');
		await expect(panel.getByText('Declared MIME type').locator('..')).toContainText(
			'application/pdf'
		);
		await expect(panel.getByText('Byte evidence').locator('..')).toContainText('image/png');
		await expect(panel).toContainText(`${png.length.toLocaleString('en-US')} bytes`);
		await expect(panel).toContainText('128 × 42 px');
		await page.reload();
		await expect(panel).toBeVisible();
		await expect(panel).not.toContainText('private-picture');
		await picker(page).setInputFiles(file('actual.png', png, 'image/png'));
		await expect(panel).toContainText('No mismatch found');
		await panel.getByRole('region', { name: 'Choose another file' }).evaluate((zone) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File([new Uint8Array([0, 1, 2])], 'private-unknown.pdf'));
			zone.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
		});
		await expect(panel).toContainText('Unknown');
		await expect(panel).not.toContainText('128 × 42');
		await picker(page).setInputFiles(workbook());
		await expect(panel).toContainText('Ambiguous');
		await button(page, 'Clear').press('Enter');
		await expect(panel.locator('dd')).toHaveCount(0);
		expect(await shelfKeys(page)).toEqual([]);
	}
);

test('redacts selected text, rechecks the exported bytes and only remembers an explicit style', async ({
	page
}) => {
	await page.goto(redact);
	const input = page.getByLabel('Original text');
	await expect(input).toBeVisible();
	await page.evaluate((text) => {
		const clipboardData = new DataTransfer();
		clipboardData.items.add(new File([text], 'private-note.txt', { type: 'text/plain' }));
		document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
	}, original);
	await expect(input).toHaveValue(original);
	await button(page, 'Find suggestions').press('Enter');
	await button(page, 'Dismiss suggestion 2').click();
	await input.focus();
	await input.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(0, 4));
	await button(page, 'Mark selection').click();
	await expect(button(page, 'Remove mark 1')).toBeVisible();
	await button(page, 'Prepare redacted copy').click();
	await expect(page.getByText(/Remaining suggestions: 1/)).toBeVisible();
	const active = await activeDownloads(page);
	expect(await save(page, 'Download redacted text')).toBe(
		'[REDACTED] at [REDACTED]\nKeep beta@example.invalid'
	);
	await expect(input).toHaveValue(original);
	expect(await active()).toBe(1);
	const style = page.getByRole('combobox', { name: 'Replacement' });
	await style.selectOption('block');
	await expect(button(page, 'Download redacted text')).toHaveCount(0);
	expect(await active()).toBe(0);
	expect(await page.evaluate((k) => localStorage.getItem(k), preference)).toBeNull();
	await button(page, 'Save settings').click();
	expect(await page.evaluate((k) => localStorage.getItem(k), preference)).toBe(
		'{"marker":"block"}'
	);
	await page.reload();
	await expect(input).toHaveValue('');
	// There's nothing to replace yet.
	await expect(style).toHaveCount(0);
	await input.fill(original);
	await expect(style).toHaveValue('block');
	await button(page, 'Remove saved settings').click();
	expect(await page.evaluate((k) => localStorage.getItem(k), preference)).toBeNull();
	await button(page, 'Save settings').click();
	await page.goto('privacy');
	await button(page, 'Clear: Saved tool settings').click();
	await expect(button(page, 'Clear: Saved tool settings')).toBeDisabled();
	expect(await page.evaluate((k) => localStorage.getItem(k), preference)).toBeNull();
	await page.goto(redact);
	await expect(input).toHaveValue('');
	await input.fill(original);
	await expect(style).toHaveValue('label');
	await picker(page).setInputFiles(file('large.txt', Buffer.alloc(131_073)));
	await expect(page.getByRole('alert')).toContainText('128 KiB');
	await picker(page).setInputFiles(file('document.pdf', '%PDF-1.7', 'application/pdf'));
	await expect(page.getByRole('alert')).toContainText('plain-text');
	expect(await shelfKeys(page)).toEqual([]);
});

test('blocked preferences never prevent review or claim a successful save', async ({ page }) => {
	await page.goto(redact);
	await page.getByLabel('Original text').fill(email);
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException('Blocked', 'SecurityError');
		};
	});
	await button(page, 'Save settings').click();
	await expect(page.getByRole('alert')).toContainText('Could not save');
	await button(page, 'Find suggestions').click();
	await button(page, 'Prepare redacted copy').click();
	await expect(page.getByLabel('Exported text')).toHaveValue('[REDACTED]');
	await button(page, 'Clear').click();
	await expect(page.getByLabel('Original text')).toHaveValue('');
	await expect(button(page, 'Download redacted text')).toHaveCount(0);
});

test('removes only the selected tracking occurrence without visiting or reserialising the link', async ({
	page
}) => {
	await page.goto(clean);
	const copied = await captureClipboard(page);
	const input = page.getByLabel('Original link');
	await input.fill(url);
	await expect(page.getByLabel('Unchanged link')).toHaveValue(url);
	await page.getByRole('checkbox', { name: /utm_source=sample/ }).press('Space');
	const expected = url.replace('utm_source=sample&', '');
	await expect(page.getByLabel('Cleaned link')).toHaveValue(expected);
	await button(page, 'Copy cleaned link').click();
	expect(await copied()).toBe(expected);
	const signed = 'https://example.invalid/file?utm_source=new&X-Amz-Signature=abc';
	await input.fill(signed);
	await expect(page.getByLabel('Unchanged link')).toHaveValue(signed);
	await expect(page.getByText(/may be signed/)).toBeVisible();
	await expect(page.getByRole('checkbox')).toHaveCount(0);
	await button(page, 'Clear').click();
	await expect(input).toHaveValue('');
});

test(
	'counts workbook visibility, comments and filters without showing values or approving locked files @smoke',
	base,
	async ({ page }) => {
		await page.goto(spreadsheet);
		const panel = page.getByRole('region', { name: 'Workbook review' });
		await picker(page).setInputFiles(workbook());
		await expect(panel).toContainText('Reviewed 3 worksheets');
		await expect(panel.locator('dd')).toHaveText([
			'2 (1 very hidden)',
			'1',
			'3',
			'1 (1 with criteria)',
			'1',
			'0'
		]);
		await expect(page.locator('body')).not.toContainText('HiddenSample');
		await picker(page).setInputFiles(file('locked.xlsx', Buffer.from('d0cf11e0a1b11ae1', 'hex')));
		await expect(panel.getByRole('alert')).toContainText('Encrypted');
		await expect(panel.locator('dd')).toHaveCount(0);
		await button(page, 'Clear').click();
		await expect(panel.getByRole('alert')).toHaveCount(0);
		expect(await shelfKeys(page)).toEqual([]);
	}
);

test('limits work on low-memory devices and handles a denied workbook worker', async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'userAgent', { value: 'Android' });
		Object.defineProperty(navigator, 'deviceMemory', { value: 1 });
	});
	await page.goto(spreadsheet);
	await picker(page).setInputFiles(file('large.xlsx', Buffer.alloc(4 * 1024 * 1024 + 1)));
	await expect(page.getByRole('alert')).toContainText('4 MiB');
	await page.evaluate(() => {
		Object.defineProperty(window, 'Worker', {
			value: class {
				constructor() {
					throw new DOMException('Disabled', 'SecurityError');
				}
			}
		});
	});
	await picker(page).setInputFiles(workbook());
	await expect(page.getByRole('alert')).toContainText('couldn’t start');
});

test('masks repeated CSV values, then drops a literal dotted JSON property without flattening typed records', async ({
	page
}) => {
	await page.goto(mask);
	const csv = `\uFEFFid,email,note\r\n001,${email},"one, two"\r\n002,beta@example.invalid,"two\nrows"\r\n003,${email},नमस्ते\r\n`;
	await picker(page).setInputFiles(file('private-table.csv', csv, 'text/csv'));
	await page.getByLabel('Column 1: id').selectOption('drop');
	await page.getByLabel('Column 2: email').selectOption('replace');
	await button(page, 'Prepare masked copy').click();
	const out = await save(page, 'Download masked CSV');
	// With its quotes, as a mask can have the same digits in it.
	expect(out).not.toMatch(/example\.invalid|"00[123]"/);
	expect(out).toMatch(
		/^"email","note"\r\n"(MASK-[^"]+)","one, two"\r\n"MASK-[^"]+","two\nrows"\r\n"\1","नमस्ते"\r\n$/
	);
	await button(page, 'Clear').click();
	await page.getByLabel('Original data').fill(
		JSON.stringify([
			{ profile: { email, ok: false }, 'profile.email': 'HiddenSample', n: [13, null] },
			{ profile: { email, ok: true }, 'profile.email': 'HiddenSample', n: [-2, null] }
		])
	);
	await button(page, 'Review fields').click();
	await page.getByLabel('$[*].profile.email').selectOption('replace');
	await page.getByLabel('$[*]["profile.email"]').selectOption('drop');
	await button(page, 'Prepare masked copy').click();
	const text = await save(page, 'Download masked JSON');
	expect(text).not.toMatch(/example.invalid|HiddenSample/);
	const rows = JSON.parse(text) as { profile: { email: string } }[];
	const label = rows[0]!.profile.email;
	expect(label).toMatch(/^MASK-/);
	expect(rows).toEqual([
		{ profile: { email: label, ok: false }, n: [13, null] },
		{ profile: { email: label, ok: true }, n: [-2, null] }
	]);
	await page.getByLabel('Original data').fill('[{"bad":');
	await expect(button(page, 'Download masked JSON')).toHaveCount(0);
	await button(page, 'Review fields').click();
	await expect(page.getByRole('alert')).toContainText('JSON syntax');
	expect(await shelfKeys(page)).toEqual([]);
});

test('verifies a folder under a different root, detects same-size edits, missing and extra files', async ({
	page
}, info) => {
	const folder = async (root: string, edited: boolean) => {
		const path = info.outputPath(root);
		await mkdir(join(path, 'A'), { recursive: true });
		await mkdir(join(path, 'B'));
		await writeFile(join(path, 'A/test.txt'), 'one');
		await writeFile(join(path, 'B/test.txt'), edited ? 'ten' : 'two');
		await writeFile(join(path, 'empty'), '');
		await writeFile(join(path, edited ? 'new.txt' : 'old.txt'), 'other');
		return path;
	};
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto(backup);
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	const choose = page.locator('input[webkitdirectory]');
	await choose.setInputFiles(await folder('set', false));
	await button(page, 'Create manifest').click();
	const manifest = await save(page, 'Download manifest');
	const expected = (path: string, data: string) => ({
		path,
		bytes: data.length,
		sha256: createHash('sha256').update(data).digest('hex')
	});
	expect(JSON.parse(manifest)).toEqual({
		version: 1,
		algorithm: 'SHA-256',
		files: [
			expected('A/test.txt', 'one'),
			expected('B/test.txt', 'two'),
			expected('empty', ''),
			expected('old.txt', 'other')
		]
	});
	await page.getByLabel('Operation').selectOption('verify');
	await expect(button(page, 'Verify files')).toBeDisabled();
	await page
		.locator('input[accept*=".json"]')
		.setInputFiles(file('trusted.json', manifest, 'application/json'));
	await button(page, 'Verify files').click();
	await expect(page.getByText('All selected files match the manifest')).toBeVisible();
	await choose.setInputFiles(await folder('recheck', true));
	await expect(page.getByText('All selected files match the manifest')).toHaveCount(0);
	await button(page, 'Verify files').click();
	const list = page.getByRole('list', { name: 'File results' });
	await expect(list.locator('li')).toHaveText([
		/A\/test\.txt\s*Unchanged/,
		/B\/test\.txt\s*Changed/,
		/empty\s*Unchanged/,
		/new\.txt\s*Extra/,
		/old\.txt\s*Missing/
	]);
	await expect(page.getByText('Differences found')).toBeVisible();
	const contrast = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
	expect(contrast.violations.flatMap((v) => v.nodes.map((n) => n.failureSummary))).toEqual([]);
	await button(page, 'Clear').click();
	await expect(list).toHaveCount(0);
	await expect(button(page, 'Verify files')).toBeDisabled();
	expect(await shelfKeys(page)).toEqual([]);
});

test('takes a dropped folder with its subfolders, or refuses all of it when an entry is unreadable', async ({
	page
}) => {
	await page.goto(backup);
	const drop = (unreadable = false) =>
		page.getByRole('region', { name: 'Add files or a folder' }).evaluate((zone, unreadable) => {
			const file = (name: string, broken = false) => ({
				name,
				isFile: true,
				file: (done: (f: File) => void, fail: () => void) =>
					broken ? fail() : done(new File([name], name))
			});
			const folder = (name: string, entries: object[]) => ({
				name,
				isFile: false,
				isDirectory: true,
				createReader: () => ({
					readEntries: (done: (batch: object[]) => void) => done(entries.splice(0))
				})
			});
			const root = folder('private-photos', [
				file('a.txt'),
				folder('trip', [file('b.txt', unreadable)])
			]);
			const event = new Event('drop', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'dataTransfer', {
				value: { items: [{ kind: 'file', webkitGetAsEntry: () => root }] }
			});
			zone.dispatchEvent(event);
		}, unreadable);
	await drop();
	await page.getByText('2 files selected').click();
	await expect(page.locator('details[open] li')).toHaveText(['a.txt', 'trip/b.txt']);
	await expect(button(page, 'Create manifest')).toBeEnabled();
	await drop(true);
	await expect(page.getByRole('alert')).toContainText('b.txt: file could not be read');
	await expect(button(page, 'Create manifest')).toBeDisabled();
});

test('blocks ambiguous and unreadable sets, cancels a pending stream and never opens manifest URLs', async ({
	page
}) => {
	await page.goto(backup);
	await picker(page).setInputFiles([file('same', 'a'), file('same', 'b')]);
	await expect(page.getByRole('alert')).toContainText('Duplicate');
	await page.evaluate(() => {
		Object.defineProperty(File.prototype, 'stream', {
			value(this: File) {
				return this.name === 'hold'
					? new ReadableStream()
					: new ReadableStream({
							start(controller) {
								controller.error(new Error('unreadable'));
							}
						});
			}
		});
	});
	await picker(page).setInputFiles(file('hold', 'pending'));
	await button(page, 'Create manifest').click();
	await button(page, 'Cancel').press('Enter');
	await expect(page.getByRole('alert')).toContainText('Cancelled');
	await picker(page).setInputFiles(file('bad', 'incomplete'));
	await button(page, 'Create manifest').click();
	await expect(page.getByRole('alert')).toContainText('Incomplete check');
	await expect(page.getByRole('list', { name: 'File results' })).toContainText('Unreadable');
	await expect(button(page, 'Download manifest')).toHaveCount(0);
	await page.getByLabel('Operation').selectOption('verify');
	const invalid = JSON.stringify({
		version: 1,
		algorithm: 'SHA-256',
		files: [{ path: 'https://example.invalid/HiddenSample', bytes: 0, sha256: '0'.repeat(64) }]
	});
	await page
		.locator('input[accept*=".json"]')
		.setInputFiles(file('bad.json', invalid, 'application/json'));
	await button(page, 'Verify files').click();
	await expect(page.getByRole('alert')).toContainText('without URLs');
	await expect(page.getByText('All selected files match the manifest')).toHaveCount(0);
});

test(
	'an existing transform hands off its result without duplicating or deleting shelf entries',
	base,
	async ({ page, browserName }) => {
		await page.goto('tools/format-json');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(file('example.json', '{"key":1}', 'application/json'));
		await button(page, 'Format JSON').click();
		const results = page.getByRole('region', { name: 'Results' });
		await openMore(results);
		// The file in use is on the shelf too, but isn't offered again.
		await expect(page.getByText('Use files from your shelf (1)')).toBeVisible();
		const before = await shelfKeys(page);
		// WebKit's ephemeral contexts can reject all Blob writes. Check the live shelf too.
		if (browserName === 'chromium') expect(before).toHaveLength(2);
		await results.getByRole('button', { name: 'Structured data masker' }).click();
		await expect(page.getByLabel('$.key')).toBeVisible();
		await button(page, 'Clear').click();
		await page.getByRole('link', { name: 'Privacy center', exact: true }).click();
		await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(2,');
		await page.goto(mask);
		await expect(page.getByLabel('Original data')).toHaveValue('');
		expect(await shelfKeys(page)).toEqual(before);
	}
);

test(
	'XLSX results open a private workbook review, not delimited-text studios',
	base,
	async ({ page }) => {
		await page.goto('tools/remove-hidden-metadata');
		await page.locator('main input[type=file]').first().setInputFiles(workbook());
		// On phones this is above the button, which moves if there is something to show.
		const report = page.getByRole('region', { name: 'Hidden metadata found' });
		await expect(report).toContainText('Stays in the file');
		await expect(report).toContainText('HiddenSample, Other');
		await expect(report).not.toContainText('Nothing hidden found');
		await button(page, 'Remove hidden metadata').click();
		const results = page.getByRole('region', { name: 'Results' });
		await expect(results).toContainText(/still contains .*Hidden sheets/);
		await openMore(results);
		await expect(
			results.getByRole('button', {
				name: /CSV validator|Table chart maker|Statistics calculator|Structured data masker/
			})
		).toHaveCount(0);
		const before = await shelfKeys(page);
		await results.getByRole('button', { name: 'Spreadsheet privacy review' }).click();
		await expect(page.getByText('2 (1 very hidden)')).toBeVisible();
		await expect(page.getByRole('region', { name: 'Workbook review' })).not.toContainText(
			'HiddenSample'
		);
		await button(page, 'Clear').click();
		await page.getByRole('link', { name: 'Privacy center', exact: true }).click();
		await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(2,');
		expect(await shelfKeys(page)).toEqual(before);
	}
);

test('finds the link cleaner in both search surfaces', async ({ page }) => {
	await page.goto('tools');
	await page.getByRole('searchbox').fill('clean link');
	await expect(
		page.getByRole('region', { name: 'Search results' }).getByRole('link').first()
	).toContainText('Tracking link cleaner');
	await page.keyboard.press('ControlOrMeta+k');
	await page.getByRole('combobox').fill('clean link');
	await expect(page.getByRole('option').first()).toContainText('Tracking link cleaner');
	await page.getByRole('combobox').press('Enter');
	await expect(page.getByLabel('Original link')).toBeVisible();
});

async function exercise(page: Page, path: string) {
	await page.goto(path);
	switch (path) {
		case inspect:
			await picker(page).setInputFiles(file('private.pdf', makePng(37, 31), 'application/pdf'));
			await expect(page.getByText('Mismatch', { exact: true })).toBeVisible();
			break;
		case redact:
			await page.getByLabel('Original text').fill(email);
			await button(page, 'Find suggestions').click();
			await button(page, 'Prepare redacted copy').click();
			await expect(page.getByLabel('Exported text')).toHaveValue('[REDACTED]');
			break;
		case clean:
			await page.getByLabel('Original link').fill(url);
			await page.getByRole('checkbox').first().check();
			await expect(page.getByLabel('Cleaned link')).toHaveValue(
				url.replace('utm_source=sample&', '')
			);
			break;
		case spreadsheet:
			await picker(page).setInputFiles(workbook());
			await expect(page.getByText('2 (1 very hidden)')).toBeVisible();
			break;
		case mask:
			await picker(page).setInputFiles(file('private.csv', `id,email\n1,${email}`, 'text/csv'));
			await page.getByLabel('Column 2: email').selectOption('drop');
			await button(page, 'Prepare masked copy').click();
			await expect(page.getByLabel('Masked data')).toHaveValue('"id"\n"1"\n');
			break;
		case backup:
			await picker(page).setInputFiles(file('private-example.txt', 'HiddenSample'));
			await button(page, 'Create manifest').click();
			await expect(button(page, 'Download manifest')).toBeVisible();
	}
}

const pages = [inspect, redact, clean, spreadsheet, mask, backup];
test(
	'all privacy studios repeat offline after clearing HTTP cache without writing private data',
	base,
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		const requests: string[] = [];
		const privateData = /private-|HiddenSample|example\.invalid|utm_source|MASK-/i;
		context.on('request', (r) => {
			if (r.method() !== 'GET' || privateData.test(r.url())) requests.push(r.url());
		});
		await page.goto('./');
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		for (const path of pages) await exercise(page, path);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await context.setOffline(true);
		for (const path of pages) {
			await exercise(page, path);
			expect(page.url()).not.toMatch(/[?#]/);
			expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
				privateData
			);
		}
		await context.setOffline(false);
		expect(await shelfKeys(page)).toEqual([]);
		expect(requests).toEqual([]);
	}
);

test('every populated privacy studio fits 320 px and has no detectable accessibility violations', async ({
	page
}) => {
	await page.setViewportSize({ width: 320, height: 760 });
	// With reduced motion, a button that has just become usable has its own colours at once, not something in between.
	await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
	for (const path of pages) {
		await exercise(page, path);
		// Measure from the start of the studio, not halfway under the sticky navigation.
		await button(page, 'Clear').evaluate((el) =>
			el.scrollIntoView({ block: 'start', behavior: 'instant' })
		);
		await expect(button(page, 'Clear')).toBeInViewport({ ratio: 1 });
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
			path
		).toBeLessThanOrEqual(320);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(
			results.violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target.join(' ')}`),
			path
		).toEqual([]);
	}
});
