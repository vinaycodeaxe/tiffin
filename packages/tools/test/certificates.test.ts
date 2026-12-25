import { PDFDocument } from '@cantoo/pdf-lib';
import { deflateSync } from 'node:zlib';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { certificateFonts, certificateNames, certificatesPdf, certificatesZip } from '../src/lib/certificate-pdf';
import {
	certificateSheet, checkJob, designs, designShapes, fillField, guessColumns, longestRow, looksHeaded, refit, starterFields, unknownColumns,
	type CertificateJob, type Field
} from '../src/lib/certificates';
import { readListFile, readRows, rowsText, withHeadings } from '../src/lib/list-table';
import type { PathStep } from '../src/lib/page-art';
import { bytes, ctx, file, pdfPlaces } from './helpers';

const quiet = new AbortController().signal;
const none = () => {};
const field = (more: Partial<Field> = {}): Field => ({ id: 'name', text: '{Name}', x: 30, y: 100, width: 237, size: 36, align: 'center', colour: '#123456', lines: 1, rule: 'none', family: 'sans', ...more });
const job = (more: Partial<CertificateJob> = {}): CertificateJob => ({
	width: 297, height: 210, background: { kind: 'design', id: 'classic', colour: '#1d4d8f' },
	fields: [field()], headers: ['Name'], rows: [['Asha Verma']], ...more
});
const LONG = 'Venkatanarasimharajuvaripeta Subrahmanyeswara Rao';

/** Whether a filled path covers a point, taking curves as straight. */
function covers(path: PathStep[], x: number, y: number): boolean {
	let inside = false;
	let from: number[] = [];
	let start: number[] = [];
	const cross = ([ax, ay]: number[], [bx, by]: number[]) => {
		if (ay! > y !== by! > y && x < ax! + ((y - ay!) / (by! - ay!)) * (bx! - ax!)) inside = !inside;
	};
	for (const step of path) {
		const to = step[0] === 'Z' ? start : (step.slice(-2) as number[]);
		if (step[0] === 'M') start = to;
		else cross(from, to);
		from = to;
	}
	return inside;
}

