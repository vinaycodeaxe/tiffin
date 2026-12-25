import { PDFCheckBox, PDFDocument, PDFName, PDFRadioGroup, PDFTextField } from '@cantoo/pdf-lib';
import type { Page } from '@playwright/test';
import {
	downloaded,
	expect,
	makePdf,
	makeZip,
	openMore,
	pageCount,
	pdfFile,
	readZip,
	test
} from './fixtures';
import { expectAccessible, pdfjsText } from './formats';
import { keepShelf, narrow } from './publishing';

// Repair PDF, PDF form maker, print colours, letterhead and bookmarks, Compare Word documents and Office to
// Markdown.

const input = (page: Page) => page.locator('main input[type=file]').first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const sample = (page: Page) => button(page, 'Try a sample').click();

async function save(page: Page, name = 'Download') {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), data: await downloaded(file) };
}

/** Nothing went onto the shelf, though the visitor keeps one. */
const shelved = (page: Page) => page.evaluate(() => sessionStorage.getItem('test:shelf-write'));

/** The page fits its width, and axe finds nothing. For `placed`, see expectAccessible(). */
async function tidy(page: Page, placed?: string) {
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
		.toBeLessThanOrEqual(0);
	await expectAccessible(page, placed);
}

/** Bookmarks as pdf.js reads them: title, page number and the bookmarks inside. */
interface Mark {
	title: string;
	page: number | null;
	inside: Mark[];
}
async function outline(pdf: Buffer): Promise<Mark[]> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false });
	const doc = await task.promise;
	type Node = NonNullable<Awaited<ReturnType<typeof doc.getOutline>>>[number];
	const read = async (nodes: Node[]): Promise<Mark[]> => {
		const marks: Mark[] = [];
		for (const { title, dest, items } of nodes) {
			const target = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
			const first: unknown = target?.[0];
			const index = first
				? await doc.getPageIndex(first as Parameters<typeof doc.getPageIndex>[0])
				: null;
			const inside = await read(items as Node[]);
			marks.push({ title, page: index === null ? null : index + 1, inside });
		}
		return marks;
	};
	const marks = await read((await doc.getOutline()) ?? []);
	await task.destroy();
	return marks;
}

test.beforeEach(async ({ page, isMobile }) => {
	await narrow({ page, isMobile });
	await keepShelf(page);
});

test('Repair PDF: saves what can be read, names what can’t, and leaves healthy files alone @smoke', async ({
	page
}) => {
	await page.goto('tools/repair-pdf');
	await button(page, 'Try a damaged sample').click();
	await expect(
		page.getByRole('heading', { name: 'Saved 5 complete page(s) out of 6' })
	).toBeVisible();
	await expect(page.getByText('Tiffin couldn’t find the missing parts in the file')).toBeVisible();
	await expect(page.getByRole('img', { name: 'Repaired copy, page 6' })).toBeVisible();
	await page.getByRole('combobox', { name: 'Preview page' }).selectOption('1');
	await expect(page.getByRole('img', { name: 'Repaired copy, page 1' })).toBeVisible();
	await button(page, 'Show page 6').click();
	await expect(page.getByRole('img', { name: 'Repaired copy, page 6' })).toBeInViewport();
	await tidy(page);
	const copy = await save(page, 'Download repaired copy');
	expect(await pageCount(copy.data)).toBe(6);
	const text = await pdfjsText(copy.data);
	expect(text).toContain('forty-two plots');
	expect(text).toContain('timber for raised beds');
	expect(text).toContain('mend the north fence');
	expect(text).not.toContain('Volunteers are welcome');

	await button(page, 'Clear').click();
	await input(page).setInputFiles(pdfFile('fine.pdf', await makePdf(['One', 'Two'])));
	await expect(page.getByRole('heading', { name: 'No damage found' })).toBeVisible();

	await button(page, 'Clear').click();
	await input(page).setInputFiles(
		pdfFile('notes.pdf', Buffer.from('Just some notes. '.repeat(40)))
	);
	await expect(page.getByRole('alert')).toContainText('isn’t a PDF');

	const doc = await PDFDocument.load(await makePdf(['Private page']));
	doc.encrypt({ userPassword: 'plum tart' });
	await button(page, 'Clear').click();
	await input(page).setInputFiles(pdfFile('locked.pdf', Buffer.from(await doc.save())));
	await page.getByLabel('Password of the PDF').fill('plum tart');
	await button(page, 'Try again').click();
	await expect(page.getByRole('heading', { name: 'No damage found' })).toBeVisible();
	expect(await shelved(page)).toBeNull();
});

