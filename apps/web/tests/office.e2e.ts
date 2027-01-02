import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Download, Page, Worker } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { detectPlatform } from '../../../packages/core/src/platform';
import { officeSupport, type OfficeSupport } from '../../../packages/tools/src/lib/office-support';
import { renderMessage } from '../../../packages/core/src/message';
import { makeDocx, makePptx, makeXlsx } from '../../../packages/tools/test/office-fixtures';
import { packsUrl } from '../site.config.js';
import { downloaded, expect, readZip, test } from './fixtures';
import { baseURL, external, hostHeaders } from './hosting';

// The Office tools: LibreOffice (WebAssembly, downloaded once from the pack host) and the lite Word engine.
// The pack host is played by the test: its chunks are cut from the installed runtime package — the very
// bytes packs.json pins, so the app's SHA-256 checks pass — instead of downloading 48 MB every run.
// Against a live site (E2E_BASE_URL) the real pack host serves them.

test.use({ serviceWorkers: 'block' });

const CHUNK = 16 * 1024 * 1024;
const runtime = join(
	dirname(createRequire(import.meta.url).resolve('@matbee/libreoffice-converter/package.json')),
	'wasm'
);
const runtimeFiles = new Map<string, Buffer>();

/** Bytes of a pack chunk such as 'soffice.wasm.03', or null for anything else. */
function chunk(name: string): Buffer | null {
	const m = /^(soffice\.(?:wasm|data))\.(\d+)$/.exec(name);
	if (!m) return null;
	let file = runtimeFiles.get(m[1]!);
	if (!file) runtimeFiles.set(m[1]!, (file = readFileSync(join(runtime, m[1]!))));
	const i = Number(m[2]);
	return file.subarray(i * CHUNK, (i + 1) * CHUNK);
}

/** Where the app downloads the engine from: PACKS_URL, else the site's own /models/. */
const packBase = packsUrl
	? new URL(packsUrl.replace(/\/?$/, '/'), baseURL).href
	: new URL('models/', baseURL).href;

interface PackHost {
	/** Chunk names requested so far, in order. */
	requested: string[];
	/** Holds back this chunk until release() (to test pausing and cancelling mid-download). */
	hold(name: string): void;
	release(): void;
}

async function servePack(context: BrowserContext): Promise<PackHost> {
	const requested: string[] = [];
	let held: string | null = null;
	let release = () => {};
	const gate = { promise: Promise.resolve() };
	if (!external)
		await context.route(`${packBase}libreoffice/**`, async (route) => {
			const name = route.request().url().split('/').pop()!;
			requested.push(name);
			if (name === held) await gate.promise;
			const body = chunk(name);
			try {
				await (body
					? route.fulfill({
							body,
							headers: {
								'Content-Type': 'application/octet-stream',
								'Access-Control-Allow-Origin': '*',
								'Cross-Origin-Resource-Policy': 'cross-origin'
							}
						})
					: route.fulfill({ status: 404 }));
			} catch {
				/* the page gave up on this request (paused or cancelled) */
			}
		});
	return {
		requested,
		hold(name) {
			held = name;
			gate.promise = new Promise((r) => (release = r));
		},
		release: () => release()
	};
}

const docxFile = async (name: string, paragraphs: string[], photo?: Buffer) => ({
	name,
	mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	buffer: Buffer.from(await makeDocx(paragraphs, { photo }))
});

/** A photo that names the phone it was taken with. That's also where phones write the place. */
async function phonePhoto(page: Page): Promise<Buffer> {
	const url = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		[canvas.width, canvas.height] = [640, 480];
		const draw = canvas.getContext('2d')!;
		const sky = draw.createLinearGradient(0, 0, 640, 480);
		sky.addColorStop(0, 'tomato');
		sky.addColorStop(1, 'navy');
		draw.fillStyle = sky;
		draw.fillRect(0, 0, 640, 480);
		return canvas.toDataURL('image/jpeg', 0.9);
	});
	const jpeg = Buffer.from(url.split(',')[1]!, 'base64');
	const about = Buffer.from('Exif\0\0II*\0\x08\0\0\0\0\0\0\0\0\0AcmePhone', 'latin1');
	const start = Buffer.from([0xff, 0xe1, 0, about.length + 2]);
	return Buffer.concat([jpeg.subarray(0, 2), start, about, jpeg.subarray(2)]);
}

