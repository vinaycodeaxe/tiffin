import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { read, utils, write, type BookType, type WorkSheet } from 'xlsx';
import { compareTables, comparedColumns, comparisonRows, comparisonSheets, suggestKey, type CompareOptions } from '../src/lib/sheet-compare';
import { applyChoices, collectSheets, combineChoices, matchColumns, mergeTables, unmatched } from '../src/lib/sheet-merge';
import { MAX_PARTS, partNames, partRows, splitRows, suggestColumn, typedTable } from '../src/lib/sheet-split';
import { cellText, findHeader, numberText, readBook, sheetNames, tableOf, writeCsv, writeWorkbook, type Cell, type SheetTable } from '../src/lib/sheets';
import { file } from './helpers';

const csv = (name: string, text: string | BlobPart) => file(name, 'text/csv', text);
const texts = (rows: readonly (readonly Cell[])[]) => rows.map((row) => row.map(cellText));
const load = async (text: string, name = 'table.csv') => tableOf((await readBook(csv(name, text))).sheets[0]!);

/** A workbook made by SheetJS, with number formats for given cells. */
function workbook(sheets: Record<string, unknown[][]>, { formats = {}, bookType = 'xlsx', hidden = [], edit }: { formats?: Record<string, string>; bookType?: BookType; hidden?: string[]; edit?: (sheet: WorkSheet) => void } = {}) {
	const book = utils.book_new();
	for (const [name, rows] of Object.entries(sheets)) {
		const sheet = utils.aoa_to_sheet(rows);
		for (const [at, z] of Object.entries(formats)) if (sheet[at]) sheet[at].z = z;
		edit?.(sheet);
		utils.book_append_sheet(book, sheet, name);
	}
	book.Workbook = { Sheets: Object.keys(sheets).map((name) => ({ Hidden: hidden.includes(name) ? 1 : 0 })) };
	return file(`book.${bookType}`, '', write(book, { type: 'array', bookType }) as ArrayBuffer);
}

