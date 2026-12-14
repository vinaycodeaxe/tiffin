import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { test as base, expect, type Download, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

interface Guard {
	/** Ignore console errors matching this pattern for the current test. */
	allow(pattern: RegExp): void;
}

/**
 * Every test fails if the page logs an error, violates the CSP / Trusted Types,
 * or requests anything from another origin — Tiffin's core promise.
 */
export const test = base.extend<{ guard: Guard }>({
	// Navigation waits until the app has hydrated, so interactions never race the framework.
	page: async ({ page }, use) => {
		const goto = page.goto.bind(page);
		page.goto = async (url, options) => {
			const res = await goto(url, options);
			await page.locator('html[data-ready]').waitFor({ state: 'attached' });
			return res;
		};
		await use(page);
	},
	guard: [
		async ({ page, baseURL }, use) => {
			const problems: string[] = [];
			const allowed: RegExp[] = [];
			await page.addInitScript(() => {
				document.addEventListener('securitypolicyviolation', (e) =>
					console.error(`CSP violation: ${e.effectiveDirective} ${e.blockedURI}`)
				);
			});
			page.on('console', (m) => {
				if (m.type() === 'error') problems.push(m.text());
			});
			page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
			page.on('request', (r) => {
				const url = r.url();
				if (/^(data|blob):/.test(url) || url.startsWith(baseURL!)) return;
				const local = new URL(url).origin === new URL(baseURL!).origin;
				problems.push(`${local ? 'request outside the base path' : 'third-party request'}: ${url}`);
			});
			await use({ allow: (p) => allowed.push(p) });
			expect(
				problems.filter((p) => !allowed.some((a) => a.test(p))),
				'console errors, policy violations or third-party requests'
			).toEqual([]);
		},
		{ auto: true }
	]
});

export { expect };

export async function makePdf(labels: string[], opts: { form?: boolean } = {}): Promise<Buffer> {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	for (const label of labels)
		doc.addPage([400, 560]).drawText(label, { x: 40, y: 480, size: 24, font });
	if (opts.form) {
		const form = doc.getForm();
		form
			.createTextField('full_name')
			.addToPage(doc.getPage(0), { x: 40, y: 400, width: 240, height: 24 });
		form
			.createCheckBox('agree')
			.addToPage(doc.getPage(0), { x: 40, y: 360, width: 16, height: 16 });
	}
	return Buffer.from(await doc.save());
}

/** A colourful RGBA PNG built from raw bytes (no image library needed). */
export function makePng(width: number, height: number): Buffer {
	const stride = width * 4 + 1;
	const raw = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * stride + 1 + x * 4;
			const inside =
				(x - width / 2) ** 2 + (y - height / 2) ** 2 < (Math.min(width, height) / 3) ** 2;
			raw[i] = inside ? 220 : Math.round((x / width) * 255);
			raw[i + 1] = inside ? 60 : Math.round((y / height) * 255);
			raw[i + 2] = inside ? 40 : 160;
			raw[i + 3] = 255;
		}
	}
	const chunk = (type: string, data: Buffer) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(body));
		return Buffer.concat([len, body, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/** Render text with the browser's own canvas, for OCR tests. */
export async function textImage(page: Page, text: string): Promise<Buffer> {
	const dataUrl = await page.evaluate((t) => {
		const c = document.createElement('canvas');
		c.width = 1000;
		c.height = 260;
		const x = c.getContext('2d')!;
		x.fillStyle = '#ffffff';
		x.fillRect(0, 0, c.width, c.height);
		x.fillStyle = '#000000';
		x.font = 'bold 72px Arial, Helvetica, sans-serif';
		x.fillText(t, 40, 160);
		return c.toDataURL('image/png');
	}, text);
	return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}

export const pdfFile = (name: string, buffer: Buffer) => ({
	name,
	mimeType: 'application/pdf',
	buffer
});
export const pngFile = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer });

export async function downloaded(d: Download): Promise<Buffer> {
	return readFileSync(await d.path());
}

export async function pageCount(pdf: Buffer): Promise<number> {
	return (await PDFDocument.load(pdf)).getPageCount();
}

/** A ZIP with stored (uncompressed) entries — enough to build Office documents in tests. */
export function makeZip(entries: Record<string, string | Buffer>): Buffer {
	const parts: Buffer[] = [];
	const central: Buffer[] = [];
	let offset = 0;
	for (const [name, content] of Object.entries(entries)) {
		const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
		const file = Buffer.from(name, 'utf8');
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6);
		local.writeUInt16LE(0x21, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(file.length, 26);
		parts.push(local, file, data);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(20, 4);
		entry.writeUInt16LE(20, 6);
		entry.writeUInt16LE(0x0800, 8);
		entry.writeUInt16LE(0x21, 14);
		entry.writeUInt32LE(crc, 16);
		entry.writeUInt32LE(data.length, 20);
		entry.writeUInt32LE(data.length, 24);
		entry.writeUInt16LE(file.length, 28);
		entry.writeUInt32LE(offset, 42);
		central.push(entry, file);
		offset += 30 + file.length + data.length;
	}
	const dir = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Object.keys(entries).length, 8);
	end.writeUInt16LE(Object.keys(entries).length, 10);
	end.writeUInt32LE(dir.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, dir, end]);
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A small Word document carrying the usual hidden metadata (authors, company, rsids). */
export function makeDocx(text = 'Hello from Tiffin'): Buffer {
	return makeZip({
		'[Content_Types].xml':
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>',
		'_rels/.rels':
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>',
		'docProps/core.xml':
			'<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Priya K</dc:creator><cp:lastModifiedBy>Ravi S</cp:lastModifiedBy></cp:coreProperties>',
		'docProps/app.xml':
			'<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>Acme Pvt Ltd</Company><TotalTime>42</TotalTime></Properties>',
		'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p w:rsidR="00A1B2C3"><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
	});
}