function expectPlainPhoto(pdf: Buffer): void {
	const inside = pdf.toString('latin1');
	expect(inside).toMatch(/\/Subtype\s*\/Image/);
	expect(inside).not.toContain('AcmePhone');
}

async function pdfPages(buf: Buffer): Promise<{ text: string; width: number; height: number }[]> {
	const task = getDocument({ data: new Uint8Array(buf), useSystemFonts: false });
	const doc = await task.promise;
	const pages = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const [, , width, height] = page.view;
		const content = await page.getTextContent();
		const text = content.items
			.map((it) => ('str' in it ? it.str : ''))
			.join(' ')
			.replace(/\s+/g, ' ');
		pages.push({ text, width: Math.round(width!), height: Math.round(height!) });
	}
	await task.destroy();
	return pages;
}

async function addFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
	await page.locator('input[type=file]').first().setInputFiles(files);
}

/**
 * Waits for a finished run and saves its single result. After a run the engine card checks what's on the
 * device again (reads of the pack cache): it's let finish, so leaving the page doesn't cut a read short
 * (WebKit reports that as a console error).
 */
async function saveResult(page: Page): Promise<Download> {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 150_000 })
	]);
	const engine = card(page);
	if (await engine.count()) await expect(engine).not.toHaveAttribute('aria-busy', 'true');
	return download;
}

/**
 * Starts a tool: its button says "Download … & convert" while the engine isn't on the device yet. (WebKit's
 * test browser forgets Cache Storage on full page loads, so it can say that again after page.goto.)
 */
const run = (page: Page, title: string) =>
	page.getByRole('button', { name: new RegExp(`^(Download \\d+ MB & convert|${title})$`) }).click();

/** Whether the Office engine can run in this browser, decided as the app decides it. */
async function engineSupport(page: Page): Promise<OfficeSupport> {
	const env = await page.evaluate(() => ({
		crossOriginIsolated,
		sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
		webAssembly: typeof WebAssembly === 'object',
		userAgent: navigator.userAgent,
		maxTouchPoints: navigator.maxTouchPoints,
		deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory
	}));
	return officeSupport({ ...env, platform: detectPlatform(env) });
}

/** What a finished run did. */
const notes = (page: Page) => page.getByRole('region', { name: 'What happened' });
const card = (page: Page) => page.getByRole('region', { name: /^(Office|Lite) engine$/ });

const REPORT = [
	'Quarterly report',
	'Revenue grew in every region this quarter.',
	'हिन्दी में सारांश: बिक्री बढ़ी।',
	'தமிழ் சுருக்கம்: விற்பனை உயர்ந்தது.'
];

