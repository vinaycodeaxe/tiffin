import { PDFDocument, PDFHexString, PDFName } from '@cantoo/pdf-lib';
import type { Page } from '@playwright/test';
import es from '../src/lib/i18n/locales/es.json' with { type: 'json' };
import {
	captureClipboard,
	downloaded,
	expect,
	jpegSize,
	makePdf,
	makePng,
	openToolMenu,
	pdfFile,
	pngFile,
	pngFrom,
	signaturePhoto,
	test
} from './fixtures';

const app = 'tools/application-file-checker';
const resume = 'tools/resume-readability-checker';
const signature = (page: Page) =>
	page.getByRole('region', { name: 'Handwritten signature', exact: true });
const supporting = (page: Page) =>
	page.getByRole('region', { name: 'Supporting PDF', exact: true });

async function certificate() {
	const doc = await PDFDocument.create();
	let seed = 42;
	const scan = pngFrom(760, 960, (x, y) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const shade = y % 85 < 8 && x > 60 && x < 650 ? 50 : 200 + (seed >>> 27);
		return [shade, shade, shade];
	});
	doc.addPage([380, 480]).drawImage(await doc.embedPng(scan), { width: 380, height: 480 });
	return Buffer.from(await doc.save());
}

async function save(page: Page, name: string) {
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name, exact: true }).click()
	]);
	return downloaded(file);
}

test(
	'prepares all three files, tracks outstanding checks and preserves uploads through live capture',
	{ tag: ['@base', '@smoke'] },
	async ({ page }) => {
		await page.goto(app);
		const status = page.getByRole('navigation', { name: 'File status' });
		const photo = page.getByRole('region', { name: 'Photo', exact: true });
		const photoStatus = status.getByRole('link', { name: /^Photo/ });
		await expect(status.getByRole('link', { name: /Not added yet/ })).toHaveCount(3);
		await photoStatus.click();
		await expect(photo.getByRole('heading')).toBeFocused();
		for (const [slot, name, width, height] of [
			[photo, 'portrait', 400, 500],
			[signature(page), 'ink', 510, 170]
		] as const) {
			await slot.getByText('Edit requirements').click();
			await slot.getByRole('combobox', { name: 'Required format' }).selectOption('jpeg');
			await slot.getByLabel('Max width px').fill(String(width));
			await slot
				.locator('input[type=file]')
				.setInputFiles(pngFile(`${name}.png`, makePng(width, height)));
			await expect(slot.getByRole('row', { name: /^Format/ })).toContainText('Needs a fix');
			await expect(status.getByRole('link', { name: /Needs a fix Format/ })).toHaveCount(1);
			await slot.getByRole('button', { name: 'Preview fix' }).click();
			await expect(status).toContainText('Apply copy & recheck');
			await slot.getByRole('button', { name: 'Apply copy & recheck' }).click();
			await expect(slot.getByRole('region', { name: 'Rechecked copy' })).toContainText(
				'Meets checked limits'
			);
			const [download] = await Promise.all([
				page.waitForEvent('download'),
				slot.getByRole('button', { name: 'Download copy' }).click()
			]);
			expect(jpegSize(await downloaded(download))).toEqual({ width, height });
		}
		await expect(status.getByRole('link', { name: /Meets checked limits/ })).toHaveCount(2);
		await expect(
			page.getByRole('button', { name: /Try a sample PDF|Try example mismatch/ })
		).toHaveCount(0);
		const live = page.getByRole('switch', { name: 'Live photo in the official form' });
		await live.check();
		await expect(photoStatus).toContainText('Live photo');
		await expect(photo).toHaveCount(0);
		await live.uncheck();
		await expect(photo.getByRole('table')).toContainText('portrait-checked.jpg');
		await expect(photo.getByLabel('Max width px')).toHaveValue('400');
		const pdf = supporting(page);
		await pdf.getByText('Edit requirements').click();
		await pdf.getByLabel('Max pages').fill('1');
		await pdf.getByLabel('Max size KB').fill('200');
		await pdf.locator('input[type=file]').setInputFiles(pdfFile('scan.pdf', await certificate()));
		await expect(status.getByRole('link', { name: /Supporting PDF/ })).toContainText('Size');
		await pdf.getByRole('button', { name: 'Preview compression' }).click();
		await pdf.getByRole('button', { name: 'Apply copy & recheck' }).click();
		await pdf.getByRole('button', { name: 'Back to file status' }).click();
		await expect(page.getByRole('heading', { name: 'Check your files' })).toBeFocused();
		await expect(status.getByRole('link', { name: /Meets checked limits/ })).toHaveCount(3);
		await page.getByRole('button', { name: 'Reset checklist' }).click();
		await expect(status.getByRole('link', { name: /Not added yet/ })).toHaveCount(3);
		await expect(page.locator('main img[src^="blob:"]')).toHaveCount(0);
	}
);

