import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { degrees, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import type { Page } from '@playwright/test';
import {
	activeDownloads,
	downloaded,
	expect,
	makePdf,
	openMore,
	pdfFile,
	readZip,
	test
} from './fixtures';
import { pdfjsText } from './formats';

const rename = 'tools/batch-rename';
const duplicates = 'tools/duplicate-file-finder';
const storage = 'tools/folder-storage-report';
const inspect = 'tools/pdf-inspector';
const duplex = 'tools/duplex-scan-interleaver';
const annotate = 'tools/pdf-annotator';
const input = (page: Page) => page.locator('main input[type=file]').first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (name: string, content: string) => ({
	name,
	mimeType: 'text/plain',
	buffer: Buffer.from(content)
});
const pair = [text('private-first.txt', 'alpha'), text('private-second.txt', 'alpha')];
const traffic = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('tiffin:prefs', JSON.stringify({ keepShelf: true, calm: true }));
	});
	const requests: string[] = [];
	traffic.set(page, requests);
	page.on('request', (r) => {
		if (r.method() !== 'GET' || /private-|OnlyInMemory|FixtureAuthor/.test(decodeURI(r.url()))) {
			requests.push(r.url());
		}
	});
});

async function shelfNames(page: Page) {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve, reject) => {
				const request = indexedDB.open('tiffin');
				request.onerror = () => reject(request.error ?? new Error('Shelf unavailable'));
				request.onsuccess = () => {
					const db = request.result;
					const rows = db.transaction('shelf').objectStore('shelf').getAll();
					rows.onsuccess = () => {
						resolve(rows.result.map((row: { name: string }) => row.name));
						db.close();
					};
					rows.onerror = () => reject(rows.error ?? new Error('Shelf read failed'));
				};
			})
	);
}

test.afterEach(async ({ page }, info) => {
	if (info.status === 'skipped') return;
	expect(traffic.get(page)).toEqual([]);
	const saved = await page.evaluate(() =>
		JSON.stringify([localStorage, sessionStorage, location.href])
	);
	expect(saved).not.toMatch(/private-|OnlyInMemory|FixtureAuthor|Café|नमस्ते|8ed3f6ad685b/);
	expect((await shelfNames(page)).filter((name) => !name.startsWith('prior'))).toEqual([]);
});

async function save(page: Page, label: string) {
	const [download] = await Promise.all([
		page.waitForEvent('download', { timeout: 20_000 }),
		button(page, label).click()
	]);
	return downloaded(download);
}

async function geometry() {
	const doc = await PDFDocument.create();
	doc.setAuthor('FixtureAuthor');
	doc.addPage().drawText('OnlyInMemory');
	const second = doc.addPage([500, 650]);
	second.setCropBox(18, 36, 432, 554);
	second.setRotation(degrees(90));
	await doc.attach(new Uint8Array([1, 2, 3]), 'private-attachment.txt');
	return pdfFile('private-geometry.pdf', Buffer.from(await doc.save()));
}

test('renames a flat ZIP without losing normalized, case-matching or empty copies @smoke', async ({
	page
}) => {
	await page.goto(rename);
	const files = [
		text('Café.txt', 'alpha'),
		text('Cafe\u0301.txt', 'bravo'),
		text('Café (2).txt', ''),
		text('PHOTO.PNG', 'one'),
		text('photo.png', 'two')
	];
	await input(page).setInputFiles(files);
	await page.getByLabel('Prefix').fill('OnlyInMemory-');
	const preview = page.getByRole('table', { name: 'Rename preview' });
	await expect(preview).toContainText('OnlyInMemory-Café (3).txt');
	await expect(preview).toContainText('OnlyInMemory-photo (2).png');
	await expect(page.getByText('2 collisions resolved')).toBeVisible();
	const active = await activeDownloads(page);
	const extracted = readZip(await save(page, 'Download ZIP'));
	expect(extracted).toEqual({
		'OnlyInMemory-Café.txt': files[0]!.buffer,
		'OnlyInMemory-Café (3).txt': files[1]!.buffer,
		'OnlyInMemory-Café (2).txt': files[2]!.buffer,
		'OnlyInMemory-PHOTO.PNG': files[3]!.buffer,
		'OnlyInMemory-photo (2).png': files[4]!.buffer
	});
	expect(await active()).toBe(1);
	await button(page, 'Clear').press('Enter');
	expect(await active()).toBe(0);
	await expect(preview).toHaveCount(0);
	await input(page).setInputFiles(pair);
	await expect(page.getByLabel('Prefix')).toHaveValue('');
});

