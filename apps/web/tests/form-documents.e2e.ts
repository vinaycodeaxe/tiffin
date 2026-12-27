import type { Page } from '@playwright/test';
import { readPdf, readWord } from '../../../packages/tools/test/document-reading';
import {
	codeWith,
	downloaded,
	expect,
	facePhoto,
	holdBack,
	inspectImage,
	pageCount,
	PDF_WRITER,
	pngFile,
	test
} from './fixtures';
import { pngSize } from './formats';
import { layout, nothingStored } from './layout';

// Pages, files and saved work are unit-tested in packages/tools/test, and undo and drafts in
// src/lib/studios/documents. These follow one person through each maker and read the files they'd get.
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const choice = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const section = (page: Page, name: string) =>
	page.getByRole('region', { name, exact: true }).filter({ has: button(page, name) });

/** A phone shows the form or its pages, a wide screen both. */
async function show(page: Page, side: 'Edit' | 'Preview') {
	const tab = page.getByRole('radio', { name: side, exact: true });
	if (await tab.isVisible()) await tab.click();
}

/** What someone has once the page shows what they typed. */
async function save(page: Page, name: string) {
	await show(page, 'Preview');
	await expect(button(page, name)).toBeEnabled();
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), data: await downloaded(file) };
}
const read = async (data: Buffer) => readPdf(new Uint8Array(data));

async function menu(page: Page, name: string, action: string) {
	await page.locator(`summary[aria-label="Options for ${name}"]`).click();
	await page.locator('details[open]').getByRole('button', { name: action, exact: true }).click();
}