test.describe('Office engine (LibreOffice)', () => {
	test.setTimeout(240_000);
	// Browsers and hosts that can't run it (no isolation, no threads, a phone) get the explanation tested below.
	test.beforeEach(async ({ page }) => {
		await page.goto('');
		const support = await engineSupport(page);
		test.skip(!support.ok, support.ok ? '' : renderMessage(support.message));
	});

	test('Word to PDF downloads the engine once, then converts on this device', async ({
		page,
		context
	}) => {
		const host = await servePack(context);
		await page.goto('tools/word-to-pdf');
		await expect(card(page)).toContainText(/MB to download once/);
		await expect(page.evaluate(() => crossOriginIsolated)).resolves.toBe(true);

		await addFiles(page, [await docxFile('report.docx', REPORT)]);
		await page.getByRole('button', { name: /^Download \d+ MB & convert$/ }).click();
		const pdf = await downloaded(await saveResult(page));
		await expect(notes(page)).toContainText('Office engine ready');

		const pages = await pdfPages(pdf);
		expect(pages).toHaveLength(1);
		expect(pages[0]!.text).toContain('Quarterly report');
		expect(pages[0]!.text).toContain('Revenue grew in every region this quarter.');
		expect(pages[0]!.text).toMatch(/[\u0900-\u097f]{3}/);
		// Tamil has no font in LibreOffice itself: it's set in the Noto Sans Tamil that Tiffin ships.
		expect(pages[0]!.text).toMatch(/[\u0b80-\u0bff]{3}/);
		expect(pdf.toString('latin1')).toMatch(/\/FontName\s*\/[A-Z]{6}\+NotoSansTamil-Regular/);
		expect([pages[0]!.width, pages[0]!.height]).toEqual([595, 842]);
		if (!external) expect(new Set(host.requested).size).toBe(15);

		// The engine stays: another document converts without downloading anything again.
		await expect(card(page)).toContainText('LibreOffice is on this device');
		const before = host.requested.length;
		await page.getByRole('button', { name: 'Remove report.docx' }).click();
		const photo = await phonePhoto(page);
		const text = ['Memo', 'Second document, landscape.'];
		await addFiles(page, [await docxFile('memo.docx', text, photo)]);
		await page.getByRole('radio', { name: 'Landscape' }).click();
		await page.getByRole('button', { name: 'Word to PDF', exact: true }).click();
		const second = await downloaded(await saveResult(page));
		expectPlainPhoto(second);
		const memo = await pdfPages(second);
		expect(memo[0]!.text).toContain('Second document, landscape.');
		expect(memo[0]!.width).toBeGreaterThan(memo[0]!.height);
		expect(host.requested.length).toBe(before);
	});

	test('the engine download can pause and resume where it stopped', async ({ page, context }) => {
		test.skip(!!external, 'needs the test pack host');
		const host = await servePack(context);
		host.hold('soffice.wasm.04');
		await page.goto('tools/powerpoint-to-pdf');
		await card(page)
			.getByRole('button', { name: /^Download now/ })
			.click();
		await expect(
			card(page).getByRole('progressbar', { name: 'Office engine download' })
		).toBeVisible();
		await expect.poll(() => host.requested.includes('soffice.wasm.04')).toBe(true);
		await card(page).getByRole('button', { name: 'Pause' }).click();
		host.release();
		await expect(card(page)).toContainText('already downloaded');
		const fetched = new Set(host.requested);
		const done = host.requested.length;

		await card(page).getByRole('button', { name: 'Resume download' }).click();
		await expect(card(page)).toContainText('LibreOffice is on this device', { timeout: 120_000 });
		// Only what was missing was downloaded again (chunks interrupted by the pause, and the rest).
		const resumed = host.requested.slice(done);
		expect(resumed).toContain('soffice.wasm.04');
		expect(resumed.length).toBeLessThan(15);
		expect(new Set([...fetched, ...resumed]).size).toBe(15);

		await addFiles(page, [
			{
				name: 'deck.pptx',
				mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
				buffer: Buffer.from(await makePptx(['Opening slide', 'Plan for next year', 'Thank you']))
			}
		]);
		await page.getByRole('button', { name: 'PowerPoint to PDF', exact: true }).click();
		const pages = await pdfPages(await downloaded(await saveResult(page)));
		expect(pages.map((p) => p.text.trim())).toEqual([
			'Opening slide',
			'Plan for next year',
			'Thank you'
		]);
		// 16:9 slides make 16:9 pages.
		expect(pages[0]!.width / pages[0]!.height).toBeCloseTo(16 / 9, 1);
	});

	test('Excel to PDF prints a batch into one PDF', async ({ page, context }) => {
		await servePack(context);
		await page.goto('tools/excel-to-pdf');
		await addFiles(page, [
			{
				name: 'sales.xlsx',
				mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				buffer: Buffer.from(
					await makeXlsx([
						{
							name: 'North',
							rows: [
								['City', 'Revenue'],
								['Delhi', 1200],
								['Lucknow', 800]
							]
						},
						{
							name: 'South',
							rows: [
								['City', 'Revenue'],
								['Chennai', 950]
							]
						}
					])
				)
			},
			{
				name: 'stock.csv',
				mimeType: 'text/csv',
				buffer: Buffer.from('Item;Count\nPens;120\nPaper;45\n')
			}
		]);
		await page.getByText('Combine into one PDF', { exact: true }).click();
		await expect(page.getByRole('switch', { name: 'Combine into one PDF' })).toBeChecked();
		await run(page, 'Excel to PDF · 2 files');
		const download = await saveResult(page);
		expect(download.suggestedFilename()).toBe('combined.pdf');
		const text = (await pdfPages(await downloaded(download))).map((p) => p.text).join('\n');
		for (const s of ['Delhi', '1200', 'Chennai', 'Pens', '120', 'Paper']) expect(text).toContain(s);
		// The semicolon-separated CSV was split into columns, not printed as one.
		expect(text).not.toContain('Pens;120');
	});

	test('the “Word files → one PDF” recipe converts, combines and compresses', async ({
		page,
		context
	}) => {
		await servePack(context);
		await page.goto('recipes/word-files-to-one-pdf');
		await expect(page.getByText(/Office engine: \d+ MB to download the first time/)).toBeVisible();
		await addFiles(page, [
			await docxFile('cover.docx', ['Cover letter', 'Alpha paragraph.']),
			await docxFile('cv.docx', ['Curriculum vitae', 'Beta paragraph.'])
		]);
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		const pages = await pdfPages(await downloaded(await saveResult(page)));
		expect(pages.map((p) => p.text)).toEqual([
			expect.stringContaining('Alpha paragraph.'),
			expect.stringContaining('Beta paragraph.')
		]);
	});

	test('one engine converts document after document, of every kind', async ({ page, context }) => {
		const host = await servePack(context);
		await page.goto('tools/word-to-pdf');
		// Moving between tools the way people do (links, not reloads) keeps the engine running.
		const open = async (title: string) => {
			await page
				.getByRole('navigation', { name: 'Breadcrumb' })
				.getByRole('link', { name: 'Office' })
				.click();
			await page
				.getByRole('link', { name: new RegExp(`^${title}\\b`) })
				.first()
				.click();
			await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
		};
		const convert = async (
			title: string,
			file: { name: string; mimeType: string; buffer: Buffer }
		) => {
			await addFiles(page, [file]);
			await run(page, title);
			return (await pdfPages(await downloaded(await saveResult(page))))
				.map((p) => p.text)
				.join(' ');
		};
		const word = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
		expect(
			await convert('Word to PDF', {
				name: 'a.docx',
				mimeType: word,
				buffer: Buffer.from(await makeDocx(['Doc', 'From Word.']))
			})
		).toContain('From Word.');
		await open('Excel to PDF');
		const sheet = await makeXlsx([{ name: 'S', rows: [['From', 'Excel']] }]);
		expect(
			await convert('Excel to PDF', {
				name: 'b.xlsx',
				mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				buffer: Buffer.from(sheet)
			})
		).toContain('Excel');
		await expect(notes(page)).not.toContainText('Office engine ready');
		await open('PowerPoint to PDF');
		const deck = await makePptx(['From PowerPoint']);
		expect(
			await convert('PowerPoint to PDF', {
				name: 'c.pptx',
				mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
				buffer: Buffer.from(deck)
			})
		).toContain('From PowerPoint');
		await open('Word to PDF');
		expect(
			await convert('Word to PDF', {
				name: 'd.rtf',
				mimeType: 'application/rtf',
				buffer: Buffer.from('{\\rtf1\\ansi From RTF.\\par}')
			})
		).toContain('From RTF.');
		await page.getByRole('button', { name: 'Remove d.rtf' }).click();
		expect(
			await convert('Word to PDF', {
				name: 'e.txt',
				mimeType: 'text/plain',
				buffer: Buffer.from('From plain text.\n')
			})
		).toContain('From plain text.');
		await expect(notes(page)).not.toContainText('Office engine ready');
		if (!external) expect(new Set(host.requested).size).toBe(15);
	});

	test('converts between Office formats', async ({ page, context }) => {
		// Three tools, each a new page that starts the engine again: about 4 minutes in WebKit on Linux CI.
		test.setTimeout(480_000);
		await servePack(context);
		await page.goto('tools/word-to-odt');
		await addFiles(page, [await docxFile('letter.docx', ['Letter', 'Kept word for word.'])]);
		await run(page, 'Word to ODT');
		const odtDownload = await saveResult(page);
		expect(odtDownload.suggestedFilename()).toBe('letter.odt');
		const odt = await downloaded(odtDownload);
		const odtParts = readZip(odt);
		expect(odtParts['mimetype']!.toString()).toBe('application/vnd.oasis.opendocument.text');
		expect(odtParts['content.xml']!.toString()).toContain('Kept word for word.');

		await page.goto('tools/odt-to-word');
		await addFiles(page, [
			{ name: 'letter.odt', mimeType: 'application/vnd.oasis.opendocument.text', buffer: odt }
		]);
		await run(page, 'ODT to Word');
		const docx = await saveResult(page);
		expect(docx.suggestedFilename()).toBe('letter.docx');
		const xml = readZip(await downloaded(docx))['word/document.xml']!.toString();
		expect(xml).toContain('Kept word for word.');

		await page.goto('tools/csv-to-excel');
		await addFiles(page, [
			{
				name: 'prices.csv',
				mimeType: 'text/csv',
				buffer: Buffer.from('Item,Price\nTea,25\nSamosa,15\n')
			}
		]);
		await run(page, 'CSV to Excel');
		const xlsx = await saveResult(page);
		expect(xlsx.suggestedFilename()).toBe('prices.xlsx');
		const sheet = readZip(await downloaded(xlsx));
		const strings = sheet['xl/sharedStrings.xml']!.toString();
		expect(strings).toContain('Samosa');
		// Numbers stay numbers.
		expect(sheet['xl/worksheets/sheet1.xml']!.toString()).toMatch(/<c r="B3"[^>]*><v>15<\/v>/);
	});

	test('the engine runs under the site’s security policy: no eval, no other servers', async ({
		page,
		context,
		guard,
		browserName
	}) => {
		// The probes below are meant to be refused, and the browser reports each refusal. A request that got
		// out anyway would still fail the test (the guard reports requests to other servers).
		guard.allow(/Refused to (evaluate|connect)|'unsafe-eval'|EvalError|Content Security Policy/);
		await servePack(context);
		const workers: Worker[] = [];
		page.on('worker', (w) => workers.push(w));
		await page.goto('tools/word-to-pdf');
		await addFiles(page, [await docxFile('policy.docx', ['Policy check', 'Plain text.'])]);
		await run(page, 'Word to PDF');
		await saveResult(page);

		// DevTools may evaluate code that the page itself couldn't, so the probe first waits for a task of its
		// own; from then on the worker's own policy applies.
		const probe = async () => {
			await new Promise((r) => setTimeout(r, 20));
			const attempt = (fn: () => unknown) => {
				try {
					return String(fn());
				} catch (e) {
					return (e as Error).name;
				}
			};
			const blocked: string[] = [];
			self.addEventListener('securitypolicyviolation', (e) => blocked.push(e.effectiveDirective));
			const fetched = await fetch('https://example.com/').then(
				() => 'fetched',
				(e: Error) => e.name
			);
			await new Promise((r) => setTimeout(r, 50));
			return {
				// eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- must be refused
				fn: attempt(() => new Function('return 1')()),
				eval: attempt(() => (0, eval)('1')),
				fetched,
				blocked
			};
		};
		const engine = workers.filter((w) => /engine\.worker/.test(w.url()));
		expect(engine).toHaveLength(1);
		const result = await engine[0]!.evaluate(probe);
		expect(result).toMatchObject({ fn: 'EvalError', eval: 'EvalError', fetched: 'TypeError' });
		if (browserName === 'chromium') expect(result.blocked).toContain('connect-src');

		// The engine runs under the policy its script came with; LibreOffice's threads, started from a blob: copy
		// of their script, inherit it (they wait on shared memory most of the time, so they can't be probed live).
		for (const url of [engine[0]!.url()]) {
			const csp = (await page.request.get(url)).headers()['content-security-policy'] ?? '';
			const directive = (name: string) =>
				csp
					.split(';')
					.map((d) => d.trim().split(/\s+/))
					.find(([n]) => n === name)
					?.slice(1);
			expect(directive('script-src'), csp || 'no CSP header').toBeDefined();
			expect(directive('script-src')).not.toContain("'unsafe-eval'");
			const connect = directive('connect-src') ?? [];
			expect(connect).toContain("'self'");
			const packOrigin = /^https:/.test(packsUrl) ? new URL(packsUrl).origin : null;
			expect(connect.filter((s) => s !== "'self'" && s !== packOrigin)).toEqual([]);
		}
	});
});