test('compares same-size candidates and pasted empty files without deleting anything', async ({
	page
}) => {
	await page.goto(duplicates);
	await input(page).setInputFiles([
		...pair,
		text('private-other.txt', 'delta'),
		text('private-blank.txt', '')
	]);
	await expect(button(page, 'Find duplicates')).toBeEnabled();
	await page.evaluate(() => {
		const data = new DataTransfer();
		data.items.add(new File([], 'private-empty.txt'));
		const event = new Event('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: data });
		document.body.dispatchEvent(event);
	});
	await expect(page.getByRole('table')).toContainText('private-empty.txt');
	await button(page, 'Find duplicates').press('Enter');
	const matches = page.getByRole('table', { name: 'Identical files' });
	await expect(matches).toContainText('private-first.txt');
	await expect(matches).toContainText('private-second.txt');
	await expect(matches).not.toContainText('private-other.txt');
	await expect(matches.getByText('Empty (0 B)')).toHaveCount(2);
	await expect(page.getByRole('table', { name: 'Same size, different contents' })).toContainText(
		'private-other.txt'
	);
	await expect(page.getByText(/2 identical groups.*2 extra copies/)).toBeVisible();
	await button(page, 'Clear').click();
	await expect(page.locator('main')).not.toContainText('private-');
});

test('keeps relative folders with the same leaf names and saves only explicit units and sort', async ({
	page
}, info) => {
	const folder = info.outputPath('private-set');
	for (const sub of ['A', 'B']) {
		mkdirSync(join(folder, sub), { recursive: true });
		writeFileSync(join(folder, sub, 'test.txt'), 'alpha');
	}
	writeFileSync(join(folder, 'other.bin'), 'bravo');
	writeFileSync(join(folder, 'empty'), '');
	await page.goto(storage);
	await page.locator('input[webkitdirectory]').setInputFiles(folder);
	await expect(page.getByRole('heading', { name: /Selected files.*15 bytes/ })).toBeVisible();
	const folders = page.getByRole('table', { name: 'Storage by folder' });
	for (const sub of ['A', 'B']) {
		await expect(folders.getByRole('row').filter({ hasText: `private-set/${sub}/` })).toContainText(
			'5'
		);
	}
	await expect(
		page
			.getByRole('table', { name: 'Storage by type' })
			.getByRole('row')
			.filter({ hasText: '.txt' })
	).toContainText('10');
	const saved = () =>
		page.evaluate(() => localStorage.getItem('tiffin:tool-settings:archive.storage'));
	await page.getByLabel('Display sizes').selectOption('binary');
	expect(await saved()).toBeNull();
	await button(page, 'Save settings').press('Enter');
	expect(JSON.parse((await saved())!)).toEqual({ units: 'binary', sort: 'size' });
	await page.reload();
	await expect(page.locator('main')).not.toContainText('private-set');
	await input(page).setInputFiles(pair);
	await expect(page.getByLabel('Display sizes')).toHaveValue('binary');
	await expect(folders).toContainText('Folder unavailable');
	await button(page, 'Remove saved settings').click();
	expect(await saved()).toBeNull();
});

test('shows partial totals when a dropped file and a directory batch cannot be read', async ({
	page
}) => {
	await page.goto(storage);
	await page.getByRole('region', { name: 'Drop files or a folder' }).evaluate((zone) => {
		let batch = 0;
		const root = {
			isFile: false,
			isDirectory: true,
			name: 'private-folder',
			createReader: () => ({
				readEntries(ok: (entries: object[]) => void, fail: () => void) {
					if (batch++) return fail();
					ok([
						{
							name: '.hidden',
							isFile: true,
							file: (done: (f: File) => void) => done(new File(['abc'], '.hidden'))
						},
						{ name: 'denied', isFile: true, file: (_ok: unknown, error: () => void) => error() }
					]);
				}
			})
		};
		const event = new Event('drop', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'dataTransfer', {
			value: { items: [{ kind: 'file', webkitGetAsEntry: () => root }] }
		});
		zone.dispatchEvent(event);
	});
	await expect(page.getByRole('alert')).toContainText(
		/Incomplete selection.*denied.*could not list all contents/
	);
	await expect(page.getByRole('heading', { name: /Partial total.*3 bytes/ })).toBeVisible();
	await expect(page.getByText(/1 file included.*2 selection issues/)).toBeVisible();
});

test(
	'a flattened folder on Home offers a fresh selection, never a partial file-set handoff',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('./');
		await page.getByRole('region', { name: 'Drop or paste files here' }).evaluate((zone) => {
			let sent = false;
			const root = {
				isDirectory: true,
				name: 'private-folder',
				createReader: () => ({
					readEntries(done: (batch: object[]) => void) {
						const names = sent ? [] : ['private-one.txt', '.hidden', 'private-two.txt'];
						sent = true;
						done(
							names.map((name) => ({
								isFile: true,
								name,
								file: (read: (f: File) => void) => read(new File(['data'], name))
							}))
						);
					}
				})
			};
			const event = new Event('drop', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'dataTransfer', {
				value: { items: [{ kind: 'file', webkitGetAsEntry: () => root }] }
			});
			zone.dispatchEvent(event);
		});
		const picked = page.getByRole('region', { name: /What should we do with 2 files/ });
		const guidance = picked.getByRole('region', { name: 'Open a folder directly' });
		await expect(guidance).toContainText('hidden');
		await expect(picked.getByRole('button', { name: /^Create ZIP/ })).toBeVisible();
		for (const name of [
			'Batch rename',
			'Duplicate file finder',
			'Folder storage report',
			'Backup integrity checker'
		]) {
			await expect(
				picked.getByRole('button', { name: new RegExp(`^${name}`), includeHidden: true })
			).toHaveCount(0);
			await expect(guidance.getByRole('link', { name })).toBeVisible();
		}
		await guidance.getByRole('link', { name: 'Folder storage report' }).click();
		await expect(button(page, 'Choose files')).toBeVisible();
		await expect(page.getByRole('table', { name: 'Storage by folder' })).toHaveCount(0);
		await expect(page.getByRole('main')).not.toContainText('private-');
	}
);