test('a resume goes from the form to a PDF, a Word file, the checker and back @smoke', async ({
	page
}) => {
	await page.goto('tools/resume-and-cv-maker');
	await field(page, 'Full name').fill('Ravi Kumar');
	await field(page, 'Email').fill('ravi@example.com');
	await button(page, 'Work experience').click();
	const jobs = section(page, 'Work experience');
	await jobs.getByLabel('Job title').fill('Accountant');
	await jobs.getByLabel('Company').fill('Example Traders');
	await jobs
		.getByLabel('Description, one point on each line')
		.fill('Closed the books\nTrained two');
	await button(page, 'Skills').click();
	await field(page, 'Skills').fill('Tally, Excel');
	await menu(page, 'Skills', 'Move up');
	// The focus stays, so it can go on up without the mouse.
	await expect(button(page, 'Move up')).toBeFocused();
	await page.keyboard.press('Enter');

	const pdf = await save(page, 'Download PDF');
	expect(pdf.name).toBe('Ravi Kumar - Resume.pdf');
	expect(await read(pdf.data)).toMatchObject({
		pages: 1,
		title: 'Ravi Kumar – Resume',
		links: ['mailto:ravi@example.com'],
		languages: ['en'],
		tagged: [
			'H1: Ravi Kumar',
			'P: ravi@example.com',
			'H2: Skills',
			'P: Tally, Excel',
			'H2: Work experience',
			'H3: Accountant',
			'P: Example Traders',
			'LI: • Closed the books',
			'LI: • Trained two'
		]
	});

	// The checker gets this PDF, and Back brings the form as it was, also after a double click.
	await button(page, 'Resume readability checker').dblclick();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Resume readability checker');
	// A phone starts with the page itself, so the text may be a tap away.
	await expect(page.getByText('ravi@example.com').first()).toBeAttached();
	await page.goBack();
	await expect(field(page, 'Full name')).toHaveValue('Ravi Kumar');
	await nothingStored(page, /Ravi|ravi/);

	const word = await save(page, 'Word (DOCX)');
	expect(word.name).toBe('Ravi Kumar - Resume.docx');
	const { paragraphs } = await readWord(new Blob([new Uint8Array(word.data)]));
	expect(paragraphs).toEqual(expect.arrayContaining(['Title: Ravi Kumar', 'Point: Trained two']));

	// Removing asks nothing, as it can be undone. The focus is on that, also after two neighbours.
	await show(page, 'Edit');
	await menu(page, 'Skills', 'Remove');
	await expect(button(page, 'Undo')).toBeFocused();
	await menu(page, 'Work experience', 'Remove');
	await expect(button(page, 'Work experience')).toHaveCount(0);
	await expect(button(page, 'Undo')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Work experience')).toBeFocused();

	let asked = '';
	page.once('dialog', (dialog) => {
		asked = dialog.message();
		void dialog.dismiss();
	});
	await page.getByRole('link', { name: 'Tools', exact: true }).first().click();
	await expect.poll(() => asked).toBe('Some text isn’t saved. Leave and lose it?');
	await expect(field(page, 'Full name')).toHaveValue('Ravi Kumar');
});

test('a PDF can be asked for before the code that writes it is there', async ({ page }) => {
	const arrive = await holdBack(page, codeWith(PDF_WRITER));
	await page.goto('tools/resume-and-cv-maker');
	await field(page, 'Full name').fill('Ravi Kumar');
	await show(page, 'Preview');
	const download = page.waitForEvent('download');
	await button(page, 'Download PDF').click();
	await expect(page.getByText('Preparing…')).toBeVisible();
	arrive();
	expect(await read(await downloaded(await download))).toMatchObject({
		pages: 1,
		title: 'Ravi Kumar – Resume'
	});
});

test('a biodata goes from English to Hindi, and to a PDF and a picture like the preview @smoke', async ({
	page
}) => {
	await page.goto('tools/marriage-biodata-maker');
	await button(page, 'Try a sample').click();
	await show(page, 'Preview');
	await choice(page, 'Language').selectOption('hi');
	await choice(page, 'Paper size').selectOption('a4');
	await page.getByRole('radio', { name: 'Arch', exact: true }).check();
	const pdf = await save(page, 'Download PDF');
	const { tagged, languages, pages } = await read(pdf.data);
	expect([pdf.name, pages, languages.includes('hi')]).toEqual(['आशा वर्मा - Biodata.pdf', 1, true]);
	expect(tagged).toEqual(
		expect.arrayContaining([
			'H1: आशा वर्मा',
			'P: जन्म तिथि: 14 मार्च 1998',
			'P: भाषाएँ: हिन्दी, मराठी, अंग्रेज़ी'
		])
	);

	const picture = await save(page, 'Picture (PNG)');
	const { width, height } = pngSize(picture.data);
	expect(width / height).toBeCloseTo(210 / 297, 2);
	// The tint beside the arch, and the shirt in the photo under it.
	const points: [number, number][] = [
		[0.055, 0.21],
		[0.5, 0.245]
	];
	const { pixels } = await inspectImage(
		page,
		picture.data,
		'image/png',
		points.map(([x, y]) => [Math.floor(x * width), Math.floor(y * height)])
	);
	const preview = page.getByRole('img', { name: 'Page 1' }).locator('canvas');
	const shown = await preview.evaluate((canvas: HTMLCanvasElement, points) => {
		const g = canvas.getContext('2d')!;
		return points.map(([x, y]) => [
			...g.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data
		]);
	}, points);
	for (const [i, pixel] of pixels.entries())
		for (const [k, value] of pixel.entries())
			expect(
				Math.abs(value - shown[i]![k]!),
				`${pixel.join()} and ${shown[i]!.join()}`
			).toBeLessThan(12);
	expect(pixels[0]).not.toEqual(pixels[1]);

	// Clearing the sample brings an empty form, in the design and language chosen with it.
	await show(page, 'Edit');
	await button(page, 'Clear sample').click();
	await expect(field(page, 'नाम')).toHaveValue('');
	await field(page, 'नाम').fill('मीरा');
	await page
		.locator('input[type=file][accept*="image/png"]')
		.setInputFiles(pngFile('me.png', await facePhoto(page)));
	await expect(page.getByRole('img', { name: 'Photo preview' })).toBeVisible();
	const personal = section(page, 'व्यक्तिगत जानकारी');
	await personal.getByRole('button', { name: 'Add field' }).click();
	await button(page, 'Your own field').click();
	await page.keyboard.type('Favourite food');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Poha');
	const own = await read((await save(page, 'Download PDF')).data);
	expect(own.tagged.filter((line) => line !== 'Figure:')).toEqual([
		'P: बायोडाटा',
		'H1: मीरा',
		'H2: व्यक्तिगत जानकारी',
		'P: Favourite food: Poha'
	]);
	expect(own.tagged).toContain('Figure:');
	await nothingStored(page, /मीरा|Poha/);
});

for (const [slug, open] of [
	['resume-and-cv-maker', ['Work experience', 'Skills']],
	['marriage-biodata-maker', ['Family details']]
] as const)
	test(`${slug} has no detectable accessibility violations`, async ({ page }) => {
		for (const colorScheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme });
			await page.goto(`tools/${slug}`);
			await button(page, 'Try a sample').click();
			for (const name of open) await button(page, name).click();
			await button(page, 'Add section').click();
			await layout(page);
			await page.setViewportSize({ width: 320, height: 640 });
			await layout(page);
			await show(page, 'Preview');
			await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible();
			await layout(page);
			await page.setViewportSize({ width: 1280, height: 720 });
		}
	});