test(
	'the Spanish sample rechecks a real scan and shares only blank rules, even after replacement',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`es/${app}?from=private`);
		const clipboard = await captureClipboard(page);
		const pdf = page.getByRole('region', { name: es['Supporting PDF'], exact: true });
		const share = page.getByRole('button', { name: es['Share checklist'] });
		const demo = page.getByRole('button', { name: es['Try a sample PDF · 1 page, 200 KB limit'] });
		await expect(demo).toBeInViewport();
		await expect(share).toBeInViewport({ ratio: 1 });
		const tabs = await page.locator('nav.tabbar').boundingBox();
		if (tabs)
			expect(
				await share.evaluate((button) => button.getBoundingClientRect().bottom)
			).toBeLessThanOrEqual(tabs.y);
		await demo.click();
		await expect(pdf.getByRole('region', { name: es.Original })).toContainText(es['Needs a fix']);
		const original = await save(page, es['Download original']);
		expect(original.length).toBeGreaterThan(204800);
		await pdf.getByRole('button', { name: es['Preview compression'] }).click();
		await pdf.getByRole('button', { name: es['Apply copy & recheck'] }).click();
		const copy = await save(page, es['Download copy']);
		expect(copy.length).toBeLessThanOrEqual(200000);
		expect((await PDFDocument.load(copy)).getPageCount()).toBe(1);
		await expect(pdf).toContainText(es['Meets checked limits']);
		const [picker] = await Promise.all([
			page.waitForEvent('filechooser'),
			pdf.getByRole('button', { name: es['Use my own file'] }).click()
		]);
		await picker.setFiles(pdfFile('private-person.pdf', await makePdf(['Private A', 'Private B'])));
		await expect(pdf.getByRole('table')).toContainText('private-person.pdf');
		await expect(pdf).toContainText(
			es['Compression cannot change the page count. Export the required pages from the original.']
		);
		await expect(pdf.getByRole('button', { name: es['Preview compression'] })).toHaveCount(0);
		await expect(demo).toHaveCount(0);
		await share.click();
		const link = `${baseURL}es/${app}#check=1~d,pdf,,200,,1`;
		const actions = page.getByRole('region', { name: es['Save or share requirements'] });
		await expect(actions.getByLabel(es['Link preview'])).toHaveValue(link);
		await expect(actions).not.toContainText(/private-person|Private A|example-scan/);
		await actions.getByRole('button', { name: es['Copy checklist link'] }).click();
		expect(await clipboard()).toBe(link);
		await actions.getByRole('button', { name: es['Save on this device'] }).click();
		expect(await page.evaluate(() => localStorage.getItem('tiffin:checklists'))).toBe(
			'["1~d,pdf,,200,,1"]'
		);
		await actions.getByRole('button', { name: es['Make QR code'] }).click();
		const qr = await save(page, es['Download QR']);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
		expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
			/private-person|Private A|example-scan/
		);
		await page.goto('tools/qr-codes');
		await page.getByRole('radio', { name: 'Scan' }).click();
		await page.locator('input[type=file]').first().setInputFiles(pngFile('code.png', qr));
		await expect(page.getByText(link).last()).toBeVisible();
		await page.goto(link);
		await expect(page.getByRole('region', { name: es['Checklist review'] })).toContainText(
			'200 KB'
		);
		await page.getByRole('button', { name: es['Apply requirements'] }).click();
		await expect(page).toHaveURL(`${baseURL}es/${app}`);
		await expect(pdf).toContainText(es['Not added yet']!);
		await expect(page.locator('input[type=file]')).toHaveCount(1);
		await expect(page.getByRole('table')).toHaveCount(0);
	}
);

test('a shared rule change keeps the original and flags an ambiguous 200 KB size', async ({
	page
}) => {
	await page.goto(app);
	const slot = supporting(page);
	const source = await makePdf(['Local only']);
	const marker = source.lastIndexOf('startxref');
	const input = Buffer.concat([
		source.subarray(0, marker),
		Buffer.alloc(200001 - source.length, 32),
		source.subarray(marker)
	]);
	await slot.locator('input[type=file]').setInputFiles(pdfFile('kept.pdf', input));
	await expect(slot.getByRole('table')).toContainText('kept.pdf');
	await page.goto(`${app}#check=1~d,pdf,,200,,1`);
	await expect(page.getByRole('region', { name: 'Checklist review' })).toContainText(
		'keeps your files in place'
	);
	await page.getByRole('button', { name: 'Apply requirements' }).click();
	await expect(slot).toContainText('1,000 or 1,024 bytes');
	await expect(page.getByRole('navigation', { name: 'File status' })).toContainText(
		'Review manually'
	);
	expect((await save(page, 'Download original')).equals(input)).toBe(true);
});