test('reports cropped PDF boxes, properties and resources but never opens attachments', async ({
	page
}) => {
	await page.goto(inspect);
	await input(page).setInputFiles(pdfFile('private-fake.pdf', Buffer.from('plain text')));
	await expect(page.getByRole('alert')).toContainText('not PDF');
	const locked = await PDFDocument.create();
	locked.addPage();
	locked.encrypt({ userPassword: 'test-only' });
	await input(page).setInputFiles(pdfFile('private-locked.pdf', Buffer.from(await locked.save())));
	await expect(page.getByRole('alert')).toContainText(/locked.*unlocked/);
	await input(page).setInputFiles(await geometry());
	await expect(page.getByText('Attachments: 1')).toBeVisible();
	await expect(page.getByRole('table', { name: 'Font details' })).toContainText('Helvetica');
	await expect(page.getByText('FixtureAuthor')).toBeVisible();
	await page.getByRole('combobox', { name: 'Page' }).selectOption({ index: 1 });
	await expect(page.getByText(/Rotation: 90°/)).toBeVisible();
	await expect(page.getByRole('region', { name: 'Page details' })).toContainText(
		'[18, 36, 450, 590]'
	);
	await expect(page.locator('main')).not.toContainText('private-attachment');
	await button(page, 'Clear').click();
	await expect(page.getByText('FixtureAuthor')).toHaveCount(0);
});

