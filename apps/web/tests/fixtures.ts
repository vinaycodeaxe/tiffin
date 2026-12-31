import { readdirSync, readFileSync } from 'node:fs';
import { crc32, deflateSync, inflateRawSync } from 'node:zlib';
import { test as base, expect, type Download, type Locator, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { packsUrl } from '../site.config.js';

/**
 * The build's declared model host (PACKS_URL on another site): the one origin besides baseURL allowed. Tests
 * never download from it: tests/pack-host.ts answers it from local copies.
 */
const packsOrigin = URL.canParse(packsUrl) ? new URL(packsUrl).origin : null;

interface Guard {
	/** Ignore console errors matching this pattern for the current test. */
	allow(pattern: RegExp): void;
}

/**
 * `E2E_CODECS=linux` makes the browser report H.264, HEVC and AAC as unsupported, as Chromium and WebKit do on
 * Linux without the platform codecs — in the page and in its workers, whose entry scripts get the same stub.
 */
const linuxCodecs = process.env.E2E_CODECS === 'linux';
const LINUX_CODECS = `(() => {
	const proprietary = (codec) => /^(avc[13]|hev1|hvc1|mp4a)\\b/i.test(String(codec ?? ''));
	for (const name of ['VideoEncoder', 'VideoDecoder', 'AudioEncoder', 'AudioDecoder']) {
		const C = self[name];
		if (!C || !C.isConfigSupported) continue;
		const real = C.isConfigSupported.bind(C);
		C.isConfigSupported = (config) =>
			proprietary(config && config.codec) ? Promise.resolve({ supported: false, config }) : real(config);
	}
	if (self.MediaRecorder && MediaRecorder.isTypeSupported) {
		const real = MediaRecorder.isTypeSupported.bind(MediaRecorder);
		MediaRecorder.isTypeSupported = (type) => (/mp4|avc|aac/i.test(type) ? false : real(type));
	}
})();
`;

/**
 * Run `code` at the top of every worker the app starts (their entry scripts get it prepended). Needs service
 * workers blocked (`serviceWorkers: 'block'`): a service worker would serve those scripts past the stub.
 */
export async function stubWorkers(page: Page, code: string): Promise<void> {
	await page.route(/\/_app\/immutable\/workers\/[^/]+\.js$/, async (route) => {
		const res = await route.fetch();
		await route.fulfill({ response: res, body: code + (await res.text()) });
	});
}

/**
 * Every test fails if the page logs an error, violates the CSP / Trusted Types,
 * or requests anything from another origin (except the declared model host) — Tiffin's core promise.
 */
export const test = base.extend<{ guard: Guard }>({
	// Navigation waits until the app has hydrated, so interactions never race the framework.
	page: async ({ page }, use) => {
		if (linuxCodecs) {
			await page.addInitScript(LINUX_CODECS);
			await stubWorkers(page, LINUX_CODECS);
		}
		const ready = () => page.locator('html[data-ready]').waitFor({ state: 'attached' });
		const goto = page.goto.bind(page);
		page.goto = async (url, options) => {
			const res = await goto(url, options);
			await ready();
			return res;
		};
		const reload = page.reload.bind(page);
		page.reload = async (options) => {
			const res = await reload(options);
			await ready();
			return res;
		};
		await use(page);
	},
	guard: [
		async ({ page, baseURL }, use) => {
			const problems: string[] = [];
			// Not a fault: a size changed while the browser told about sizes, so the rest follows in the next frame.
			const allowed = [/ResizeObserver loop completed with undelivered notifications/];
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
				if (packsOrigin && new URL(url).origin === packsOrigin) return;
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

/** The build file with this text in it: code that a tool loads after its page. */
export function codeWith(text: string): string {
	const chunks = 'build/_app/immutable/chunks';
	const file = readdirSync(chunks).find((f) =>
		readFileSync(`${chunks}/${f}`, 'utf8').includes(text)
	);
	expect(file, `"${text}" in the build`).toBeTruthy();
	return `**/_app/immutable/chunks/${file}`;
}

/** The PDF writer: what most PDF tools wait for. */
export const PDF_WRITER = 'NoSuchFieldError';

/** Holds these files back. Call the result to let them come. */
export async function holdBack(page: Page, files: string): Promise<() => void> {
	let arrive!: () => void;
	const held = new Promise<void>((done) => (arrive = done));
	await page.route(files, async (route) => {
		await held;
		await route.continue();
	});
	return arrive;
}

/** By how many pixels the page is wider than its window. `innerWidth` can't tell: on phones it grows with the page. */
export const overflow = (page: Page) =>
	page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		return scrollWidth - clientWidth;
	});

/** Unlike intersection with the viewport, this excludes the sticky header and phone tabs. */
export async function inReach(control: Locator) {
	await expect(control).toBeVisible();
	await expect
		.poll(() =>
			control.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const top = document.querySelector('header.top')!.getBoundingClientRect().bottom;
				const bottom =
					document.querySelector('nav[aria-label="Quick links"]')!.getBoundingClientRect().top ||
					innerHeight;
				const { clientWidth } = document.documentElement;
				return r.top >= top && r.bottom <= bottom && r.left >= 0 && r.right <= clientWidth;
			})
		)
		.toBe(true);
}

async function open(details: Locator) {
	if (!(await details.evaluate((el: HTMLDetailsElement) => el.open)))
		await details.locator('summary').click();
}

/** Pinning and copying the link are in the menu beside a tool's breadcrumbs. */
export async function openToolMenu(page: Page) {
	await open(page.locator('main .toolbar details'));
}

/** Sharing, saving as a recipe, the public link and other tools are under More in the results. */
export async function openMore(results: Locator) {
	await open(results.locator('details.after'));
}

/** Let focus scrolling start before measuring a tool's menu, partly covered by the sticky header. */
export async function showToolShortcuts(page: Page) {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		scrollTo({ top: 0, behavior: 'instant' });
	});
	await inReach(page.locator('main .toolbar summary'));
}

