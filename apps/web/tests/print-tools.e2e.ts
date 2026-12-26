import type { Page } from '@playwright/test';
import { pdfPlaces, pdfStrokes } from '../../../packages/tools/test/helpers';
import {
	captureClipboard,
	downloaded,
	dragAcross,
	expect,
	makePdf,
	pdfFile,
	pngFile,
	readZip,
	test
} from './fixtures';
import { expectAccessible, pixelPng } from './formats';
import { narrow } from './publishing';

// Layouts, measurements and list reading are unit-tested in packages/tools/test. These follow one person
// through each tool and measure the files they'd print.
test.beforeEach(narrow);

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const choice = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const number = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true });
const picker = (page: Page, zone: string) => region(page, zone).locator('input[type=file]');
const listFile = (page: Page) => region(page, 'Your list').locator('input[type=file]');

async function save(page: Page, label: string) {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button(page, label).click()
	]);
	return { name: download.suggestedFilename(), data: await downloaded(download) };
}

/** What each page says, and its size to the nearest millimetre. */
async function printed(data: Buffer) {
	return (await pdfPlaces(new Uint8Array(data))).map(({ width, height, text }) => ({
		size: `${Math.round(width)} × ${Math.round(height)}`,
		says: text.map((t) => t.str).join(' '),
		text
	}));
}

async function fits(page: Page) {
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
	).toBeLessThanOrEqual(0);
	await expectAccessible(page);
}

test('graph and Hindi writing paper print at their true size @smoke', async ({ page }) => {
	await page.goto('tools/printable-paper-maker');
	const preview = region(page, 'Paper preview');
	await choice(page, 'Paper size').selectOption({ label: 'A4' });
	await choice(page, 'Preset').selectOption({ label: '1 cm squares' });
	await expect(preview).toContainText('18 × 27 squares of 10 mm');
	await number(page, 'Square size (mm)').fill('7.5');
	await expect(choice(page, 'Preset')).toHaveValue('-1');
	await expect(preview).toContainText('24 × 36 squares of 7.5 mm');
	const graph = await save(page, 'Download paper PDF');
	expect(graph.name).toBe('graph-paper-7-5mm-a4.pdf');
	expect((await printed(graph.data)).map((p) => p.size)).toEqual(['210 × 297']);
	const upright = (await pdfStrokes(graph.data)).filter((l) => l.x1 === l.x2).map((l) => l.x1);
	const lines = [...new Set(upright)].sort((a, b) => a - b);
	expect(lines).toHaveLength(25);
	for (const [i, x] of lines.slice(1).entries()) expect(x - lines[i]!).toBeCloseTo(7.5, 2);

	await page.locator('label').filter({ hasText: 'Devanagari handwriting' }).click();
	await expect(preview).toContainText('letters 14 mm from headline to baseline');
	await page.getByLabel('Heading (optional)').fill('नाम: ________');
	await expect(preview.locator('svg text')).toHaveText('नाम: ________');
	await fits(page);
	const hindi = await save(page, 'Download paper PDF');
	expect(hindi.name).toBe('devanagari-handwriting-paper-14mm-a4.pdf');
	expect((await printed(hindi.data))[0]!.says).toContain('नाम');
});

