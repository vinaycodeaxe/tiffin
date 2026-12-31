import type { Page } from '@playwright/test';
import { activeDownloads, downloaded, expect, openMore, test } from './fixtures';
import { expectAccessible, imagePixels, pdfText } from './formats';

const table =
	'\uFEFFid,place,amount,weight,note\r\n001,Pune,13,1,"one\r\ntwo"\r\n002,दिल्ली,-2,2,"say ""hi"""\r\n003,東京,7,3,\r\n';
const file = { name: 'not-stored.csv', mimeType: 'text/csv', buffer: Buffer.from(table) };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const editor = (page: Page) => page.getByRole('textbox', { name: 'Table with headings' });
const picker = (page: Page) => page.locator('main input[type=file]').first();

async function save(page: Page, format: string) {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button(page, `Download ${format}`).click()
	]);
	expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format.toLowerCase()}$`));
	return downloaded(download);
}

test.beforeEach(async ({ page, isMobile }) => {
	if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
	await page.addInitScript(() => {
		localStorage.setItem('tiffin:prefs', JSON.stringify({ keepShelf: true, calm: true }));
	});
});

async function checkPage(page: Page) {
	// Wait for focus scrolling to start before returning the links below the sticky header.
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		scrollTo({ top: 0, behavior: 'instant' });
	});
	await expectAccessible(page);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(page.url()).not.toMatch(/[?#]/);
	const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
	expect(storage).not.toMatch(
		/tiffin:stats|not-stored|PrivateCell|7654321|6382\.17|example\.invalid|PrivateRail|tiffin:tool-settings/
	);
	const { origins } = await page.context().storageState({ indexedDB: true });
	expect(origins).toMatchObject([
		{
			indexedDB: [
				{
					name: 'tiffin',
					stores: expect.arrayContaining([
						expect.objectContaining({ name: 'shelf', records: [] }),
						expect.objectContaining({ name: 'invoices', records: [] })
					])
				}
			]
		}
	]);
}

test('checks original CSV records and accepts quoted multilingual tables', async ({ page }) => {
	await page.goto('tools/csv-validator');
	await editor(page).fill('id,name,name,\n1,"two\nlines",x,\n2,name\n3,x,y,"unfinished');
	await button(page, 'Check CSV').press('Enter');
	const problems = page.getByRole('table', { name: 'Problems' });
	await expect(problems.locator('tbody th')).toHaveText(['1', '1', '3', '4']);
	await expect(problems).toContainText('duplicate heading');
	await expect(problems).toContainText('empty heading');
	await expect(problems).toContainText('Expected 4 fields, found 2');
	await expect(problems).toContainText('unclosed quote');
	await expect(page.locator('details ol li')).toHaveText(['id', 'name', 'name', '(empty)']);
	await checkPage(page);
	await picker(page).setInputFiles(file);
	await expect(page.getByText('No structural problems found')).toBeVisible();
	await expect(page.getByText('5 columns · 3 data records')).toBeVisible();
	await expect(problems).toHaveCount(0);
	await button(page, 'Reset').click();
	await expect(editor(page)).toHaveValue('');
	await expect(page.getByText('Original headings', { exact: true })).toHaveCount(0);
});

test('rejects excess, unsupported and unreadable files and cancels stale reads', async ({
	page
}) => {
	await page.addInitScript(() => {
		window.FileReader = class extends FileReader {
			override readAsArrayBuffer(file: Blob) {
				if (file instanceof File && file.name === 'delay.csv') {
					this.addEventListener('loadend', () => (document.documentElement.dataset.read = 'done'));
					window.addEventListener('finish-read', () => super.readAsArrayBuffer(file), {
						once: true
					});
				} else super.readAsArrayBuffer(file);
			}
		};
	});
	await page.goto('tools/csv-validator');
	const alert = page.getByRole('alert');
	await picker(page).setInputFiles([file, { ...file, name: 'other.csv' }]);
	await expect(alert).toContainText('just one');
	await picker(page).setInputFiles({ ...file, buffer: Buffer.alloc(1024 * 1024 + 1) });
	await expect(alert).toContainText('1 MiB');
	await picker(page).setInputFiles({ ...file, buffer: Buffer.from('%PDF-1.7') });
	await expect(alert).toContainText('CSV or TSV');
	await picker(page).setInputFiles({ ...file, buffer: Buffer.from([0xef, 0xff]) });
	await expect(alert).toContainText('UTF-8');
	await picker(page).setInputFiles({ ...file, name: 'delay.csv' });
	await button(page, 'Cancel').click();
	await page.evaluate(() => window.dispatchEvent(new Event('finish-read')));
	await expect(page.locator('html')).toHaveAttribute('data-read', 'done');
	await expect(page.getByText('Reading cancelled.')).toBeVisible();
	await expect(editor(page)).toHaveValue('');
});

test('plots real values around zero and breaks the line at a gap @smoke', async ({ page }) => {
	await page.goto('tools/table-chart-maker');
	await editor(page).fill(
		'code,PrivateCell,value\n001,Pune,13\n002,दिल्ली,-2\n003,Tokyo,\n004,Leeds,7'
	);
	await button(page, 'Make chart').click();
	await page.getByLabel('Label column').selectOption({ label: 'PrivateCell' });
	await page.getByLabel('Value column').selectOption({ label: 'value' });
	const values = page.getByRole('table', { name: 'Chart values' });
	await expect(values.locator('tbody th')).toHaveText(['Pune', 'दिल्ली', 'Tokyo', 'Leeds']);
	await expect(values.locator('tbody td')).toHaveText(['13', '-2', 'Gap', '7']);
	await checkPage(page);
	const active = await activeDownloads(page);
	// Decode the downloaded image independently. At these four centres the zero axis
	// is near y=505; the 13 and 7 bars start near y=110 and 292, and -2 ends near 566.
	const bars = await imagePixels(page, await save(page, 'PNG'), [
		[273, 150],
		[526, 540],
		[526, 200],
		[780, 330],
		[1033, 320],
		[1033, 200]
	]);
	const coloured = ([r, g, b]: number[]) => g! > r! + 50 && b! > r! + 50;
	expect(bars.pixels.map(coloured)).toEqual([true, true, false, false, true, false]);
	await page.getByRole('radio', { name: 'Bar chart' }).press('ArrowRight');
	await expect(page.getByRole('img', { name: /Line chart: value by PrivateCell/ })).toBeVisible();
	const line = await imagePixels(page, await save(page, 'PNG'), [
		[273, 150],
		[399, 338],
		[780, 429],
		[1033, 292]
	]);
	expect(line.pixels.map(coloured)).toEqual([false, true, false, true]);
	expect(await active()).toBeGreaterThan(0);
	await button(page, 'Save settings').click();
	const key = 'tiffin:tool-settings:data.table-chart';
	expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe('{"chart":"line"}');
	await button(page, 'Reset').click();
	expect(await active()).toBe(0);
	await page.reload();
	await expect(editor(page)).toHaveValue('');
	// There's no chart to style yet.
	await expect(page.getByRole('radio', { name: 'Line chart' })).toHaveCount(0);
	await button(page, 'Try a sample').click();
	await expect(page.getByRole('radio', { name: 'Line chart' })).toBeChecked();
	await button(page, 'Remove saved settings').click();
	expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
	await page.getByLabel('Value column').selectOption({ label: 'Month' });
	await expect(page.getByRole('alert')).toContainText('No numeric values');
	await expect(button(page, 'Download PNG')).toHaveCount(0);
	await button(page, 'Reset').click();
	await expect(page.locator('main canvas')).toHaveCount(0);
});

test('exports the same fictional records twice and remembers only the chosen format', async ({
	page
}) => {
	await page.goto('tools/sample-data-generator');
	await page.getByLabel('Seed').fill('7654321');
	await page.getByLabel(/Records \(1/).fill('12');
	await page.getByText('Fictional alias', { exact: true }).click();
	await button(page, 'Generate data').press('Enter');
	await expect(page.getByText(/Showing 8 of 12/)).toBeVisible();
	await checkPage(page);
	const active = await activeDownloads(page);
	const lines = (await save(page, 'CSV')).toString().trimEnd().split('\n');
	await page.getByRole('radio', { name: 'CSV' }).press('ArrowRight');
	const first = await save(page, 'JSON');
	const rows = JSON.parse(first.toString()) as Record<string, string | number | boolean>[];
	expect(rows).toHaveLength(12);
	expect(rows[0]).toMatchObject({
		id: 1,
		active: expect.any(Boolean),
		price: expect.any(Number),
		email: expect.stringMatching(/@example\.invalid$/)
	});
	expect(rows[0]).not.toHaveProperty('alias');
	// These fields have no commas or newlines; compare every value, not just the preview.
	expect(lines).toEqual([
		Object.keys(rows[0]!).join(','),
		...rows.map((row) => Object.values(row).join(','))
	]);
	await button(page, 'Generate data').click();
	expect(await save(page, 'JSON')).toEqual(first);
	await button(page, 'Save settings').click();
	const key = 'tiffin:tool-settings:data.sample-data';
	expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe('{"format":"json"}');
	expect(await active()).toBeGreaterThan(0);
	await button(page, 'Reset').click();
	await expect(button(page, 'Download JSON')).toBeDisabled();
	expect(await active()).toBe(0);
	await page.goto('privacy');
	await button(page, 'Clear: Saved tool settings').click();
	expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
});

test('computes list and column statistics, including exclusions and fractional weights', async ({
	page
}) => {
	await page.goto('tools/statistics-calculator');
	const summary = page.getByRole('region', { name: 'Summary', exact: true });
	const metric = (name: string) =>
		summary.getByText(name, { exact: true }).locator('..').locator('dd');
	await page.getByLabel('Values', { exact: true }).fill('0,10,20');
	await page.getByLabel('Weights (optional)').fill('.1,.2');
	await button(page, 'Calculate').click();
	await expect(page.getByRole('alert')).toContainText('one weight per value');
	await page.getByLabel('Weights (optional)').fill('.1,.2,.3');
	await button(page, 'Calculate').press('Enter');
	await expect(metric('Median')).toHaveText('15');
	await page.getByLabel('Values', { exact: true }).fill('13,,oops');
	await button(page, 'Calculate').click();
	await expect(summary).toContainText('1 blank, 1 non-numeric');
	await expect(metric('Sample variance')).toHaveText('Undefined');
	await picker(page).setInputFiles(file);
	await page.getByLabel('Value column').selectOption({ label: 'amount' });
	await expect(summary).toContainText('Mean: 6');
	await expect(metric('Sum')).toHaveText('18');
	await expect(metric('Median')).toHaveText('7');
	await expect(metric('Population variance')).toHaveText('38');
	await expect(metric('Sample variance')).toHaveText('57');
	await page.getByLabel('Weight column').selectOption({ label: 'weight' });
	await expect(summary).toContainText('Weighted mean: 5');
	await page.getByText('How weights and spread work').click();
	await checkPage(page);
	await button(page, 'Reset').click();
	await expect(page.getByLabel('Values', { exact: true })).toHaveValue('');
	await expect(metric('Median')).toHaveCount(0);
});

test(
	'balances expenses by date, category and currency in a CSV and a printable PDF',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('tools/expense-report');
		for (const [i, amount] of ['0.10', '.20', '129'].entries()) {
			if (i) await button(page, 'Add expense').click();
			const item = page.getByRole('group', { name: `Expense ${i + 1}` });
			await item.getByLabel('Date').fill(i === 0 ? '2026-01-03' : '2026-01-04');
			await item.getByLabel('Category').fill(i < 2 ? 'PrivateRail' : '=Meal');
			await item.getByLabel('Currency').selectOption(i < 2 ? 'USD' : 'JPY');
			if (i === 2) {
				await item.getByLabel('Amount').fill('1.50');
				await expect(page.getByRole('alert')).toContainText('no decimals');
				await expect(button(page, 'Download CSV')).toHaveCount(0);
			}
			await item.getByLabel('Amount').fill(amount);
		}
		await expect(page.getByText('USD 0.30', { exact: true })).toBeVisible();
		await expect(page.getByText('JPY 129', { exact: true })).toBeVisible();
		await checkPage(page);
		const active = await activeDownloads(page);
		const csv = (await save(page, 'CSV')).toString().trimEnd().split('\n');
		expect(csv).toContain('Day total,2026-01-04,,USD,0.20');
		expect(csv).toContain('Category total,,PrivateRail,USD,0.30');
		expect(csv).toContain("Expense,2026-01-04,'=Meal,JPY,129");
		expect(csv.filter((line) => line.startsWith('Total,'))).toEqual([
			'Total,,,USD,0.30',
			'Total,,,JPY,129'
		]);
		const pdf = pdfText(await save(page, 'PDF'));
		expect(pdf).toContain('USD\n0.30');
		expect(pdf).toContain('JPY\n129');
		expect(pdf).toContain('PrivateRail');
		expect(await active()).toBe(2);
		await button(page, 'Remove: Expense 3').click();
		await expect(page.getByText('JPY 129', { exact: true })).toHaveCount(0);
		await button(page, 'Reset').click();
		await expect(page.getByLabel('Category', { exact: true })).toHaveValue('');
		await expect(button(page, 'Download PDF')).toHaveCount(0);
		expect(await active()).toBe(0);
	}
);

test('splits the final bill and its tax and tip down to the currency unit', async ({ page }) => {
	await page.goto('tools/bill-splitter');
	const currency = page.getByRole('combobox', { name: 'Currency' });
	await currency.selectOption('USD');
	const subtotal = page.getByLabel('Subtotal before tax and tip');
	await subtotal.fill('100.00');
	const amounts = page.locator('main table tbody tr td:first-of-type');
	await expect(amounts).toHaveText(['33.34', '33.33', '33.33']);
	await subtotal.fill('80');
	await page.getByLabel('Tax amount').fill('15');
	await page.getByLabel('Tip amount').fill('5');
	await page.getByRole('radio', { name: 'Equal' }).press('ArrowRight');
	await page.getByLabel('Person 2 share').fill('2');
	await expect(amounts).toHaveText(['25.00', '50.00', '25.00']);
	await expect(page.locator('main table tbody tr').nth(1).locator('td')).toHaveText([
		'50.00',
		'40.00',
		'7.50',
		'2.50'
	]);
	await subtotal.fill('6382.17');
	await checkPage(page);
	await currency.selectOption('JPY');
	await expect(page.getByRole('alert')).toContainText('no decimals');
	await button(page, 'Reset').click();
	await expect(subtotal).toHaveValue('');
	await expect(amounts).toHaveCount(0);
});

test(
	'temporary file handoffs, drops and pastes stay off the shelf without erasing prior results',
	{ tag: '@base' },
	async ({ page, browserName }) => {
		const exposed: string[] = [];
		const privateText = /not-stored|PrivateCell|PrivateRail|6382\.17|7654321/;
		page.on('request', (r) => {
			if (r.method() !== 'GET' || privateText.test(r.url()) || r.url().includes('/models/'))
				exposed.push(r.url());
		});
		page.on('console', (message) => {
			if (privateText.test(message.text())) exposed.push(message.text());
		});
		await page.goto('./');
		await picker(page).setInputFiles(file);
		await expect(page.getByRole('heading', { name: /not-stored.csv/ })).toBeVisible();
		const validate = page.getByRole('button', { name: /^CSV validator/ });
		if (!(await validate.isVisible())) await page.getByText('More tools for these files').click();
		await validate.click();
		await expect(page.getByText('No structural problems found')).toBeVisible();
		await expect(editor(page)).toHaveValue(/001,Pune,13/);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /Table chart maker/ })
			.click();
		await expect(editor(page)).toHaveValue('');
		await page.getByRole('region', { name: 'Add a CSV or TSV file' }).evaluate((zone) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(
				new File(['PrivateCell\tcount\nGreen\t4\nBlue\t5'], 'not-stored.tsv', {
					type: 'text/tab-separated-values'
				})
			);
			zone.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
		});
		await expect(page.getByRole('table', { name: 'Chart values' })).toContainText('PrivateCell');
		await page.goto('tools/statistics-calculator');
		await button(page, 'Calculate').waitFor();
		await page.evaluate(() => {
			const clipboardData = new DataTransfer();
			clipboardData.items.add(new File(['1,2,3'], 'not-stored.txt', { type: 'text/plain' }));
			document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
		});
		await expect(page.getByText('Mean: 2', { exact: true })).toBeVisible();
		await page.goto('tools/expense-report');
		await page.getByLabel('Category').fill('PrivateRail');
		await page.getByLabel('Amount', { exact: true }).fill('6382.17');
		const active = await activeDownloads(page);
		await save(page, 'CSV');
		expect(await active()).toBe(1);
		const privacy = page.getByRole('link', { name: /Open the Privacy center/ });
		await privacy.click();
		const shelf = page.getByRole('listitem').filter({ hasText: 'Shelf' });
		await expect(shelf).toContainText('(0,');
		expect(await active()).toBe(0);
		expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
			privateText
		);
		expect(exposed).toEqual([]);
		// The original transform retains its own input and output. Opening a temporary
		// studio on that result must neither add another copy nor remove either file.
		await page.goto('tools/clean-csv');
		await picker(page).setInputFiles({ ...file, name: 'existing.csv' });
		await button(page, 'Clean CSV').click();
		const results = page.getByRole('region', { name: 'Results' });
		await openMore(results);
		for (const name of ['CSV validator', 'Statistics calculator', 'Structured data masker'])
			await expect(results.getByRole('button', { name, exact: true })).toBeVisible();
		await expect(results.getByRole('button', { name: 'Spreadsheet privacy review' })).toHaveCount(
			0
		);
		await results.getByRole('button', { name: 'Table chart maker' }).click();
		await expect(page.getByRole('table', { name: 'Chart values' })).toContainText('13');
		await button(page, 'Reset').click();
		await privacy.click();
		await expect(shelf).toContainText('(2,');
		// Playwright's private WebKit context can reject IndexedDB Blob writes in
		// the source transform. Both engines still retain its two in-memory items.
		if (browserName === 'chromium') {
			await page.reload();
			await expect(shelf).toContainText('(2,');
		}
	}
);

test('reports storage denial without losing work or blocking export', async ({ page }) => {
	await page.goto('tools/sample-data-generator');
	await button(page, 'Generate data').click();
	await page.evaluate(() => {
		Storage.prototype.setItem = () => {
			throw new DOMException('Blocked', 'SecurityError');
		};
	});
	await button(page, 'Save settings').click();
	await expect(page.getByRole('alert')).toContainText('Could not save');
	expect((await save(page, 'CSV')).toString().trimEnd().split('\n')).toHaveLength(26);
});

test('finds the six tasks in the catalogue and keyboard palette', async ({ page }) => {
	const tasks = [
		['validate csv', 'CSV validator'],
		['csv chart', 'Table chart maker'],
		['test data', 'Sample data generator'],
		['standard deviation', 'Statistics calculator'],
		['travel expenses', 'Expense report'],
		['split bill', 'Bill splitter']
	] as const;
	await page.goto('tools');
	for (const [query, title] of tasks) {
		await page.getByRole('searchbox').fill(query);
		await expect(
			page.getByRole('region', { name: 'Search results' }).getByRole('link').first()
		).toContainText(title);
	}
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog');
	for (const [query, title] of tasks) {
		await palette.getByRole('combobox').fill(query);
		await expect(palette.getByRole('option').first()).toContainText(title);
	}
	await palette.getByRole('combobox').press('Enter');
	await expect(page.getByRole('heading', { name: 'Bill splitter', exact: true })).toBeVisible();
});

test(
	'repeats the six studios from service-worker storage without the HTTP cache',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(
			browserName !== 'chromium',
			'Playwright controls the service worker and HTTP cache in Chromium.'
		);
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
			await page.goto('tools/csv-validator');
			await button(page, 'Try a sample').click();
			await expect(page.getByRole('table', { name: 'Problems' })).toContainText(
				'duplicate heading'
			);
			await page.goto('tools/table-chart-maker');
			await button(page, 'Try a sample').click();
			await expect(page.getByRole('table', { name: 'Chart values' })).toContainText('-2');
			await save(page, 'PNG');
			await page.goto('tools/sample-data-generator');
			await button(page, 'Generate data').click();
			await expect(page.getByRole('region', { name: 'Sample records' })).toContainText(
				'@example.invalid'
			);
			await page.goto('tools/statistics-calculator');
			await button(page, 'Try a sample').click();
			await expect(page.getByText('Mean: 6', { exact: true })).toBeVisible();
			await page.goto('tools/expense-report');
			await page.getByLabel('Category').fill('Rail');
			await page.getByLabel('Amount', { exact: true }).fill('3.25');
			expect(pdfText(await save(page, 'PDF'))).toContain('INR\n3.25');
			await page.goto('tools/bill-splitter');
			await page.getByLabel('Subtotal before tax and tip').fill('100');
			await expect(page.locator('main table tbody tr td:first-of-type')).toHaveText([
				'33.34',
				'33.33',
				'33.33'
			]);
		}
		await context.setOffline(false);
	}
);