/** Track only URLs actually used for downloads, not thumbnails or test image decoders. */
export async function activeDownloads(page: Page) {
	const active = await page.evaluateHandle(() => {
		const urls = new Set<string>();
		document.addEventListener(
			'click',
			(event) => {
				const link = event.target;
				if (link instanceof HTMLAnchorElement && link.download && link.protocol === 'blob:')
					urls.add(link.href);
			},
			true
		);
		const release = URL.revokeObjectURL.bind(URL);
		URL.revokeObjectURL = (url) => {
			urls.delete(url);
			release(url);
		};
		return () => urls.size;
	});
	return () => active.evaluate((size) => size());
}

/** Capture only this tab's clipboard writes without OS permissions or cross-test races. */
/**
 * Holds back the page's animation frames. PDF.js draws in them, so a page is still being drawn when the next change
 * comes, as on a slow device. Call it before the page opens.
 */
export async function holdFrames(page: Page) {
	await page.addInitScript(() => {
		const request = window.requestAnimationFrame.bind(window);
		const held: FrameRequestCallback[] = [];
		window.requestAnimationFrame = (draw) => {
			document.documentElement.dataset.held = String(held.push(draw));
			return 0;
		};
		window.addEventListener('release', () => {
			window.requestAnimationFrame = request;
			held.forEach((draw) => request(draw));
		});
	});
	return {
		held: async () => Number(await page.locator('html').getAttribute('data-held')),
		release: () => page.evaluate(() => void window.dispatchEvent(new Event('release')))
	};
}

export async function captureClipboard(page: Page) {
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', {
			value: {
				writeText(text: string) {
					document.documentElement.dataset.clipboard = text;
					return Promise.resolve();
				}
			}
		});
	});
	return () => page.locator('html').getAttribute('data-clipboard');
}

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

