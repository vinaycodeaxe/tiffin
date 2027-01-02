import { inflateRawSync } from 'node:zlib';
import { degrees, PDFDocument, PDFName, PDFString, rgb } from '@cantoo/pdf-lib';
import type { Page } from '@playwright/test';
import {
	activeDownloads,
	downloaded,
	expect,
	inReach,
	makePdf,
	makePng,
	makeZip,
	openMore,
	overflow,
	pdfFile,
	showToolShortcuts,
	test
} from './fixtures';
import { expectAccessible, imagePixels, pdfjsText, pixelPng, readZip } from './formats';
import { choose, keepShelf, narrow } from './publishing';

const layout = 'tools/pdf-page-layout';
const images = 'tools/embedded-pdf-image-export';
const reader = 'tools/pdf-reader-and-presenter';
const sql = 'tools/table-to-sql-export';
const csv = {
	name: 'private-rows.csv',
	mimeType: 'text/csv',
	buffer: Buffer.from(
		'\uFEFFcode,"Last, first",notes,qty,flag\r\n000012,"A, B","O\'Brien\nकमल",0,NULL\r\n9007199254740993,"C, D","say ""hi""",,true\r\n3,West,,2,false\r\n4,West,,2,true\r\n5,East,,2,true\r\n6,East,,2,true\r\n7,South,,89,false'
	)
};
const input = (page: Page) => page.locator('main input[type=file]').first();
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const results = (page: Page) => page.getByRole('region', { name: 'Results', exact: true });
const alert = (page: Page) => page.locator('main [role=alert]').first();
const traffic = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page, isMobile }) => {
	await narrow({ page, isMobile });
	await keepShelf(page);
	const leaks: string[] = [];
	traffic.set(page, leaks);
	page.on('request', (request) => {
		if (
			request.method() !== 'GET' ||
			/private-|LocalOnly|9007199254740993|\/models\//i.test(request.url())
		)
			leaks.push(request.url());
	});
});

async function fits(page: Page) {
	await page.evaluate(() => document.fonts.ready);
	expect(await overflow(page)).toBe(0);
}

test.afterEach(async ({ page }, info) => {
	if (info.status === 'skipped') return;
	expect(traffic.get(page)).toEqual([]);
	const saved = await page.evaluate(() =>
		JSON.stringify([localStorage, sessionStorage, location.href])
	);
	expect(saved).not.toMatch(/private-|LocalOnly|9007199254740993|test:shelf-write/);
	await fits(page);
});

async function save(page: Page, label: string | RegExp) {
	const [download] = await Promise.all([
		page.waitForEvent('download', { timeout: 20_000 }),
		button(page, label).click()
	]);
	return downloaded(download);
}

function picturePixel(x: number, y: number): [number, number, number, number] {
	const v = Math.imul(101 * y + x, 0x9e3779b1);
	return [x * 2, y * 3, Math.imul(v ^ (v >>> 16), 0x45d9f3b) >>> 24, 255];
}

async function sheets(unsupported = false) {
	const doc = await PDFDocument.create();
	// Noise in one channel keeps the PNG larger than the 1 KiB test limit across engines.
	const picture = await doc.embedPng(pixelPng(101, 67, picturePixel));
	for (const i of [1, 2]) {
		const p = doc.addPage([490, 624]);
		if (i === 2) {
			p.setCropBox(20, 32, 400, 530);
			p.setRotation(degrees(90));
		}
		p.drawRectangle({ x: 20, y: 32, width: 200, height: 265, color: rgb(0.75, 0.25, 0.25) });
		p.drawText(`LocalOnly ${i} <b>`, { x: 70, y: 430, size: 18 });
		p.drawImage(picture, { x: 245, y: 320, width: 40, height: 20 });
		if (i === 2 && unsupported) {
			p.node.setXObject(
				PDFName.of('Unsupported'),
				doc.context.register(
					doc.context.stream('test', {
						Type: 'XObject',
						Subtype: 'Image',
						ColorSpace: 'DeviceCMYK',
						BitsPerComponent: 8,
						Width: 1,
						Height: 1
					})
				)
			);
		}
		const link = doc.context.obj({
			Type: 'Annot',
			Subtype: 'Link',
			Rect: [25, 30, 225, 100],
			A: { S: 'URI', URI: PDFString.of('https://example.invalid/LocalOnly') }
		});
		p.node.addAnnot(doc.context.register(link));
	}
	return pdfFile('private-pages.pdf', Buffer.from(await doc.save()));
}

