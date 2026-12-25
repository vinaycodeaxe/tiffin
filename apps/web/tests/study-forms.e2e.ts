import type { Page } from '@playwright/test';
import {
	captureClipboard,
	downloaded,
	expect,
	jpegSize,
	makePng,
	pageCount,
	pngFile,
	readZip,
	test
} from './fixtures';
import { expectAccessible, imagePixels, pdfjsText, pngSize } from './formats';
import { keepShelf, narrow } from './publishing';

test.beforeEach(narrow);

const output = (page: Page) => page.locator('section[aria-labelledby="output-heading"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const select = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const group = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const option = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

async function open(page: Page, slug: string) {
	await keepShelf(page);
	await page.goto(`tools/${slug}`);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

async function save(page: Page, name: string, filename: string) {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	expect(file.suggestedFilename()).toBe(filename);
	return downloaded(file);
}

/** Fits the screen, passes axe and keeps what was typed out of the address and the browser's storage. */
async function check(page: Page, secret: string) {
	await expectAccessible(page);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(page.url()).not.toMatch(/[?#]/);
	const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
	expect(kept).not.toContain('test:shelf-write');
	expect(kept).not.toContain(secret);
}

test('typing: times a test, scores it with the formulas shown and waits for input methods', async ({
	page
}) => {
	await page.clock.install();
	await open(page, 'typing-test');
	const box = field(page, 'Type here');
	const passage = page.getByRole('region', { name: 'Passage', exact: true });
	await select(page, 'Passage').selectOption('own');
	await field(page, 'Your passage').fill('abcd '.repeat(30));

	await box.evaluate((el) =>
		el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }))
	);
	await expect(page.getByText('Pasting is off here')).toBeVisible();
	// 100 key presses in a minute are 20 words of five, less one for the wrong word.
	await box.pressSequentially(`abcx ${'abcd '.repeat(19)}`);
	await expect(passage.locator('.wrong')).toHaveCount(1);
	await expect(select(page, 'Time')).toBeDisabled();
	await page.clock.fastForward(60_000);
	const result = page.getByRole('region', { name: 'Your result' });
	await expect(result.locator('dd')).toHaveText([/^19 /, /^20 /, '98.8%', '6,000']);
	await expect(page.getByText('100 key presses ÷ 5 ÷ 1 min = 20')).toBeVisible();
	await expect(page.getByRole('region', { name: 'Words to review' })).toContainText('abcx');
	// Keys pressed after the end change nothing.
	await box.press('z');
	await expect(box).toHaveValue(/abcd $/);
	await check(page, 'abcx');

	await button(page, 'Try again').click();
	await expect(box).toBeFocused();
	await expect(box).toHaveValue('');
	await option(page, 'हिन्दी').click();
	await select(page, 'Passage').selectOption('0');
	await select(page, 'Time').selectOption('0');
	const text = (await passage.innerText()).trim();
	await box.pressSequentially(`${text.split(/\s+/)[0]} `);
	const here = passage.locator('.here');
	await box.evaluate((el: HTMLTextAreaElement) => {
		el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		el.value += 'ख';
		el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
	});
	await expect(here).not.toHaveClass(/wrong/);
	await box.evaluate((el) =>
		el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
	);
	await expect(here).toHaveClass(/wrong/);
	await button(page, 'Finish now').press('Enter');
	await expect(result.getByRole('heading')).toBeFocused();
	await button(page, 'Start again').click();
	// Typing the whole passage ends the test by itself.
	await box.fill(text);
	await expect(result.locator('dd').nth(2)).toHaveText('100%');

	// Time runs out while a phonetic keyboard still shows Latin letters for the word being typed.
	await select(page, 'Time').selectOption('1');
	await box.pressSequentially(`${text.split(/\s+/)[0]} `);
	await box.evaluate((el: HTMLTextAreaElement) => {
		el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		el.value += 'ph';
		el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
	});
	await page.clock.fastForward(60_000);
	await expect(result.locator('dd').nth(2)).toHaveText('100%');
	await expect(page.getByRole('region', { name: 'Words to review' })).toHaveCount(0);
});

test('CGPA: matches the UGC example, follows an edited scale and rule, and plans a target', async ({
	page
}) => {
	await open(page, 'cgpa-calculator');
	await button(page, 'Add subject').click();
	await expect(group(page, 'Subject 5').getByLabel('Subject (optional)')).toBeFocused();
	await button(page, 'Add subject').click();
	const rows = [
		['3', 'A'],
		['4', 'B+'],
		['3', 'B'],
		['3', 'O'],
		['3', 'C'],
		['4', 'B']
	] as const;
	for (const [i, [credits, grade]] of rows.entries()) {
		const row = group(page, `Subject ${i + 1}`);
		await row.getByRole('textbox', { name: 'Credits' }).fill(credits);
		await row.getByRole('combobox', { name: 'Grade' }).selectOption(grade);
	}
	const answer = output(page).getByRole('status').first();
	await expect(answer).toContainText('CGPA 6.95');
	await expect(answer).toContainText('6.95 × 9.5 = 66.03%');
	await select(page, 'Rule').selectOption('less');
	await expect(answer).toContainText('6.95 × 10 − 7.5 = 62.00%');
	await field(page, 'Target CGPA').fill('7');
	await field(page, 'Credits still to come').fill('20');
	await expect(output(page)).toContainText('SGPA of 7.05 or more across the next 20 credits');
	await page.getByText('Grade scale', { exact: true }).click();
	await group(page, 'Grade 1').getByRole('textbox', { name: 'Grade points' }).fill('9');
	await expect(answer).toContainText('CGPA 6.80');
	await check(page, '6.80');

	await option(page, 'My CGPA').click();
	await field(page, 'CGPA').fill('8.25');
	await expect(answer).toContainText('8.25 × 10 − 7.5 = 75.00%');
	const copied = await captureClipboard(page);
	await button(page, 'Copy result').click();
	expect(await copied()).toBe('CGPA 8.25\n8.25 × 10 − 7.5 = 75.00%');
	// Shown as typed: rounded to 8.00, the sum wouldn't add up.
	await field(page, 'CGPA').fill('7.996');
	await expect(answer).toContainText('7.996 × 10 − 7.5 = 72.46%');
	await button(page, 'Reset').click();
	await expect(answer).toHaveCount(0);
});

test('attendance: says how many classes can be missed or must be attended for a target', async ({
	page
}) => {
	await open(page, 'attendance-calculator');
	await expect(field(page, 'Target attendance (%)')).toHaveValue('75');
	const physics = group(page, 'Subject 1');
	await physics.getByLabel('Classes attended').fill('39');
	await physics.getByLabel('Classes held').fill('48');
	const answer = output(page).getByRole('status');
	await expect(answer).toContainText('81.25%');
	await expect(answer).toContainText('You can miss the next 4 classes and stay at 75% or above.');
	await field(page, 'Target attendance (%)').fill('85');
	await expect(answer).toContainText(
		'Attend the next 12 classes without missing any to reach 85%.'
	);
	await field(page, 'Target attendance (%)').fill('75');
	await button(page, 'Add subject').click();
	const maths = group(page, 'Subject 2');
	await maths.getByLabel('Classes attended').fill('22');
	await maths.getByLabel('Classes held').fill('30');
	await maths.getByLabel('Classes left (optional)').fill('12');
	await expect(output(page).getByRole('listitem').last()).toContainText(
		'Attend at least 10 of the 12 classes left to finish at 75%. You can miss 2.'
	);
	await expect(answer).toContainText('All subjects together.');
	await check(page, '81.25');
	const last = output(page).getByRole('listitem').last();
	for (const [left, words] of [
		['1', 'Attend the last class to finish at 75% or above.'],
		['0', 'No classes are left, and you have not reached 75%.']
	] as const) {
		await maths.getByLabel('Classes held').fill('29');
		await maths.getByLabel('Classes attended').fill(left === '1' ? '22' : '21');
		await maths.getByLabel('Classes left (optional)').fill(left);
		await expect(last).toContainText(words);
	}
	await maths.getByLabel('Classes attended').fill('31');
	await expect(page.getByRole('alert')).toContainText('cannot be more than classes held');
});

/** Dark pixels: ink, and not the paper's pale lines. */
const ink = (page: Page, png: Buffer) =>
	page.evaluate(async (b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const image = await createImageBitmap(new Blob([bytes]));
		const g = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
		g.drawImage(image, 0, 0);
		const { data } = g.getImageData(0, 0, image.width, image.height);
		let dark = 0;
		for (let i = 0; i < data.length; i += 4)
			if (data[i]! + data[i + 1]! + data[i + 2]! < 420) dark++;
		return dark;
	}, png.toString('base64'));

test('handwriting: writes both scripts in its own fonts and saves a PDF, a PNG and a ZIP', async ({
	page
}) => {
	await open(page, 'text-to-handwriting');
	await button(page, 'Hindi sample').click();
	await expect(page.getByRole('img', { name: 'Page 1 of 1' })).toBeVisible();
	expect(
		await page.evaluate(() =>
			[...document.fonts]
				.filter((face) => face.family.includes('Tiffin'))
				.every((face) => face.status === 'loaded')
		)
	).toBe(true);
	const pdf = await save(page, 'Download', 'handwriting.pdf');
	expect(await pageCount(pdf)).toBe(1);
	await check(page, 'वाष्पीकरण');

	await page.locator('input[type=file]').setInputFiles({
		name: 'letter.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('The river is quiet today. '.repeat(160))
	});
	await select(page, 'Writing style').selectOption('flowing');
	await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
	await button(page, 'Next page').click();
	await select(page, 'Save as').selectOption('page');
	const second = await save(page, 'Download', 'handwriting-page-2.png');
	expect(pngSize(second)).toEqual({ width: 1654, height: 2339 });
	expect(await ink(page, second)).toBeGreaterThan(5000);
	await select(page, 'Save as').selectOption('pages');
	const zip = readZip(await save(page, 'Download', 'handwriting-pages.zip'));
	expect(Object.keys(zip)).toEqual(['handwriting-page-1.png', 'handwriting-page-2.png']);
	expect(zip['handwriting-page-2.png']!.equals(second)).toBe(true);

	await field(page, 'Text to write').fill('5 ≤ 7');
	await expect(page.getByText('another font draws them: ≤')).toBeVisible();
});

test('photo stamp: saves the strip in a JPG between the smallest and largest size', async ({
	page
}) => {
	await open(page, 'photo-name-and-date-stamp');
	await page.locator('input[type=file]').setInputFiles(pngFile('IMG 1.png', makePng(1500, 2000)));
	await field(page, 'Name').fill('ASHA VERMA');
	await page.getByLabel('Date', { exact: true }).fill('2026-04-05');
	await expect(page.getByRole('img', { name: 'It says: ASHA VERMA, 05-04-2026' })).toBeVisible();
	const jpg = await save(page, 'Download JPG', 'IMG 1-name-date.jpg');
	expect(jpg.length).toBeGreaterThanOrEqual(20 * 1024);
	expect(jpg.length).toBeLessThanOrEqual(50_000);
	const { width, height } = jpegSize(jpg);
	expect(width / height).toBeCloseTo(0.75, 2);
	const darkest = async (y: number) => {
		const points = Array.from({ length: width }, (_, x): [number, number] => [x, Math.round(y)]);
		return Math.min(...(await imagePixels(page, jpg, points)).pixels.map((p) => p[1]!));
	};
	// White at the foot, black letters in the strip, and the photo untouched above it.
	expect(await darkest(height - 3)).toBeGreaterThan(235);
	expect(await darkest(height * 0.88)).toBeLessThan(60);
	expect(await darkest(3)).toBeLessThan(20);
	await check(page, 'ASHA');

	await option(page, 'Below the photo').click();
	await select(page, 'Strip colour').selectOption('black');
	await page.getByLabel('Keep the photo’s pixel size').check();
	await field(page, 'Largest size (KB)').fill('300');
	const full = jpegSize(await save(page, 'Download JPG', 'IMG 1-name-date.jpg'));
	expect(full.width).toBe(1500);
	expect(full.height).toBeGreaterThan(2100);
	await field(page, 'Smallest size (KB)').fill('400');
	await expect(page.getByRole('alert')).toContainText('wider gap');
	await expect(button(page, 'Download JPG')).toHaveCount(0);
});

test('rent receipts: makes one PDF for a range of months and keeps the details off the device', async ({
	page
}) => {
	await open(page, 'rent-receipt-maker');
	await field(page, 'Tenant’s name').fill('Private Tenant');
	await field(page, 'Landlord’s name').fill('आशा वर्मा');
	await field(page, 'Address of the rented home').fill('12 Lake Road, Pune');
	await field(page, 'Monthly rent (₹)').fill('12500.50');
	const from = group(page, 'First month');
	const to = group(page, 'Last month');
	const year = String(new Date().getFullYear() - 1);
	for (const [end, month] of [
		[from, 'January'],
		[to, 'April']
	] as const) {
		await end.getByRole('combobox', { name: 'Month' }).selectOption(month);
		await end.getByRole('combobox', { name: 'Year' }).selectOption(year);
	}
	await field(page, 'Day of the month paid').fill('31');
	await field(page, 'Landlord’s PAN (optional)').fill('abcde1234');
	await expect(page.getByRole('alert')).toContainText('five letters, four digits');
	await field(page, 'Landlord’s PAN (optional)').fill('abcde1234f');
	await expect(page.getByText('payment dates are still to come')).toHaveCount(0);
	await page.getByLabel('Leave space for a revenue stamp').check();
	await expect(output(page).getByRole('status')).toContainText('4 receipts');
	await expect(output(page).getByRole('status')).toContainText('₹50,002.00 in total.');
	const pdf = await save(page, 'Download PDF', 'rent-receipts.pdf');
	expect(await pageCount(pdf)).toBe(2);
	const text = (await pdfjsText(pdf)).replace(/\s+/g, ' ');
	for (const part of [
		'Private Tenant',
		'आशा वर्मा',
		'Rs. 12,500.50',
		'Twelve Thousand Five Hundred and Fifty Paise Only',
		'ABCDE1234F',
		'Receipt 4 of 4',
		// The 31st becomes the last day of a shorter month.
		`Bank transfer on 30 April ${year}`,
		'Landlord’s signature',
		'Revenue'
	])
		expect(text).toContain(part);
	await expect(output(page).getByRole('article')).toHaveCount(1);
	await check(page, 'Private Tenant');
	await page.emulateMedia({ media: 'print' });
	await expect(output(page).getByRole('article')).toHaveCount(4);
	await page.emulateMedia({ media: 'screen' });
	await button(page, 'Reset').click();
	await expect(field(page, 'Tenant’s name')).toHaveValue('');
});

test('number to words: writes English and Hindi, both number systems, cheque lines and lists', async ({
	page
}) => {
	await open(page, 'number-to-words');
	const numbers = field(page, 'Numbers, one on each line');
	const answer = output(page).getByRole('status');
	await numbers.fill('12,34,567');
	await expect(answer).toContainText('Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven');
	await option(page, 'Million and billion').click();
	await expect(answer).toContainText(
		'One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven'
	);
	await option(page, 'Lakh and crore').click();
	await select(page, 'Wording').selectOption('cheque');
	await numbers.fill('4500.50');
	await expect(answer).toContainText('Rupees Four Thousand Five Hundred and Fifty Paise Only');
	await option(page, 'हिन्दी').click();
	await select(page, 'Wording').selectOption('number');
	await numbers.fill('125000\nabc\n99');
	await expect(answer).toContainText('2 of 3 numbers written out');
	const table = output(page).getByRole('table');
	await expect(table).toContainText('एक लाख पच्चीस हजार');
	await expect(table).toContainText('निन्यानवे');
	const csv = (await save(page, 'Download CSV', 'numbers-in-words.csv')).toString('utf8');
	expect(csv.split('\r\n')[1]).toBe('"1,25,000",एक लाख पच्चीस हजार');
	await check(page, 'पच्चीस');
});

test('deposits: matches published recurring deposit figures and shows a schedule', async ({
	page
}) => {
	await open(page, 'fd-and-rd-calculator');
	const answer = output(page).getByRole('status');
	const start = page.getByLabel('Start date');
	await field(page, 'Deposit amount').fill('100000');
	await field(page, 'Yearly interest rate (%)').fill('7');
	await field(page, 'Years').fill('1');
	await field(page, 'Months').fill('3');
	await start.fill('2027-11-30');
	// 1,00,000 × 1.0175⁵, and a February that has a 29th.
	await expect(answer).toContainText('1,09,061.66');
	await expect(answer).toContainText('28 February 2029');
	await expect(output(page).getByRole('table')).toContainText('2028-02-29');
	await page.getByRole('radio', { name: 'Paid out to you regularly' }).click();
	await expect(answer).toContainText('1,750.00 every quarter');
	// 1,750 ÷ (1.0058333² + 1.0058333 + 1)
	await select(page, 'How often it is paid out').selectOption('month');
	await expect(answer).toContainText('579.94 every month');

	await option(page, 'Recurring (RD)').click();
	await field(page, 'Monthly instalment').fill('100');
	await field(page, 'Yearly interest rate (%)').fill('5.8');
	await field(page, 'Number of monthly instalments').fill('60');
	// India Post's own table: ₹100 a month for five years at 5.8% gives ₹6,969.67.
	await expect(answer).toContainText('6,969.67');
	const csv = (await save(page, 'Download CSV', 'recurring-deposit.csv')).toString('utf8');
	const lines = csv.trim().split(/\r?\n/);
	expect(lines).toHaveLength(21);
	expect(lines.at(-1)).toMatch(/^INR,2032-11-30,300\.00,[\d.]+,6969\.67$/);
	await check(page, '6969.67');
});

test('all eight reopen and work offline after one visit', async ({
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
	for (const offline of [false, true]) {
		if (offline) {
			const cdp = await context.newCDPSession(page);
			await cdp.send('Network.clearBrowserCache');
			await cdp.detach();
			await context.setOffline(true);
		}
		for (const slug of [
			'cgpa-calculator',
			'attendance-calculator',
			'number-to-words',
			'fd-and-rd-calculator'
		]) {
			await page.goto(`tools/${slug}`);
			await button(page, 'Try a sample').click();
			await expect(output(page).getByRole('status').first()).toBeVisible();
		}
		await page.goto('tools/typing-test');
		await field(page, 'Type here').pressSequentially('The first ');
		await expect(page.locator('.passage .right')).toHaveCount(2);
		await page.goto('tools/rent-receipt-maker');
		await button(page, 'Try a sample').click();
		await save(page, 'Download PDF', 'rent-receipts.pdf');
		await page.goto('tools/photo-name-and-date-stamp');
		await button(page, 'Try a sample').click();
		await save(page, 'Download JPG', 'sample-photo-name-date.jpg');
		// The first visit only writes a page. Offline, the other style and both kinds of file have to be there too.
		await page.goto('tools/text-to-handwriting');
		await button(page, 'English sample').click();
		await expect(page.getByRole('img', { name: 'Page 1 of 1' })).toBeVisible();
		if (offline) {
			await select(page, 'Writing style').selectOption('flowing');
			expect(await pageCount(await save(page, 'Download', 'handwriting.pdf'))).toBe(1);
			await field(page, 'Text to write').fill('The river is quiet today. '.repeat(160));
			await expect(page.getByText('Page 1 of 2', { exact: true })).toBeVisible();
			await select(page, 'Save as').selectOption('pages');
			await save(page, 'Download', 'handwriting-pages.zip');
		}
		await page.waitForLoadState('networkidle');
	}
	await context.setOffline(false);
});