/** A printed page for OCR tests: each text at its place, on its baseline. The sheet can have borders, and lie askew by some degrees. */
export async function printedPage(
	page: Page,
	[width, height]: [number, number],
	texts: [text: string, x: number, y: number][],
	borders: [x: number, y: number, width: number, height: number][] = [],
	askew = 0
): Promise<Buffer> {
	const dataUrl = await page.evaluate(
		({ width, height, texts, borders, askew }) => {
			const c = document.createElement('canvas');
			c.width = width;
			c.height = height;
			const x = c.getContext('2d')!;
			x.fillStyle = '#ffffff';
			x.fillRect(0, 0, width, height);
			x.translate(width / 2, height / 2);
			x.rotate((askew * Math.PI) / 180);
			x.translate(-width / 2, -height / 2);
			x.fillStyle = '#000000';
			x.font = '26px Arial, Helvetica, sans-serif';
			for (const [text, left, top] of texts) x.fillText(text, left, top);
			for (const border of borders) x.fillRect(...border);
			return c.toDataURL('image/png');
		},
		{ width, height, texts, borders, askew }
	);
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

/** Read every entry of a ZIP (stored or deflated), e.g. to inspect a produced .docx. */
export function readZip(zip: Buffer): Record<string, Buffer> {
	const out: Record<string, Buffer> = {};
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	const count = zip.readUInt16LE(end + 10);
	let p = zip.readUInt32LE(end + 16);
	for (let i = 0; i < count; i++) {
		const method = zip.readUInt16LE(p + 10);
		const size = zip.readUInt32LE(p + 20);
		const nameLength = zip.readUInt16LE(p + 28);
		const extra = zip.readUInt16LE(p + 30);
		const comment = zip.readUInt16LE(p + 32);
		const local = zip.readUInt32LE(p + 42);
		const name = zip.toString('utf8', p + 46, p + 46 + nameLength);
		const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
		const data = zip.subarray(start, start + size);
		out[name] = method === 8 ? inflateRawSync(data) : Buffer.from(data);
		p += 46 + nameLength + extra + comment;
	}
	return out;
}

/** A one-page report: a title, a paragraph, a heading and a three-column table. */
export async function makeReportPdf(): Promise<Buffer> {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const page = doc.addPage([595, 842]);
	page.drawText('Quarterly report', { x: 72, y: 760, size: 24, font: bold });
	[
		'Sales grew strongly this quarter across all regions,',
		'led by our new stores in Pune and Delhi.'
	].forEach((t, i) => page.drawText(t, { x: 72, y: 720 - i * 15, size: 11, font }));
	page.drawText('Results by city', { x: 72, y: 670, size: 16, font: bold });
	[
		['City', 'Revenue', 'Growth'],
		['Pune', '1,200', '12%'],
		['Delhi', '950', '8%']
	].forEach((row, r) =>
		row.forEach((cell, c) =>
			page.drawText(cell, {
				x: 72 + c * 150,
				y: 640 - r * 16,
				size: 11,
				font: r === 0 ? bold : font
			})
		)
	);
	return Buffer.from(await doc.save());
}

/** An RGB PNG drawn pixel by pixel. */
export function pngFrom(
	width: number,
	height: number,
	pixel: (x: number, y: number) => [number, number, number]
): Buffer {
	const stride = width * 3 + 1;
	const raw = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * stride + 1 + x * 3);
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
	ihdr[9] = 2;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/** A phone-style photo: a tilted sheet with lines of "text" on a dark desk. */
export function documentPhoto(width = 600, height = 450): Buffer {
	const corners: [number, number][] = [
		[0.2 * width, 0.12 * height],
		[0.82 * width, 0.2 * height],
		[0.76 * width, 0.9 * height],
		[0.14 * width, 0.82 * height]
	];
	const inside = (x: number, y: number) =>
		corners.every(([ax, ay], i) => {
			const [bx, by] = corners[(i + 1) % 4]!;
			return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
		});
	return pngFrom(width, height, (x, y) => {
		if (!inside(x, y)) return [70, 55, 45];
		return Math.floor(y / 12) % 3 === 0 && x % 40 < 30 ? [30, 30, 30] : [228, 226, 220];
	});
}

const pngOf = (dataUrl: string) => Buffer.from(dataUrl.split(',')[1]!, 'base64');

/** A phone photo of a blue-ink signature on unevenly lit paper, with a speck of dust. */
export async function signaturePhoto(page: Page): Promise<Buffer> {
	return pngOf(
		await page.evaluate(() => {
			const c = document.createElement('canvas');
			c.width = 900;
			c.height = 500;
			const g = c.getContext('2d')!;
			const bg = g.createLinearGradient(0, 0, c.width, c.height);
			bg.addColorStop(0, '#f3f1ec');
			bg.addColorStop(1, '#c9c4ba');
			g.fillStyle = bg;
			g.fillRect(0, 0, c.width, c.height);
			g.strokeStyle = '#22378c';
			g.lineWidth = 7;
			g.lineCap = 'round';
			g.lineJoin = 'round';
			g.beginPath();
			g.moveTo(120, 320);
			g.bezierCurveTo(160, 120, 230, 120, 250, 300);
			g.bezierCurveTo(270, 380, 320, 160, 380, 250);
			g.bezierCurveTo(430, 330, 470, 190, 540, 260);
			g.bezierCurveTo(600, 320, 650, 220, 760, 280);
			g.stroke();
			g.beginPath();
			g.moveTo(150, 360);
			g.quadraticCurveTo(450, 330, 780, 350);
			g.stroke();
			g.fillStyle = '#333333';
			g.fillRect(60, 60, 2, 2);
			return c.toDataURL('image/png');
		})
	);
}

/** A drawn, front-facing head-and-shoulders portrait against a plain wall. */
export async function facePhoto(page: Page): Promise<Buffer> {
	return pngOf(
		await page.evaluate(() => {
			const c = document.createElement('canvas');
			c.width = 600;
			c.height = 800;
			const g = c.getContext('2d')!;
			const wall = g.createLinearGradient(0, 0, 0, c.height);
			wall.addColorStop(0, '#9fb3c6');
			wall.addColorStop(1, '#7f95ab');
			g.fillStyle = wall;
			g.fillRect(0, 0, c.width, c.height);
			const e = (x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient) => {
				g.beginPath();
				g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
				g.fillStyle = fill;
				g.fill();
			};
			e(300, 860, 280, 230, '#1f2d48');
			g.fillStyle = '#c98f6b';
			g.fillRect(252, 500, 96, 160);
			e(300, 300, 152, 178, '#2b1d14');
			e(183, 365, 20, 34, '#c4896a');
			e(417, 365, 20, 34, '#c4896a');
			const skin = g.createRadialGradient(290, 340, 20, 300, 370, 170);
			skin.addColorStop(0, '#f0c4a2');
			skin.addColorStop(1, '#c78d69');
			e(300, 368, 120, 152, skin);
			g.save();
			g.beginPath();
			g.rect(0, 0, c.width, 290);
			g.clip();
			e(300, 262, 130, 78, '#2b1d14');
			g.restore();
			g.lineCap = 'round';
			g.strokeStyle = '#3a271b';
			g.lineWidth = 9;
			g.beginPath();
			g.moveTo(222, 322);
			g.quadraticCurveTo(250, 306, 278, 320);
			g.stroke();
			g.beginPath();
			g.moveTo(322, 320);
			g.quadraticCurveTo(350, 306, 378, 322);
			g.stroke();
			for (const x of [250, 350]) {
				e(x, 350, 24, 12, '#f8f6f2');
				e(x, 350, 10, 10, '#4a2f1d');
				e(x, 350, 4.5, 4.5, '#0b0806');
				e(x + 3, 347, 2, 2, '#ffffff');
				g.strokeStyle = '#2a1a12';
				g.lineWidth = 3;
				g.beginPath();
				g.ellipse(x, 350, 24, 12, 0, Math.PI, Math.PI * 2);
				g.stroke();
			}
			const nose = g.createLinearGradient(285, 0, 315, 0);
			nose.addColorStop(0, 'rgba(150, 95, 65, 0.45)');
			nose.addColorStop(0.5, 'rgba(150, 95, 65, 0)');
			nose.addColorStop(1, 'rgba(150, 95, 65, 0.45)');
			g.fillStyle = nose;
			g.fillRect(285, 350, 30, 60);
			e(289, 414, 7, 4, '#8a5a40');
			e(311, 414, 7, 4, '#8a5a40');
			e(300, 462, 36, 10, '#b4535b');
			g.strokeStyle = '#7d3138';
			g.lineWidth = 2;
			g.beginPath();
			g.moveTo(266, 462);
			g.quadraticCurveTo(300, 468, 334, 462);
			g.stroke();
			return c.toDataURL('image/png');
		})
	);
}

/** Decode an image in the page and report its size and a few pixels. */
export async function inspectImage(
	page: Page,
	data: Buffer,
	mime: string,
	points: [number, number][] = []
): Promise<{
	width: number;
	height: number;
	pixels: number[][];
	opaque: number;
	inkRgb: number[];
}> {
	return page.evaluate(
		async ({ b64, mime, points }) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const bmp = await createImageBitmap(new Blob([bytes], { type: mime }), {
				premultiplyAlpha: 'none'
			});
			const c = document.createElement('canvas');
			c.width = bmp.width;
			c.height = bmp.height;
			const g = c.getContext('2d')!;
			g.drawImage(bmp, 0, 0);
			const d = g.getImageData(0, 0, c.width, c.height).data;
			let opaque = 0;
			const sum: [number, number, number] = [0, 0, 0];
			for (let i = 0; i < d.length; i += 4) {
				if (d[i + 3]! > 200) {
					opaque++;
					sum[0] += d[i]!;
					sum[1] += d[i + 1]!;
					sum[2] += d[i + 2]!;
				}
			}
			return {
				width: c.width,
				height: c.height,
				pixels: points.map(([x, y]) => [
					...d.subarray((y * c.width + x) * 4, (y * c.width + x) * 4 + 4)
				]),
				opaque,
				inkRgb: sum.map((v) => Math.round(v / Math.max(1, opaque)))
			};
		},
		{ b64: data.toString('base64'), mime, points }
	);
}