test('a word search hides each word where its answers say @smoke', async ({ page }) => {
	await page.goto('tools/word-search-maker');
	const preview = region(page, 'Puzzle preview');
	await choice(page, 'Paper size').selectOption({ label: 'A4' });
	await button(page, 'Hindi sample').click();
	await expect(preview).toContainText('10 words hidden in 12 × 12 letters');
	await page.getByText('Answers as text').click();
	const copied = await captureClipboard(page);
	await button(page, 'Copy puzzle as text').click();
	await expect.poll(copied).toBeTruthy();
	const grid = (await copied())!
		.split('\n')
		.slice(0, 12)
		.map((row) => row.split(' '));
	const answers = await preview.locator('details li').allInnerTexts();
	expect(answers).toHaveLength(10);
	const steps: Record<string, [number, number]> = { right: [0, 1], down: [1, 0] };
	for (const answer of answers) {
		const [, word, row, column, way] = /^(\S+) — row (\d+), column (\d+), going (\w+)$/.exec(
			answer.trim()
		)!;
		const cells = [...new Intl.Segmenter('hi').segment(word!)].map((s) => s.segment);
		const found = cells.map((_, i) => {
			const [down, across] = steps[way!]!;
			return grid[+row! - 1 + i * down]?.[+column! - 1 + i * across];
		});
		expect(found, answer).toEqual(cells);
	}

	await page.getByLabel('Words, one on each line').fill('tiger\nhippopotamuses\nTiger\nlion');
	await expect(preview).toContainText('One word doesn’t fit');
	await expect(preview).toContainText('HIPPOPOTAMUSES — longer than the grid');
	await expect(preview).toContainText('Listed once: Tiger.');
	await button(page, 'Use a 14 × 14 grid').click();
	await expect(preview).toContainText('3 words hidden in 14 × 14 letters');
	await expect(preview).not.toContainText('doesn’t fit');
	await page.getByLabel('Title (optional)', { exact: true }).fill('Big animals');
	await page.getByRole('radio', { name: 'Answers' }).click();
	await expect(
		preview.getByRole('img', { name: 'Answers, with each word circled' }).locator('text').first()
	).toHaveText('Big animals — Answers');
	await fits(page);
	const puzzle = await save(page, 'Download puzzle PDF');
	expect(puzzle.name).toBe('Big animals.pdf');
	const pages = await printed(puzzle.data);
	expect(pages.map((p) => p.size)).toEqual(['210 × 297', '210 × 297']);
	for (const p of pages) expect(p.says).toContain('HIPPOPOTAMUSES');
	expect(pages[1]!.says).toContain('Answers');
});

test('a picture or PDF page spreads over ordinary sheets at the chosen size @smoke', async ({
	page
}) => {
	const zone = 'Choose a picture or PDF';
	await page.goto('tools/poster-print-splitter');
	await button(page, 'Try a sample').click();
	await expect(region(page, zone)).toContainText('evening.jpg · 3600 × 2400 px');
	const preview = region(page, 'Poster preview');
	await choice(page, 'Paper in your printer').selectOption({ label: 'A4' });
	await number(page, 'Width (cm)').fill('50');
	await expect(number(page, 'Height (cm)')).toHaveValue('33.3');
	await expect(preview).toContainText('4 sheets: 2 across × 2 down');
	await expect(preview).toContainText('A4 landscape');
	await expect(preview).toContainText('Sharp up close, at 183 pixels per inch.');
	await fits(page);
	// The steps mention only the marks that are on the sheets.
	await expect(preview).toContainText('with its edge on the dashed marks');
	const marks = page.getByRole('checkbox', { name: 'Cut marks and sheet names' });
	await marks.uncheck();
	await expect(preview).toContainText('Cut off the white edge on the left of each sheet');
	await expect(preview).not.toContainText('dashed marks');
	await marks.check();
	const poster = await save(page, 'Download poster PDF');
	expect(poster.name).toBe('poster.pdf');
	const pages = await printed(poster.data);
	expect(pages.map((p) => p.size)).toEqual(Array(5).fill('297 × 210'));
	expect(pages[0]!.says).toContain('Poster guide: 50 × 33.3 cm');
	expect(pages.slice(1).map((p) => p.says.replace(/\s+/g, ' '))).toEqual([
		'A1 1/4',
		'A2 2/4',
		'B1 3/4',
		'B2 4/4'
	]);

	// A picture too small for the size, with see-through parts.
	const small = pixelPng(120, 80, (x) => [200, 0, 0, x < 60 ? 255 : 0]);
	await picker(page, zone).setInputFiles(pngFile('small.png', small));
	await expect(region(page, zone)).toContainText('small.png · 120 × 80 px');
	await expect(preview).toContainText('This picture is small for a poster this size.');
	expect((await printed((await save(page, 'Download poster PDF')).data)).length).toBe(5);

	const plan = pdfFile('plan.pdf', await makePdf(['First page', 'Second page']));
	await picker(page, zone).setInputFiles(plan);
	await expect(region(page, zone)).toContainText('plan.pdf · page 1 of 2');
	await number(page, 'Page to enlarge').fill('2');
	await number(page, 'Page to enlarge').press('Enter');
	await expect(region(page, zone)).toContainText('plan.pdf · page 2 of 2');
	await page.getByRole('radio', { name: 'Number of sheets' }).click();
	await number(page, 'Sheets across').fill('1');
	await number(page, 'Sheets down').fill('2');
	await expect(preview).toContainText('2 sheets: 1 across × 2 down');
	const enlarged = (await printed((await save(page, 'Download poster PDF')).data))
		.map((p) => p.says)
		.join(' ');
	expect(enlarged).toContain('Second page');
	expect(enlarged).not.toContain('First page');
});