describe('reading a list', () => {
	it('reads names one per line, and tables pasted from a spreadsheet', () => {
		expect(readRows('Asha\n\n  Ravi  \r\nप्रिया\n', 'auto', 500)).toEqual([['Asha'], ['Ravi'], ['प्रिया']]);
		expect(readRows('Name\tAward\nAsha\tFirst, second\nRavi', 'auto', 500)).toEqual([['Name', 'Award'], ['Asha', 'First, second'], ['Ravi', '']]);
		expect(readRows('Name,Award\n"Verma, Asha",First', 'auto', 500)[1]).toEqual(['Verma, Asha', 'First']);
		expect(readRows('Name;Award\nAsha;First', 'auto', 500)[1]).toEqual(['Asha', 'First']);
		expect(readRows('Name,Address,Award\nPriya,", Near temple, Pune",Song', 'auto', 500, 'ditto')[1]).toEqual(['Priya', ', Near temple, Pune', 'Song']);
		expect(readRows('Verma, Asha\nKumar, Ravi', 'line', 500)).toEqual([['Verma, Asha'], ['Kumar, Ravi']]);
		// One name with a comma doesn't turn a plain list into a table.
		expect(readRows('Asha\nRavi Kumar, Jr.\nPriya\n"Rao, K."', 'auto', 500)).toEqual([['Asha'], ['Ravi Kumar, Jr.'], ['Priya'], ['Rao, K.']]);
	});

	it('never lets a quotation mark or a mixed line ending swallow the rows below it', () => {
		const names = 'Asha Verma\nRavi Kumar\n"Bunny" Rao\nPriya Shah\nOm Jain';
		expect(readRows(names, 'auto', 500)).toEqual(names.split('\n').map((name) => [name]));
		// Cells quoted as CSV does it stay whole beside others that aren't.
		expect(readRows('Name,Award\n"Verma, Asha",First\n"Bunny" Rao,"Second\nor third"\n"Om,Fourth', 'auto', 500)).toEqual([
			['Name', 'Award'], ['Verma, Asha', 'First'], ['"Bunny" Rao', 'Second\nor third'], ['"Om', 'Fourth']
		]);
		expect(readRows('Asha,First\r\nRavi,Second\nPriya,Third\n', 'auto', 500)).toEqual([['Asha', 'First'], ['Ravi', 'Second'], ['Priya', 'Third']]);
	});

	it('reads a quotation mark on its own as “same as above”, and never swallows the rows between two of them', () => {
		const names = ['Asha', 'Ravi', 'Priya', 'Om', 'Sita'];
		for (const s of ['\t', ',', ';']) {
			const text = `Name${s}Award\nAsha${s}Participation\n${names.slice(1).map((name) => `${name}${s}"`).join('\n')}`;
			expect(withHeadings(readRows(text, 'auto', 500, 'ditto'), true).rows, s).toEqual(names.map((name) => [name, 'Participation']));
		}
		// Two on a line, other ways to write it, and marks beside cells that are quoted as in CSV.
		const list = 'Name,Award,Date\n"Verma, Asha","Quiz,\nseniors",1 May\nRavi,","\n"Bunny" Rao, " ,2 May\nPriya,\'\',〃\nOm,-do-,do\nSita,Song,"';
		expect(withHeadings(readRows(list, 'auto', 500, 'ditto'), true).rows).toEqual([
			['Verma, Asha', 'Quiz,\nseniors', '1 May'], ['Ravi', 'Quiz,\nseniors', '1 May'], ['"Bunny" Rao', 'Quiz,\nseniors', '2 May'],
			['Priya', 'Quiz,\nseniors', '2 May'], ['Om', 'Quiz,\nseniors', '2 May'], ['Sita', 'Song', '2 May']
		]);
		// Nothing stands above the first person, and “Do” can be a name.
		expect(withHeadings([['Name', 'Award'], ['Do', '"'], ['Asha', 'Quiz']], true).rows).toEqual([['Do', '"'], ['Asha', 'Quiz']]);
		// A cell that really starts with a line break stays whole, and so does a height in feet and inches.
		expect(readRows('Name,Award\nAsha,"\nFirst prize"\nRavi,5\'6"', 'auto', 500, 'ditto')).toEqual([['Name', 'Award'], ['Asha', 'First prize'], ['Ravi', '5\'6"']]);
	});

	it('drops empty rows and trailing empty columns, and says when a list is too long', () => {
		expect(readRows('a,b,,\n,,,\nc,d,,', ',', 500)).toEqual([['a', 'b'], ['c', 'd']]);
		expect(() => readRows(' \n \n', 'auto', 500)).toThrow('empty');
		expect(() => readRows(Array.from({ length: 502 }, (_, i) => `n${i}`).join('\n'), 'auto', 500)).toThrow('up to 500 rows');
		expect(readRows(Array.from({ length: 501 }, (_, i) => `n${i}`).join('\n'), 'auto', 500)).toHaveLength(501);
	});

	it('gives every column its own heading', () => {
		expect(withHeadings([['Name', '', 'name', 'A {b}'], ['x', 'y', 'z', 'w']], true).headers).toEqual(['Name', 'Column 2', 'name (2)', 'A b']);
		expect(withHeadings([['Asha'], ['Ravi']], false)).toEqual({ headers: ['Name'], rows: [['Asha'], ['Ravi']] });
		// Cut at a space, a long heading can still be found from a text.
		const { headers } = withHeadings([['Full name of the student exactly as you would like it to be printed'], ['Asha']], true);
		expect(unknownColumns([field({ text: `{${headers[0]}}` })], headers)).toEqual([]);
	});

	it('shows an opened list as text that reads back the same', () => {
		const lists = [
			[['Verma, Asha'], ['Kumar, Ravi'], ['"Bunny" Rao']],
			[['Name', 'Note'], ['Asha', 'tab\there, "quoted"\nand a second line'], ['Ravi', '']],
			[['Name', 'Award', 'Date'], ['Asha', 'Quiz', '1 May'], ['Ravi', '"', '"'], ['Om', '"', '2 May']]
		];
		for (const rows of lists) {
			const { text, separator } = rowsText(rows);
			expect(readRows(text, separator, 500, 'ditto')).toEqual(rows);
		}
		// And a ditto mark as the person typed it, not as four quotation marks.
		expect(rowsText(lists[2]!).text).toContain('\nRavi\t"\t"\n');
	});

	it('tells headings from a first row of data', () => {
		expect(looksHeaded([['Name'], ['Asha']])).toBe(true);
		expect(looksHeaded([['नाम', 'पुरस्कार'], ['प्रिया', 'प्रथम']])).toBe(true);
		expect(looksHeaded([['Who', 'Marks'], ['Asha', '91'], ['Ravi', '88']])).toBe(true);
		expect(looksHeaded([['Asha'], ['Ravi']])).toBe(false);
		expect(looksHeaded([['Asha', 'First prize'], ['Ravi', 'Second prize']])).toBe(false);
		expect(looksHeaded([['Asha', '91'], ['Ravi', '88']])).toBe(false);
		expect(looksHeaded([['Name']])).toBe(false);
		expect(looksHeaded([])).toBe(false);
	});

	it('takes the first row for a person unless it can only be headings', () => {
		const people = [
			'Asha Verma,Participant\nRavi Kumar,Participant\nPriya Shah,Winner', 'Asha Verma,Participant\nRavi Kumar,Winner', 'Asha Verma,Absent\nRavi,91\nPriya,88',
			'गुरनाम सिंह\nरवि', 'नामदेव पाटील\nरवि', 'ਸਤਨਾਮ ਸਿੰਘ\nਰਵੀ', 'এনামুল হক\nরবি', 'Asha,Name the Place\nRavi,Quiz', 'Participant 1\nParticipant 2',
			// Two lists in one: the second row of headings shows that these words are also in the rows.
			'Name,Award\nAsha,First\nName,Award\nRavi,Second'
		];
		for (const list of people) expect(looksHeaded(readRows(list, 'auto', 500)), list).toBe(false);
		const headed = [
			"Student's name,Roll No.\nAsha,7", 'S. No.,Participant,Event\n1,Asha,Quiz', 'Timestamp,Name of the student (as per certificate)\n1,Asha', 'Participant\nAsha',
			'विद्यार्थी का नाम,कक्षा\nप्रिया,5', 'மாணவரின் பெயர்\nமீனா', 'ਵਿਦਿਆਰਥੀ ਦਾ ਨਾਮ\nਰਵੀ'
		];
		for (const list of headed) expect(looksHeaded(readRows(list, 'auto', 500)), list).toBe(true);
	});

	it('reads the first visible sheet of an Excel file as it looks, with dates that can’t be misread', async () => {
		const sheet = XLSX.utils.aoa_to_sheet([['Name', 'Date', 'Long date', 'Marks', 'Roll'], ['प्रिया', 46154, 46154, 0.875, 7], ['', '', '', '', ''], ['Ravi', '', '', '', 12]]);
		sheet['B2']!.z = 'm/d/yy';
		sheet['C2']!.z = 'dd/mm/yyyy';
		sheet['D2']!.z = '0.0%';
		sheet['E2']!.z = '000';
		const book = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['secret']]), 'Hidden');
		XLSX.utils.book_append_sheet(book, sheet, 'People');
		book.Workbook = { Sheets: [{ Hidden: 1 }, { Hidden: 0 }] };
		const data = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
		expect(await readListFile(file('people.xlsx', '', data), 'auto', 500)).toEqual([
			['Name', 'Date', 'Long date', 'Marks', 'Roll'],
			['प्रिया', '12 May 2026', '12/05/2026', '87.5%', '007'],
			['Ravi', '', '', '', '12']
		]);
	});

	/** A workbook with one sheet, and its worksheet's XML changed on the way. */
	function workbook(rows: unknown[][], { change = (xml: string) => xml, date1904 = false } = {}) {
		const sheet = XLSX.utils.aoa_to_sheet(rows);
		for (const key of Object.keys(sheet)) if (sheet[key].v === 44878) sheet[key].z = 'm/d/yy';
		const book = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(book, sheet, 'People');
		book.Workbook = { WBProps: { date1904 } };
		const parts = unzipSync(new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
		const path = 'xl/worksheets/sheet1.xml';
		return zipSync({ ...parts, [path]: strToU8(change(strFromU8(parts[path]!))) });
	}

	it('reads long numbers in full, and dates from workbooks that count from 1904', async () => {
		const rows = [['Name', 'Held on', 'Roll'], ['Asha', 44878, 202411002345]];
		expect(await readListFile(file('mac.xlsx', '', workbook(rows, { date1904: true })), 'auto', 500)).toEqual([rows[0], ['Asha', '14 November 2026', '202411002345']]);
	});

	it('reads only what a workbook holds, whatever size it claims', { timeout: 5000 }, async () => {
		const rows = [['', 'Name'], ['', 'Asha'], ['', 'Ravi']];
		const claims = workbook(rows, { change: (xml) => xml.replace(/<dimension ref="[^"]*"/, '<dimension ref="A1:XFD500"') });
		expect(await readListFile(file('wide.xlsx', '', claims), 'auto', 500)).toEqual([['Name'], ['Asha'], ['Ravi']]);

		// The sizes in a ZIP can say a part is empty when it isn't, which would get any amount past the limit.
		const hides = workbook(rows, { change: (xml) => xml + ' '.repeat(1e6) });
		const view = new DataView(hides.buffer, hides.byteOffset);
		const headers: Record<number, number[]> = { 0x04034b50: [26, 22, 30], 0x02014b50: [28, 24, 46] };
		for (let at = 0; at < hides.length - 46; at++) {
			const [length, size, name] = headers[view.getUint32(at, true)] ?? [];
			if (name && strFromU8(hides.subarray(at + name, at + name + view.getUint16(at + length!, true))).endsWith('sheet1.xml')) view.setUint32(at + size!, 0, true);
		}
		await expect(readListFile(file('hides.xlsx', '', hides), 'auto', 500)).rejects.toThrow('Couldn’t read');
	});

	it('reads the encodings Excel saves CSV files in, and refuses other files', async () => {
		const utf16 = new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...'Name\tCity\nRené\tपुणे'].map((c) => c.charCodeAt(0))).buffer)]);
		expect(await readListFile(file('a.csv', 'text/csv', utf16), 'auto', 500)).toEqual([['Name', 'City'], ['René', 'पुणे']]);
		expect(await readListFile(file('a.csv', 'text/csv', new Uint8Array([0x52, 0x65, 0x6e, 0xe9, 0x2c, 0x31])), 'auto', 500)).toEqual([['René', '1']]);
		expect(await readListFile(file('a.csv', 'text/csv', '\ufeffName,City\nA,B'), 'auto', 500)).toEqual([['Name', 'City'], ['A', 'B']]);
		// One letter cut in half doesn't make the rest unreadable. And a name can start like a ZIP file.
		expect(await readListFile(file('a.csv', 'text/csv', strToU8('प्रिया\nरवि').subarray(0, -1)), 'auto', 500)).toEqual([['प्रिया'], ['रव�']]);
		expect(await readListFile(file('a.txt', 'text/plain', 'PK Sharma\nRavi'), 'auto', 500)).toEqual([['PK Sharma'], ['Ravi']]);
		await expect(readListFile(file('a.pdf', '', '%PDF-1.7'), 'auto', 500)).rejects.toThrow('CSV, Excel or text');
		await expect(readListFile(file('a.xlsx', '', new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), 'auto', 500)).rejects.toThrow('Couldn’t read');
	});
});

