import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { msg, workbook } from '../../../packages/tools/test/make-files';
import { downloaded, expect, readZip, showToolShortcuts, test } from './fixtures';
import { expectAccessible, pdfjsText } from './formats';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page, name: string | RegExp) =>
	page.getByRole('radio', { name, exact: typeof name === 'string' });
const picker = (page: Page) => page.locator('main input[type=file]').first();
const upload = (name: string, content: string | Buffer, mimeType = 'application/octet-stream') => ({
	name,
	mimeType,
	buffer: Buffer.from(content)
});
const csv = (name: string, text: string) => upload(name, text, 'text/csv');
/** The same meaningless bytes every time. Really random ones now and then look like some other kind of file. */
const noise = (length: number) =>
	Buffer.concat(
		Array.from({ length: Math.ceil(length / 32) }, (_, i) =>
			createHash('sha256').update(`noise ${i}`).digest()
		)
	).subarray(0, length);
const fixture = (name: string) =>
	readFileSync(new URL(`../../../packages/tools/test/fixtures/parquet/${name}`, import.meta.url));

/** Presses a save button and gives the file it makes. */
async function save(page: Page, name: string): Promise<[string, Buffer]> {
	const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return [download.suggestedFilename(), await downloaded(download)];
}

/** A saved sheet's cells, from its XML: a second opinion on what was written. */
function cells(xlsx: Buffer, sheet = 1): Record<string, string> {
	const xml = readZip(xlsx)[`xl/worksheets/sheet${sheet}.xml`]!.toString();
	const found = xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*><v>([^<]*)</g);
	return Object.fromEntries([...found].map(([, at, value]) => [at!, value!] as const));
}