test('a CSV list becomes one PDF or a ZIP of certificates @smoke', async ({ page }) => {
	const long = 'Venkatanarasimharajuvaripeta Subrahmanyeswara Rao';
	const csv = `Name,Award,Date\nAsha Verma,first place,14 November 2026\nप्रिया क्षत्रिय,,14 November 2026\n${long},neat handwriting,14 November 2026\n`;
	await page.goto('tools/certificates-from-a-list');
	const list = region(page, 'Your list');
	const typed = page.getByLabel('Names, or a table with a column for each detail');
	const headings = page.getByRole('checkbox', { name: 'The first row is headings' });
	// “Participant” can be a heading or an award, so the first row stays a person and the page says so.
	await typed.fill('Asha Verma,Participant\nRavi Kumar,Winner');
	await expect(list).toContainText('2 certificates');
	await expect(headings).not.toBeChecked();
	await expect(list).toContainText('“Asha Verma · Participant” gets a certificate.');
	await typed.fill('Name,Award\nAsha Verma,Winner');
	await expect(list).toContainText('1 certificate');
	await expect(list).toContainText('“Name · Award” names the columns, so it gets no certificate.');
	await headings.uncheck();
	await expect(list).toContainText('2 certificates');
	// Neither the row number nor the class is an award, and a ditto mark repeats the cell above.
	const texts = region(page, 'Texts');
	await typed.fill('Sr No,Employee Name,Class\n1,Asha Verma,5\n2,Ravi Kumar,6');
	await expect(headings).toBeChecked();
	await expect(texts).toContainText('{Employee Name}');
	await expect(texts).toContainText('for outstanding work and effort');
	await typed.fill('Name,Award\nAsha Verma,Teamwork\nRavi Kumar,"\nOm Jain,"');
	await expect(list).toContainText('3 certificates');
	await expect(list.getByRole('cell', { name: 'Teamwork', exact: true })).toHaveCount(3);
	await expect(texts).toContainText('for {Award}');

	// A letter that was cut in half would print as it shows.
	await listFile(page).setInputFiles({
		name: 'cut.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('प्रिया\nरवि').subarray(0, -1)
	});
	await expect(list).toContainText(
		'Letters that are damaged in this file: 1. They show as \ufffd.'
	);
	await typed.fill('प्रिया\nरवि');
	await expect(list).not.toContainText('damaged');

	// What was chosen for one list doesn't carry over to the next.
	const names = { name: 'names.txt', mimeType: 'text/plain', buffer: Buffer.from('Asha\nRavi') };
	await listFile(page).setInputFiles(names);
	await expect(choice(page, 'Between columns')).toHaveValue('line');
	// Also when the list was emptied by hand.
	await typed.fill('');
	await button(page, 'Clear list').click();
	await button(page, 'Try a sample').click();
	await expect(list).toContainText('5 certificates');
	await expect(choice(page, 'Between columns')).toHaveValue('auto');
	await expect(headings).toBeChecked();
	await headings.uncheck();
	await listFile(page).setInputFiles({
		name: 'class.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(csv)
	});
	await expect(list).toContainText('3 certificates');
	await expect(headings).toBeChecked();
	await choice(page, 'Paper size').selectOption({ label: 'A4' });
	const preview = region(page, 'Preview');
	// The entry that's hardest to fit comes first.
	await expect(preview.getByRole('img', { name: `Certificate for ${long}` })).toBeVisible();
	await button(page, 'Previous certificate').click();
	await expect(preview.getByRole('img', { name: 'Certificate for प्रिया क्षत्रिय' })).toBeVisible();

	// Until a text is changed, each design lays the texts out its own way.
	await expect(button(page, 'Start again')).toHaveCount(0);
	const look = (name: string) => page.locator('label').filter({ hasText: name }).click();
	await look('Side band');
	await expect(number(page, 'From left (mm)')).toHaveValue('58');
	await look('Classic frame');
	await expect(number(page, 'From left (mm)')).toHaveValue('26');
	await region(page, 'Texts').getByRole('button', { name: '{Name}', exact: true }).click();
	const top = Number(await number(page, 'From top (mm)').inputValue());
	await dragAcross(page, preview.locator('.spot.on'), [0.5, 0.5], [0.5, 1]);
	await expect
		.poll(async () => Number(await number(page, 'From top (mm)').inputValue()))
		.toBeGreaterThan(top + 1);
	await fits(page);

	const together = await save(page, 'Download one PDF, 3 pages');
	expect(together.name).toBe('certificates.pdf');
	const pages = await printed(together.data);
	expect(pages.map((p) => p.size)).toEqual(Array(3).fill('297 × 210'));
	expect(pages[0]!.says).toContain('Asha Verma');
	expect(pages[1]!.says).toContain('प्रिया क्षत्रिय');
	expect(pages[2]!.says).toContain('neat handwriting');
	const zip = readZip((await save(page, 'Download ZIP, 3 PDFs')).data);
	expect(Object.keys(zip)).toEqual(['Asha Verma.pdf', 'प्रिया क्षत्रिय.pdf', `${long}.pdf`]);

	// The moved texts keep their places on a page of another size.
	await look('Your own picture or PDF');
	const design = pdfFile('design.pdf', await makePdf(['Award of merit']));
	await picker(page, 'Choose a picture or PDF').setInputFiles(design);
	await expect(region(page, 'Using design.pdf')).toBeVisible();
	const own = await printed((await save(page, 'Download one PDF, 3 pages')).data);
	expect(own[0]).toMatchObject({ size: '141 × 198' });
	for (const text of ['Award of merit', 'Certificate of Achievement', 'Asha Verma', 'first place'])
		expect(own[0]!.says).toContain(text);
	for (const { x, width } of own[2]!.text) expect(x + width).toBeLessThan(141);
});