test('PDF form maker: finds the blanks, takes a field from the keyboard, and other readers can fill it', async ({
	page
}) => {
	await page.goto('tools/pdf-form-maker');
	await sample(page);
	await button(page, 'Find empty boxes and lines').click();
	const list = page.getByRole('region', { name: 'Fields on this page' });
	await expect(list.getByRole('listitem')).toHaveCount(10);
	const details = page.getByRole('region', { name: 'Selected field' });

	// All buttons of a question are renamed together. One can move to a question of its own, and back.
	await list.getByRole('button', { name: /All day$/ }).click();
	await details.getByLabel('Question name').fill('Time');
	await expect(list.getByRole('button', { name: /^Time/ })).toHaveCount(3);
	const question = details.getByRole('combobox', { name: 'Part of the question' });
	await question.selectOption({ label: 'A new question' });
	await expect(list.getByRole('button', { name: /^Time/ })).toHaveCount(2);
	await question.selectOption({ label: 'Time' });
	await expect(list.getByRole('button', { name: /^Time/ })).toHaveCount(3);

	// One more, without a pointer: choose the kind, go to the page, move and press Enter.
	await page.getByRole('radio', { name: 'Drop-down' }).check();
	const paper = button(page, 'Place a field on page 1. Kind: Drop-down');
	await paper.focus();
	for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowUp');
	await page.keyboard.press('Enter');
	await details.getByLabel('Name', { exact: true }).fill('Plot');
	await details.getByLabel('Answers, one on each line').fill('North\nSouth');
	await details.getByRole('checkbox', { name: 'Must be filled in' }).check();
	await expect(list.getByRole('listitem')).toHaveCount(11);
	await tidy(page, '.sheet .field');

	await button(page, 'Make the form (11)').click();
	await expect(page.getByRole('img', { name: 'The form, page 1' })).toBeVisible();
	await expect(button(page, 'Download form')).toBeFocused();
	const { data } = await save(page, 'Download form');
	const form = (await PDFDocument.load(data)).getForm();
	const fields = form.getFields();
	expect(fields.map((f) => f.getName())).toContain('Your name');
	expect(fields.filter((f) => f instanceof PDFTextField)).toHaveLength(4);
	expect(fields.filter((f) => f instanceof PDFCheckBox)).toHaveLength(3);
	const times = fields.find((f) => f instanceof PDFRadioGroup);
	expect(times?.getOptions()).toEqual(['Morning', 'Afternoon', 'All day']);
	const plot = form.getDropdown('Plot');
	expect(plot.getOptions()).toEqual(['North', 'South']);
	expect(plot.isRequired()).toBe(true);

	// Undo is one step per change, and a second try needs no reload.
	await button(page, 'Edit again').click();
	await button(page, 'Undo').click();
	await expect(details.getByRole('checkbox', { name: 'Must be filled in' })).not.toBeChecked();
	expect(await shelved(page)).toBeNull();
});