test(
	'alternates reversed backs, requires an unpaired decision and reopens in preview order',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto(duplex);
		const fronts = pdfFile('private-fronts.pdf', await makePdf(['F1', 'F2', 'F3']));
		await input(page).setInputFiles(fronts);
		await expect(button(page, 'Choose backs')).toBeVisible();
		await input(page).setInputFiles(
			pdfFile('private-backs.pdf', await makePdf(['B3', 'B2', 'B1']))
		);
		await page.getByRole('checkbox', { name: 'Reverse backs' }).press('Space');
		await expect(page.getByRole('img', { name: 'Back 3' })).toBeVisible();
		await expect(
			page.getByRole('group', { name: 'Output page order' }).getByRole('button')
		).toHaveText(['1. Front 1', '2. Back 3', '3. Front 2', '4. Back 2', '5. Front 3', '6. Back 1']);
		const lines = async () =>
			(await pdfjsText(await save(page, 'Download PDF'))).trim().split(/\s+/);
		const active = await activeDownloads(page);
		expect(await lines()).toEqual(['F1', 'B1', 'F2', 'B2', 'F3', 'B3']);
		expect(await active()).toBe(1);
		await input(page).setInputFiles([
			fronts,
			pdfFile('private-short.pdf', await makePdf(['B1', 'B2']))
		]);
		await expect(button(page, 'Download PDF')).toBeDisabled();
		expect(await active()).toBe(0);
		await page.getByLabel('Unpaired pages').selectOption('append');
		expect(await lines()).toEqual(['F1', 'B1', 'F2', 'B2', 'F3']);
	}
);