test('flashcards are studied by keyboard, printed in pairs and kept only on request @smoke', async ({
	page
}) => {
	const stored = () => page.evaluate(() => localStorage.getItem('tiffin:flashcards'));
	await page.goto('tools/flashcards');
	await page
		.getByLabel('One card on each line: front, then back')
		.fill('dog - कुत्ता\ncat - बिल्ली\nwater - पानी');
	await expect(region(page, 'Your cards')).toContainText('3 cards');
	await button(page, 'Study them').click();
	const study = region(page, 'Study cards');
	const card = study.getByRole('button', { name: /^(Front|Back)/ });
	await expect(card).toBeFocused();
	await expect(card).toContainText('dog');
	await page.keyboard.press('Enter');
	await expect(card).toContainText('कुत्ता');
	await page.keyboard.press('ArrowRight');
	await expect(card).toContainText('cat');
	await page.keyboard.press('ArrowLeft');
	await expect(study).toContainText('Card 3 of 3');
	await page.keyboard.press('ArrowRight');
	await expect(study.getByRole('heading', { name: 'You know 2 of 3 cards' })).toBeFocused();
	await fits(page);
	await button(page, 'Go over the 1 you don’t know yet').click();
	await expect(card).toContainText('cat');

	// Moving along the tabs by keyboard passes Study cards without being pulled into it.
	const tab = (name: string) => page.getByRole('radio', { name, exact: true });
	await tab('Cards').click();
	await tab('Cards').press('ArrowRight');
	await expect(card).toContainText('cat');
	await expect(tab('Study cards')).toBeFocused();
	await tab('Study cards').press('ArrowRight');
	await expect(tab('Print')).toBeFocused();
	await choice(page, 'Paper size').selectOption({ label: 'A4' });
	await expect(region(page, 'Print preview')).toContainText('1 sheet, printed on both sides');
	await fits(page);
	const [fronts, backs] = await printed((await save(page, 'Download cards PDF')).data);
	const middle = (side: typeof fronts, word: string) => {
		const found = side!.text.find((t) => t.str.includes(word))!;
		return { x: found.x + found.width / 2, y: found.y };
	};
	// Turned over on its long edge, a sheet's left becomes its right. (pdf.js reports कुत्ता narrower than it is.)
	expect(middle(backs, 'कुत्ता').x).toBeGreaterThan(105);
	for (const [front, back] of [
		['cat', 'बिल्ली'],
		['water', 'पानी']
	] as const) {
		const [a, b] = [middle(fronts, front), middle(backs, back)];
		expect(a.x + b.x, front).toBeCloseTo(210, 0);
		expect(Math.abs(a.y - b.y), front).toBeLessThan(4);
	}

	await page.getByRole('radio', { name: 'Cards', exact: true }).click();
	const csv = (await save(page, 'Export CSV')).data.toString();
	expect(csv).toContain('Front,Back,Known\r\ndog,कुत्ता,yes\r\ncat,बिल्ली,no\r\n');
	expect(await stored()).toBeNull();
	await page.getByLabel('Deck name').fill('Hindi words');
	await button(page, 'Save in this browser').click();
	await expect(region(page, 'Saved decks')).toContainText('2 of 3 known');
	await fits(page);
	await page.reload();
	await page.locator('html[data-ready=true]').waitFor({ state: 'attached' });
	await button(page, 'Open Hindi words').click();
	await expect(region(page, 'Your cards')).toContainText('Opened “Hindi words”.');

	await page.goto('privacy');
	await expect(page.getByText('1 saved. Only the decks you chose to save.')).toBeVisible();
	await button(page, 'Delete Hindi words').click();
	await button(page, 'Delete').click();
	await expect(page.getByText('0 saved. Only the decks you chose to save.')).toBeVisible();
	await expect(page.getByRole('heading', { name: "What's stored on this device" })).toBeFocused();
	expect(await stored()).toBeNull();
});