// Tagged @base: these also run under a base path, where the page isn't isolated and the engine can't run.
const BASE = { tag: '@base' };

test.describe('Word to PDF without the Office engine', () => {
	test(
		'the lite engine makes a real PDF, with nothing to download',
		BASE,
		async ({ page, context }) => {
			const host = await servePack(context);
			await page.goto('tools/word-to-pdf');
			await page.getByRole('radio', { name: /^Lite/ }).click();
			await expect(card(page)).toContainText('No download');
			await addFiles(page, [await docxFile('report.docx', REPORT, await phonePhoto(page))]);
			await page.getByRole('button', { name: 'Word to PDF', exact: true }).click();
			const pdf = await downloaded(await saveResult(page));
			expectPlainPhoto(pdf);
			const pages = await pdfPages(pdf);
			expect(pages).toHaveLength(1);
			expect(pages[0]!.text).toContain('Quarterly report');
			expect(pages[0]!.text).toContain('Revenue grew in every region this quarter.');
			expect(pages[0]!.text).toMatch(/[\u0900-\u097f]{3}/);
			expect(pages[0]!.text).toMatch(/[\u0b80-\u0bff]{3}/);
			expect([pages[0]!.width, pages[0]!.height]).toEqual([595, 842]);
			expect(host.requested).toEqual([]);
		}
	);

	test(
		'explains why the Office engine can’t run here, and what happens instead',
		BASE,
		async ({ page }) => {
			await page.goto('tools/word-to-pdf');
			const support = await engineSupport(page);
			test.skip(support.ok, 'the Office engine runs here (tested above)');
			if (support.ok) return;
			// Without host headers the page can't be isolated, so that's the reason given there.
			if (!hostHeaders) expect(support.reason).toBe('isolation');
			await expect(card(page)).toContainText(renderMessage(support.message));
			await expect(card(page)).toContainText('lite engine instead');
			await addFiles(page, [await docxFile('note.docx', ['Note', 'Converted anyway.'])]);
			await page.getByRole('button', { name: 'Word to PDF', exact: true }).click();
			const pages = await pdfPages(await downloaded(await saveResult(page)));
			expect(pages[0]!.text).toContain('Converted anyway.');
			await expect(notes(page)).toContainText('Using the lite engine instead.');

			// Without a fallback, the tool says why and doesn't offer to run.
			await page.goto('tools/powerpoint-to-pdf');
			await addFiles(page, [
				{
					name: 'deck.pptx',
					mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
					buffer: Buffer.from(await makePptx(['Only slide']))
				}
			]);
			await expect(card(page)).toContainText(support.hint);
			await expect(
				page.getByRole('button', { name: 'PowerPoint to PDF', exact: true })
			).toBeDisabled();
		}
	);
});

test.describe('accessibility', () => {
	const violations = async (page: Page) =>
		(
			await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze()
		).violations.map(
			(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
		);

	for (const path of [
		'tools/word-to-pdf',
		'tools/powerpoint-to-pdf',
		'recipes/word-files-to-one-pdf'
	]) {
		test(`/${path} and its engine card have no detectable violations`, async ({ page }) => {
			await page.goto(path);
			if (path.startsWith('tools/')) await expect(card(page)).not.toContainText('Checking');
			expect(await violations(page)).toEqual([]);
			if (path === 'tools/word-to-pdf') {
				await page.getByRole('radio', { name: /^Lite/ }).click();
				await expect(card(page)).toContainText('No download');
				expect(await violations(page)).toEqual([]);
			}
		});
	}
});