test('checks, previews and reopens a GATE signature without changing the original @smoke', async ({
	page
}) => {
	await page.goto(app);
	await page.getByRole('button', { name: /example mismatch/ }).press('Enter');
	const slot = signature(page);
	await expect(slot.getByRole('region', { name: 'Original' })).toContainText('Needs a fix');
	const original = await save(page, 'Download original');
	await slot.getByRole('button', { name: 'Preview fix' }).click();
	await expect(slot.getByRole('region', { name: /After/ })).toContainText('Meets checked limits');
	await expect(slot.getByRole('button', { name: 'Download copy' })).toHaveCount(0);
	await slot.getByRole('button', { name: /Apply copy/ }).click();
	await expect(slot.getByRole('region', { name: 'Rechecked copy' })).toContainText(
		'Meets checked limits'
	);
	const out = await save(page, 'Download copy');
	expect(jpegSize(out)).toEqual({ width: 540, height: 180 });
	expect(out.length).toBeGreaterThanOrEqual(3072);
	expect(out.length).toBeLessThanOrEqual(300000);
	await expect(slot.getByRole('table')).toContainText(
		`${out.length.toLocaleString('en-US')} bytes`
	);
	await slot.getByRole('button', { name: 'Restore original' }).click();
	expect((await save(page, 'Download original')).equals(original)).toBe(true);
	await slot.getByRole('button', { name: 'Reset Handwritten signature' }).click();
	await expect(slot).toContainText('Not added yet');
});

test('requires a deliberate ratio crop and isolates damaged or misnamed files and live steps', async ({
	page
}) => {
	await page.goto(app);
	await page.getByLabel('Form or example').selectOption('gate-2027');
	const slot = signature(page);
	const file = await signaturePhoto(page);
	await slot.locator('input[type=file]').setInputFiles(pngFile('not-jpeg.jpg', file));
	await expect(slot.getByRole('row', { name: /Filename/ })).toContainText('Needs a fix');
	await slot.getByRole('button', { name: 'Preview fix' }).click();
	await expect(slot.getByRole('button', { name: /Apply copy/ })).toBeDisabled();
	await slot.getByRole('button', { name: 'Discard preview' }).click();
	await slot.getByLabel('Layout').selectOption('cover');
	await slot.getByRole('button', { name: 'Preview fix' }).click();
	await slot.getByRole('button', { name: /Apply copy/ }).click();
	const out = await save(page, 'Download copy');
	const { width, height } = jpegSize(out);
	expect(width / height).toBeGreaterThanOrEqual(2.75);
	expect(width / height).toBeLessThanOrEqual(3.75);
	expect(width).toBeGreaterThanOrEqual(250);
	expect(width).toBeLessThanOrEqual(580);
	expect(height).toBeGreaterThanOrEqual(80);
	expect(height).toBeLessThanOrEqual(180);
	expect(out.length).toBeGreaterThanOrEqual(3072);
	const photo = page.getByRole('region', { name: 'Photo', exact: true });
	await photo
		.locator('input[type=file]')
		.setInputFiles(pngFile('bad.png', makePng(50, 50).subarray(0, 16)));
	await expect(photo.getByRole('alert')).toContainText(/open/);
	await expect(slot.getByRole('button', { name: 'Download copy' })).toBeVisible();
	await page.getByLabel('Form or example').selectOption('ssc-chsl-2026');
	await expect(page.getByRole('region', { name: 'Live photo' })).toContainText(
		'Complete on the official portal'
	);
	await expect(
		page.getByRole('region', { name: 'Live photo' }).locator('input[type=file]')
	).toHaveCount(0);
	await expect(slot).toContainText('conflicting physical widths');
	await expect(slot.getByRole('row', { name: /^Width / }).first()).toContainText('No limit');
	await slot.getByRole('button', { name: 'Reset Handwritten signature' }).click();
	await expect(page.locator('input[type=file]')).toHaveCount(1);
});

test('uses upright JPEG dimensions and keeps the file while switching a role to live capture', async ({
	page
}) => {
	await page.goto(app);
	const data = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 160;
		c.height = 480;
		const g = c.getContext('2d')!;
		g.fillStyle = 'white';
		g.fillRect(0, 0, 160, 480);
		g.fillStyle = 'navy';
		for (let y = 20; y < 460; y += 6) g.fillRect(20, y, 110, 3);
		return c.toDataURL('image/jpeg').split(',')[1]!;
	});
	const jpeg = Buffer.from(data, 'base64');
	// APP1 / little-endian TIFF, one SHORT entry: Orientation = 6 (90 degrees clockwise).
	const exif = Buffer.from(
		'ffe1002245786966000049492a0008000000010012010300010000000600000000000000',
		'hex'
	);
	const buffer = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
	await page.getByLabel('Form or example').selectOption('gate-2027');
	await signature(page)
		.locator('input[type=file]')
		.setInputFiles({ name: 'upright.jpg', mimeType: 'image/jpeg', buffer });
	await expect(signature(page).getByRole('region', { name: 'Original' })).toContainText(
		'Meets checked limits'
	);
	await expect(signature(page).getByLabel('Width (px)')).toHaveValue('480');
	await expect(signature(page).getByLabel('Height (px)')).toHaveValue('160');
	const photo = page.getByRole('region', { name: 'Photo', exact: true });
	await photo.locator('input[type=file]').setInputFiles(pngFile('shape.png', makePng(440, 510)));
	await expect(photo.getByRole('table')).toContainText('shape.png');
	await page.getByLabel('Form or example').selectOption('ssc-chsl-2026');
	await expect(photo).toHaveCount(0);
	await page.getByLabel('Form or example').selectOption('gate-2027');
	await expect(photo.getByRole('table')).toContainText('shape.png');
	await expect(signature(page).getByRole('table')).toContainText('upright.jpg');
});