describe('filling a certificate', { timeout: 60_000 }, () => {
	it('leaves out a line whose columns are all empty, and keeps one that still says something', () => {
		const headers = ['Name', 'Award', 'Date'];
		expect(fillField({ text: 'for {Award}' }, headers, ['Asha', 'First place', ''])).toBe('for First place');
		expect(fillField({ text: 'for {Award}' }, headers, ['Asha', '', ''])).toBe('');
		expect(fillField({ text: '{award}, {DATE}' }, headers, ['Asha', 'First', ''])).toBe('First,');
		expect(fillField({ text: 'Well done' }, headers, ['', '', ''])).toBe('Well done');
		expect(fillField({ text: '{Name}' }, headers, ['Two\nlines', '', ''])).toBe('Two lines');
		expect(unknownColumns([field({ text: '{Name} {Grade} {award}' })], headers)).toEqual(['Grade']);
	});

	it('finds the name, award and date columns by their headings', () => {
		expect(guessColumns(['Roll', 'Student name', 'Held on (date)', 'Event'])).toEqual({ name: 'Student name', award: 'Event', date: 'Held on (date)' });
		expect(guessColumns(['नाम', 'दिनांक'])).toEqual({ name: 'नाम', award: undefined, date: 'दिनांक' });
		expect(guessColumns(['Column 1', 'Column 2'], [['Asha', 'First prize'], ['Ravi', 'Second prize']])).toEqual({ name: 'Column 1', award: 'Column 2', date: undefined });
		expect(guessColumns(['Name'])).toEqual({ name: 'Name', award: undefined, date: undefined });
	});

	it('shrinks a long name onto one line in its place and leaves short ones at full size', async () => {
		const fields = [field()];
		const rows = [['Asha'], [LONG], ['Mohammed Faizan Ansari']];
		const fonts = await certificateFonts(await PDFDocument.create(), fields, ['Name'], rows, ctx());
		const sheet = (row: string[]) => certificateSheet({ width: 297, height: 210 }, [], fields, ['Name'], row, fonts);
		expect(sheet(rows[0]!).art.labels).toMatchObject([{ text: 'Asha', size: 36, x: 148.5, y: 100, align: 'center' }]);
		const long = sheet(rows[1]!);
		expect(long.misfits).toEqual([]);
		expect(long.art.labels).toHaveLength(1);
		expect(long.art.labels[0]!.size).toBeLessThan(36);
		expect(long.art.labels[0]!.width!).toBeLessThanOrEqual(237 + 1e-6);
		expect(longestRow(fields, ['Name'], rows, fonts)).toBe(1);
		// Too long even at the smallest size: reported, never cut.
		expect(sheet([`${LONG} ${LONG} ${LONG} ${LONG}`]).misfits).toEqual([{ field: fields[0], off: false }]);
	});

	it('wraps onto the lines it’s allowed, aligned to its own box', async () => {
		const text = 'for outstanding work in the inter-school science, mathematics and environment exhibition';
		const f = field({ text, x: 40, width: 120, size: 18, lines: 3, align: 'right' });
		const fonts = await certificateFonts(await PDFDocument.create(), [f], ['Name'], [['A']], ctx());
		const { art, misfits } = certificateSheet({ width: 297, height: 210 }, [], [f], ['Name'], ['A'], fonts);
		expect(misfits).toEqual([]);
		expect(art.labels.length).toBeGreaterThan(1);
		expect(art.labels.map((l) => l.text).join(' ')).toBe(text);
		expect(art.labels.every((l) => l.x === 160 && l.x - l.width! >= 40 - 1e-6)).toBe(true);
	});

	it('fits every design on A4 and Letter, both ways round, with a name that needs shrinking', async () => {
		const headers = ['Name', 'Award', 'Date'];
		const row = [LONG, 'First place in the inter-school science and mathematics exhibition', '14 November 2026'];
		for (const design of designs) for (const [w, h] of [[297, 210], [210, 297], [279.4, 215.9], [215.9, 279.4], [210, 148]] as const) {
			const fields = starterFields(design, headers, w, h, '#1d4d8f');
			const fonts = await certificateFonts(await PDFDocument.create(), fields, headers, [row], ctx());
			const { art, misfits } = certificateSheet({ width: w, height: h }, design.shapes(w, h, '#1d4d8f'), fields, headers, row, fonts);
			expect(misfits, `${design.id} ${w}×${h}`).toEqual([]);
			for (const l of art.labels) {
				const left = l.align === 'center' ? l.x - l.width! / 2 : l.x;
				expect(left, `${design.id} ${l.text}`).toBeGreaterThan(20);
				expect(left + l.width!, `${design.id} ${l.text}`).toBeLessThan(w - 12);
				expect(l.y).toBeLessThan(h - 14);
				// Text in dark colours can't be read on the design's own dark shapes.
				const dark = art.shapes.filter((s) => s.fill === '#1d4d8f').flatMap((s) => s.path);
				for (let i = 0; i <= 20; i++) for (const y of [l.y - l.size * 0.25, l.y + l.size * 0.08])
					expect(covers(dark, left + (l.width! * i) / 20, y), `${design.id} ${w}×${h} ${l.text}`).toBe(false);
			}
			const outside = art.shapes.flatMap((s) => s.path).filter((p) => p[0] !== 'Z' && (p.slice(1) as number[]).some((n, i) => n < 0 || n > (i % 2 ? h : w)));
			expect(outside).toEqual([]);
		}
	});

	it('keeps texts in their place on a page of another size, and says when one runs off it', async () => {
		const [a4, own] = [{ width: 297, height: 210 }, { width: 141.1, height: 197.6 }];
		const fields = starterFields(designs[0], ['Name', 'Award', 'Date'], a4.width, a4.height, '#1d4d8f');
		const moved = refit(fields, a4, own);
		for (const [i, f] of moved.entries()) {
			expect(f.x / own.width).toBeCloseTo(fields[i]!.x / a4.width, 2);
			expect((f.x + f.width) / own.width).toBeCloseTo((fields[i]!.x + fields[i]!.width) / a4.width, 2);
			expect(f.y / own.height).toBeCloseTo(fields[i]!.y / a4.height, 2);
			expect(f.size).toBeLessThan(fields[i]!.size);
		}
		const turned = { width: 210, height: 297 };
		for (const [i, f] of refit(refit(fields, a4, turned), turned, a4).entries()) {
			expect(f.size).toBe(fields[i]!.size);
			expect(Math.abs(f.x - fields[i]!.x)).toBeLessThan(0.11);
		}

		const row = ['Asha Verma', 'first place', '14 November 2026'];
		const headers = ['Name', 'Award', 'Date'];
		const fonts = await certificateFonts(await PDFDocument.create(), fields, headers, [row], ctx());
		const misfits = (list: Field[]) => certificateSheet(own, [], list, headers, row, fonts).misfits.map(({ field: { id }, off }) => `${id} ${off}`);
		expect(misfits(fields)).toContain('name true');
		expect(misfits(moved)).toEqual([]);
		expect(misfits([field({ y: 2 })])).toEqual(['name true']);
		expect(misfits([field({ x: 0.1, width: 141, align: 'right' })])).toEqual([]);
		await expect(certificatesPdf(job({ ...own, headers, rows: [row], fields }), ctx(), quiet, none)).rejects.toThrow('Row 1: “Certificate of Achievement” runs off the page.');
	});

	it('checks a job before starting on hundreds of pages', () => {
		expect(() => checkJob(job({ rows: [] }))).toThrow('at least one row');
		expect(() => checkJob(job({ fields: [field({ text: 'Certificate' })] }))).toThrow('column from your list');
		expect(() => checkJob(job({ fields: [field({ text: '{Nmae}' })] }))).toThrow('no column called “Nmae”');
		expect(() => checkJob(job({ fields: [field({ size: 400 })] }))).toThrow('size and colour');
		expect(() => checkJob(job())).not.toThrow();
	});
});