async function fitPages(page: Page, pdf: Awaited<ReturnType<typeof sheets>>) {
	await page.goto(layout);
	await input(page).setInputFiles(pdf);
	await page.getByLabel('Paper size').selectOption('Letter');
	await page.getByLabel('Extra binding').fill('15');
	await page.getByLabel('Binding edge').selectOption('mirror');
	await button(page, 'Preview all pages').click();
	const previews = page.getByRole('group', { name: 'Reopened pages' });
	await expect(previews.getByRole('img')).toHaveCount(2);
	await expect(previews).toContainText('530 × 400 → 792 × 612');
	await expect(previews).toContainText('binding right');
	const output = await save(page, 'Download PDF');
	const doc = await PDFDocument.load(output);
	expect(doc.getPages().map((p) => p.getSize())).toEqual([
		{ width: 612, height: 792 },
		{ width: 792, height: 612 }
	]);
	expect(doc.getPages().every((p) => !p.node.Annots()?.size())).toBe(true);
	expect(await pdfjsText(output)).toMatch(/LocalOnly 1 <b>\s+LocalOnly 2 <b>/);
}

test(
	'paper fit previews the reopened pages, invalidates a changed copy and takes signed files @smoke',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto(layout);
		await input(page).setInputFiles(pdfFile('private-wrong.pdf', Buffer.from('not a document')));
		await expect(alert(page)).toContainText('not PDF');
		const doc = await PDFDocument.create();
		doc.addPage();
		doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: { Type: 'Sig' } }));
		await input(page).setInputFiles(pdfFile('private-signed.pdf', Buffer.from(await doc.save())));
		await expect(page.getByText(/In the copy you save, the signature can’t be/)).toBeVisible();
		await button(page, 'Preview all pages').click();
		await expect(page.getByRole('group', { name: 'Reopened pages' }).getByRole('img')).toHaveCount(
			1
		);
		await fitPages(page, await sheets());
		await fits(page);
		await expectAccessible(page);
		await page.getByLabel('Margin (mm)').fill('75');
		await expect(button(page, 'Download PDF')).toHaveCount(0);
		await button(page, 'Preview all pages').click();
		await expect(alert(page)).toContainText(/margin/);
		await button(page, 'Clear').click();
		await expect(page.locator('main')).not.toContainText('private-pages');
		await input(page).setInputFiles(
			pdfFile('private-more.pdf', await makePdf(['A', 'B', 'C', 'D', 'E', 'F']))
		);
		await button(page, 'Preview all pages').click();
		await expect(page.getByRole('group', { name: 'Reopened pages' }).getByRole('img')).toHaveCount(
			6
		);
	}
);

async function pictures(page: Page, pdf: Awaited<ReturnType<typeof sheets>>) {
	await page.goto(images);
	await input(page).setInputFiles(pdf);
	await button(page, 'Extract images').click();
	await expect(page.getByText(/1 of 2 image objects ready/)).toBeVisible();
	await expect(page.getByRole('region', { name: 'Skipped objects' })).toContainText('DeviceRGB');
	await expect(page.locator('figcaption')).toContainText('Pages 1, 2');
	const png = await save(page, /^Download image-\d+\.png/);
	expect(png.length).toBeGreaterThan(1024);
	const decoded = await imagePixels(page, png, [
		[0, 0],
		[50, 33],
		[100, 66]
	]);
	expect(decoded).toEqual({
		width: 101,
		height: 67,
		pixels: [picturePixel(0, 0), picturePixel(50, 33), picturePixel(100, 66)]
	});
}