test(
	'places and undoes marks and checks the reopened rotated crop and text note',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto(annotate);
		await input(page).setInputFiles(await geometry());
		await expect(page.getByText('Annotations are not redaction.')).toBeVisible();
		await page.getByRole('combobox', { name: 'Page' }).selectOption({ index: 1 });
		const paper = button(page, 'Mark page 2');
		await expect(paper.locator('img')).toBeVisible();
		await paper.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
		const r = (await paper.boundingBox())!;
		await page.mouse.move(r.x + r.width * 0.1, r.y + r.height * 0.2);
		await page.mouse.down();
		await page.mouse.move(r.x + r.width * 0.4, r.y + r.height * 0.3, { steps: 5 });
		await page.mouse.up();
		await expect(paper).toHaveAccessibleDescription(/Highlight$/);
		await page.getByRole('radio', { name: 'Highlight' }).press('ArrowRight');
		await expect(page.getByRole('radio', { name: 'Pen' })).toBeChecked();
		for (const key of ['Enter', 'Shift+ArrowDown', 'Shift+ArrowRight', 'Enter'])
			await paper.press(key);
		await expect(paper).toHaveAccessibleDescription(/Pen stroke$/);
		await button(page, 'Undo').press('Enter');
		await expect(paper).toHaveAccessibleDescription(/Highlight$/);
		for (const key of ['Enter', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Enter'])
			await paper.press(key);
		await page.getByRole('radio', { name: 'Text note' }).click();
		await page.getByLabel('Note text').fill('OnlyInMemory नमस्ते');
		await paper.press('Enter');
		await expect(page.getByText(/3 of 200 marks/)).toBeVisible();
		await button(page, 'Review PDF').click();
		const preview = page.getByRole('img', { name: 'Checked copy, page 2' });
		await expect(preview).toBeVisible();
		const pixel = await preview.evaluate(async (img: HTMLImageElement) => {
			await img.decode();
			const canvas = document.createElement('canvas');
			canvas.width = img.naturalWidth;
			canvas.height = img.naturalHeight;
			const context = canvas.getContext('2d')!;
			context.drawImage(img, 0, 0);
			return [...context.getImageData(canvas.width * 0.2, canvas.height * 0.25, 1, 1).data];
		});
		expect(pixel[0]).toBeGreaterThan(245);
		expect(pixel[2]).toBeLessThan(190);
		const active = await activeDownloads(page);
		const copy = await save(page, 'Download PDF');
		const reopened = await PDFDocument.load(copy);
		expect(reopened.getPage(1).getCropBox()).toEqual({ x: 18, y: 36, width: 432, height: 554 });
		expect(reopened.getPage(1).getRotation().angle).toBe(90);
		expect(await pdfjsText(copy)).toContain('OnlyInMemory नमस्ते');
		expect(await active()).toBe(1);
		await button(page, 'Edit again').click();
		expect(await active()).toBe(0);
		await button(page, 'Undo').click();
		await expect(page.getByText(/2 of 200 marks/)).toBeVisible();
		await button(page, 'Clear').click();
		await expect(page.locator('main img[src^="blob:"]')).toHaveCount(0);
		await expect(page.locator('main')).not.toContainText('OnlyInMemory');
		const signed = await PDFDocument.create();
		signed.addPage();
		const signature = signed.context.register(
			signed.context.obj({ Type: 'Sig', ByteRange: [0, 2, 4, 10] })
		);
		signed.catalog.set(PDFName.of('Perms'), signed.context.obj({ DocMDP: signature }));
		await input(page).setInputFiles(
			pdfFile('private-signed.pdf', Buffer.from(await signed.save()))
		);
		await expect(page.getByRole('alert')).toContainText(/digitally signed\.\s*Check only/);
		await expect(button(page, 'Review PDF')).toHaveCount(0);
	}
);

test(
	'claims Home and result files once without adding or clearing the existing shelf',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('./');
		await input(page).setInputFiles(await geometry());
		await page.getByText('More tools for these files').click();
		await button(page, 'PDF inspector').click();
		await expect(page.getByText('FixtureAuthor')).toBeVisible();
		await page.reload();
		await expect(button(page, 'Choose PDF')).toBeVisible();
		expect(await shelfNames(page)).toEqual([]);
		await page.goto('tools/compress-pdf');
		await input(page).setInputFiles(pdfFile('prior.pdf', await makePdf(['Original'])));
		await button(page, 'Compress PDF').click();
		const results = page.getByRole('region', { name: 'Results' });
		await openMore(results);
		const prior = await shelfNames(page);
		// WebKit private contexts can keep the two items in memory but deny persisting their Blobs. The file in use
		// isn't offered again.
		await expect(page.getByText('Use files from your shelf (1)')).toBeVisible();
		await results.getByRole('button', { name: 'Batch rename' }).click();
		await expect(page.getByRole('table', { name: 'Rename preview' })).toContainText(
			'prior-compressed.pdf'
		);
		await button(page, 'Clear').click();
		expect(await shelfNames(page)).toEqual(prior);
		await page.getByRole('link', { name: 'Privacy center', exact: true }).click();
		await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(2,');
	}
);

test('cancels an active digest, rejects an oversized PDF and reports a preference write failure', async ({
	page
}) => {
	await page.goto(duplicates);
	await input(page).setInputFiles(pair);
	await button(page, 'Find duplicates').evaluate(async (el: HTMLButtonElement) => {
		el.click();
		await Promise.resolve();
		const cancel = [...document.querySelectorAll('button')].find(
			(b) => b.textContent.trim() === 'Cancel'
		);
		if (!cancel) throw new Error('The running job has no cancel action');
		cancel.click();
	});
	await expect(page.getByText('Cancelled. No comparison result.')).toBeVisible();
	await expect(page.getByRole('table', { name: 'Identical files' })).toHaveCount(0);
	await page.goto(annotate);
	await page.getByRole('region', { name: 'Select a PDF' }).evaluate((zone) => {
		const file = new File([], 'private-large.pdf', { type: 'application/pdf' });
		Object.defineProperty(file, 'size', { value: 25_000_001 });
		const event = new Event('drop', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } });
		zone.dispatchEvent(event);
	});
	await expect(page.getByRole('alert')).toContainText('25 MB');
	await page.goto(storage);
	await input(page).setInputFiles(pair);
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException('Denied', 'QuotaExceededError');
		};
	});
	await button(page, 'Save settings').click();
	await expect(page.getByRole('alert')).toContainText('Could not save settings');
	await expect(page.getByRole('table', { name: 'Storage by type' })).toContainText('10');
});