describe('reading spreadsheets', () => {
	const rows = [['PIN', 'Member', 'Joined', 'Seen', 'Slot', 'Hours', 'Share', 'Sum'], [42, 1234567890123456, 45000, 45000.5, 0.75, 1.5, 0.25, 0.1 + 0.2], ['0042', '00918', 45001, 45001, 0.5, 0.5, 1, 7]];
	const formats = { A2: '00000', C2: 'dd/mm/yyyy', C3: 'dd/mm/yyyy', D2: 'd mmm yyyy h:mm', D3: 'd mmm yyyy h:mm', E2: 'h:mm AM/PM', E3: 'h:mm AM/PM', F2: '[h]:mm:ss', F3: '[h]:mm:ss', G2: '0%', G3: '0%' };

	it.each(['xlsx', 'xls', 'xlsb', 'ods'] as const)('keeps zeros, long numbers and dates from .%s in full', async (bookType) => {
		const { sheets } = await readBook(workbook({ Members: rows, Notes: [['x']] }, { formats: bookType === 'ods' ? { A2: '00000', C2: 'yyyy-mm-dd', C3: 'yyyy-mm-dd' } : formats, bookType, hidden: ['Notes'] }));
		const read = texts(sheets[0]!.rows);
		expect(read[1]!.slice(0, 3)).toEqual(['00042', '1234567890123456', '2023-03-15']);
		expect(read[2]!.slice(0, 3)).toEqual(['0042', '00918', '2023-03-16']);
		expect(read[1]![7]).toBe('0.3');
		if (bookType === 'ods') return;
		expect(read[1]!.slice(3, 7)).toEqual(['2023-03-15 12:00', '18:00', '36:00:00', '0.25']);
		expect(sheets.map((s) => s.hidden)).toEqual([false, true]);
	});

	it('writes typed cells back as they were, in a workbook that counts days from 1900', async () => {
		const book = utils.book_new();
		const sheet = utils.aoa_to_sheet([['When', 'Code'], [43538, 42]]);
		sheet.A2.z = 'dd/mm/yyyy';
		sheet.B2.z = '00000';
		utils.book_append_sheet(book, sheet, 'Old Mac');
		book.Workbook = { WBProps: { date1904: true } };
		const { sheets } = await readBook(file('mac.xlsx', '', write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
		expect(texts(sheets[0]!.rows)[1]).toEqual(['2023-03-15', '00042']);
		const again = read(new Uint8Array(await (await writeWorkbook(sheets)).arrayBuffer()), { cellNF: true }).Sheets['Old Mac']!;
		expect(again.A2).toMatchObject({ t: 'n', v: 45000, z: 'dd/mm/yyyy', w: '15/03/2023' });
		expect(again.B2).toMatchObject({ v: 42, w: '00042' });
	});

	it('counts formulas saved without a result, reads errors, and ignores a wrong sheet size', async () => {
		const part = (xml: string) => strToU8(`<?xml version="1.0" encoding="UTF-8"?>${xml}`);
		const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
		const xlsx = zipSync({
			'[Content_Types].xml': part('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
			'_rels/.rels': part('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
			'xl/workbook.xml': part(`<workbook ${ns}><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`),
			'xl/_rels/workbook.xml.rels': part('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
			'xl/worksheets/sheet1.xml': part(`<worksheet ${ns}><dimension ref="A1"/><sheetData>
				<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" t="inlineStr"><is><t>b</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c></row>
				<row r="4"><c r="A4"><v>1</v></c><c r="B4"><f>A4*2</f></c><c r="C4" t="e"><f>1/0</f><v>#DIV/0!</v></c></row></sheetData></worksheet>`)
		});
		const [sheet] = (await readBook(file('made.xlsx', '', xlsx.slice()))).sheets;
		expect(sheet!.uncalculated).toBe(1);
		expect(texts(sheet!.rows)).toEqual([['a', 'b', 'c'], [], [], ['1', '', '#DIV/0!']]);
		expect(tableOf(sheet!).numbers).toEqual([4]);
	});

	it('reads the delimiters and encodings that real exports use', async () => {
		const read = async (data: BlobPart, name = 'x.csv') => texts((await readBook(csv(name, data))).sheets[0]!.rows);
		expect(await read('\uFEFFनाम;शहर\r\nअनीता;"पुणे;\nमहाराष्ट्र"\r\n')).toEqual([['नाम', 'शहर'], ['अनीता', 'पुणे;\nमहाराष्ट्र']]);
		expect(await read(new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x2c, 0x51, 0x0a, 0x5a, 0x6f, 0xeb, 0x2c, 0x31]))).toEqual([['Name', 'Q'], ['Zoë', '1']]);
		const wide = new Uint8Array(Uint16Array.from('\uFEFFid\tname\n007\tअ', (c) => c.charCodeAt(0)).buffer);
		expect(await read(wide, 'x.txt')).toEqual([['id', 'name'], ['007', 'अ']]);
		// A character the sample misses must not turn into a replacement mark.
		const late = new Uint8Array([...new TextEncoder().encode('a,b\n' + 'x,y\n'.repeat(70_000)), 0xe9, 0x2c, 0x31]);
		expect((await read(late)).at(-1)).toEqual(['é', '1']);
		// Websites that call a web page .xls: the zeros are text there and stay.
		expect(await read('<html><body><table><tr><th>PIN</th></tr><tr><td>007</td></tr></table></body></html>', 'bank.xls')).toEqual([['PIN'], ['007']]);
	});

	it('explains files it cannot use instead of reading part of them', async () => {
		await expect(readBook(csv('empty.csv', ''))).rejects.toThrow(/is empty/);
		await expect(readBook(csv('blank.csv', '\n\n,,\n'))).rejects.toThrow(/no data/);
		await expect(readBook(csv('open.csv', 'a,b\n1,"two\n3,4\n'))).rejects.toThrow(/never closes, starting near row 2/);
		await expect(readBook(csv('really.csv', '%PDF-1.7\n1 0 obj'))).rejects.toThrow(/Couldn’t read/);
		await expect(readBook(file('cut.xlsx', '', new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9, 9, 9])))).rejects.toThrow(/Couldn’t read/);
		await expect(readBook(csv('big.csv', 'a,b,c\n'.repeat(100)), { cells: 200 })).rejects.toThrow(/past 200 cells/);
		await expect(readBook(csv('big.csv', 'x'.repeat(3_000_000)), { bytes: 2 * 1048576 })).rejects.toThrow(/larger than 2 MB/);
		const { utils: cfb } = await import('xlsx').then(({ CFB }) => CFB);
		const locked = cfb.cfb_new();
		cfb.cfb_add(locked, '/EncryptionInfo', new Uint8Array(64));
		cfb.cfb_add(locked, '/EncryptedPackage', new Uint8Array(64));
		const { CFB } = await import('xlsx');
		await expect(readBook(file('locked.xlsx', '', new Uint8Array(CFB.write(locked, { type: 'array' }) as ArrayBuffer)))).rejects.toThrow(/protected with a password/);
	});

	it('finds the headings under a title and names what has none', async () => {
		const rows = [['Sales 2025'], [], ['City', '', 'City', 'Amount'], ['Pune', 'x', 'y', '5', 'extra'], ['', ' ', '', ''], ['Leh']];
		expect(findHeader(rows)).toBe(3);
		const table = tableOf({ rows });
		expect(table.headers).toEqual(['City', 'Column 2', 'City 2', 'Amount', 'Column 5']);
		expect(table.numbers).toEqual([4, 6]);
		expect(table.rows[1]).toEqual(['Leh', '', '', '', '']);
		expect(findHeader([['only'], ['a'], ['b']])).toBe(1);
		expect(tableOf({ rows }, 4).headers[0]).toBe('Pune');
	});
});

describe('writing spreadsheets', () => {
	it('makes numbers of CSV text only in columns where nothing would be lost', async () => {
		const table = typedTable(await load('id,qty,price,when,phone,card\n0042,5,1.50,2025-03-15,+919800000000,4111111111111111\n43,6,2.00,2025-02-30,2,3\n'));
		const book = read(new Uint8Array(await (await writeWorkbook([{ name: 'a', rows: [table.headers, ...table.rows] }])).arrayBuffer()), { cellNF: true });
		const sheet = book.Sheets.a!;
		for (const at of ['A2', 'A3', 'E2', 'E3', 'F2', 'F3', 'D3']) expect(sheet[at].t, at).toBe('s');
		expect(sheet.B2).toMatchObject({ t: 'n', v: 5 });
		expect(sheet.C2).toMatchObject({ t: 'n', v: 1.5, w: '1.50' });
		expect(sheet.D2).toMatchObject({ t: 'n', v: 45731, z: 'yyyy-mm-dd' });
		expect(sheet.F2.v).toBe('4111111111111111');
	});

	it('keeps text that looks like a formula as text, and guards it in CSV like the other exports', async () => {
		const rows: Cell[][] = [['=1+1', '-5', '@x', 'a,b', 'line\nbreak']];
		const book = read(new Uint8Array(await (await writeWorkbook([{ name: 'a', rows }])).arrayBuffer()), { cellFormula: true });
		expect(book.Sheets.a!.A1).toMatchObject({ t: 's', v: '=1+1' });
		expect(book.Sheets.a!.A1.f).toBeUndefined();
		expect(await writeCsv(rows, { safe: true }).text()).toBe(`'=1+1,-5,'@x,"a,b","line\nbreak"\r\n`);
		expect(await writeCsv(rows, { safe: false }).text()).toBe(`=1+1,-5,@x,"a,b","line\nbreak"\r\n`);
	});

	it('refuses what Excel cannot hold and makes valid sheet names', async () => {
		await expect(writeWorkbook([{ name: 'a', rows: [['x'.repeat(32_768)]] }])).rejects.toThrow(/Row 1 .* 32,767/);
		expect(sheetNames(['a/b:c', 'A B C', '', "'Quoted'", 'x'.repeat(40), 'x'.repeat(40), 'History'])).toEqual(['a b c', 'A B C (2)', 'Sheet', 'Quoted', 'x'.repeat(31), `${'x'.repeat(27)} (2)`, 'History (2)']);
		expect(numberText(1e15 + 1)).toBe('1000000000000001');
	});
});

describe('merging', () => {
	it('matches columns by name whatever their order and spelling, and lists what is missing where', async () => {
		const tables = [await load('Order ID,City,Amount\n001,Pune,5'), await load('amount,order_id,Email\n7,002,a@example.com'), await load('ORDER-ID,E-mail address,City\n003,b@example.com,Leh')];
		const columns = matchColumns(tables);
		expect(columns.map((c) => [c.name, c.at])).toEqual([['Order ID', [0, 1, 0]], ['City', [1, -1, 2]], ['Amount', [2, 0, -1]], ['Email', [-1, 2, -1]], ['E-mail address', [-1, -1, 1]]]);
		expect(unmatched(columns).map((c) => c.name)).toEqual(['City', 'Amount', 'Email', 'E-mail address']);
		const email = columns.find((c) => c.name === 'E-mail address')!;
		expect(combineChoices(columns, email).map((c) => c.name)[0]).toBe('Email');
		expect(combineChoices(columns, columns[1]!).map((c) => c.name)).not.toContain('Amount');

		const chosen = applyChoices(columns, { [email.key]: 'email', amount: null });
		const merged = mergeTables(tables.map((table, i) => ({ label: `file ${i + 1}`, table })), chosen, { source: 'City' });
		expect(merged.headers).toEqual(['City 2', 'Order ID', 'City', 'Email']);
		expect(texts(merged.rows)).toEqual([['file 1', '001', 'Pune', ''], ['file 2', '002', '', 'a@example.com'], ['file 3', '003', 'Leh', 'b@example.com']]);
		expect(() => applyChoices(columns, { city: 'amount' })).toThrow(/can’t be combined/);
		// Exactly, only City is spelt the same in two of them.
		expect(matchColumns(tables, true)).toHaveLength(8);
	});

	it('never folds two columns of one table together', () => {
		const columns = matchColumns([{ headers: ['Score +', 'Score -', 'Total'] }, { headers: ['total', 'Score -'] }]);
		expect(columns.map((c) => [c.name, c.at])).toEqual([['Score +', [0, -1]], ['Score -', [1, -1]], ['Total', [2, 0]], ['Score -', [-1, 1]]]);
	});

	it('collects sheets into one workbook with typed values and distinct names', async () => {
		const first = (await readBook(csv('a.csv', 'id,n\n01,5'))).sheets[0]!;
		const second = (await readBook(workbook({ Data: [['id'], [42]] }, { formats: { A2: '00000' } }))).sheets[0]!;
		const out = await writeWorkbook(collectSheets([{ name: 'data', sheet: first }, { name: 'Data', sheet: second }]));
		const book = read(new Uint8Array(await out.arrayBuffer()), { cellNF: true });
		expect(book.SheetNames).toEqual(['data', 'Data (2)']);
		expect(book.Sheets.data!.A2).toMatchObject({ t: 's', v: '01' });
		expect(book.Sheets.data!.B2).toMatchObject({ t: 'n', v: 5 });
		expect(book.Sheets['Data (2)']!.A2).toMatchObject({ v: 42, w: '00042' });
	});
});

describe('comparing', () => {
	const options: CompareOptions = { keys: ['id'], ignoreCase: false, ignoreSpaces: true, numbers: true };
	const before = 'ID,Name,City,Price\n001,Asha,Pune,1.50\n002,Ravi,Delhi,2\n003,Meera,Leh,3\n004,Same,Goa,4\n';
	const after = 'price,id,name,Phone\n1.5,001,Asha,1\n2,002,Ravi K,2\n9,1,New,3\n4,004,Same ,4\n';

	it('matches rows by key and reports added, removed and changed cells with their row numbers', async () => {
		const [a, b] = [await load(before), await load(after)];
		const result = compareTables(a, b, options);
		expect(result.columns.map((c) => [c.name, c.before, c.after])).toEqual([['ID', 0, 1], ['Name', 1, 2], ['City', 2, -1], ['Price', 3, 0], ['Phone', -1, 3]]);
		expect(result.changed).toEqual([{ before: 1, after: 1, cells: [1] }]);
		// 1 is not 001: an ID never loses its zeros to match.
		expect(result.added.map((i) => b.numbers[i])).toEqual([4]);
		expect(result.removed.map((i) => a.numbers[i])).toEqual([4]);
		expect(result.unchanged).toBe(2);
		expect(compareTables(a, b, { ...options, ignoreSpaces: false }).changed).toHaveLength(2);
		expect(compareTables(a, b, { ...options, numbers: false }).changed.map((c) => c.cells)).toContainEqual([3]);

		const rows = texts(comparisonRows(a, b, result, options));
		expect(rows[1]).toEqual(['Changed', '3', '3', '002', 'Name', 'Ravi', 'Ravi K']);
		expect(rows).toContainEqual(['Removed', '4', '', '003', 'City', 'Leh', '']);
		const report = comparisonSheets(a, b, result, options, { before: 'a.csv', after: 'b.csv' });
		expect(report.map((s) => s.name)).toEqual(['Summary', 'Changed cells', 'Added rows', 'Removed rows']);
		expect(texts(report[0]!.rows)).toContainEqual(['Column only before', 'City']);
		expect(texts(report[1]!.rows)[1]).toEqual(['3', '3', '002', 'Name', 'Ravi', 'Ravi K']);
	});

	it('leaves repeated and empty keys out and reports them, rather than pairing rows by guesswork', async () => {
		const a = await load('id,x\n1,a\n1,b\n2,c\n,d\n');
		const b = await load('id,x\n1,b\n2,c\n3,e\n3,f\n ,g\n');
		const result = compareTables(a, b, options);
		expect(result.repeated).toEqual([{ key: ['1'], before: [0, 1], after: [0] }, { key: ['3'], before: [], after: [2, 3] }]);
		expect(result.unkeyed).toEqual({ before: [3], after: [4] });
		expect([result.changed, result.added, result.removed, result.unchanged]).toEqual([[], [], [], 1]);
		expect(comparisonSheets(a, b, result, options, { before: 'a', after: 'b' }).map((s) => s.name)).toEqual(['Summary', 'Changed cells', 'Added rows', 'Removed rows', 'Repeated keys', 'No key']);
	});

	it('compares by position, joins several key columns, and keeps long numbers apart', async () => {
		const a = await load('n,x\n12345678901234567890,1\n2,2\n');
		const b = await load('n,x\n12345678901234567891,1\n2,2\n3,3\n');
		const result = compareTables(a, b, { ...options, keys: [] });
		expect(result).toMatchObject({ changed: [{ before: 0, after: 0, cells: [0] }], added: [2], removed: [], unchanged: 1 });
		const pair = compareTables(await load('a,b,v\nx,1,1\nx,2,1\n'), await load('a,b,v\nX,2,5\nx,1,1\n'), { ...options, keys: ['a', 'b'], ignoreCase: true });
		expect(pair).toMatchObject({ changed: [{ before: 1, after: 0, cells: [2] }], unchanged: 1, repeated: [] });
		expect(() => compareTables(a, { ...b, headers: ['q', 'w'] } as SheetTable, options)).toThrow(/no column name in common/);
	});

	it('suggests a key only when it can tell rows apart', async () => {
		const a = await load('City,Order No,Name\nPune,1,A\nPune,2,B\n');
		expect(suggestKey(a, await load('name,order no,city\nA,1,Pune\nB,2,Pune\n'))).toBe('orderno');
		expect(suggestKey(await load('City\nPune\nPune\n'), await load('City\nPune\n'))).toBeNull();
		// Marks are all different here, and one roll number is there twice. It's still the roll number that says who.
		const marks = await load('Roll,Name,Marks\n007,Asha,81\n008,Imran,64\n009,Meena,90\n010,Asha,55\n010,Ravi,58\n');
		expect(suggestKey(marks, marks)).toBe('roll');
		const sums = await load('City,Amount\nPune,10.50\nPune,20.00\nLeh,7.25\n');
		expect(suggestKey(sums, sums)).toBeNull();
		const years = await load('Year,Rain\n2023,10.5\n2024,11.25\n');
		expect(suggestKey(years, years)).toBe('year');
		expect(comparedColumns(a, a, true)[1]!.key).toBe('Order No');
	});
});

describe('splitting', () => {
	it('groups by value, keeps blanks together and repeats the headings', async () => {
		const table = await load('City,n\nPune,1\npune ,2\n,3\nLeh,4\n  ,5\n');
		const parts = splitRows(table, { by: 'column', column: 0, ignoreCase: true });
		expect(parts).toEqual([{ label: 'Pune', rows: [0, 1] }, { label: '', rows: [2, 4] }, { label: 'Leh', rows: [3] }]);
		expect(splitRows(table, { by: 'column', column: 0, ignoreCase: false })).toHaveLength(4);
		expect(partRows(table, parts[1]!, true)).toEqual([['City', 'n'], ['', '3'], ['  ', '5']]);
		expect(splitRows(table, { by: 'rows', size: 2 }).map((p) => p.label)).toEqual(['1-2', '3-4', '5-5']);
		expect(() => splitRows(table, { by: 'rows', size: 0 })).toThrow(/whole number/);
		const many = await load('v\n' + Array.from({ length: MAX_PARTS + 1 }, (_, i) => i).join('\n'));
		expect(() => splitRows(many, { by: 'column', column: 0, ignoreCase: true })).toThrow(/1,001 files/);
	});

	it('starts with a column whose values repeat, not one that makes a file for each row', async () => {
		const rows = Array.from({ length: 40 }, (_, i) => `${1000 + i},${i % 2 ? 'yes' : 'no'},${['Pune', 'Leh', 'Goa'][i % 3]},same`);
		expect(suggestColumn(await load(['ID,Paid,City,Year', ...rows].join('\n')))).toBe(2);
		expect(suggestColumn(await load(['ID,Paid,Where,Year', ...rows].join('\n')))).toBe(1);
		expect(suggestColumn(await load('ID,Name\n1,a\n2,b\n3,c'))).toBe(0);
	});

	it('turns any cell value into a safe, distinct file name', () => {
		const names = partNames('orders', ['Pune', 'PUNE', '../../etc/passwd', 'a/b', 'a:b', '', 'CON', 'पुणे', 'invoice\u202Efdp.exe', '  .hidden', 'x'.repeat(500)], 'csv');
		expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
		expect(names.slice(0, 5)).toEqual(['orders-Pune.csv', 'orders-PUNE (2).csv', 'orders-.._.._etc_passwd.csv', 'orders-a_b.csv', 'orders-a_b (2).csv']);
		expect(names[5]).toBe('orders-blank.csv');
		expect(names[7]).toBe('orders-पुणे.csv');
		for (const name of names) {
			expect(name).not.toMatch(/[\\/:*?"<>|\u202e]/);
			expect(new TextEncoder().encode(name).length).toBeLessThan(200);
		}
		expect(partNames('', ['CON', '.hidden', 'ok'], 'xlsx')).toEqual(['_CON.xlsx', '_hidden.xlsx', 'ok.xlsx']);
	});
});