test('embedded pictures are not page crops; shared objects, partial support and byte limits are explicit', async ({
	page
}) => {
	await pictures(page, await sheets(true));
	await fits(page);
	await expectAccessible(page);
	const active = await activeDownloads(page);
	await save(page, /^Download image-\d+\.png/);
	expect(await active()).toBe(1);
	await page.getByLabel('Total output limit').fill('1');
	expect(await active()).toBe(0);
	await button(page, 'Extract images').click();
	await expect(page.getByText(/0 of 2 image objects ready/)).toBeVisible();
	await expect(page.getByText(/bytes would exceed/)).toBeVisible();
	await expect(button(page, /^Download image-/)).toHaveCount(0);
	await input(page).setInputFiles(pdfFile('private-text.pdf', await makePdf(['A'])));
	await expect(page.getByText(/private-text\.pdf/)).toBeVisible();
	await button(page, 'Extract images').click();
	await expect(page.getByText(/0 of 0 image objects ready/)).toBeVisible();
	const jpeg = Buffer.from(
		await page.evaluate(() => {
			const c = document.createElement('canvas');
			c.width = 41;
			c.height = 23;
			return c.toDataURL('image/jpeg').split(',')[1]!;
		}),
		'base64'
	);
	const doc = await PDFDocument.create();
	doc.addPage().drawImage(await doc.embedJpg(jpeg), { width: 250, height: 150 });
	await input(page).setInputFiles(pdfFile('private-photo.pdf', Buffer.from(await doc.save())));
	await expect(page.getByText(/private-photo\.pdf/)).toBeVisible();
	await button(page, 'Extract images').click();
	expect(await save(page, /^Download image-\d+\.jpg/)).toEqual(jpeg);
});

async function read(page: Page, pdf: Awaited<ReturnType<typeof sheets>>) {
	await page.goto(reader);
	await input(page).setInputFiles(pdf);
	await page.getByLabel('Find in text').fill('localonly');
	await expect(page.getByText(/Match 1 of 2/)).toBeVisible();
	await button(page, 'Next match').click();
	await expect(page.getByRole('img', { name: 'PDF page 2' })).toBeVisible();
	await expect(page.locator('mark')).toHaveText('LocalOnly');
}