test('PDF print colours: dark slides turn light, photos and text stay', async ({ page }) => {
	await page.goto('tools/pdf-print-colours');
	await sample(page);
	const preview = page.getByRole('region', { name: 'Before and after' });
	await expect(preview.getByRole('img', { name: 'Before: page 1' })).toBeVisible();
	await expect(preview.getByRole('img', { name: 'After: page 1' })).toBeVisible();
	const darkness = preview.getByRole('status');
	await expect(darkness).toContainText(/Darkness of this page: (\d+)% before, (\d+)% after/);
	const [, before, after] = /(\d+)% before, (\d+)% after/.exec((await darkness.textContent())!)!;
	expect(Number(before)).toBeGreaterThan(70);
	expect(Number(after)).toBeLessThan(30);
	await tidy(page);
	await button(page, 'PDF print colours').click();
	const light = await save(page);
	const text = await pdfjsText(light.data);
	expect(text).toContain('Forty stalls');
	expect(text).toContain('Visitors by month');
	expect(await pageCount(light.data)).toBe(4);
	expect(await shelved(page)).toBeNull();

	// A JPEG photo becomes a grey JPEG, not a picture of the page.
	await button(page, 'Clear sample').click();
	const doc = await PDFDocument.create();
	const photo = await page.evaluate(async () => {
		const canvas = new OffscreenCanvas(300, 200);
		const paint = canvas.getContext('2d')!;
		for (let i = 0; i < 300; i++) {
			paint.fillStyle = `hsl(${i} 80% ${30 + (i % 40)}%)`;
			paint.fillRect(i, 0, 1, 200);
		}
		const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
		return Array.from(new Uint8Array(await blob.arrayBuffer()));
	});
	const colour = await doc.embedJpg(Uint8Array.from(photo));
	doc.addPage([400, 300]).drawImage(colour, { x: 50, y: 50, width: 300, height: 200 });
	await input(page).setInputFiles(pdfFile('photo.pdf', Buffer.from(await doc.save())));
	await page.getByRole('radio', { name: 'Greyscale' }).check();
	await button(page, 'PDF print colours').click();
	const grey = await PDFDocument.load((await save(page)).data);
	const pictures = grey.context
		.enumerateIndirectObjects()
		.flatMap(([, object]) => ('dict' in object ? [object.dict as Map<PDFName, unknown>] : []))
		.filter((dict) => dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
	expect(pictures.map((dict) => String(dict.get(PDFName.of('ColorSpace'))))).toEqual([
		'/DeviceGray'
	]);
	expect(String(pictures[0]!.get(PDFName.of('Filter')))).toBe('/DCTDecode');
});

test('PDF letterhead: a different first page, behind the text', async ({ page }) => {
	await page.goto('tools/pdf-letterhead');
	await sample(page);
	await expect(page.getByRole('img', { name: 'Page 1 with the letterhead' })).toBeVisible();
	await tidy(page);
	await button(page, 'Put 2 page(s) on the letterhead').click();
	await expect(button(page, 'Download PDF')).toBeVisible();
	await page.getByRole('combobox', { name: 'Preview page' }).selectOption('2');
	await expect(page.getByRole('img', { name: 'Page 2 with the letterhead' })).toBeVisible();
	const { data } = await save(page, 'Download PDF');
	const [first, second] = await perPage(data);
	expect(first).toContain('First Fridays, May to September');
	expect(first).toContain('Dear councillors');
	expect(second).not.toContain('First Fridays');
	expect(second).toContain('Ines Varga');

	// Only on the second page, in front.
	await page.getByRole('radio', { name: 'In front' }).check();
	await expect(button(page, 'Download PDF')).toHaveCount(0);
	await page.getByRole('textbox', { name: 'Pages', exact: true }).fill('2');
	await page.getByRole('combobox', { name: 'Preview page' }).selectOption('1');
	await expect(page.getByText('Not in the chosen pages, so it stays as it is.')).toBeVisible();
	await button(page, 'Put 1 page(s) on the letterhead').click();
	const [plain] = await perPage((await save(page, 'Download PDF')).data);
	expect(plain).not.toContain('Canal Street Night Market');
	expect(await shelved(page)).toBeNull();
});

test('PDF bookmarks editor: rename, nest and move from the keyboard, or paste a list', async ({
	page
}) => {
	await page.goto('tools/pdf-bookmarks-editor');
	await sample(page);
	const tree = page.getByRole('tree', { name: 'Bookmarks' });
	const row = (name: string) => tree.getByRole('treeitem', { name });
	await expect(tree.getByRole('treeitem')).toHaveCount(6);
	await row('Plots and people').click();
	await page.keyboard.press('Alt+Shift+ArrowRight');
	await expect(row('Plots and people')).toHaveAttribute('aria-level', '2');
	await expect(row('Plots and people')).toBeFocused();
	await page.keyboard.press('Enter');
	await page.getByLabel('Title', { exact: true }).fill('People');
	await page.keyboard.press('Enter');
	await expect(row('People')).toBeFocused();
	await row('Next year').click();
	await page.keyboard.press('Alt+Shift+ArrowUp');
	await row('Harvest table').press('Delete');
	await expect(tree.getByRole('treeitem')).toHaveCount(5);
	await tidy(page);
	await button(page, 'Save the bookmarks').click();
	const edited = await save(page, 'Download PDF');
	expect(await outline(edited.data)).toEqual([
		{ title: 'Welcome', page: 1, inside: [{ title: 'People', page: 2, inside: [] }] },
		{ title: 'Water and soil', page: 3, inside: [] },
		{ title: 'Next year', page: 6, inside: [] },
		{ title: 'Money', page: 5, inside: [] }
	]);

	await button(page, 'Paste a list').click();
	await page
		.getByRole('region', { name: 'Paste a list' })
		.getByRole('textbox')
		.fill('Start ..... 1\n\tFirst part\t2\nChapter 1  6');
	await expect(page.getByText('3 bookmark(s) found.')).toBeVisible();
	await button(page, 'Replace all bookmarks').click();
	await button(page, 'Save the bookmarks').click();
	expect(await outline((await save(page, 'Download PDF')).data)).toEqual([
		{ title: 'Start', page: 1, inside: [{ title: 'First part', page: 2, inside: [] }] },
		{ title: 'Chapter 1', page: 6, inside: [] }
	]);
	expect(await shelved(page)).toBeNull();
});

test('Compare Word documents: words, tables, moves and formatting, in a report', async ({
	page
}) => {
	await page.goto('tools/compare-word-documents');
	await sample(page);
	await expect(page.getByRole('heading', { name: '11 difference(s) found' })).toBeVisible();
	const text = page.getByRole('region', { name: 'Main text' });
	await expect(text.locator('ins', { hasText: 'up to three events' })).toBeVisible();
	await expect(text.locator('del', { hasText: '40' })).toBeVisible();
	await expect(page.getByText('tracked change', { exact: false }).first()).toBeVisible();
	await button(page, 'Next').click();
	await expect(text.locator('[data-change]').first()).toBeFocused();
	await expect(page.getByText('1 of 11', { exact: true })).toBeVisible();
	// Each row of a table that changed is a step of its own.
	for (let i = 0; i < 3; i++) await button(page, 'Next').click();
	await expect(text.getByRole('row', { name: /Main hall/ })).toBeFocused();
	await expect(page.getByText('4 of 11', { exact: true })).toBeVisible();
	await tidy(page);
	await page.getByRole('radio', { name: 'Formatting' }).check();
	await button(page, 'Previous').click();
	await expect(page.getByText('2 of 2', { exact: true })).toBeVisible();
	await expect(page.locator('[data-change]:focus')).toContainText('Smoking is not allowed');
	await page.getByRole('radio', { name: 'All changes' }).check();
	const report = await save(page, 'Save report');
	expect(report.name).toMatch(/\.html$/);
	const html = report.data.toString();
	expect(html).toMatch(/<ins>[^<]*up to three events/);
	expect(html).not.toMatch(/<script|https?:\/\/(?!nightmarket)/);

	// Without the tracked change, the deposit is due when it always was.
	await expect(text).toContainText('ten days');
	await page.getByRole('radio', { name: 'As rejected' }).check();
	await expect(text).not.toContainText('ten days');

	await button(page, 'Clear').click();
	await input(page).setInputFiles([
		{ name: 'plan.docx', mimeType: '', buffer: Buffer.from('Not a Word file at all') },
		{ name: 'plan 2.docx', mimeType: '', buffer: Buffer.from('Nor is this one') }
	]);
	await expect(page.getByRole('alert')).toBeVisible();
	expect(await shelved(page)).toBeNull();
});

test('Office to Markdown: a guide with its picture, a workbook, and as a recipe step', async ({
	page
}) => {
	await page.goto('tools/office-to-markdown');
	await sample(page);
	await tidy(page);
	await button(page, 'Office to Markdown').click();
	const guide = await save(page);
	expect(guide.name).toBe('Stallholder guide.zip');
	const parts = readZip(guide.data);
	expect(Object.keys(parts).sort()).toEqual(['Stallholder guide.md', 'images/image1.png']);
	const markdown = parts['Stallholder guide.md']!.toString();
	expect(markdown).toContain('# Stallholder guide');
	expect(markdown).toContain('**Canal Street night market**');
	expect(markdown).toContain('![A row of striped market stalls at night](images/image1.png)');
	expect(markdown).toContain('| Small | 2 × 2 m | 35 |');
	expect(markdown).toContain('[our website](https://nightmarket.example/stalls)');
	expect(await shelved(page)).toBeNull();

	await button(page, 'Clear sample').click();
	await input(page).setInputFiles({ name: 'prices.xlsx', mimeType: '', buffer: workbook() });
	await button(page, 'Office to Markdown').click();
	const prices = await save(page);
	expect(prices.name).toBe('prices.md');
	expect(prices.data.toString()).toContain('| Tea | 2.5 |');

	await openMore(page.getByRole('region', { name: 'Results', exact: true }));
	await button(page, 'Save as recipe').click();
	await expect(page).toHaveURL(/\/recipes\//);
	await expect(page.getByText('Office to Markdown').first()).toBeVisible();
});

test('every new PDF and Office tool has no detectable accessibility violations', async ({
	page
}) => {
	for (const width of [320, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		for (const tool of [
			'repair-pdf',
			'pdf-form-maker',
			'pdf-print-colours',
			'pdf-letterhead',
			'pdf-bookmarks-editor',
			'compare-word-documents',
			'office-to-markdown'
		]) {
			await page.goto(`tools/${tool}`);
			await tidy(page);
		}
	}
});

test('the new PDF and Office tools work offline once their pages have been used', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
	const use: Record<string, () => Promise<unknown>> = {
		'repair-pdf': async () => {
			await button(page, 'Try a damaged sample').click();
			await expect(page.getByRole('img', { name: 'Repaired copy, page 6' })).toBeVisible();
		},
		'pdf-form-maker': async () => {
			await sample(page);
			await button(page, 'Find empty boxes and lines').click();
			await button(page, 'Make the form (10)').click();
			await expect(page.getByRole('img', { name: 'The form, page 1' })).toBeVisible();
		},
		'pdf-print-colours': async () => {
			await sample(page);
			await expect(page.getByRole('img', { name: 'After: page 1' })).toBeVisible();
			await button(page, 'PDF print colours').click();
			await save(page);
		},
		'pdf-letterhead': async () => {
			await sample(page);
			await expect(page.getByRole('img', { name: 'Page 1 with the letterhead' })).toBeVisible();
		},
		'pdf-bookmarks-editor': async () => {
			await sample(page);
			await expect(page.getByRole('treeitem')).toHaveCount(6);
			await expect(page.getByRole('img', { name: 'Page 1', exact: true })).toBeVisible();
		},
		'compare-word-documents': async () => {
			await sample(page);
			await expect(page.getByRole('heading', { name: '11 difference(s) found' })).toBeVisible();
		},
		'office-to-markdown': async () => {
			await sample(page);
			await button(page, 'Office to Markdown').click();
			await save(page);
		}
	};
	await page.goto('tools/repair-pdf');
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	for (const [tool, run] of Object.entries(use)) {
		await page.goto(`tools/${tool}`);
		await run();
	}
	// Chromium's offline mode still serves the browser's HTTP cache, so empty it: only what was saved counts.
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await cdp.detach();
	await page.context().setOffline(true);
	for (const [tool, run] of Object.entries(use)) {
		await page.goto(`tools/${tool}`);
		await run();
	}
});

async function perPage(pdf: Buffer): Promise<string[]> {
	const doc = await PDFDocument.load(pdf);
	const pages: string[] = [];
	for (let i = 0; i < doc.getPageCount(); i++) {
		const one = await PDFDocument.create();
		one.addPage((await one.copyPages(doc, [i]))[0]);
		pages.push(await pdfjsText(await one.save()));
	}
	return pages;
}

/** A workbook with one small table. */
function workbook(): Buffer {
	const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
	const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
	const links = 'http://schemas.openxmlformats.org/package/2006/relationships';
	const cell = (at: string, text: string) =>
		`<c r="${at}" t="inlineStr"><is><t>${text}</t></is></c>`;
	return makeZip({
		'[Content_Types].xml':
			'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
		'_rels/.rels': `<Relationships xmlns="${links}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${links}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
		'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetData><row r="1">${cell('A1', 'Item')}${cell('B1', 'Price')}</row><row r="2">${cell('A2', 'Tea')}<c r="B2"><v>2.5</v></c></row></sheetData></worksheet>`
	});
}
