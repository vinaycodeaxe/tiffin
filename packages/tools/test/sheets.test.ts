import { zipSync, strFromU8, strToU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { read, utils, write, type BookType, type WorkSheet } from 'xlsx';
import { compareTables, comparedColumns, comparisonRows, comparisonSheets, suggestKey, type CompareOptions } from '../src/lib/sheet-compare';
import { applyChoices, collectSheets, combineChoices, matchColumns, mergeTables, unmatched } from '../src/lib/sheet-merge';
import { MAX_PARTS, partNames, partRows, splitRows, suggestColumn, typedTable } from '../src/lib/sheet-split';
import { cellText, columnKeys, findHeader, headerOf, numberText, readBook, sheetNames, tableOf, wholeSheet, writeCsv, writeWorkbook, type Cell, type SheetTable, type TableOptions } from '../src/lib/sheets';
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

/** An OpenDocument file with the given styles and tables. */
const openDocument = (tables: string, styles = '') => {
	const ns = ['office', 'style', 'table', 'text'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
	return file('book.ods', '', zipSync({
		'META-INF/manifest.xml': strToU8('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'),
		'styles.xml': strToU8(`<office:document-styles ${ns}/>`),
		'content.xml': strToU8(`<office:document-content ${ns}><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`)
	}).slice());
};
const odsCell = (text: string, more = '') => `<table:table-cell office:value-type="string"${more}><text:p>${text}</text:p></table:table-cell>`;

/** An Excel file with a cell or two, and one part of it changed. */
async function altered(name: 'book.xlsx' | 'book.xlsb', part: string, change: (bytes: Uint8Array) => Uint8Array) {
	const bytes = new Uint8Array(await workbook({ S: [['a', 'b'], [1, 2]] }, { bookType: name === 'book.xlsx' ? 'xlsx' : 'xlsb' }).blob.arrayBuffer());
	const parts = unzipSync(bytes);
	return file(name, '', zipSync({ ...parts, [part]: change(parts[part]!) }).slice());
}
const sheetXml = (change: (xml: string) => string) => altered('book.xlsx', 'xl/worksheets/sheet1.xml', (bytes) => strToU8(change(strFromU8(bytes))));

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

	it('moves dates from a 1904 workbook but not durations, and keeps negative times and thousandths of a second', async () => {
		const book = utils.book_new();
		const sheet = utils.aoa_to_sheet([['Worked', 'Owed', 'Day'], [1.5, -0.25, 43538]]);
		for (const [at, z] of Object.entries({ A2: '[h]:mm', B2: '[h]:mm', C2: 'dd/mm/yyyy' })) sheet[at].z = z;
		utils.book_append_sheet(book, sheet, 'Hours');
		book.Workbook = { WBProps: { date1904: true } };
		const { sheets } = await readBook(file('hours.xlsx', '', write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
		expect(texts(sheets[0]!.rows)[1]).toEqual(['36:00', '-6:00', '2023-03-15']);
		const saved = async (rows: Cell[][]) => {
			const { Workbook, Sheets } = read(new Uint8Array(await (await writeWorkbook([{ name: 'Hours', rows }])).arrayBuffer()));
			return [!!Workbook?.WBProps?.date1904, Object.keys(Sheets.Hours!).filter((at) => /2$/.test(at)).map((at) => Sheets.Hours![at].v)];
		};
		const [heading, [worked, owed, day]] = sheets[0]!.rows as [Cell[], [Cell, Cell, Cell]];
		expect(await saved([heading, [worked, day]])).toEqual([false, [1.5, 45000]]);
		// Excel can't show a negative time in a workbook that counts from 1900.
		expect(await saved([heading, [worked, owed, day]])).toEqual([true, [1.5, -0.25, 43538]]);
		const lap = (seconds: number) => seconds / 86_400;
		const laps = workbook({ Laps: [['Lap'], [lap(323.41)], [lap(323.97)], [lap(323.41)], [1.5 + lap(30)]] }, { formats: { A2: 'mm:ss.00', A3: 'mm:ss', A4: '[h]:mm:ss', A5: '[h]:mm' } });
		expect(texts((await readBook(laps)).sheets[0]!.rows).flat()).toEqual(['Lap', '00:05:23.41', '00:05:23.97', '0:05:23.41', '36:00:30']);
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
		// The first two letters of a ZIP file don't make this list a workbook.
		expect(await read('PK Sharma,9\n')).toEqual([['PK Sharma', '9']]);
		// Tabs with the first heading left blank, called .xls: neither a workbook nor in another alphabet.
		expect(await read('\tJan\nपुणे\t007\n', 'sales.xls')).toEqual([['', 'Jan'], ['पुणे', '007']]);
		// Websites that call a web page .xls: the zeros are text there and stay.
		expect(await read('<html><body><table><tr><th>PIN</th></tr><tr><td>007</td></tr></table></body></html>', 'bank.xls')).toEqual([['PIN'], ['007']]);
	});

	it('keeps every CSV row when line endings are mixed, and says where a stray quotation mark is', async () => {
		const read = async (data: BlobPart) => texts((await readBook(csv('x.csv', data))).sheets[0]!.rows);
		for (const text of ['id,n\r\n1,2\n3,4\n', 'id,n\n1,2\r\n3,4\r\n', 'id,n\r1,2\r3,4']) expect(await read(text)).toEqual([['id', 'n'], ['1', '2'], ['3', '4']]);
		await expect(read('id,item,n\n1,"Pipe 5"",3\n2,"Tap",7\n')).rejects.toThrow(/never closes, starting near row 2/);
		await expect(read('id,item,n,note\n1,"Pipe 5"",3,"x"y\n')).rejects.toThrow(/near row 2/);
		// The quotation mark inside this one takes nothing with it.
		expect(await read('id,item,n\n1,"Pipe 5" long",3\n2,"Tap",7\n')).toEqual([['id', 'item', 'n'], ['1', 'Pipe 5" long', '3'], ['2', 'Tap', '7']]);
	});

	it('keeps a Hindi file readable when a letter in it is cut, and says how many are', async () => {
		const bytes = new TextEncoder().encode('नाम,शहर\nअनीता,पुणे\nरवि,दिल्ली');
		const [sheet] = (await readBook(csv('x.csv', bytes.slice(0, -1)))).sheets;
		expect(texts(sheet!.rows)).toEqual([['नाम', 'शहर'], ['अनीता', 'पुणे'], ['रवि', 'दिल्ल�']]);
		expect(sheet!.damaged).toBe(1);
	});

	it('reads a web page called .xls the way a browser shows it', async () => {
		const read = async (data: BlobPart) => (await readBook(csv('bank.xls', data))).sheets[0]!;
		const page = await read(`<table><tr><th rowspan="2">City</th><th colspan=2>Sales<br>2025</th></tr><tr><td>D&#39;Souza &amp; Co</td><td>&#8377; 500</td></tr>
			<tr><td><p>Pune</p><p>West</p><td><span>Asha</span> <span>Kulkarni</span><td>&nbsp;</tr></table>`);
		expect(texts(page.rows)).toEqual([['City', 'Sales\n2025'], ['', "D'Souza & Co", '₹ 500'], ['Pune\nWest', 'Asha Kulkarni']]);
		const nested = await read('<table><tr><td><table><tr><td>a</td><td>b</td></tr></table>Total 5</td><td>side</td></tr></table>');
		expect(texts(nested.rows)).toEqual([[], ['a', 'b'], ['Total 5', 'side']]);
		const old = Uint8Array.from('<meta charset="windows-1252"><table><tr><td>Caf\xe9 \x93x\x94</td></tr></table>', (c) => c.charCodeAt(0));
		expect(texts((await read(old)).rows)).toEqual([['Café “x”']]);
		const hidden = await read('<table><tr><td>Item</td><td style="display:none">Our cost</td></tr><tr style="display: none"><td>Lid</td><td style="display:none">7</td></tr></table>');
		expect([[...hidden.hiddenRows!], [...hidden.hiddenColumns!]]).toEqual([[1], [1]]);
	});

	it.each(['xlsx', 'xls', 'xlsb'] as const)('finds what a .%s sheet hides, unless it is blank', async (bookType) => {
		const edit = (sheet: WorkSheet) => {
			sheet['!cols'] = [{}, { hidden: true }, {}, { hidden: true }];
			sheet['!rows'] = [{}, { hidden: true }, {}, { hidden: true }];
		};
		const [sheet] = (await readBook(workbook({ Prices: [['Item', 'Our cost', 'Price'], ['Lid', 7, 9], ['Box', 20, 30], [], ['Bag', 5, 8]] }, { bookType, edit }))).sheets;
		expect([...sheet!.hiddenColumns!]).toEqual([1]);
		// SheetJS reads hidden rows from .xls files, but doesn't write any.
		if (bookType !== 'xls') expect([...sheet!.hiddenRows!]).toEqual([1]);
	});

	it('finds what an OpenDocument file hides, which SheetJS doesn’t say', async () => {
		const { sheets } = await readBook(openDocument(
			`<table:table table:name="Prices" table:style-name="ta1"><table:table-column table:number-columns-repeated="2"/><table:table-column table:visibility="collapse"/>
			<table:table-row>${['City', 'Item', 'Our cost'].map((text) => odsCell(text)).join('')}</table:table-row>
			<table:table-row table:number-rows-repeated="2" table:visibility="filter">${['Pune', 'Lid', '7'].map((text) => odsCell(text)).join('')}</table:table-row>
			<table:table-row>${['Leh', 'Box', '20'].map((text) => odsCell(text)).join('')}</table:table-row>
			<table:table-row table:number-rows-repeated="1048572" table:visibility="collapse"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table>
			<table:table table:name="Old" table:style-name="ta2"><table:table-row>${odsCell('x')}</table:table-row></table:table>`,
			'<style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style><style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>'
		));
		expect([[...sheets[0]!.hiddenRows!], [...sheets[0]!.hiddenColumns!]]).toEqual([[1, 2], [2]]);
		expect(sheets.map((sheet) => sheet.hidden)).toEqual([false, true]);
	});

	it('knows a formula without a result in an OpenDocument file from one whose result is blank', async () => {
		const formula = (more: string) => `<table:table-cell table:formula="of:=IF([.A1]=&quot;&quot;;1;&quot;&quot;)"${more}`;
		const { sheets } = await readBook(openDocument(`<table:table table:name="S"><table:table-row>${odsCell('x')}${formula(' office:value-type="string" office:string-value=""><text:p/></table:table-cell>')}${formula('/>').repeat(2)}</table:table-row></table:table>`));
		expect(sheets[0]!.uncalculated).toBe(2);
	});

	it('stops at files that are small but would fill the memory', async () => {
		const wide = tableOf((await readBook(csv('stray.csv', 'a,b\n' + '1,2\n'.repeat(4000) + ','.repeat(4000) + 'x'))).sheets[0]!);
		expect(wide.headers).toEqual(['a', 'b', 'Column 4001']);
		expect(wide.rows.reduce((cells, row) => cells + row.length, 0)).toBe(8003);
		// Browsers stop at 1,000 columns too.
		const page = await readBook(csv('page.xls', '<table><tr><td colspan="1000000000">a</td><td>b</td></tr></table>'));
		expect(page.sheets[0]!.rows[0]).toHaveLength(1001);
		await expect(readBook(openDocument(`<table:table table:name="S"><table:table-row>${odsCell('x', ' table:number-columns-repeated="1000000000"')}</table:table-row></table:table>`))).rejects.toThrow(/past 2,000,000 cells/);

		await expect(sheetXml((xml) => xml.replace('<sheetData>', `$&<row r="9">${'<c/>'.repeat(4001)}</row>`)).then((book) => readBook(book, { cells: 1000 }))).rejects.toThrow(/past 1,000 cells/);
		await expect(sheetXml((xml) => xml.replace('<sheetData>', '<cols><col min = "1" max = "20000" hidden="1"/></cols>$&')).then(readBook)).rejects.toThrow(/has 20,000 columns/);
		// 0x3c gives the first and the last column of a range, 0x1ee the cells of a link.
		const record = (type: number[], ...numbers: number[]) => {
			const data = new Uint8Array(new Uint32Array(numbers).buffer);
			return altered('book.xlsb', 'xl/worksheets/sheet1.bin', (part) => Uint8Array.from([...part.slice(0, 3), ...type, data.length, ...data, ...part.slice(3)]));
		};
		await expect(record([0x3c], 0, 20_000, 2340, 0, 0).then(readBook)).rejects.toThrow(/Couldn’t read/);
		// A link can cover a whole sheet. It isn't needed, so it takes no room.
		for (const link of ['ref="A1:XFD1048576"', 'ref = "A1:XFD1048576"', "REF='A1:XFD1048576'"]) {
			const book = await readBook(await sheetXml((xml) => xml.replace('</sheetData>', `$&<hyperlinks><hyperlink ${link} location="A1"/></hyperlinks>`)));
			expect(texts(book.sheets[0]!.rows)).toEqual([['a', 'b'], ['1', '2']]);
		}
		const linked = await readBook(await record([0xee, 3], 0, 1_048_575, 0, 16_383, 0, 0, 0, 0));
		expect(texts(linked.sheets[0]!.rows)).toEqual([['a', 'b'], ['1', '2']]);
		await expect(readBook(openDocument(`<table:table table:name="S"><table:table-row>${odsCell('x', ' table:formula="of:=1>0" table:NUMBER-columns-repeated="1000000000"')}</table:table-row></table:table>`))).rejects.toThrow(/past 2,000,000 cells/);

		const zip = zipSync({ ...unzipSync(new Uint8Array(await workbook({ S: [['a']] }).blob.arrayBuffer())), 'xl/more.xml': new Uint8Array(12 * 1048576) }).slice();
		await expect(readBook(file('bomb.xlsx', '', zip.slice()), { bytes: 1048576 })).rejects.toThrow(/past 2,000,000 cells/);
		// If the ZIP's directory says that this part, its last, is empty, then it stays empty.
		const entry = Buffer.from(zip.buffer).lastIndexOf('PK\x01\x02');
		new DataView(zip.buffer).setUint32(entry + 24, 0, true);
		expect((await readBook(file('bomb.xlsx', '', zip), { bytes: 1048576 })).sheets).toHaveLength(1);
	});

	it('reads a workbook whose theme and colours are unusual', async () => {
		const parts = unzipSync(new Uint8Array(await workbook({ S: [['a'], [5]] }).blob.arrayBuffer()));
		const styles = strFromU8(parts['xl/styles.xml']!).replace(/<fonts[\s\S]*<\/fonts>/, '<fonts count="1"><font><color theme="14"/></font></fonts>');
		const theme = strToU8('<ns0:theme xmlns:ns0="http://schemas.openxmlformats.org/drawingml/2006/main"/>');
		const book = await readBook(file('book.xlsx', '', zipSync({ ...parts, 'xl/styles.xml': strToU8(styles), 'xl/theme/theme1.xml': theme }).slice()));
		expect(texts(book.sheets[0]!.rows)).toEqual([['a'], ['5']]);
	});

	it('explains files it cannot use instead of reading part of them', async () => {
		await expect(readBook(csv('empty.csv', ''))).rejects.toThrow(/is empty/);
		await expect(readBook(csv('blank.csv', '\n\n,,\n'))).rejects.toThrow(/no data/);
		await expect(readBook(csv('open.csv', 'a,b\n1,"two\n3,4\n'))).rejects.toThrow(/never closes, starting near row 2/);
		await expect(readBook(csv('really.csv', '%PDF-1.7\n1 0 obj'))).rejects.toThrow(/Couldn’t read/);
		await expect(readBook(file('cut.xlsx', '', new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9, 9, 9])))).rejects.toThrow(/Couldn’t read/);
		await expect(readBook(csv('flat.xls', `<?xml version="1.0"?><office:document><office:body><office:spreadsheet><table:table table:name="S"><table:table-row>${odsCell('x')}</table:table-row></table:table></office:spreadsheet></office:body></office:document>`))).rejects.toThrow(/Couldn’t read/);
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
		expect(table.rows[1]).toEqual(['Leh']);
		expect(findHeader([['only'], ['a'], ['b']])).toBe(1);
		expect(tableOf({ rows }, 4).headers[0]).toBe('Pune');
	});

	it('doesn’t take a hidden row for the headings, whether or not it is kept', () => {
		const rows = [['CITY_CD', 'AMT_INR', 'COST'], ['City', '', 'Our cost'], ['City', 'Amount'], ['Pune', '5', '3']];
		const sheet = { rows, hiddenRows: new Set([0]), hiddenColumns: new Set([2]) };
		expect(tableOf(sheet).headers).toEqual(['City', 'Column 2', 'Our cost']);
		// Without the hidden column, only one cell is left of the row above the real ones.
		expect(tableOf(sheet, undefined, { visible: true }).headers).toEqual(['City', 'Amount']);
		// If every row is hidden, a hidden one is better than none.
		expect(headerOf({ rows, hiddenRows: new Set([0, 1, 2, 3]) })).toBe(1);
	});
});