test('flashcards ask before replacing cards, and never overwrite another tab’s deck', async ({
	page,
	context
}) => {
	const lines = (tab: Page) => tab.getByLabel('One card on each line: front, then back');
	const add = async (tab: Page, line: string) =>
		lines(tab).fill(`${await lines(tab).inputValue()}\n${line}`);
	const zone = 'Add a CSV or Excel table';
	const words = {
		name: 'words.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('dog - कुत्ता\ncat - बिल्ली\nfish')
	};
	await page.goto('tools/flashcards');
	await lines(page).fill('sun - soleil');
	await picker(page, zone).setInputFiles(words);
	await expect(page.getByText('Replace the cards you haven’t saved?')).toBeVisible();
	await button(page, 'Cancel').click();
	await expect(lines(page)).toHaveValue('sun - soleil');
	await picker(page, zone).setInputFiles(words);
	await button(page, 'Replace').click();
	await expect(region(page, 'Your cards')).toContainText('Cards from words.txt: 2');
	await expect(region(page, 'Your cards')).toContainText('so it’s left out: fish');
	// Nothing was typed since, and that file is still there, so another can take its place.
	await picker(page, zone).setInputFiles({ ...words, name: 'more.txt' });
	await expect(region(page, 'Your cards')).toContainText('Cards from more.txt: 2');
	await page.getByLabel('Deck name').fill('Animals');
	await button(page, 'Save in this browser').click();

	// The same deck in two tabs. An opened deck shows tabs, but a new line can be typed with a dash.
	const other = await context.newPage();
	await other.goto('tools/flashcards');
	await button(other, 'Open Animals').click();
	await add(other, 'cow - गाय');
	await expect(region(other, 'Your cards')).toContainText('3 cards');
	await button(other, 'Save changes').click();
	await add(page, 'bird - चिड़िया');
	await button(page, 'Save changes').click();
	await expect(region(page, 'Your cards')).toContainText('was saved as a separate deck');
	await expect(button(page, 'Open Animals')).toHaveCount(2);
	await expect(button(other, 'Open Animals')).toHaveCount(2);

	// Once the other tab saves this deck with fewer cards, the only full copy is on this screen.
	await lines(page).fill('dog - कुत्ता\nbird - चिड़िया');
	await page.getByLabel('Deck name').fill('Birds');
	await button(page, 'Save changes').click();
	await button(other, 'Open Birds').click();
	await lines(other).fill('bird\tचिड़िया');
	await button(other, 'Save changes').click();
	await expect(region(page, 'Saved decks')).toContainText('0 of 1 known');
	await button(page, 'Open Animals').click();
	await expect(region(page, 'Saved decks')).toContainText('Replace the cards you haven’t saved?');
	await expect(lines(page)).toHaveValue(/dog/);
});