test('cancels an in-flight read, ignores its late result and recovers after an oversized PDF', async ({
	page
}) => {
	await page.goto(app);
	const slot = supporting(page);
	// Hold only the first local file read so cancellation doesn't race the speed of the machine.
	const release = await page.evaluateHandle(() => {
		let resume: () => void;
		const wait = new Promise<void>((done) => (resume = done));
		File.prototype.arrayBuffer = async function () {
			await wait;
			return this.slice().arrayBuffer();
		};
		return () => {
			Reflect.deleteProperty(File.prototype, 'arrayBuffer');
			resume();
		};
	});
	await slot
		.locator('input[type=file]')
		.setInputFiles(pdfFile('cancelled.pdf', await makePdf(['Discard'])));
	await slot.getByRole('button', { name: 'Cancel' }).press('Enter');
	await expect(slot).toContainText('Cancelled');
	await release.evaluate((resume) => resume());
	await release.dispose();
	const long = await PDFDocument.create();
	for (let n = 0; n < 101; n++) long.addPage();
	await slot
		.locator('input[type=file]')
		.setInputFiles(pdfFile('long.pdf', Buffer.from(await long.save())));
	await expect(slot.getByRole('alert')).toContainText('1 to 100 pages');
	await slot.locator('input[type=file]').setInputFiles(pdfFile('new.pdf', await makePdf(['New'])));
	await expect(slot.getByRole('table')).toContainText('new.pdf');
	await expect(slot).not.toContainText('cancelled.pdf');
});

/** A scan to be signed, or one that is and shows a stamp for it. */
async function formPDF(signed: boolean) {
	const doc = await PDFDocument.load(await certificate());
	const { context } = doc;
	const field = context.obj({
		Type: 'Annot',
		Subtype: 'Widget',
		FT: 'Sig',
		Rect: [20, 20, 120, 60],
		T: PDFHexString.fromText('Signature')
	});
	if (signed) {
		const Contents = PDFHexString.of('0123');
		const value = context.obj({ Type: 'Sig', ByteRange: [0, 0, 0, 0], Contents });
		field.set(PDFName.of('V'), context.register(value));
		// Like a real one, it covers all but what is between a < and a >.
		const draft = await doc.save();
		const around = [draft.indexOf(0x3c), draft.indexOf(0x3e) + 1];
		value.set(PDFName.of('ByteRange'), context.obj([0, ...around, 1]));
		const stamp = context.stream('0 0.5 0.2 rg 0 0 100 40 re f', { BBox: [0, 0, 100, 40] });
		field.set(PDFName.of('AP'), context.obj({ N: context.register(stamp) }));
	}
	const ref = context.register(field);
	doc.getPage(0).node.addAnnot(ref);
	doc.catalog.set(PDFName.of('AcroForm'), context.obj({ SigFlags: 3, Fields: [ref] }));
	return Buffer.from(await doc.save());
}

const isSigned = async (pdf: Buffer) =>
	(await PDFDocument.load(pdf)).context
		.enumerateIndirectObjects()
		.some(([, object]) => /\/ByteRange|\/SigFlags/.test(String(object)));

test('makes a signed PDF smaller only when it’s too large, and says that the copy isn’t signed', async ({
	page
}) => {
	const signed = pdfFile('signed.pdf', await formPDF(true));
	const note = /This PDF is digitally signed\. In the smaller copy, the signature can’t be/;
	expect(await isSigned(signed.buffer)).toBe(true);
	await page.goto(app);
	const slot = supporting(page);
	await slot.locator('input[type=file]').setInputFiles(signed);
	await expect(slot).toContainText('Digital signature detected');
	const compress = slot.getByRole('button', { name: 'Preview compression' });
	await expect(compress).toHaveCount(0);
	await slot.getByText('Edit requirements').click();
	await slot.getByLabel('Max size KB').fill('200');
	await expect(slot.getByText(note)).toBeVisible();
	await compress.click();
	await slot.getByRole('button', { name: /Apply copy/ }).click();
	const copy = await save(page, 'Download copy');
	expect(copy.length).toBeLessThanOrEqual(200_000);
	expect(await isSigned(copy)).toBe(false);
	await expect(slot).not.toContainText('signature');

	await page.goto('tools/compress-pdf');
	const press = () => page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
	await page.getByRole('radio', { name: '200 KB' }).click();
	await page.locator('input[type=file]').first().setInputFiles(signed);
	await press();
	// Without opening anything.
	await expect(page.getByText(note)).toBeVisible();
	expect(await isSigned(await save(page, 'Download'))).toBe(false);
	await page.getByRole('radio', { name: '1 MB' }).click();
	await press();
	await expect(
		page.getByText(/already fits the limit, so it stays exactly as it is/)
	).toBeVisible();
	await expect(page.getByText(note)).toHaveCount(0);
	expect((await save(page, 'Download')).equals(signed.buffer)).toBe(true);

	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await page.getByRole('radio', { name: '200 KB' }).click();
	const empty = pdfFile('empty.pdf', await formPDF(false));
	await page.locator('input[type=file]').first().setInputFiles(empty);
	await press();
	expect((await save(page, 'Download')).length).toBeLessThanOrEqual(200_000);
	await expect(page.getByText(note)).toHaveCount(0);
});