/** Width and height from a JPEG's frame header. */
export function jpegSize(jpg: Buffer): { width: number; height: number } {
	let pos = 2;
	while (pos + 9 < jpg.length) {
		const marker = jpg[pos + 1]!;
		const len = jpg.readUInt16BE(pos + 2);
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
			return { height: jpg.readUInt16BE(pos + 5), width: jpg.readUInt16BE(pos + 7) };
		pos += 2 + len;
	}
	throw new Error('No JPEG frame header');
}

/**
 * Drag across an element, from and to fractions of its box. Phones get real touch input in
 * Chromium (so `touch-action` and scrolling behave as on a device); everything else uses the mouse.
 */
export async function dragAcross(
	page: Page,
	target: Locator,
	from: [number, number],
	to: [number, number]
): Promise<void> {
	// Centre it, clear of the fixed header and the phone's bottom navigation.
	await target.evaluate(async (el) => {
		el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	});
	const b = (await target.boundingBox())!;
	const at = (t: number) => ({
		x: b.x + b.width * (from[0] + (to[0] - from[0]) * t),
		y: b.y + b.height * (from[1] + (to[1] - from[1]) * t)
	});
	const steps = 8;
	const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
	if (touch && page.context().browser()?.browserType().name() === 'chromium') {
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
		for (let i = 1; i <= steps; i++)
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [at(i / steps)]
			});
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await cdp.detach();
		return;
	}
	await page.mouse.move(at(0).x, at(0).y);
	await page.mouse.down();
	for (let i = 1; i <= steps; i++) await page.mouse.move(at(i / steps).x, at(i / steps).y);
	await page.mouse.up();
}