/** Readable by everyone, no wider than the screen, and nothing kept about the files. */
async function settled(page: Page) {
	await showToolShortcuts(page);
	await expectAccessible(page);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(page.url()).not.toMatch(/[?#]/);
	const { origins } = await page.context().storageState({ indexedDB: true });
	expect(JSON.stringify(origins)).not.toMatch(
		/PrivateName|private-file|\.(?:xlsx|csv|db|parquet|eml|msg|vcf|ics)\b/
	);
}

test.beforeEach(async ({ page, isMobile }) => {
	if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
	await page.addInitScript(() => {
		localStorage.setItem('tiffin:prefs', JSON.stringify({ keepShelf: true, calm: true }));
	});
});

test('merges Excel and CSV files by column name and keeps every digit @smoke', async ({ page }) => {
	await page.goto('tools/merge-spreadsheets');
	await picker(page).setInputFiles([
		upload(
			'march.xlsx',
			workbook({
				Orders: [
					['Order ID', 'City', 'Paid on', 'Amount'],
					['00042', 'Pune', new Date(2026, 2, 4), 1250.5]
				],
				Notes: [['Not a table'], ['Leave me out']]
			})
		),
		csv(
			'april.csv',
			'amount,order_id,Town,Phone\n99.90,1234567890123456789,नागपुर,+91 98765 43210\n'
		)
	]);
	await expect(
		page.getByRole('heading', { name: '4 columns aren’t in every table' })
	).toBeVisible();
	await expect(page.getByRole('checkbox', { name: /^Orders/ })).toBeChecked();
	await expect(page.getByRole('checkbox', { name: /^Notes/ })).not.toBeChecked();

	const preview = page.getByRole('region', { name: 'Preview of the merged table' });
	await page.getByRole('combobox', { name: /^Town/ }).selectOption({ label: 'Put in “City”' });
	await expect(preview.getByRole('columnheader', { name: 'Town' })).toHaveCount(0);
	await page.getByRole('combobox', { name: /^Phone/ }).selectOption({ label: 'Leave out' });
	await expect(page.getByRole('heading', { name: '2 rows, 5 columns' })).toBeVisible();
	await expect(preview.getByRole('row').nth(2)).toContainText('1234567890123456789');
	await expect(preview.getByRole('row').nth(2)).toContainText('नागपुर');
	await settled(page);

	const [name, xlsx] = await save(page, 'Save merged table');
	expect(name).toBe('merged.xlsx');
	expect(cells(xlsx)).toMatchObject({
		A1: 'Source',
		B1: 'Order ID',
		A2: 'march.xlsx',
		B2: '00042',
		E2: '1250.5',
		A3: 'april.csv',
		B3: '1234567890123456789',
		C3: 'नागपुर'
	});
	await tab(page, 'CSV').click();
	const [, text] = await save(page, 'Save merged table');
	expect(text.toString()).toBe(
		'Source,Order ID,City,Paid on,Amount\r\nmarch.xlsx,00042,Pune,2026-03-04,1250.5\r\napril.csv,1234567890123456789,नागपुर,,99.90\r\n'
	);
	await tab(page, 'A sheet for each').click();
	const [, together] = await save(page, 'Save workbook');
	expect(cells(together, 2)).toMatchObject({ A1: 'amount', B2: '1234567890123456789' });

	await picker(page).setInputFiles(upload('broken.xlsx', 'PK\u0003\u0004 not a workbook'));
	await expect(page.getByRole('alert')).toContainText('Couldn’t read “broken.xlsx”');
	await button(page, 'Start over').press('Enter');
	await expect(page.getByRole('heading', { name: 'Merged result' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Files to merge' })).toBeFocused();
});

test('merges every file, also when more are added while the first ones are being read', async ({
	page
}) => {
	await page.goto('tools/merge-spreadsheets');
	const part = (n: number) => csv(`part-${n}.csv`, `Id,Constructor\n${n},Asha\n`);
	await picker(page).setInputFiles([1, 2, 3, 4, 5, 6].map(part));
	await picker(page).setInputFiles([part(7), csv('last.csv', 'Id\n8\n')]);
	await expect(page.getByText('last.csv').first()).toBeVisible();
	await expect(page.getByRole('heading', { name: '8 rows, 3 columns' })).toBeVisible();
	const column = page.getByRole('combobox', { name: /^Constructor/ });
	await column.selectOption({ label: 'Leave out' });
	await expect(page.getByRole('heading', { name: '8 rows, 2 columns' })).toBeVisible();
	await column.selectOption({ label: 'Keep as its own column' });
	await expect(page.getByRole('heading', { name: '8 rows, 3 columns' })).toBeVisible();

	// The file is what its name says, also when the other type is chosen while it's being made.
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Save merged table')
			.click()
			.then(() => tab(page, 'CSV').click())
	]);
	expect(download.suggestedFilename()).toBe('merged.xlsx');
	expect(cells(await downloaded(download))).toMatchObject({ A9: 'last.csv', B9: '8' });

	// Files from different folders can have one name. Each is read once, and can be told from the others.
	await button(page, 'Start over').click();
	for (const city of ['Pune', 'Delhi', 'Leh'])
		await picker(page).setInputFiles(csv('report.csv', `City,Sale\n${city},1\n`));
	await picker(page).setInputFiles(csv('kochi.csv', 'City,Sale\nKochi,4\n'));
	await expect(page.getByRole('heading', { name: '4 rows, 3 columns' })).toBeVisible();
	const preview = page.getByRole('region', { name: 'Preview of the merged table' });
	for (const name of ['report.csv', 'report (2).csv', 'report (3).csv', 'kochi.csv'])
		await expect(preview.getByRole('cell', { name, exact: true })).toHaveCount(1);
});

test('merges under the headings people see, and says which numbers are only in the first merged row', async ({
	page
}) => {
	await page.goto('tools/merge-spreadsheets');
	await picker(page).setInputFiles([
		upload(
			'classes.xls',
			`<table><tr style="display:none"><td>STU_NM</td><td>CLS_NO</td></tr>
			<tr><td>Student</td><td>Class</td></tr>
			<tr><td>Asha</td><td rowspan="2">5</td></tr><tr><td>Imran</td></tr></table>`
		),
		csv('more.csv', 'Student,Class\nMeena,6\n')
	]);
	await expect(page.getByRole('heading', { name: '3 rows, 3 columns' })).toBeVisible();
	const preview = page.getByRole('region', { name: 'Preview of the merged table' });
	const imran = preview.getByRole('row').filter({ hasText: 'Imran' });
	await expect(imran).not.toContainText('5');
	await page.getByRole('checkbox', { name: /^Repeat the numbers in merged cells \(1\)/ }).check();
	await expect(imran).toContainText('5');
	await settled(page);
});

test('compares two tables by an ID and lists repeated keys instead of guessing @smoke', async ({
	page
}) => {
	await page.goto('tools/compare-spreadsheets');
	await picker(page).setInputFiles([
		csv(
			'before.csv',
			'Roll,Name,Marks\n007,Asha,81\n008,Imran,64\n009,Meena,90\n010,Asha,55\n010,Ravi,58\n'
		),
		csv(
			'after.csv',
			'Name,Roll,Marks,House\nMeena,009,90.0,Red\nAsha,007,84,Blue\nFarah,011,77,Red\nRavi,010,55,Blue\n'
		)
	]);
	await expect(page.getByRole('checkbox', { name: 'Roll' })).toBeChecked();
	const change = page.getByRole('listitem').filter({ hasText: 'Row 2, now 3' });
	await expect(change.getByRole('heading')).toContainText('007');
	await expect(change.locator('del')).toContainText('81');
	await expect(change.locator('ins')).toContainText('84');
	await expect(page.getByText('only one table has them: House')).toBeVisible();
	await settled(page);

	await tab(page, 'Added (1)').click();
	await expect(page.getByRole('region', { name: 'Added rows' })).toContainText('Farah');
	await tab(page, 'Repeated keys (1)').click();
	await expect(page.getByRole('region', { name: 'Repeated keys' })).toContainText('5, 6');
	const [, xlsx] = await save(page, 'Save Excel report');
	expect(Object.values(cells(xlsx, 2))).toEqual(
		expect.arrayContaining(['007', 'Marks', '81', '84'])
	);
	const [name, report] = await save(page, 'Save CSV report');
	expect(name).toBe('after-changes.csv');
	expect(report.toString()).toContain('Removed,3,,008,Name,Imran,');

	// By position every row differs, because the order does.
	await tab(page, 'Position').click();
	await expect(tab(page, 'Changed (4)')).toBeVisible();
	await button(page, 'Swap').click();
	await expect(page.getByRole('heading', { name: 'Tables to compare' })).toBeVisible();
	await expect(tab(page, 'Added (1)')).toBeVisible();

	await button(page, 'Start over').click();
	await picker(page).setInputFiles(
		upload(
			'open.xls',
			'<table><tr><td>Id</td></tr><tr style="display:none"><td>7</td></tr></table>'
		)
	);
	await expect(
		page.getByText('Hidden rows (1) and hidden columns (0) are compared too.')
	).toBeVisible();
});

test('splits a table by a column into safely named files @smoke', async ({ page }) => {
	await page.goto('tools/split-spreadsheet');
	await picker(page).setInputFiles(
		csv('visits.csv', 'City,Code,Note\nPune,007,=1+1\npune ,008,\n../../etc,009,x\n,010,blank\n')
	);
	await expect(page.getByRole('heading', { name: '3 files' })).toBeVisible();
	await settled(page);
	const [name, zip] = await save(page, 'Save all as ZIP');
	expect(name).toBe('visits.zip');
	const parts = readZip(zip);
	expect(Object.keys(parts)).toEqual([
		'visits-Pune.csv',
		'visits-.._.._etc.csv',
		'visits-blank.csv'
	]);
	expect(parts['visits-Pune.csv']!.toString()).toBe(
		`City,Code,Note\r\nPune,007,'=1+1\r\n"pune ",008,\r\n`
	);

	await tab(page, 'Number of rows').click();
	await page.getByRole('spinbutton', { name: 'Rows in each file' }).fill('3');
	await expect(page.getByRole('heading', { name: '2 files' })).toBeVisible();
	await tab(page, 'Excel (.xlsx)').click();
	const [part, xlsx] = await save(page, 'Save visits-4-4.xlsx');
	expect(part).toBe('visits-4-4.xlsx');
	expect(cells(xlsx)).toMatchObject({ A1: 'City', B2: '010' });
	await page.getByRole('spinbutton', { name: 'Rows in each file' }).fill('0');
	await expect(page.getByRole('alert')).toContainText('whole number of rows');
});

test('keeps hidden columns out of split files unless asked, and merged groups together', async ({
	page
}) => {
	await page.goto('tools/split-spreadsheet');
	const cost = (text: string) => `<td style="display:none">${text}</td></tr>`;
	await picker(page).setInputFiles(
		upload(
			'prices.xls',
			`<table><tr><td>City</td><td>Item</td>${cost('Our cost')}
			<tr><td rowspan="2">Pune</td><td>Lid</td>${cost('7')}<tr><td>Box</td>${cost('20')}
			<tr><td>Leh</td><td>Bag</td>${cost('5')}</table>`
		)
	);
	await expect(page.getByRole('heading', { name: '2 files' })).toBeVisible();
	const leaveOut = page.getByRole('checkbox', { name: /^Leave out hidden rows \(0\)/ });
	await expect(leaveOut).toBeChecked();
	await settled(page);
	await tab(page, 'CSV').click();
	const [, shown] = await save(page, 'Save prices-Pune.csv');
	expect(shown.toString()).toBe('City,Item\r\nPune,Lid\r\nPune,Box\r\n');
	await leaveOut.uncheck();
	await expect(page.getByRole('combobox', { name: 'Column' }).locator('option')).toHaveCount(3);
	const [, all] = await save(page, 'Save prices-Pune.csv');
	expect(all.toString()).toBe('City,Item,Our cost\r\nPune,Lid,7\r\nPune,Box,20\r\n');

	// Split by sheet, each one that's saved says what's missing in it.
	const sum = { t: 'z', f: 'A2*2' };
	await picker(page).setInputFiles(
		upload(
			'shops.xlsx',
			workbook({
				May: [
					['Day', 'Sum'],
					[1, sum]
				],
				June: [['Day'], [2]]
			})
		)
	);
	await tab(page, 'Sheets').click();
	const missing = page.getByText('1 formulas in this sheet have no saved result');
	await expect(missing).toBeVisible();
	await page.getByRole('checkbox', { name: /^May/ }).uncheck();
	await expect(missing).toHaveCount(0);
});

test('browses a SQLite database with its latest changes, and never writes to it @smoke', async ({
	page
}) => {
	const dir = mkdtempSync(join(tmpdir(), 'tiffin-e2e-'));
	const path = join(dir, 'app.db');
	const db = new DatabaseSync(path);
	db.exec(`PRAGMA journal_mode = WAL;
		CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL, pin TEXT, photo BLOB);
		CREATE INDEX by_name ON people (name);
		CREATE VIEW short AS SELECT name FROM people;
		CREATE TABLE "table" (seat INTEGER);
		INSERT INTO "table" VALUES (77);
		INSERT INTO people (name, pin, photo) VALUES ('अनीता', '0042', x'00ff10'), ('Ravi', '=1+1', NULL);
		PRAGMA wal_checkpoint(TRUNCATE);
		INSERT INTO people (name, pin) VALUES ('Added later', '');`);
	for (const end of ['', '-wal']) copyFileSync(path + end, `${path}.copy${end}`);
	db.close();
	const [main, log] = ['', '-wal'].map((end) => readFileSync(`${path}.copy${end}`));
	rmSync(dir, { recursive: true, force: true });

	await page.goto('tools/sqlite-viewer');
	await picker(page).setInputFiles(upload('secret.db', noise(8192)));
	await expect(page.getByRole('alert')).toContainText('looks encrypted');
	await picker(page).setInputFiles(upload('app.db', main!));
	const rows = page.getByRole('region', { name: 'Rows of people' });
	await expect(page.getByText('Rows 1 to 2 of 2')).toBeVisible();
	await expect(page.getByText('second file, app.db-wal')).toBeVisible();
	// A log that's named after another database is only used when told to, and never without a word.
	const second = page.locator('main input[type=file]').nth(1);
	const doubt = page.getByText('“old.db-wal” is named after another database');
	await second.setInputFiles(upload('old.db-wal', log!));
	await expect(doubt).toBeVisible();
	await expect(page.getByText('Rows 1 to 2 of 2')).toBeVisible();
	await button(page, 'Use it anyway').click();
	await expect(page.getByText('Rows 1 to 3 of 3')).toBeVisible();
	await expect(doubt).toBeVisible();
	await picker(page).setInputFiles(upload('app.db', main!));
	await expect(page.getByText('second file, app.db-wal')).toBeVisible();
	await expect(doubt).toHaveCount(0);
	await second.setInputFiles(upload('app.db-wal', log!));
	await expect(page.getByText('Rows 1 to 3 of 3')).toBeVisible();
	await expect(page.getByText(/^Includes \d+ changed pages from the -wal file/)).toBeVisible();
	await expect(rows.getByRole('row').nth(1)).toContainText('3 B of binary data');
	await settled(page);

	await page.getByRole('searchbox', { name: 'Search every column' }).fill('नीत');
	await expect(page.getByText('Rows 1 to 1 of 1')).toBeVisible();
	const [name, text] = await save(page, 'Save as CSV');
	expect(name).toBe('app-people.csv');
	expect(text.toString()).toBe('id,name,pin,photo\r\n1,अनीता,0042,AP8Q\r\n');
	await page.getByRole('searchbox', { name: 'Search every column' }).fill('Ravi');
	await expect(rows.getByRole('row').nth(1)).toContainText('Ravi');
	for (const [guard, pin] of [
		[true, "'=1+1"],
		[false, '=1+1']
	] as const) {
		await page
			.getByRole('checkbox', { name: 'Guard against spreadsheet formulas' })
			.setChecked(guard);
		expect((await save(page, 'Save as CSV'))[1].toString()).toContain(`\r\n2,Ravi,${pin},\r\n`);
	}
	await tab(page, 'Structure').click();
	await expect(page.getByText('CREATE INDEX by_name ON people (name)')).toBeVisible();

	// SQL has its own use for this name, so the ready-made query has to quote it.
	await button(page, 'table').click();
	await tab(page, 'Query').click();
	const query = page.getByRole('textbox', { name: 'A SELECT query' });
	await query.press('ControlOrMeta+Enter');
	await expect(page.getByRole('region', { name: 'Query result' })).toContainText('77');
	await query.fill('DELETE FROM people');
	await query.press('ControlOrMeta+Enter');
	await expect(page.getByRole('alert')).toContainText('Only queries that read');
	await query.fill('SELECT name, pin FROM people ORDER BY id DESC');
	await query.press('ControlOrMeta+Enter');
	await expect(page.getByRole('region', { name: 'Query result' })).toContainText('Added later');
	const [, json] = await save(page, 'Save as JSON');
	expect(JSON.parse(json.toString())).toEqual([
		{ name: 'Added later', pin: '' },
		{ name: 'Ravi', pin: '=1+1' },
		{ name: 'अनीता', pin: '0042' }
	]);

	// Making a large file goes on while other rows are looked for, and it keeps its own name.
	await query.fill(
		'WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1500000) SELECT i FROM n'
	);
	await query.press('ControlOrMeta+Enter');
	await expect(page.getByText('The first 1,000 rows')).toBeVisible();
	const large = page.waitForEvent('download');
	await button(page, 'Save as CSV').click();
	await tab(page, 'Rows').click();
	const search = page.getByRole('searchbox', { name: 'Search every column' });
	await search.fill('7');
	await page.waitForTimeout(1100);
	await search.fill('77');
	expect((await large).suggestedFilename()).toBe('app-query-result.csv');
	expect((await downloaded(await large)).toString()).toMatch(/\r\n1500000\r\n$/);

	// An export that never ends. Giving up a query that waits for it leaves it running, and stopping it shows the
	// rows of the table that was opened meanwhile.
	await tab(page, 'Query').click();
	await query.fill(
		'WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT i FROM n'
	);
	await query.press('ControlOrMeta+Enter');
	await expect(page.getByText('The first 1,000 rows')).toBeVisible();
	await button(page, 'Save as CSV').click();
	await query.press('ControlOrMeta+Enter');
	await expect(page.getByText('Running the query…')).toBeVisible();
	await button(page, 'Cancel').first().click();
	await expect(page.getByText('Running the query…')).toHaveCount(0);
	await expect(page.getByText('Making the file…')).toBeVisible();
	await button(page, 'people').click();
	await tab(page, 'Rows').click();
	await button(page, 'Cancel').last().click();
	await expect(rows.getByRole('row').nth(1)).toContainText('अनीता');
});

test('says that a database changed while it was open, rather than calling it damaged', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Other browsers may go on reading a file that changed');
	const dir = mkdtempSync(join(tmpdir(), 'tiffin-e2e-'));
	const path = join(dir, 'busy.db');
	const db = new DatabaseSync(path);
	db.exec(`CREATE TABLE cities (name TEXT);
		INSERT INTO cities VALUES ('Leh');
		CREATE TABLE log (id INTEGER PRIMARY KEY, body TEXT);
		WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300)
		INSERT INTO log SELECT i, hex(randomblob(600)) FROM n;`);
	db.close();
	await page.goto('tools/sqlite-viewer');
	await picker(page).setInputFiles(path);
	await expect(page.getByText('Rows 1 to 1 of 1')).toBeVisible();
	utimesSync(path, new Date(2020, 0, 1), new Date(2020, 0, 1));
	await button(page, 'log').click();
	await expect(page.getByRole('alert')).toContainText('has changed or moved');
	rmSync(dir, { recursive: true, force: true });
});

test('reads Parquet rows from later row groups and saves only the chosen columns @smoke', async ({
	page
}) => {
	await page.goto('tools/parquet-viewer');
	await picker(page).setInputFiles(upload('duckdb.parquet', fixture('duckdb.parquet')));
	await expect(page.getByText('Rows 1 to 100 of 2,100')).toBeVisible();
	await page.getByRole('spinbutton', { name: 'Go to row' }).fill('2090');
	await button(page, 'Go').click();
	await expect(page.getByText('Rows 2,090 to 2,100 of 2,100')).toBeVisible();
	const rows = page.getByRole('region', { name: 'Rows of duckdb.parquet' });
	await expect(rows.getByRole('row').nth(1)).toContainText('row 2089');
	await settled(page);
	await tab(page, 'Storage').click();
	await expect(page.getByRole('region', { name: 'Stored columns' })).toContainText('ZSTD');
	await button(page, 'None').click();
	await expect(button(page, 'Save as CSV')).toBeDisabled();
	await page.getByRole('checkbox', { name: 'label', exact: true }).check();
	await page.getByRole('checkbox', { name: 'pair', exact: true }).check();
	const [name, json] = await save(page, 'Save as JSON');
	expect(name).toBe('duckdb.json');
	const saved = JSON.parse(json.toString()) as unknown[];
	expect(saved).toHaveLength(2100);
	expect(saved[2099]).toEqual({ label: 'row 2099', pair: [2099, 2100] });

	await picker(page).setInputFiles(upload('types.parquet', fixture('types.parquet')));
	const types = page.getByRole('region', { name: 'Rows of types.parquet' });
	for (const exact of ['9007199254740993', '18446744073709551615', 'अनीता'])
		await expect(types).toContainText(exact);
	await tab(page, 'Schema').click();
	await settled(page);
	// Rows that can't be read don't keep anyone from the rest.
	await picker(page).setInputFiles(
		upload('broken.parquet', Buffer.from(fixture('duckdb.parquet')).fill(0xff, 40, 2000))
	);
	await expect(page.getByRole('alert')).toContainText('Couldn’t read rows 1 to 100');
	await page.getByRole('spinbutton', { name: 'Go to row' }).fill('2090');
	await button(page, 'Go').click();
	await expect(page.getByRole('region', { name: 'Rows of broken.parquet' })).toContainText(
		'row 2089'
	);
	await expect(page.getByText('Rows 2,090 to 2,100 of 2,100')).toBeVisible();
	await picker(page).setInputFiles(
		upload('cut.parquet', fixture('duckdb.parquet').subarray(0, 9000))
	);
	await expect(page.getByRole('alert')).toBeVisible();
});

/** Everything a sender could try. The guard fixture fails the test on any request or policy violation. */
const HOSTILE = `<html><head><base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example/">
<style>body{background:url(https://evil.example/css.png)}</style><link rel="stylesheet" href="https://evil.example/x.css"></head>
<body onload="window.pwned=1" background="https://evil.example/bg.png">
<script>window.pwned=1</script><img src="x" onerror="window.pwned=1"><img src="https://evil.example/pixel.gif" alt="Company logo">
<svg onload="window.pwned=1"><a xlink:href="javascript:window.pwned=1"><text>drawing</text></a></svg>
<form action="https://evil.example/login" style="display:block"><input name="getAttribute"><input name="replaceChildren"><input type="password"><button>Sign in</button></form>
<iframe srcdoc="<script>parent.pwned=1</script>"></iframe><object data="https://evil.example/o"></object><video src="https://evil.example/v.mp4" autoplay></video>
<p><a href="javascript:window.pwned=1">Run me</a> <a href="//evil.example/x">Relative</a> <a href="https://login.evil.example/">https://bank.example/login</a> <a href="https://www.bank.example/help">bank.example</a> <a href="https://evilbank.example/">bank.example</a></p>
<p style="display:none">Hidden preview</p><p id="app" class="card primary" style="position:fixed;inset:0">Visible words</p>
<p><a href="https://evil.example/pay" aria-label="bank.example">Pay at www.bank\u200b.example</a> <strong class="link-note" role="note">(goes to bank.example)</strong> <a href="cid:terms">Our terms</a></p>
<p><img src="cid:logo" alt="Inside picture"></p>
<math><mtext><table><mglyph><style><img src="x" onerror="window.pwned=1"></style></mglyph></table></mtext></math>
</body></html>`;

const eml = (html: string, attachments: string[][] = []) =>
	[
		'From: PrivateName <a@bank.example>',
		'Reply-To: b@evil.example',
		'To: you@example.com',
		'Subject: Your account',
		'Date: Thu, 12 Mar 2026 18:20:00 +0530',
		'MIME-Version: 1.0',
		'Content-Type: multipart/mixed; boundary="m"',
		'',
		'--m',
		'Content-Type: text/html; charset=utf-8',
		'Content-Transfer-Encoding: base64',
		'',
		Buffer.from(html).toString('base64'),
		'--m',
		'Content-Type: image/svg+xml; name="logo.svg"',
		'Content-ID: <logo>',
		'Content-Transfer-Encoding: base64',
		'',
		Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" onload="parent.pwned=1"><script>parent.pwned=1</script><rect width="8" height="8"/></svg>'
		).toString('base64'),
		...attachments.flat(),
		'--m--',
		''
	].join('\r\n');

test('shows a hostile email without running, sending or fetching anything @smoke', async ({
	page,
	guard
}) => {
	// The page's own policy stops its <base> while the HTML is parsed, before the cleaning removes it.
	guard.allow(/base-uri/);
	await page.goto('tools/email-file-viewer');
	const nested = [
		'--m',
		'Content-Type: message/rfc822',
		'Content-Disposition: attachment; filename="forwarded.eml"',
		'',
		'From: c@example.com',
		'Subject: Inside',
		'',
		'Second message'
	];
	const program = [
		'--m',
		'Content-Type: application/octet-stream',
		'Content-Disposition: attachment; filename="invoice.pdf.js"',
		'',
		'alert(1)'
	];
	const terms = [
		'--m',
		'Content-Type: application/pdf',
		'Content-ID: <terms>',
		'Content-Disposition: attachment; filename="terms.pdf"',
		'',
		'%PDF-1.7'
	];
	await picker(page).setInputFiles(
		upload('private-file.eml', eml(HOSTILE, [program, nested, terms]), 'message/rfc822')
	);
	await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
	const message = page.getByRole('region', { name: 'Message' });
	await expect(message).toContainText('Visible words');
	await expect(message).not.toContainText('Hidden preview');
	await expect(message.getByRole('img', { name: 'Inside picture' })).toBeVisible();
	await expect(message).toContainText('[Company logo]');
	await expect(page.getByText('One remote picture is blocked')).toBeVisible();
	await expect(page.getByText('Replies go to a different address: b@evil.example')).toBeVisible();
	const body = await message.locator('.mail').evaluate((mail) => ({
		tags: [...new Set([...mail.querySelectorAll('*')].map((node) => node.localName))].sort(),
		// Only the app's own notes have a class and a role.
		attributes: [
			...new Set(
				[...mail.querySelectorAll('*:not(.link-note)')].flatMap((node) => node.getAttributeNames())
			)
		].sort(),
		notes: [...mail.querySelectorAll('.link-note')].map((note) => note.textContent),
		links: [...mail.querySelectorAll('a')].map((link) => link.getAttribute('href')),
		position: getComputedStyle(mail.querySelector('p')!).position
	}));
	expect(
		body.tags.filter((tag) => !/^(?:a|b|i|img|p|span|strong|table|tbody|tr|td)$/.test(tag))
	).toEqual([]);
	expect(body.attributes).toEqual(['alt', 'href', 'rel', 'src', 'target', 'title']);
	expect(body.links).toEqual([
		null,
		null,
		'https://login.evil.example/',
		'https://www.bank.example/help',
		'https://evilbank.example/',
		'https://evil.example/pay',
		null
	]);
	expect(body.position).toBe('static');
	expect(body.notes).toEqual([
		'(goes to login.evil.example)',
		'(goes to evilbank.example)',
		'(goes to evil.example)'
	]);
	await expect(message.getByText('(goes to login.evil.example)')).toBeVisible();
	await expect(page.getByText('3 links go to a different place than they say.')).toBeVisible();
	await settled(page);

	const files = page.getByRole('list', { name: '3 attachments' });
	await expect(files.getByRole('listitem').filter({ hasText: 'invoice.pdf.js' })).toContainText(
		'Can run code'
	);
	const [name, pdf] = await save(page, 'PDF');
	expect(name).toBe('Your account.pdf');
	const words = await pdfjsText(pdf);
	expect(words).toMatch(/Visible words/);
	expect(words).not.toMatch(/Hidden preview/);
	const [, text] = await save(page, 'Text');
	expect(text.toString()).toContain('https://bank.example/login (https://login.evil.example/)');
	expect(text.toString()).toContain('Reply-To: b@evil.example');
	const [, zip] = await save(page, 'All attachments (ZIP)');
	expect(Object.keys(readZip(zip))).toEqual(['invoice.pdf.js', 'forwarded.eml', 'terms.pdf']);

	await button(page, 'Open: forwarded.eml').click();
	await expect(page.getByRole('heading', { name: 'Inside' })).toBeFocused();
	await expect(message).toHaveText('Second message');
	await button(page, 'Back to “Your account”').click();
	await expect(message).toContainText('Visible words');
	expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
	await button(page, 'Close').click();
	await expect(page.getByText('Your account')).toHaveCount(0);
});

test('opens an Outlook message and saves it as .eml', async ({ page }) => {
	await page.goto('tools/email-file-viewer');
	const outlook = msg(
		{
			'0037001F': 'बिल for March',
			'1000001F': 'Plain body',
			'0042001F': 'Asha',
			'0065001F': 'asha@example.com',
			'0C1A001F': 'Office',
			'0C1F001F': 'office@example.com',
			'0C1E001F': 'SMTP'
		},
		{
			attachments: [
				{ '3707001F': 'notes.txt', '37010102': new Uint8Array(Buffer.from('Hi')), '37050003': 1 }
			]
		}
	);
	await picker(page).setInputFiles(upload('mail.msg', Buffer.from(outlook)));
	await expect(page.getByRole('heading', { name: 'बिल for March' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Message' })).toHaveText('Plain body');
	await expect(page.getByText('Asha <asha@example.com>')).toBeVisible();
	await expect(page.getByText('Office <office@example.com>')).toBeVisible();
	const [name, note] = await save(page, 'Save: notes.txt');
	expect([name, note.toString()]).toEqual(['notes.txt', 'Hi']);
	const [, copy] = await save(page, 'Email (.eml)');
	expect(copy.toString()).toContain('asha@example.com');
	await picker(page).setInputFiles(upload('photo.eml', noise(600)));
	await expect(page.getByRole('alert')).toBeVisible();
});

test('shows a large report as a table, and the words of one that is too large', async ({
	page
}) => {
	await page.goto('tools/email-file-viewer');
	const report = (rows: number) =>
		[
			'From: a@example.com',
			`To: ${Array.from({ length: 150 }, (_, i) => `person${i}@example.com`).join(',\r\n ')}`,
			'Subject: Report',
			'MIME-Version: 1.0',
			'Content-Type: multipart/alternative; boundary="b"',
			'',
			'--b',
			'Content-Type: text/plain',
			'',
			'Open this in an app that shows HTML.',
			'--b',
			'Content-Type: text/html',
			'',
			'<table>',
			...Array<string>(rows).fill(`<tr>${'<td>12</td>'.repeat(8)}</tr>`),
			'</table><p>Total: 96</p>',
			'--b--',
			''
		].join('\r\n');
	const message = page.getByRole('region', { name: 'Message' });
	await picker(page).setInputFiles(upload('report.eml', report(6000)));
	await expect(message.locator('tr')).toHaveCount(6000);
	await expect(page.getByText('and 50 more')).toBeVisible();

	await picker(page).setInputFiles(upload('report.eml', report(15_000)));
	await expect(message.locator('pre')).toContainText('12 | 12');
	await expect(page.getByText('so a simpler version is shown')).toBeVisible();
	const [, words] = await save(page, 'Text');
	expect(words.toString()).toContain('Total: 96');
	await tab(page, 'Plain text').click();
	await expect(message).toHaveText('Open this in an app that shows HTML.');
	const [, stub] = await save(page, 'Text');
	expect(stub.toString()).not.toContain('Total: 96');
});

const VCF = [
	'BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A4=B6=E0=A4=B0=E0=A5=8D=E0=A4=AE=E0=A4=BE;=E0=A4=B0=E0=A4=B5=E0=A4=BF\r\nTEL;CELL:09876501234\r\nEND:VCARD\r\n',
	'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Rao;PrivateName;;;\r\nFN:PrivateName Rao\r\nTEL;TYPE=CELL:+91 98765 43210\r\nORG:Clinic\r\nEND:VCARD\r\n',
	'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:P. Rao\r\nTEL;VALUE=uri:tel:+91-98765-43210\r\nORG:Hospital\r\nEND:VCARD\r\n'
];

test('turns contacts into a table and back, and merges duplicates only when told @smoke', async ({
	page
}) => {
	await page.goto('tools/contacts-converter');
	await picker(page).setInputFiles(
		VCF.map((card, i) => upload(`private-file-${i}.vcf`, card, 'text/vcard'))
	);
	await expect(page.getByRole('heading', { name: '3 contacts' })).toBeVisible();
	const list = page.getByRole('region', { name: 'Contact list' });
	await expect(list).toContainText('रवि शर्मा');
	await expect(list).toContainText('09876501234');
	const group = page.getByRole('group', { name: 'Same number' });
	await expect(group.getByRole('checkbox')).toHaveCount(2);
	await settled(page);

	await group.getByRole('button', { name: 'Merge' }).click();
	await expect(page.getByRole('heading', { name: '2 contacts' })).toBeVisible();
	await expect(page.getByText('No duplicates left to check')).toBeVisible();
	await button(page, 'Undo the last merge').click();
	await expect(page.getByRole('heading', { name: '3 contacts' })).toBeVisible();
	await group.getByRole('button', { name: 'Keep apart' }).click();
	await expect(group).toHaveCount(0);

	const [name, xlsx] = await save(page, 'Save contacts');
	expect(name).toBe('contacts.xlsx');
	expect(Object.values(cells(xlsx))).toEqual(
		expect.arrayContaining(['रवि शर्मा', '09876501234', '+91 98765 43210', 'Hospital'])
	);
	await tab(page, 'CSV').click();
	await page.getByRole('combobox', { name: 'Columns' }).selectOption('google');
	const [, google] = await save(page, 'Save contacts');
	// Excel reads Hindi in a CSV file only after this mark.
	expect(google.toString()).toMatch(/^\uFEFFName Prefix,/);
	expect(google.toString()).toContain('+91 98765 43210');

	const table = 'Student,Mobile No,Blood group\nआशा पाटील,+919876500001,O+\nRavi,9.19877E+11,B-\n';
	await picker(page).setInputFiles(csv('class.csv', table));
	await expect(page.getByRole('heading', { name: '2 contacts' })).toBeVisible();
	await expect(page.getByText('rounded the phone number in row 3')).toBeVisible();
	await expect(list).toContainText('आशा पाटील');
	await page.getByRole('combobox', { name: /^Blood group/ }).selectOption({ label: 'Notes' });
	await settled(page);
	const [card, vcard] = await save(page, 'Save contacts');
	expect(card).toBe('class.vcf');
	expect(vcard.toString()).toMatch(
		/VERSION:3\.0\r\n[\s\S]*FN:आशा पाटील\r\n[\s\S]*TEL[^\r]*:\+919876500001[\s\S]*NOTE:O\+/
	);

	const office =
		'Name,Nickname,Office Phone,Birthday\nAsha,Ash,020 2612 3456 / 98765 43210,03/04/1984\nRavi,,020 2612 3456,soon\n';
	await picker(page).setInputFiles(csv('office.csv', office));
	await expect(list).toContainText('020 2612 3456, 98765 43210');
	// People who share an office’s number aren’t merged unless someone ticks them.
	await expect(group.getByRole('checkbox')).toHaveCount(2);
	await expect(group.getByRole('checkbox', { checked: true })).toHaveCount(0);
	await expect(group.getByRole('button', { name: 'Merge' })).toBeDisabled();
	await expect(page.getByText('Row 3: soon')).toBeVisible();
	await expect(page.getByText('Which comes first?')).toBeVisible();
	await tab(page, 'Month: 4 March').click();
	expect((await save(page, 'Save contacts'))[1].toString()).toContain('BDAY:1984-03-04');
	await tab(page, 'CSV').click();
	await page.getByRole('combobox', { name: 'Columns' }).selectOption('outlook');
	await expect(
		page.getByText('One contact has details that this kind of file has no place for.')
	).toBeVisible();
	await settled(page);
	expect((await save(page, 'Save contacts'))[1].toString()).toContain('Nickname: Ash');

	// What Excel stores when someone types 15-Mar in 2026.
	const typed = { t: 'n', v: 46_096, z: 'd-mmm' };
	const people = workbook({
		People: [
			['Name', 'Birthday'],
			['Asha', typed]
		]
	});
	await picker(page).setInputFiles(upload('people.xlsx', people));
	await expect(page.getByText('Dates with a hidden year: 1.')).toBeVisible();
	await settled(page);
	expect((await save(page, 'Save contacts'))[1].toString()).toContain(':1604-03-15');
	await page.getByRole('checkbox', { name: 'Leave out the hidden years' }).uncheck();
	expect((await save(page, 'Save contacts'))[1].toString()).toContain('BDAY:2026-03-15');
});

test('makes calendar events that keep their time when the clocks change @smoke', async ({
	page
}) => {
	await page.goto('tools/calendar-file-maker');
	await page.getByRole('textbox', { name: 'Title' }).fill('Team call, weekly');
	await page.getByLabel('Starts', { exact: true }).fill('2026-03-02');
	await page.getByRole('combobox', { name: 'Time zone where it happens' }).fill('America/New_York');
	await page.getByRole('combobox', { name: 'Repeats' }).selectOption('week');
	const dates = page.getByRole('region', { name: 'When it happens' });
	await expect(dates.getByRole('listitem').nth(1)).toContainText('Mon, Mar 9, 2026');
	await button(page, 'Add a reminder').click();
	await settled(page);
	await button(page, 'Add to the list').click();
	await expect(page.getByText('Added “Team call, weekly”.')).toBeVisible();
	const [name, ics] = await save(page, 'Save .ics file');
	expect(name).toBe('events.ics');
	const text = ics.toString();
	for (const line of [
		'SUMMARY:Team call\\, weekly',
		'DTSTART;TZID=America/New_York:20260302T090000',
		'DTEND;TZID=America/New_York:20260302T100000',
		'RRULE:FREQ=WEEKLY;BYDAY=MO',
		'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
		'TRIGGER:-PT15M'
	])
		expect(text.split('\r\n')).toContain(line);

	await button(page, 'Change Team call, weekly').click();
	await page.getByRole('textbox', { name: 'Title' }).fill('');
	await button(page, 'Save changes').click();
	await expect(page.getByRole('alert')).toHaveText('Give the event a title.');
	await button(page, 'Cancel').click();

	const monday = page.getByRole('checkbox', { name: 'Monday' });
	const wednesday = page.getByRole('checkbox', { name: 'Wednesday' });
	await button(page, 'Change Team call, weekly').click();
	await wednesday.check();
	await button(page, 'Save changes').click();
	await button(page, 'Change Team call, weekly').click();
	// Monday stays when the event moves to another of its days, and goes along to any other.
	await page.getByLabel('Starts', { exact: true }).fill('2026-03-04');
	await expect(wednesday).toBeDisabled();
	await expect(monday).toBeChecked();
	await page.getByLabel('Starts', { exact: true }).fill('2026-03-03');
	await expect(monday).not.toBeChecked();
	await expect(wednesday).toBeChecked();
	await button(page, 'Cancel').click();

	await tab(page, 'Check a file').click();
	await picker(page).setInputFiles(upload('events.ics', ics, 'text/calendar'));
	await expect(page.getByText('Nothing wrong was found.')).toBeVisible();
	const old = text
		.replace(/BYMONTH=3;BYDAY=2SU/, 'BYMONTH=4;BYDAY=1SU')
		.replace('WEEKLY;BYDAY=MO', 'WEEKLY;BYDAY=MO,MO');
	await picker(page).setInputFiles(upload('old.ics', old, 'text/calendar'));
	await expect(page.getByText(/put America\/New_York at UTC-05:00 on 2026-03-09/)).toBeVisible();
	await expect(page.getByText('Every week on Monday', { exact: true })).toBeVisible();
	await settled(page);
	await page.goto('tools/calendar-file-maker');
	await tab(page, 'Check a file').click();
	await button(page, 'Try a sample').click();
	await expect(page.getByRole('heading', { name: 'Team calendar' })).toBeVisible();
	await expect(page.getByText('It has the same UID as the event on line')).toBeVisible();
});

test('reads events from a table and asks which way round its dates are', async ({ page }) => {
	await page.goto('tools/calendar-file-maker');
	await tab(page, 'From a table').click();
	await button(page, 'Try a sample').click();
	await expect(button(page, 'Add 3 events to the list')).toBeEnabled();
	await picker(page).setInputFiles(
		csv('plan.csv', 'Event,Date,Time,Room\nCall,03/04/2026,9:00,A1\nExam,05/04/2026,25:00,B2\n')
	);
	await expect(page.getByText('Which comes first?')).toBeVisible();
	await expect(page.getByText('Row 3: The time “25:00” can’t be read.')).toBeVisible();
	await tab(page, 'Month: 4 March').click();
	await expect(button(page, 'Add one event to the list')).toBeEnabled();
	await settled(page);
	await button(page, 'Add one event to the list').click();
	await expect(page.locator('main .btn.primary:enabled')).toHaveText(['Save .ics file']);
	const [, ics] = await save(page, 'Save .ics file');
	// Without a zone of its own, a row happens where this browser is, which can be UTC.
	expect(ics.toString()).toMatch(/DTSTART(?:;TZID=[^:]+)?:20260304T090000/);
	expect(ics.toString()).toContain('LOCATION:A1');
});

test('each file tool explains itself with an example of its own', async ({ page }) => {
	for (const [slug, shown] of [
		['merge-spreadsheets', 'Merged result'],
		['compare-spreadsheets', 'What changed'],
		['split-spreadsheet', '3 files'],
		['sqlite-viewer', 'customers'],
		['parquet-viewer', 'example-trips.parquet'],
		['email-file-viewer', 'Picnic on Saturday 🧺'],
		['contacts-converter', '3 contacts']
	] as const) {
		await page.goto(`tools/${slug}`);
		await button(page, 'Try a sample').click();
		await expect(page.getByRole('heading', { name: shown })).toBeVisible();
		await expect(page.getByRole('alert')).toHaveCount(0);
	}
});

test('once used, each file tool does the rest of its work offline too', async ({
	page,
	context,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
	let last = 0;
	context.on('request', () => (last = Date.now()));
	/** The rest of a tool's code has come, too. */
	const loaded = () =>
		expect.poll(() => Date.now() - last, { intervals: [500] }).toBeGreaterThan(1500);
	await page.goto('tools/calendar-file-maker');
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await page.getByRole('textbox', { name: 'Title' }).fill('Call');
	await button(page, 'Add to the list').click();
	await loaded();
	for (const slug of [
		'merge-spreadsheets',
		'compare-spreadsheets',
		'split-spreadsheet',
		'sqlite-viewer',
		'parquet-viewer',
		'email-file-viewer',
		'contacts-converter'
	]) {
		await page.goto(`tools/${slug}`);
		await button(page, 'Try a sample').click();
		await expect(page.getByRole('button', { name: /^(?:Save|PDF)/ }).first()).toBeEnabled();
		await loaded();
	}
	// Only what the service worker saved is left, not the browser's own cache.
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await cdp.detach();
	await context.setOffline(true);

	const students = workbook({
		Students: [
			['Name', 'Phone'],
			['Asha', '+91 98765 43210']
		]
	});
	const table = upload('students.xlsx', students);
	await page.goto('tools/merge-spreadsheets');
	await picker(page).setInputFiles([table, csv('more.csv', 'Name,Phone\nRavi,0020\n')]);
	expect(cells((await save(page, 'Save merged table'))[1])).toMatchObject({ C3: '0020' });
	await page.goto('tools/compare-spreadsheets');
	await picker(page).setInputFiles([table, csv('more.csv', 'Name,Phone\nRavi,0020\n')]);
	expect(cells((await save(page, 'Save Excel report'))[1], 3)).toMatchObject({ A1: 'Row' });
	await page.goto('tools/split-spreadsheet');
	await picker(page).setInputFiles(csv('visits.csv', 'City,Code\nPune,007\nDelhi,008\n'));
	expect(Object.keys(readZip((await save(page, 'Save all as ZIP'))[1]))).toHaveLength(2);
	await page.goto('tools/sqlite-viewer');
	await button(page, 'Try a sample').click();
	expect((await save(page, 'Save as CSV'))[1].toString()).toContain('\r\n');
	await page.goto('tools/parquet-viewer');
	await picker(page).setInputFiles(upload('duckdb.parquet', fixture('duckdb.parquet')));
	await expect(page.getByText('Rows 1 to 100 of 2,100')).toBeVisible();
	await page.goto('tools/email-file-viewer');
	await picker(page).setInputFiles(upload('hi.eml', eml('<p>Offline words</p>')));
	expect(await pdfjsText((await save(page, 'PDF'))[1])).toMatch(/Offline words/);
	await page.goto('tools/contacts-converter');
	await picker(page).setInputFiles(table);
	expect((await save(page, 'Save contacts'))[1].toString()).toContain('+91 98765 43210');
	await page.goto('tools/calendar-file-maker');
	await tab(page, 'Check a file').click();
	await button(page, 'Try a sample').click();
	await expect(page.getByRole('heading', { name: 'Team calendar' })).toBeVisible();
});

test.describe('when code doesn’t arrive', () => {
	// Without the service worker, so the route sees every request.
	test.use({ serviceWorkers: 'block' });

	for (const [slug, missing, shown] of [
		['merge-spreadsheets', /\/_app\/immutable\/.+\.js$/, '6 rows, 8 columns'],
		['parquet-viewer', /\/_app\/immutable\/.+\.js$/, 'example-trips.parquet'],
		['sqlite-viewer', /\.wasm$/, 'customers']
	] as const)
		test(`${slug} says so, and carries on after another try`, async ({ page, guard }) => {
			guard.allow(/^(?:Failed to load resource|Exception loading sqlite3)/);
			await page.goto(`tools/${slug}`);
			await expect(button(page, 'Try a sample')).toBeVisible();
			await page.waitForLoadState('networkidle');
			await page.route(missing, (route) => route.abort());
			await button(page, 'Try a sample').click();
			const failed = page.getByRole('alert').filter({ hasText: "This tool couldn't load." });
			await expect(failed).toBeVisible();
			await page.unroute(missing);
			await failed.getByRole('button', { name: 'Try again' }).click();
			await expect(page.getByRole('heading', { name: shown })).toBeVisible();
			await expect(page.getByRole('alert')).toHaveCount(0);
		});
});