test('compresses a certificate to a real KB limit and leaves an impossible attempt unapproved', async ({
	page
}) => {
	await page.goto(app);
	const slot = supporting(page);
	const doc = await certificate();
	expect(doc.length).toBeGreaterThan(204800);
	await slot.getByText('Edit requirements').click();
	await slot.getByLabel('Max size KB').fill('1');
	await slot.locator('input[type=file]').setInputFiles(pdfFile('certificate.pdf', doc));
	await slot.getByRole('button', { name: 'Preview compression' }).click();
	await expect(slot.getByRole('button', { name: /Apply copy/ })).toBeDisabled();
	await slot.getByLabel('Max size KB').fill('200');
	await slot.getByRole('button', { name: 'Preview compression' }).click();
	await slot.getByRole('button', { name: /Apply copy/ }).click();
	const out = await save(page, 'Download copy');
	expect(out.length).toBeLessThanOrEqual(200000);
	expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
	await expect(slot.getByRole('table')).toContainText(
		`${out.length.toLocaleString('en-US')} bytes`
	);
	await page.getByRole('button', { name: 'Reset checklist' }).click();
	await expect(slot.getByRole('table')).toHaveCount(0);
	await slot
		.locator('input[type=file]')
		.setInputFiles(pdfFile('broken.pdf', Buffer.from('%PDF-1.7 broken')));
	await expect(slot.getByRole('alert')).toContainText(/PDF/);
	await slot
		.locator('input[type=file]')
		.setInputFiles(pdfFile('revised.pdf', await makePdf(['Revised'])));
	await expect(slot.getByRole('table')).toContainText('revised.pdf');
});

test(
	'the 200 KB example on home leads to a working PDF target',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('./');
		await page
			.getByRole('main')
			.getByRole('link', { name: /^Compress PDF/ })
			.click();
		await expect(page.locator('main header.head')).toContainText(/200 KB.*your own limit/);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(pdfFile('scan.pdf', await certificate()));
		const mode = page.getByLabel('Compression');
		await expect(mode).toHaveValue('balanced');
		await page.getByRole('radio', { name: '200 KB' }).click();
		await expect(mode).toHaveValue('target-kb');
		await expect(page.getByLabel('Target size KB')).toHaveValue('200');
		await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
		const out = await save(page, 'Download');
		expect(out.length).toBeLessThanOrEqual(200000);
		expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
		await expect(page.getByRole('region', { name: 'Results' })).toContainText(
			`${out.length.toLocaleString('en-US')} bytes`
		);
	}
);