const studios = [rename, duplicates, storage, inspect, duplex, annotate];

async function useStudio(page: Page, slug: string, pdf: ReturnType<typeof pdfFile>) {
	await page.goto(slug);
	await input(page).setInputFiles(
		slug === duplex ? [pdf, pdf] : slug === annotate || slug === inspect ? pdf : pair
	);
	switch (slug) {
		case rename:
			await page.getByLabel('Prefix').fill('OnlyInMemory-');
			await expect(page.getByRole('table')).toContainText('OnlyInMemory-');
			break;
		case duplicates:
			await button(page, 'Find duplicates').click();
			await expect(page.getByRole('table', { name: 'Identical files' })).toBeVisible();
			break;
		case storage:
			await expect(page.getByRole('table', { name: 'Storage by folder' })).toContainText('10');
			break;
		case inspect:
			await expect(page.getByText('FixtureAuthor')).toBeVisible();
			break;
		case duplex:
			await expect(page.getByRole('img', { name: 'Back 1' })).toBeVisible();
			break;
		case annotate:
			await page.getByRole('radio', { name: 'Text note' }).click();
			await page.getByLabel('Note text').fill('नमस्ते');
			await button(page, 'Mark page 1').press('Enter');
			await expect(button(page, 'Review PDF')).toBeEnabled();
			// Focus moves to the page while marking; bring the next action clear of sticky navigation.
			await button(page, 'Review PDF').evaluate((el) =>
				el.scrollIntoView({ block: 'center', behavior: 'instant' })
			);
			await expect(button(page, 'Review PDF')).toBeInViewport({ ratio: 1 });
			break;
	}
}

test('each loaded file and PDF studio at 320 px has no detectable accessibility violations', async ({
	page
}) => {
	await page.setViewportSize({ width: 320, height: 680 });
	const pdf = await geometry();
	for (const slug of studios) {
		await useStudio(page, slug, pdf);
		await page.evaluate(() => document.fonts.ready);
		expect
			.soft(await page.evaluate(() => document.documentElement.scrollWidth), slug)
			.toBeLessThanOrEqual(320);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect
			.soft(
				results.violations.map(
					(v) => `${v.id}: ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.failureSummary}`
				),
				slug
			)
			.toEqual([]);
	}
});

test(
	'all six local studios repeat from service-worker cache after clearing HTTP cache',
	{ tag: '@base' },
	async ({ page, context, browserName, isMobile }) => {
		test.skip(browserName !== 'chromium' || isMobile, 'Chromium CDP cache control');
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		const pdf = await geometry();
		for (const offline of [false, true]) {
			if (offline) {
				const cdp = await context.newCDPSession(page);
				await cdp.send('Network.clearBrowserCache');
				await cdp.detach();
				await context.setOffline(true);
			}
			for (const slug of studios) {
				await useStudio(page, slug, pdf);
				if (slug === rename)
					expect(
						readZip(await save(page, 'Download ZIP'))['OnlyInMemory-private-first.txt']?.toString()
					).toBe('alpha');
				if (slug === duplex)
					expect((await PDFDocument.load(await save(page, 'Download PDF'))).getPageCount()).toBe(4);
				if (slug === annotate) {
					await button(page, 'Review PDF').click();
					await expect(page.getByRole('img', { name: 'Checked copy, page 1' })).toBeVisible();
					expect(await pdfjsText(await save(page, 'Download PDF'))).toContain('नमस्ते');
				}
			}
		}
		await context.setOffline(false);
	}
);