describe('saving certificates', { timeout: 60_000 }, () => {
	it('makes a page for each row in list order, with Indian scripts as real text', async () => {
		const headers = ['Name', 'Award', 'Date'];
		const rows = [['Asha Verma', 'Science quiz', '12 May 2026'], ['प्रिया क्षत्रिय', '', ''], ['தமிழ்ச்செல்வி', 'Kindness', ''], [LONG, 'Spelling', '']];
		const pdf = await certificatesPdf(job({ headers, rows, fields: starterFields(designs[0], headers, 297, 210, '#1d4d8f') }), ctx(), quiet, none);
		const pages = await pdfPlaces(await bytes(pdf));
		expect(pages).toHaveLength(4);
		const text = pages.map((p) => p.text.map((t) => t.str).join(''));
		rows.forEach(([name], i) => expect(text[i]!.replace(/\s/g, '')).toContain(name!.replace(/\s/g, '')));
		expect(text[0]).toContain('for Science quiz');
		// No award: the line goes, rather than ending at “for”.
		expect(text[1]).not.toMatch(/for/);
		expect(pages[0]!.width).toBeCloseTo(297, 1);
	});

	it('names the row that doesn’t fit instead of cutting it short', async () => {
		const rows = [['Asha'], ['Ravi'], ['W'.repeat(120)]];
		await expect(certificatesPdf(job({ rows }), ctx(), quiet, none)).rejects.toThrow(/^Row 3: “W+” is too long/);
	});

	it('refuses text that would print in the wrong order', async () => {
		// The fonts have these letters, but 2026 would come out as 6202.
		await expect(certificatesPdf(job({ rows: [['Asha'], ['שלום 2026']] }), ctx(), quiet, none)).rejects.toThrow('“שלום 2026” has letters written from right to left');
	});

	it('names files safely and never twice', () => {
		expect(certificateNames([['Asha Verma'], ['asha verma'], ['A/B: "C"?'], [''], ['asha verma (2)'], ['CON'], ['Dr. K. Rao']], 0)).toEqual([
			'Asha Verma.pdf', 'asha verma (3).pdf', 'A-B_ _C__.pdf', 'certificate 4.pdf', 'asha verma (2).pdf', '_CON.pdf', 'Dr. K. Rao.pdf'
		]);
	});

	it('puts one file for each person in a ZIP, all in the same fonts', async () => {
		const rows = [['Asha Verma'], ['प्रिया'], ['Asha Verma']];
		const zip = await certificatesZip(job({ rows }), 0, ctx(), quiet, none);
		const files = unzipSync(await bytes(zip));
		expect(Object.keys(files)).toEqual(['Asha Verma.pdf', 'प्रिया.pdf', 'Asha Verma (2).pdf']);
		for (const [i, data] of Object.values(files).entries()) {
			const pages = await pdfPlaces(data);
			expect(pages).toHaveLength(1);
			expect(pages[0]!.text.map((t) => t.str).join('').trim()).toBe(rows[i]![0]);
		}
		expect(new TextDecoder('latin1').decode(files['Asha Verma.pdf']!)).not.toContain('/Helvetica');
	});

	it('keeps the person’s own page behind the text, once in the file', async () => {
		const pixels = new Uint8Array(601 * 400);
		const picture = {
			name: 'mine.png', width: 200, height: 100, stored: { width: 200, height: 400 }, preview: new Blob(),
			data: { type: 'flate' as const, bytes: new Uint8Array(deflateSync(pixels)), width: 200, height: 400, depth: 8, channels: 3 as const, predicted: true }
		};
		const rows = Array.from({ length: 30 }, (_, i) => [`Person ${i + 1}`]);
		const pdf = await certificatesPdf(job({ rows, background: { kind: 'picture', picture } }), ctx(), quiet, none);
		const doc = await PDFDocument.load(await bytes(pdf));
		expect(doc.getPageCount()).toBe(30);
		const images = doc.context.enumerateIndirectObjects().filter(([, o]) => /\/Subtype \/Image/.test(o.toString()));
		expect(images).toHaveLength(1);
		const own = await PDFDocument.create();
		own.addPage([400, 300]);
		own.addPage([500, 300]).drawText('Our school');
		const mine = await certificatesPdf(job({ rows: [['Asha']], width: 500 / 2.8346, height: 300 / 2.8346, fields: [field({ x: 10, y: 40, width: 150 })], background: { kind: 'pdf', bytes: await own.save(), name: 'mine.pdf', page: 1 } }), ctx(), quiet, none);
		const [page] = await pdfPlaces(await bytes(mine));
		expect(page!.text.map((t) => t.str)).toEqual(['Our school', 'Asha']);
		expect(designShapes(job({ background: { kind: 'picture', picture } }))).toEqual([]);
	});

	it('won’t start a ZIP that would repeat a heavy background into gigabytes', async () => {
		const heavy = { kind: 'pdf' as const, bytes: new Uint8Array(5_000_000), name: 'big.pdf', page: 0 };
		await expect(certificatesZip(job({ rows: Array.from({ length: 200 }, () => ['A']), background: heavy }), 0, ctx(), quiet, none)).rejects.toThrow('200 times, about 1000 MB');
	});
});