test('accepts editable signature and certificate limits in the existing transforms', async ({
	page
}) => {
	await page.goto('tools/signature-extractor');
	const sig = await signaturePhoto(page);
	await page.locator('input[type=file]').first().setInputFiles(pngFile('sig.png', sig));
	await page.getByLabel('Save as').selectOption('custom-form');
	await page.getByLabel('Form width').fill('525');
	await page.getByLabel('Form height').fill('170');
	await page.getByLabel('Minimum size').fill('18');
	await page.getByRole('button', { name: 'Signature extractor', exact: true }).click();
	const out = await save(page, 'Download');
	expect(jpegSize(out)).toEqual({ width: 525, height: 170 });
	expect(out.length).toBeLessThan(18000);
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('Below minimum');
	await expect(page.getByRole('heading', { name: 'Size target missed' })).toBeVisible();
	await expect(page.getByRole('main').getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(
		0
	);
	const doc = await certificate();
	await page.goto('tools/compress-pdf');
	await page.locator('input[type=file]').first().setInputFiles(pdfFile('test.pdf', doc));
	await page.getByLabel('Compression').selectOption('target-kb');
	await page.getByLabel('Target size KB').fill('150');
	await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
	const pdf = await save(page, 'Download');
	expect(pdf.length).toBeLessThanOrEqual(150000);
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('Meets size limit');
	// A limit between two of its settings is still used well, so small print stays as sharp as it can.
	await page.getByLabel('Target size KB').fill('70');
	await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('Max 70 KB — Meets');
	expect((await save(page, 'Download')).length).toBeGreaterThan(60000);
	// Whoever takes MB for KB sees it in the answer.
	await page.getByLabel('Compression').selectOption('target');
	await page.getByLabel('Target size MB').fill('150');
	await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText(
		'Max 150 MB — Meets size limit'
	);
});

test('compares each résumé page, warns about scans and exports only extracted text @smoke', async ({
	page,
	isMobile
}) => {
	await page.goto(resume);
	const clipboard = await captureClipboard(page);
	await page.getByRole('button', { name: 'Example scan' }).press('Enter');
	await expect(page.getByText(/No text found on page 1/)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Download text' })).toBeDisabled();
	await expect(page.getByRole('img', { name: /Rendered PDF page 1/ })).toBeVisible();
	await page.getByRole('button', { name: 'Readable example' }).click();
	await expect(page.getByText(/Text found on page 1/)).toBeVisible();
	const mixed = await PDFDocument.load(
		await makePdf(['Project Atlas\nEducation and skills\nWork experience'])
	);
	const [second] = await mixed.copyPages(await PDFDocument.load(await certificate()), [0]);
	mixed.addPage(second);
	mixed.addPage().drawText('CV');
	const [picker] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Check revised PDF' }).click()
	]);
	await picker.setFiles(pdfFile('revised.pdf', Buffer.from(await mixed.save())));
	await expect(page.getByText('Review pages 2, 3.')).toBeVisible();
	if (isMobile) {
		await page.getByRole('radio', { name: 'PDF page' }).press('ArrowRight');
		await expect(page.getByRole('radio', { name: 'Extracted text' })).toBeChecked();
	}
	await expect(page.getByRole('region', { name: 'Extracted text' })).toContainText('Project Atlas');
	await page.getByRole('button', { name: 'Copy all text' }).click();
	const exported = (await save(page, 'Download text')).toString();
	expect(exported).toEqual(await clipboard());
	expect(exported).toContain('Project Atlas');
	expect(exported).toMatch(/CV$/);
	expect(exported).not.toMatch(/Page|Sample Applicant/);
	await page.getByRole('combobox', { name: 'Page' }).selectOption({ index: 1 });
	await expect(page.getByText(/No text found on page 2/)).toBeVisible();
	await expect(page.getByRole('region', { name: 'Extracted text' })).not.toContainText(
		'Project Atlas'
	);
	await page.getByRole('combobox', { name: 'Page' }).selectOption({ index: 2 });
	await expect(page.getByText(/Very little text on page 3/)).toBeVisible();
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Choose PDF' })).toBeVisible();
	await expect(page.locator('main')).not.toContainText('revised.pdf');
	await expect(page.locator('main img[src^="blob:"]')).toHaveCount(0);
});