/** Fill each tool with something that needs its fonts, and save a file. */
const tools: Record<string, (page: Page) => Promise<unknown>> = {
	'printable-paper-maker': async (page) => {
		await page.getByLabel('Heading (optional)').fill('नाम');
		await expect(region(page, 'Paper preview').locator('svg text')).toHaveText('नाम');
		await save(page, 'Download paper PDF');
	},
	'word-search-maker': async (page) => {
		await button(page, 'Hindi sample').click();
		await expect(region(page, 'Puzzle preview')).toContainText('10 words hidden');
		await save(page, 'Download puzzle PDF');
	},
	'poster-print-splitter': async (page) => {
		await button(page, 'Try a sample').click();
		await expect(region(page, 'Poster preview')).toContainText(/\d sheets/);
		await save(page, 'Download poster PDF');
	},
	'certificates-from-a-list': async (page) => {
		await button(page, 'Try a sample').click();
		await expect(region(page, 'Preview')).toContainText('of 5');
		await expect(region(page, 'Preview').getByRole('img')).toBeVisible();
		await save(page, 'Download one PDF, 5 pages');
	},
	flashcards: async (page) => {
		await button(page, 'Try a sample').click();
		await button(page, 'Print them').click();
		await save(page, 'Download cards PDF');
	}
};

test(
	'all five print tools work offline after one visit',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		await page.goto('./');
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		for (const [slug, exercise] of Object.entries(tools)) {
			await page.goto(`tools/${slug}`);
			await exercise(page);
		}
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await context.setOffline(true);
		for (const [slug, exercise] of Object.entries(tools)) {
			await page.goto(`tools/${slug}`);
			await exercise(page);
		}
		await context.setOffline(false);
		expect(await page.evaluate(() => localStorage.getItem('tiffin:flashcards'))).toBeNull();
	}
);

for (const colorScheme of ['light', 'dark'] as const)
	test(`every filled print tool fits 320 px in the ${colorScheme} theme and has no detectable accessibility violations`, async ({
		page
	}) => {
		await page.setViewportSize({ width: 320, height: 760 });
		await page.emulateMedia({ colorScheme });
		for (const [slug, exercise] of Object.entries(tools)) {
			await page.goto(`tools/${slug}`);
			await exercise(page);
			await fits(page);
		}
	});