describe('writing spreadsheets', () => {
	it('makes numbers of CSV text only in columns where nothing would be lost', async () => {
		const table = typedTable(await load('id,qty,price,when,phone,card,aadhaar\n0042,5,1.50,2025-03-15,+919800000000,4111111111111111,234567890123\n43,6,2.00,2025-02-30,2,3,4\n'));
		const book = read(new Uint8Array(await (await writeWorkbook([{ name: 'a', rows: [table.headers, ...table.rows] }])).arrayBuffer()), { cellNF: true });
		const sheet = book.Sheets.a!;
		for (const at of ['A2', 'A3', 'E2', 'E3', 'F2', 'F3', 'D3']) expect(sheet[at].t, at).toBe('s');
		expect(sheet.B2).toMatchObject({ t: 'n', v: 5 });
		expect(sheet.C2).toMatchObject({ t: 'n', v: 1.5, w: '1.50' });
		expect(sheet.D2).toMatchObject({ t: 'n', v: 45731, z: 'yyyy-mm-dd' });
		expect(sheet.F2.v).toBe('4111111111111111');
		// In Excel's General format this would be 2.34568E+11.
		expect(sheet.G2).toMatchObject({ t: 'n', w: '234567890123' });
	});

	it('keeps text that looks like a formula as text, and guards it in CSV like the other exports', async () => {
		const rows: Cell[][] = [['=1+1', '-5', '@x', 'a,b', 'line\nbreak']];
		const book = read(new Uint8Array(await (await writeWorkbook([{ name: 'a', rows }])).arrayBuffer()), { cellFormula: true });
		expect(book.Sheets.a!.A1).toMatchObject({ t: 's', v: '=1+1' });
		expect(book.Sheets.a!.A1.f).toBeUndefined();
		expect(await writeCsv(rows, { safe: true }).text()).toBe(`'=1+1,-5,'@x,"a,b","line\nbreak"\r\n`);
		expect(await writeCsv(rows, { safe: false }).text()).toBe(`=1+1,-5,@x,"a,b","line\nbreak"\r\n`);
		expect(await writeCsv([['a', 'b', 'c'], ['1']], { safe: false }).text()).toBe('a,b,c\r\n1,,\r\n');
	});

	it('refuses what Excel cannot hold and makes valid sheet names', async () => {
		await expect(writeWorkbook([{ name: 'a', rows: [['x'.repeat(32_768)]] }])).rejects.toThrow(/Row 1 .* 32,767/);
		expect(sheetNames(['a/b:c', 'A B C', '', "'Quoted'", 'x'.repeat(40), 'x'.repeat(40), 'History'])).toEqual(['a b c', 'A B C (2)', 'Sheet', 'Quoted', 'x'.repeat(31), `${'x'.repeat(27)} (2)`, 'History (2)']);
		// Cut after 31 letters, this one would end in an apostrophe.
		expect(sheetNames(["Shri Mahalaxmi Trading Company's Pune Branch"])).toEqual(['Shri Mahalaxmi Trading Company']);
		expect(numberText(1e15 + 1)).toBe('1000000000000001');
	});

	it('shows no invented digits in numbers that are too long, and counts them', async () => {
		const [sheet] = (await readBook(workbook({ S: [[1234567890123450000, 4111111111111111]] }))).sheets;
		expect(texts(sheet!.rows)).toEqual([['1234567890123450000', '4111111111111111']]);
		expect(sheet!.rounded).toBe(1);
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

	it('matches names that are spelt differently, but never ones with different symbols', () => {
		const one = (names: string[]) => new Set(names.flatMap((name) => columnKeys([name]))).size === 1;
		for (const names of [['Order ID', 'order_id', 'ORDER-ID', 'Order – ID', 'OrderID'], ['E-mail', 'email'], ['Class 5', 'class-5'], ['ग्राहक नाम', 'ग्राहक_नाम']]) expect(one(names), names[0]).toBe(true);
		for (const names of [['Amount ($)', 'Amount (₹)'], ['Discount', 'Discount %'], ['C++', 'C#'], ['Score', 'Score -'], ['A+', 'A-'], ['Age 1-5', 'Age 15'], ['Temp 5', 'Temp -5'], ['Area m2', 'Area m²']]) expect(one(names), names[1]).toBe(false);
		const columns = matchColumns([{ headers: ['Item', 'Amount ($)'] }, { headers: ['item', 'Amount (₹)'] }]);
		expect(columns.map((c) => [c.name, c.at])).toEqual([['Item', [0, 0]], ['Amount ($)', [1, -1]], ['Amount (₹)', [-1, 1]]]);
	});

	it('never folds two columns of one table together', () => {
		const columns = matchColumns([{ headers: ['Order ID', 'order_id', 'Total'] }, { headers: ['total', 'Order ID'] }]);
		expect(columns.map((c) => [c.name, c.at])).toEqual([['Order ID', [0, -1]], ['order_id', [1, -1]], ['Total', [2, 0]], ['Order ID', [-1, 1]]]);
		// One é is a single character, the other an e with an accent.
		expect(new Set(columnKeys(['Caf\u00e9', 'Cafe\u0301'])).size).toBe(2);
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

	it('reports a key that thousands of rows share', async () => {
		const table = await load('id,x\n' + 'NA,1\n'.repeat(7000));
		const result = compareTables(table, table, options);
		const sheets = comparisonSheets(table, table, result, options, { before: 'a', after: 'b' });
		expect(cellText(sheets[4]!.rows[1]![1])).toMatch(/^2, 3, 4, .*, 101, … \(7,000 rows\)$/);
		expect((await writeWorkbook(sheets)).size).toBeGreaterThan(0);
		expect(comparisonRows(table, table, result, options)).toHaveLength(14_001);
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

	it('keeps merged groups together and headings as they are, and can leave out what is hidden', async () => {
		const book = workbook({ Prices: [['City', 45658, null, 'Our cost', 'Total'], ['Pune', 'a', 1, 5, 900], [null, 'b', 2, 6], [null, 'c', 3, 7], ['Leh', 'd', 4, 8, 50]] }, {
			formats: { B1: 'mmm-yy' },
			edit: (sheet) => {
				sheet['!merges'] = [utils.decode_range('A2:A4'), utils.decode_range('E2:E4')];
				sheet['!cols'] = [{}, {}, {}, { hidden: true }];
				sheet['!rows'] = [{}, {}, {}, { hidden: true }];
			}
		});
		const [sheet] = (await readBook(book)).sheets;
		const table = tableOf(sheet!, 1, { visible: true });
		expect(table.headers).toEqual(['City', 'Jan-25', 'Column 3', 'Total']);
		const parts = splitRows(table, { by: 'column', column: 0, ignoreCase: true });
		expect(parts).toEqual([{ label: 'Pune', rows: [0, 1] }, { label: 'Leh', rows: [2] }]);
		// The total is for all rows together. Repeated, it would add up to more.
		expect(texts(partRows(table, parts[0]!, true))).toEqual([['City', 'Jan-25', '', 'Total'], ['Pune', 'a', '1', '900'], ['Pune', 'b', '2']]);
		// As the column to split by, it says which rows belong together.
		expect(splitRows(tableOf(sheet!, 1, { group: 4 }), { by: 'column', column: 4, ignoreCase: true }).map((part) => part.rows)).toEqual([[0, 1, 2], [3]]);
		expect(texts(wholeSheet(sheet!, { visible: true }).rows)).toEqual([['City', 'Jan-25', '', 'Total'], ['Pune', 'a', '1', '900'], ['', 'b', '2'], ['Leh', 'd', '4', '50']]);
	});

	it('says how many merged cells have a number that is only in their first row, and repeats them when asked', async () => {
		const merges = (sheet: WorkSheet) => {
			sheet['!merges'] = ['B2:B4', 'C2:C4', 'C5:C6'].map(utils.decode_range);
			sheet['!rows'] = [{}, { hidden: true }];
		};
		const [sheet] = (await readBook(workbook({ S: [['Student', 'Class', 'Fee'], ['Asha', 5, 900], ['Imran'], ['Meena'], ['Ravi', 6, '₹ 400'], ['Zoya', 6]] }, { edit: merges }))).sheets;
		const rows = (options: TableOptions) => {
			const table = tableOf(sheet!, 1, options);
			expect(table.mergedNumbers).toEqual([0, 1, 2]);
			return texts(table.rows).map((row) => row.join(' '));
		};
		expect(rows({})).toEqual(['Asha 5 900', 'Imran', 'Meena', 'Ravi 6 ₹ 400', 'Zoya 6']);
		expect(rows({ repeat: true })).toEqual(['Asha 5 900', 'Imran 5 900', 'Meena 5 900', 'Ravi 6 ₹ 400', 'Zoya 6 ₹ 400']);
		expect(rows({ group: 1 })).toEqual(['Asha 5 900', 'Imran 5', 'Meena 5', 'Ravi 6 ₹ 400', 'Zoya 6']);
		// Their first row can be one that's left out.
		expect(rows({ visible: true })).toEqual(['Imran 5 900', 'Meena', 'Ravi 6 ₹ 400', 'Zoya 6']);
	});

	it('makes one file for a month when the column shows months', async () => {
		const days = Array.from({ length: 150 }, (_, i) => [45658 + i, i, 45658 + (i % 2)]);
		const formats = Object.fromEntries(days.flatMap((_, i) => [[`A${i + 2}`, 'mmm-yy'], [`C${i + 2}`, 'dd/mm/yyyy']]));
		const table = tableOf((await readBook(workbook({ S: [['Month', 'Sale', 'Day'], ...days] }, { formats }))).sheets[0]!);
		const labels = (column: number) => splitRows(table, { by: 'column', column, ignoreCase: true }).map(({ label, rows }) => [label, rows.length]);
		expect(labels(0)).toEqual([['Jan-25', 31], ['Feb-25', 28], ['Mar-25', 31], ['Apr-25', 30], ['May-25', 30]]);
		expect(labels(2)).toEqual([['2025-01-01', 75], ['2025-01-02', 75]]);
		expect(suggestColumn(table)).toBe(0);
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