test('explains renamed and protected PDFs and recovers on replacement', async ({ page }) => {
	await page.goto(resume);
	const input = page.locator('input[type=file]');
	await input.setInputFiles(pdfFile('renamed.pdf', makePng(20, 20)));
	await expect(page.getByRole('alert')).toContainText('not PDF');
	const doc = await PDFDocument.create();
	doc.addPage();
	doc.encrypt({ userPassword: 'fixture' });
	await input.setInputFiles(pdfFile('locked.pdf', Buffer.from(await doc.save())));
	await expect(page.getByRole('alert')).toContainText(/password-protected.*unlocked/);
	await input.setInputFiles(
		pdfFile(
			'fixed.pdf',
			await makePdf(['Readable revised PDF\nEducation and experience\nLanguages and skills'])
		)
	);
	await expect(page.getByText(/Text found on page 1/)).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('saves only explicit requirements, reopens empty, and deletes one or all from this device', async ({
	page
}) => {
	await page.goto(app);
	const slot = supporting(page);
	const saved = () => page.evaluate(() => localStorage.getItem('tiffin:checklists'));
	await page.getByRole('checkbox', { name: 'Photo' }).uncheck();
	await page.getByRole('checkbox', { name: 'Handwritten signature' }).uncheck();
	await slot.getByText('Edit requirements').click();
	await slot.getByLabel('Max size KB').fill('200');
	await slot
		.locator('input[type=file]')
		.setInputFiles(pdfFile('first-private.pdf', await makePdf(['Private file'])));
	await expect(slot.getByRole('table')).toContainText('first-private.pdf');
	await page.goto(`${app}#main`);
	await expect(slot.getByRole('table')).toContainText('first-private.pdf');
	expect(await saved()).toBeNull();
	await page.getByRole('button', { name: 'Save on this device' }).click();
	await expect(page.getByText(/Requirements saved/)).toBeVisible();
	expect(JSON.parse((await saved())!)).toEqual(['1~d,pdf,,200,,']);
	await page.getByLabel('Form or example').selectOption('ssc-chsl-2026');
	await page.getByRole('button', { name: 'Save on this device' }).click();
	await page.getByRole('link', { name: 'Tiffin — home' }).click();
	await page.getByRole('button', { name: /Delete SSC CHSL/ }).click();
	await page.getByRole('link', { name: /Custom requirements.*200 KB/ }).press('Enter');
	await expect(slot).toContainText('Not added yet');
	await expect(slot).toContainText('200 KB');
	await expect(page.locator('input[type=file]')).toHaveCount(1);
	await expect(page.locator('main')).not.toContainText('first-private');
	await slot.locator('input[type=file]').setInputFiles(pdfFile('second.pdf', await certificate()));
	await expect(slot.getByRole('row', { name: /^Size/ })).toContainText('Needs a fix');
	await page.goto('privacy');
	await page.getByRole('button', { name: 'Clear: Application requirements' }).click();
	await page.getByRole('button', { name: 'Delete for good' }).click();
	expect(await saved()).toBeNull();
});

test(
	'previews the blank link, round-trips its local QR and requires recipient review',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		await page.goto(app);
		const clipboard = await captureClipboard(page);
		await page.getByLabel('Form or example').selectOption('gate-2027');
		await supporting(page)
			.locator('input[type=file]')
			.setInputFiles(pdfFile('CATEGORY.pdf', await makePdf(['Secret content'])));
		await expect(supporting(page).getByRole('table')).toContainText('CATEGORY.pdf');
		await page.getByRole('button', { name: 'Share checklist' }).click();
		const url = `${baseURL}${app}#check=1~gate-2027`;
		await expect(page.getByLabel('Link preview')).toHaveValue(url);
		await page.getByRole('button', { name: 'Copy checklist link' }).click();
		expect(await clipboard()).toBe(url);
		await page.getByRole('button', { name: 'Make QR code' }).click();
		const qr = await save(page, 'Download QR');
		await page.goto('tools/qr-codes');
		await page.getByRole('radio', { name: 'Scan' }).click();
		await page.locator('input[type=file]').first().setInputFiles(pngFile('code.png', qr));
		await expect(page.getByText(url).last()).toBeVisible();
		await page.goto(url);
		await expect(page.getByRole('region', { name: 'Checklist review' })).toContainText('GATE 2027');
		await expect(page.getByRole('button', { name: 'Choose photo' })).not.toBeVisible();
		const generic = await captureClipboard(page);
		await openToolMenu(page);
		await page.getByRole('button', { name: 'Copy tool link' }).click();
		expect(await generic()).toMatch(/\/tools\/application-file-checker$/);
		await page.getByRole('button', { name: 'Apply requirements' }).click();
		await expect(page.getByLabel('Form or example')).toHaveValue('gate-2027');
		await expect(supporting(page)).toContainText('Not added yet');
		await expect(page).toHaveURL(`${baseURL}${app}`);
		await signature(page).getByText('Edit requirements').click();
		await signature(page).getByLabel('Max size KB').fill('20');
		await expect(page.getByLabel('Form or example')).toHaveValue('custom');
		await page.getByRole('button', { name: 'Share checklist' }).click();
		const edited = await page.getByLabel('Link preview').inputValue();
		expect(edited).not.toMatch(/gate-2027|CATEGORY|Secret/);
		await page.goto(edited);
		await expect(page.getByRole('region', { name: 'Checklist review' })).toContainText('3–20 KB');
	}
);

test('rejects old or excessive links and keeps checking when storage is blocked', async ({
	page
}) => {
	await page.addInitScript(() => {
		Object.defineProperty(window, 'localStorage', {
			get: () => {
				throw new DOMException('Blocked', 'SecurityError');
			}
		});
	});
	for (const code of ['0~gate-2027', '1~d,pdf,,200,,~' + 'z'.repeat(202)]) {
		await page.goto(`${app}#check=${code}`);
		await expect(page.getByRole('alert')).toContainText('invalid');
		await page.getByRole('button', { name: 'Start blank' }).click();
		await expect(page.getByLabel('Form or example')).toHaveValue('custom');
	}
	await page.getByRole('button', { name: 'Save on this device' }).click();
	await expect(page.getByRole('alert')).toContainText('Could not save');
	await signature(page)
		.locator('input[type=file]')
		.setInputFiles(pngFile('shape.png', makePng(140, 60)));
	await expect(signature(page).getByRole('region', { name: 'Original' })).toContainText(
		'Meets checked limits'
	);
});

test('routes applicant queries and bundled tasks on the catalogue and keyboard palette', async ({
	page
}) => {
	const queries = [
		['signature 20kb', 'Signature extractor'],
		['20 kb', 'Signature extractor'],
		['SSC photo', 'Application file checker'],
		['GATE signature', 'Application file checker'],
		['resume', 'Resume and CV maker'],
		['résumé', 'Resume and CV maker'],
		['CV', 'Resume and CV maker'],
		['check my resume', 'Resume readability checker'],
		['PDF 200 KB', 'Compress PDF'],
		['image converter', 'Convert image'],
		['batch converter', 'Convert image'],
		['PNG to WebP', 'Convert image'],
		['WebP to PNG', 'Convert image'],
		['JPG to PNG', 'Convert image'],
		['BMP to PNG', 'Convert image'],
		['EXIF viewer', 'Remove photo metadata'],
		['speed converter', 'Unit converter'],
		['volume converter', 'Unit converter'],
		['bytes converter', 'Unit converter'],
		['quote generator', 'Invoice generator'],
		['simple bill generator', 'Invoice generator'],
		['PascalCase', 'Case converter'],
		['kebab-case', 'Case converter'],
		['CONSTANT_CASE', 'Case converter'],
		['TSV to CSV', 'Convert data'],
		['receipt generator', 'Invoice generator'],
		['video thumbnails', 'Extract frames from video'],
		['page organizer', 'Organize pages'],
		['extract odd pages', 'Organize pages'],
		['extract even pages', 'Organize pages'],
		['odd/even pages', 'Organize pages'],
		['page-range extraction', 'Organize pages'],
		['PDF splitter', 'Split PDF'],
		['split PDF', 'Split PDF'],
		['clean link', 'Tracking link cleaner'],
		['pdf', 'Merge PDF']
	] as const;
	await page.goto('tools');
	for (const [query, title] of queries) {
		await page.getByRole('searchbox').fill(query);
		await expect(
			page.getByRole('region', { name: 'Search results' }).getByRole('link').first()
		).toContainText(title);
	}
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog');
	for (const [query, title] of queries) {
		await palette.getByRole('combobox').fill(query);
		await expect(palette.getByRole('option').first()).toContainText(title);
	}
	await palette.getByRole('combobox').press('Escape');
});

test(
	'Magic Drop hands off just the assigned files without writing private inputs to the shelf',
	{ tag: '@base' },
	async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('tiffin:prefs', JSON.stringify({ keepShelf: true, calm: true }));
		});
		const requests: string[] = [];
		page.on('request', (r) => {
			if (r.method() !== 'GET' || /private-|HiddenText/.test(r.url())) requests.push(r.url());
		});
		await page.goto('./');
		const main = page.getByRole('main');
		const launch = main.getByRole('list', { name: 'Fill in a form' });
		await expect(launch.getByRole('link', { name: 'Application file checker' })).toHaveAttribute(
			'href',
			new RegExp(`/${app}$`)
		);
		await expect(launch.getByRole('link', { name: 'Photo name and date stamp' })).toHaveAttribute(
			'href',
			/\/tools\/photo-name-and-date-stamp$/
		);
		const pdf = pdfFile('private-cv.pdf', await makePdf(['HiddenText']));
		await main
			.locator('input[type=file]')
			.setInputFiles([pdf, pngFile('private-shape.png', makePng(100, 120))]);
		await main.getByRole('button', { name: /^Application file checker/ }).click();
		await expect(signature(page)).toContainText('Not added yet');
		await signature(page)
			.getByRole('button', { name: /Use .*private-shape/ })
			.click();
		await expect(signature(page).getByRole('table')).toContainText('private-shape.png');
		await supporting(page)
			.getByRole('button', { name: /Use .*private-cv/ })
			.click();
		await expect(supporting(page).getByRole('table')).toContainText('private-cv.pdf');
		await page.goto('./');
		await main.locator('input[type=file]').setInputFiles(pdf);
		await main.getByRole('button', { name: /^Resume readability checker/ }).click();
		await expect(main.locator('pre')).toHaveText('HiddenText');
		await expect(main.getByRole('button', { name: 'Buy me a coffee' })).toHaveCount(0);
		await page.getByRole('button', { name: 'Clear', exact: true }).click();
		await page.goto('privacy');
		await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(0,');
		expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
			/private-|HiddenText/
		);
		expect(requests).toEqual([]);
	}
);

test('offers an executable result handoff and separate related links for form workflows', async ({
	page
}) => {
	await page.goto('tools/passport-photo-maker');
	const related = page.getByRole('region', { name: 'Related tools' }).getByRole('link');
	await expect(related.first()).toContainText('Application file checker');
	await expect(related.nth(1)).toContainText('Signature extractor');
	await page.goto('recipes/exam-form-photo');
	await expect(page.getByRole('link', { name: 'Application file checker' })).toBeVisible();
	await page.goto('tools/compress-pdf');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles(pdfFile('form.pdf', await makePdf(['Example'])));
	await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
	const results = page.getByRole('region', { name: 'Results' });
	await expect(results.getByRole('button', { name: 'Resume readability checker' })).toBeVisible();
	await results.getByRole('button', { name: 'Application file checker' }).click();
	await supporting(page)
		.getByRole('button', { name: /Use .*form-compressed.pdf/ })
		.click();
	await expect(supporting(page).getByRole('table')).toContainText('form-compressed.pdf');
});