test('a draft is kept only when asked, and goes with “Erase everything” in every tab', async ({
	page,
	context
}) => {
	const keep = (tab: Page) => tab.getByLabel('Keep a draft in this browser');
	await page.goto('tools/resume-and-cv-maker');
	await field(page, 'Full name').fill('Canary Kumar');
	await expect(button(page, 'Save your work')).toBeEnabled();
	await nothingStored(page, /Canary/);
	await keep(page).check();
	await expect(page.getByText('Saved in this browser')).toBeVisible();

	const other = await context.newPage();
	const goto = async (path: string) => {
		await other.goto(path);
		await other.locator('html[data-ready]').waitFor({ state: 'attached' });
	};
	await goto('tools/resume-and-cv-maker');
	await expect(field(other, 'Full name')).toHaveValue('Canary Kumar');
	await expect(keep(other)).toBeChecked();
	// The other tab follows, as nothing typed there would be lost.
	await field(page, 'Full name').fill('Canary K. Kumar');
	await expect(field(other, 'Full name')).toHaveValue('Canary K. Kumar');

	await goto('privacy');
	const row = other.getByRole('listitem').filter({ hasText: 'Resume and biodata drafts' });
	await expect(row).toContainText('1 saved');
	await button(other, 'Erase everything').click();
	await expect(other.getByRole('alert')).toContainText('Resume and biodata drafts (1)');
	await button(other, 'Erase everything').click();
	await expect(other.getByText('Everything erased from this browser')).toBeVisible();
	await expect(row).toContainText('0 saved');

	// The open form keeps its text, but doesn't bring the draft back.
	await expect(keep(page)).not.toBeChecked();
	await expect(page.getByText('The draft was deleted in another tab')).toBeVisible();
	await field(page, 'Full name').fill('Canary again');
	await page.waitForTimeout(800);
	await nothingStored(page, /Canary/);
});

test('both makers save every kind of file offline after one use', async ({
	page,
	browserName,
	context
}) => {
	test.skip(browserName !== 'chromium', 'Clearing the HTTP cache requires the Chromium protocol.');
	await page.goto('./');
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	for (const slug of ['resume-and-cv-maker', 'marriage-biodata-maker']) {
		await page.goto(`tools/${slug}`);
		await button(page, 'Try a sample').click();
		await show(page, 'Preview');
		await expect(page.getByRole('img', { name: 'Page 1' }).locator('canvas')).toBeVisible();
		// What saving needs loads once the page is quiet.
		await page.waitForTimeout(2500);
		await page.waitForLoadState('networkidle');
	}
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await cdp.detach();
	await context.setOffline(true);
	await page.goto('tools/resume-and-cv-maker');
	await button(page, 'Try a sample').click();
	await show(page, 'Preview');
	for (const design of ['Classic', 'Two columns']) {
		await page.getByRole('radio', { name: design, exact: true }).check();
		expect(await pageCount((await save(page, 'Download PDF')).data)).toBe(1);
	}
	await save(page, 'Word (DOCX)');
	await page.goto('tools/marriage-biodata-maker');
	await button(page, 'Try a sample').click();
	await show(page, 'Preview');
	await choice(page, 'Language').selectOption('hi');
	for (const kind of ['Download PDF', 'Word (DOCX)', 'Picture (PNG)']) await save(page, kind);
	await context.setOffline(false);
});