test(
	'reader searches a real text layer and presents with native and fallback navigation, without active links',
	{ tag: '@base' },
	async ({ page, isMobile }) => {
		await read(page, await sheets());
		await expect(page.getByRole('link', { name: /LocalOnly/ })).toHaveCount(0);
		await page.getByText('Page 2 text', { exact: true }).click();
		await expect(page.locator('main pre')).toContainText('LocalOnly 2 <b>');
		await page.getByLabel('Find in text').fill('.*');
		await expect(page.getByText('No matches')).toBeVisible();
		await fits(page);
		// Centering Present on desktop can leave the shortcuts half behind the sticky header.
		if (isMobile) {
			await button(page, 'Present').evaluate((el) =>
				el.scrollIntoView({ block: 'center', behavior: 'instant' })
			);
		} else await showToolShortcuts(page);
		await expect(button(page, 'Present')).toBeInViewport({ ratio: 1 });
		await inReach(button(page, 'Present'));
		await expectAccessible(page);
		await button(page, 'Present').click();
		const stage = page.getByRole('dialog', { name: 'PDF presentation' });
		await expect(stage.getByRole('img')).toBeVisible();
		await stage.getByRole('button', { name: 'Previous' }).click();
		await expect(stage.getByRole('img', { name: 'PDF page 1' })).toBeVisible();
		await stage.getByRole('button', { name: 'Exit presentation' }).click();
		await expect(stage).toBeHidden();
		await page.waitForFunction(() => !document.fullscreenElement);
		await page.evaluate(() =>
			Object.defineProperty(document, 'fullscreenEnabled', { value: false })
		);
		await button(page, 'Present').click();
		await expect(stage).toContainText('In-window view');
		await page.keyboard.press('Home');
		await expect(stage.getByRole('img', { name: 'PDF page 1' })).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(stage.getByRole('img', { name: 'PDF page 2' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(stage).toBeHidden();
		await button(page, 'Clear').click();
		await expect(page.locator('main img[src^="blob:"]')).toHaveCount(0);
		const blank = await PDFDocument.create();
		blank.addPage();
		await input(page).setInputFiles(pdfFile('private-scan.pdf', Buffer.from(await blank.save())));
		await expect(page.getByText(/No text layer found/)).toBeVisible();
		await expect(button(page, 'Present')).toBeEnabled();
	}
);

async function exportSql(page: Page) {
	await page.goto(sql);
	await input(page).setInputFiles(csv);
	await expect(page.getByLabel('SQL preview')).toHaveValue(/'000012'.*'A, B'/);
	await page.getByLabel('Dialect').selectOption('postgres');
	await page.getByRole('combobox', { name: 'Values' }).selectOption('typed');
	await page.getByLabel('Table name').fill('LocalOnly"data');
	await page.getByLabel('Empty CSV fields').selectOption({ label: 'SQL NULL' });
	const statement = (await save(page, 'Download SQL')).toString();
	expect(statement).toContain(
		'INSERT INTO "LocalOnly""data" ("code", "Last, first", "notes", "qty", "flag") VALUES'
	);
	expect(statement).toContain("'000012', 'A, B', 'O''Brien\nकमल', 0, 'NULL'");
	expect(statement).toContain(`'9007199254740993', 'C, D', 'say "hi"', NULL, TRUE`);
}

test(
	'SQL is only text: typed CSV, JSON, raw IN list and invalid tables, without a database @smoke',
	{ tag: '@base' },
	async ({ page }) => {
		const requests: string[] = [];
		page.on('request', (r) => {
			if (/sqlite.*\.wasm/.test(r.url())) requests.push(r.url());
		});
		await exportSql(page);
		await fits(page);
		await expectAccessible(page);
		await page.getByLabel('Identifier quoting').selectOption('bare');
		await expect(alert(page)).toContainText('simple lowercase');
		await page.getByLabel('SQL output').selectOption('in');
		await page.getByRole('combobox', { name: 'Values' }).selectOption('raw');
		expect((await save(page, 'Download SQL')).toString()).toBe(
			"IN ('000012', '9007199254740993', '3', '4', '5', '6', '7')\n"
		);
		await page.getByLabel('Input format').selectOption('json');
		const json = page.getByLabel('JSON table');
		await json.fill('[{"a":"001","b":null,"c":false,"n":9007199254740993}]');
		await button(page, 'Review table').click();
		await expect(page.getByLabel('SQL preview')).toHaveValue(
			/'001', NULL, FALSE, 9007199254740993/
		);
		await json.fill('[{"a":1},{"b":2}]');
		await button(page, 'Review table').click();
		await expect(alert(page)).toContainText('same fields');
		await expect(button(page, 'Download SQL')).toHaveCount(0);
		await button(page, 'Reset').click();
		await expect(page.getByLabel('Table with headings')).toHaveValue('');
		expect(requests).toEqual([]);
	}
);

test('CSV Studio retains original fields through split, join and export and reports missing values and outliers', async ({
	page
}) => {
	await page.goto('tools/csv-studio');
	await input(page).setInputFiles(csv);
	await button(page, 'Profile').click();
	await page.getByLabel('Show possible outliers').check();
	const qty = page.getByRole('listitem').filter({ hasText: 'qty' });
	await expect(qty).toContainText(/Missing\s*1/);
	await expect(qty).toContainText(/Outliers\s*2/);
	await expect(qty).toContainText('1 below 2 · 1 above 2');
	await expect(qty).toContainText('Distribution');
	await button(page, 'Edit columns').click();
	const editor = page.getByRole('region', { name: 'Column editor' });
	await editor.getByLabel('Source column').selectOption({ label: 'Last, first' });
	await editor.getByLabel('Operation').selectOption('split');
	await editor.getByLabel('Literal separator').fill(', ');
	await editor.getByLabel('New heading').fill('LocalOnly');
	await editor.getByLabel('Export delimiter').selectOption(';');
	await editor.getByLabel('Quoting').selectOption({ label: 'Every field' });
	const split = (await save(page, 'Download edited CSV')).toString();
	expect(split).toContain('"code";"LocalOnly_1";"LocalOnly_2"');
	expect(split).toContain(`"000012";"A";"B";"O'Brien\nकमल"`);
	await expect(editor.getByRole('region', { name: 'Original fields' })).toContainText('A, B');
	await editor.getByLabel('Operation').selectOption('join');
	await expect(alert(page)).toContainText('different columns');
	await editor.getByLabel('Join with').selectOption({ label: 'code' });
	await editor.getByLabel('Literal separator').fill(':');
	expect((await save(page, 'Download edited CSV')).toString()).toContain('"C, D:9007199254740993"');
	await fits(page);
	await expectAccessible(page);
	await button(page, 'Close file').click();
	await expect(editor).toHaveCount(0);
});

test('JSON paths round-trip dotted, bracketed and empty keys; queries are bounded and literal', async ({
	page
}) => {
	await page.goto('tools/json-studio');
	const source =
		'{"a.b":[false,null,{},[],{"0":"LocalOnly"}],"a":{"b":[0,1]},"":true,"x[1]":9007199254740993}';
	const editor = page.locator('#json-in');
	await editor.fill(source);
	await page.getByRole('radio', { name: 'Transform' }).click();
	const action = page.getByLabel('JSON action');
	await expect(page.locator('pre.out')).toContainText('$[\\"a.b\\"][4][\\"0\\"]');
	await button(page, 'Use as input').click();
	await expect(action).toHaveValue('expand');
	expect((await save(page, 'Download .json')).toString()).toBe(source);
	await editor.fill('{"$.a":0,"$.a.b":1}');
	await expect(alert(page)).toContainText('Conflicting');
	await expect(button(page, 'Download .json')).toHaveCount(0);
	await editor.fill(source);
	await action.selectOption('query');
	await page.getByLabel('Query path').fill('$.a.b[*]');
	await expect(page.locator('pre.out')).toHaveText('[0,1]');
	await page.getByLabel('Query path').fill('$.a.b.map()');
	await expect(alert(page)).toContainText('No expressions');
	await action.selectOption('escape');
	await button(page, 'Use as input').click();
	expect((await save(page, 'Download .txt')).toString()).toBe(source);
	await fits(page);
	await expectAccessible(page);
	await button(page, 'Clear').click();
	await expect(editor).toHaveValue('');
});

test(
	'ZIP selection retains same-leaf paths and an empty file without persisting names',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('tools/extract-zip');
		const file = {
			name: 'private-files.zip',
			mimeType: 'application/zip',
			buffer: makeZip({
				'east/notes.txt': 'east',
				'west/notes.txt': 'LocalOnly',
				blank: '',
				'art.png': makePng(3, 4),
				'__MACOSX/hide': 'system'
			})
		};
		await input(page).setInputFiles(file);
		const panel = page.getByRole('region', { name: 'ZIP contents' });
		await expect(panel).toContainText('4 of 4 files selected');
		await button(page, 'Select none').click();
		await button(page, 'Extract ZIP').click();
		await expect(alert(page)).toContainText('No files are selected');
		await panel.getByLabel('west/notes.txt').check();
		await panel.getByLabel('blank').check();
		await expect(panel).toContainText('2 of 4 files selected');
		await expect(page.getByRole('region', { name: 'Add more' })).toHaveCount(0);
		await button(page, 'Extract ZIP').click();
		const active = await activeDownloads(page);
		const zip = readZip(await save(page, 'Download all (.zip)'));
		expect(zip.map((f) => [f.name, f.data.toString()])).toEqual([
			['west/notes.txt', 'LocalOnly'],
			['blank', '']
		]);
		await expect(results(page).getByText('Save as recipe')).toHaveCount(0);
		await fits(page);
		await expectAccessible(page);
		await button(page, 'Select all').click();
		await expect(results(page)).toHaveCount(0);
		await expect(page.getByRole('region', { name: 'Add more' })).toBeVisible();
		expect(await active()).toBe(0);
		await button(page, 'Clear').click();
		expect(await active()).toBe(0);
		await input(page).setInputFiles({ ...file, buffer: makeZip({ '../bad': 'no' }) });
		await expect(alert(page)).toContainText(/unsafe/);
		await expect(results(page)).toHaveCount(0);
	}
);

test('page duplication, sequence fields and dated headers reopen with rotated pages intact', async ({
	page
}) => {
	await page.goto('tools/organize-pages');
	await input(page).setInputFiles(await sheets());
	await page.getByLabel('Action', { exact: true }).selectOption('duplicate');
	await page.getByRole('textbox', { name: 'Pages', exact: true }).fill('2,2');
	await expect(page.getByText(/1 selected · 3 pages/)).toBeVisible();
	await button(page, 'Organize pages').click();
	const duplicate = await save(page, 'Download');
	expect((await pdfjsText(duplicate)).match(/LocalOnly 2/g)).toHaveLength(2);
	await page.waitForLoadState('networkidle');
	await page.goto('tools/watermark-page-numbers');
	await input(page).setInputFiles(pdfFile('private-copy.pdf', duplicate));
	await page.getByLabel('Page header', { exact: true }).fill('LocalOnly {date}');
	await page.getByRole('textbox', { name: 'Page footer', exact: true }).fill('FILE-{bates}');
	await button(page, /^More options/).click();
	await page.getByLabel('Start at').fill('99');
	await page.getByLabel('Date for').fill('2024-02-29');
	await button(page, 'Watermark & page numbers').click();
	const stamped = await save(page, 'Download');
	const text = await pdfjsText(stamped);
	expect(text).toContain('LocalOnly 2024-02-29');
	expect(text).toContain('FILE-000101');
	expect((await PDFDocument.load(stamped)).getPage(2).getRotation().angle).toBe(90);
	await expect(results(page).getByText('Save as recipe')).toHaveCount(0);
	await button(page, 'Clear').click();
	await expect(page.getByLabel('Page header', { exact: true })).toHaveValue('');
});

test('PDF workflows export a displayed region and inert text-layer HTML and counts', async ({
	page
}) => {
	await page.goto('tools/pdf-to-images');
	const pdf = await sheets();
	await input(page).setInputFiles(pdf);
	await page.getByRole('radio', { name: 'PNG' }).click();
	await page.getByRole('radio', { name: 'Screen (72 dpi)' }).click();
	await page.getByRole('textbox', { name: 'Pages' }).fill('2');
	await page.getByRole('radio', { name: 'Selected region' }).click();
	await expect(page.getByRole('region', { name: 'Region preview' })).toContainText('Page 2');
	await page.getByLabel(/^Left/).fill('60');
	await button(page, 'PDF to images').click();
	await expect(alert(page)).toContainText(/inside the page/);
	await page.getByLabel(/^Left/).fill('0');
	await button(page, 'PDF to images').click();
	const png = await save(page, 'Download');
	const snapshot = await imagePixels(page, png, [[100, 100]]);
	expect(snapshot).toMatchObject({ width: 265, height: 200 });
	expect(snapshot.pixels[0]![0]).toBeGreaterThan(170);
	expect(snapshot.pixels[0]![1]).toBeLessThan(90);
	await expect(results(page).getByText('Save as recipe')).toHaveCount(0);
	await fits(page);
	await page.waitForLoadState('networkidle');
	await page.goto('tools/pdf-to-text');
	await input(page).setInputFiles(pdf);
	await page.getByRole('radio', { name: 'Static HTML' }).click();
	await button(page, 'PDF to text').click();
	const html = (await save(page, 'Download')).toString();
	expect(html).toContain('LocalOnly 2 &lt;b&gt;');
	expect(html).not.toMatch(/<(script|a |img|b>)|example\.invalid/);
	await page.getByRole('radio', { name: 'Word counts' }).click();
	await expect(results(page)).toHaveCount(0);
	await button(page, 'PDF to text').click();
	expect((await save(page, 'Download')).toString()).toContain('2 pages, 6 words');
});

test('switching back to whole pages leaves the previous private region out of the recipe', async ({
	page
}) => {
	await page.goto('tools/pdf-to-images');
	await input(page).setInputFiles(await sheets());
	await page.getByRole('radio', { name: 'Selected region' }).click();
	await page.getByLabel(/^Left/).fill('12.34');
	await page.getByRole('radio', { name: 'Whole page' }).click();
	await page.getByRole('radio', { name: 'Screen (72 dpi)' }).click();
	await button(page, 'PDF to images').click();
	await openMore(results(page));
	await button(page, 'Save as recipe').click();
	await expect(page).toHaveURL(/\/recipes\/new#r1\./);
	const wire = inflateRawSync(
		Buffer.from(new URL(page.url()).hash.slice(4), 'base64url')
	).toString();
	expect(wire).not.toMatch(/left|top|width|height|12\.34|private-pages|password/i);
	expect(JSON.parse(wire)).toMatchObject({
		s: [['pdf.to-images', 2, { mode: 'full', dpi: '72' }]]
	});
});

test(
	'a private PDF result passes once to screenshot review and never touches the shelf',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('tools/pdf-to-images');
		await input(page).setInputFiles(await sheets());
		await page.getByRole('radio', { name: 'PNG' }).click();
		await page.getByRole('radio', { name: 'Screen (72 dpi)' }).click();
		await page.getByRole('textbox', { name: 'Pages' }).fill('1');
		await button(page, 'PDF to images').click();
		await choose(results(page), 'Screenshot beautifier');
		await expect(button(page, 'Download PNG')).toBeEnabled();
		await button(page, 'Private review & markup').click();
		await expect(page.getByRole('status').filter({ hasText: '490 × 624 px' })).toBeVisible();
		await button(page, 'Add cover').click();
		await button(page, 'Review PNG').click();
		await page.getByLabel('I checked the reopened PNG').check();
		const output = await save(page, 'Download reviewed PNG');
		const copy = await imagePixels(page, output, [
			[10, 10],
			[100, 450]
		]);
		expect(copy).toMatchObject({ width: 490, height: 624 });
		expect(copy.pixels[0]).toEqual([0, 0, 0, 255]);
		expect(copy.pixels[1]![0]).toBeGreaterThan(170);
		expect(copy.pixels[1]![1]).toBeLessThan(90);
		await button(page, 'Clear screenshot').click();
		await page.reload();
		await expect(button(page, 'Choose screenshot')).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
	}
);

test(
	'Home hands off once, direct cards start fresh, and navigation releases downloads',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('./');
		await input(page).setInputFiles(csv);
		await expect(page.getByRole('heading', { name: /private-rows/ })).toBeVisible();
		await choose(page.getByRole('main'), 'Table to SQL export');
		const active = await activeDownloads(page);
		await save(page, 'Download SQL');
		expect(await active()).toBe(1);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /CSV Studio/ })
			.click();
		await expect(button(page, 'Try with sample data')).toBeVisible();
		expect(await active()).toBe(0);
		await page.goBack();
		await expect(page.getByLabel('Table with headings')).toHaveValue('');
	}
);

test(
	'the four new studios repeat from service-worker cache without the browser HTTP cache',
	{ tag: '@base' },
	async ({ page, context, browserName, isMobile }) => {
		test.skip(browserName !== 'chromium' || isMobile, 'Chromium CDP controls the HTTP cache');
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		const pdf = await sheets(true);
		for (const offline of [false, true]) {
			if (offline) {
				const cdp = await context.newCDPSession(page);
				await cdp.send('Network.clearBrowserCache');
				await cdp.detach();
				await context.setOffline(true);
			}
			await fitPages(page, pdf);
			await pictures(page, pdf);
			await read(page, pdf);
			await exportSql(page);
		}
		await context.setOffline(false);
	}
);
