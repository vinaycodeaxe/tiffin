import { describe, expect, it, vi } from 'vitest';
import { renderMessage, type TFile } from '@tiffin/core';
import { cellText, readBook, writeWorkbook } from '@tiffin/tools/lib/sheets';
import { listZip } from '@tiffin/tools/lib/zip';
import { sampleParquet } from '@tiffin/tools/lib/parquet-sample';
import { writePng } from '@tiffin/tools/lib/png-raw';
import { hide } from '@tiffin/tools/lib/stego';
import { compareSamples, mergeSamples, splitSample } from '#lib/studios/data/samples.js';
import * as calendar from './calendar';
import * as contacts from './contacts';
import * as parquet from './parquet';
import * as sheets from './sheets';
import * as stego from './stego';

const file = (name: string, text: string): TFile => ({
	name,
	type: 'text/csv',
	blob: new Blob([text])
});
const ctx = {
	progress: vi.fn(),
	assetUrl: (path: string) => path,
	signal: new AbortController().signal
};
const limits = {};
/** Every cell of a saved spreadsheet, as text. */
const cells = async (blob: Blob, name = 'x.xlsx') =>
	(await readBook({ name, type: blob.type, blob })).sheets.map((sheet) => [
		sheet.name,
		sheet.rows.map((row) => row.map(cellText))
	]);

describe('merge', () => {
	it('matches columns by name, applies the choices and saves what the preview shows', async () => {
		const files = mergeSamples();
		for (const [id, next] of files.entries()) await sheets.open({ id, file: next, limits });
		const sources = files.map(({ name }, book) => ({ book, sheet: 0, header: 1, label: name }));
		const odd = sheets.match({ sources });
		expect(odd.map(({ name, has, lacks }) => [name, has, lacks])).toEqual([
			['City', [0], [1]],
			['Phone', [0], [1]],
			['Town', [1], [0]],
			['Discount', [1], [0]]
		]);
		const town = odd[2]!;
		expect(town.into.map(({ name }) => name)).toContain('City');
		const plan = {
			sources,
			choices: { [town.key]: odd[0]!.key, [odd[3]!.key]: null },
			source: 'File'
		};
		const preview = sheets.preview({ ...plan, each: 1 });
		expect(preview).toMatchObject({
			headers: ['File', 'Order ID', 'Date', 'City', 'Phone', 'Amount'],
			total: 6
		});
		expect(preview.rows).toEqual([
			['january.csv', '00017', '2026-01-04', 'Pune', '+91 98765 43210', '1250.00'],
			['february.csv', '00020', '2026-02-02', 'Pune', '', '760.00']
		]);
		const excel = await sheets.saveMerged({ ...plan, format: 'xlsx', safe: true, cells: 1e6 });
		expect(excel.rows).toBe(6);
		const [[name, rows]] = (await cells(excel.blob)) as [[string, string[][]]];
		expect(name).toBe('Merged');
		expect(rows).toHaveLength(7);
		expect(rows[1]!.slice(0, 5)).toEqual([
			'january.csv',
			'00017',
			'2026-01-04',
			'Pune',
			'+91 98765 43210'
		]);
		// The column with each row's source counts too.
		await expect(
			sheets.saveMerged({ ...plan, format: 'csv', safe: true, cells: 35 })
		).rejects.toThrow('would have 36 cells');
		const together = await cells(await sheets.saveTogether({ sources }));
		expect(together.map(([sheet]) => sheet)).toEqual(['january.csv', 'february.csv']);
	});

	it('counts every open file towards the limit, and lets go of closed ones', async () => {
		for (const id of [0, 1]) sheets.close({ id });
		await sheets.open({ id: 0, file: file('a.csv', 'x,y\n1,2\n3,4'), limits: { cells: 10 } });
		await expect(
			sheets.open({ id: 1, file: file('b.csv', 'x,y\n1,2\n3,4'), limits: { cells: 10 } })
		).rejects.toThrow('“b.csv” takes this past 10 cells');
		sheets.close({ id: 0 });
		const [info] = await sheets.open({ id: 1, file: file('b.csv', 'x,y\n1,2'), limits });
		expect(info).toMatchObject({
			headers: ['x', 'y'],
			rows: 1,
			header: 1,
			top: ['x · y', '1 · 2']
		});
		expect(sheets.look({ book: 1, sheet: 0, header: 0 })).toMatchObject({
			headers: ['Column 1', 'Column 2'],
			rows: 2
		});
		expect(() => sheets.look({ book: 0, sheet: 0, header: 1 })).toThrow(/no longer open/);
	});

	it('takes the headings that people see, and repeats the numbers in merged cells when asked', async () => {
		const none = 'style="display:none"';
		const page = `<table><tr ${none}><td>STU_NM</td><td>CLS_NO</td><td ${none}>FEE</td></tr>
			<tr><td>Student</td><td>Class</td><td ${none}>Fee</td></tr>
			<tr><td>Asha</td><td rowspan="2">5</td><td ${none}>9</td></tr>
			<tr><td>Imran</td><td ${none}>8</td></tr></table>`;
		const [info] = await sheets.open({ id: 0, file: file('classes.xls', page), limits });
		expect(info).toMatchObject({
			header: 2,
			headers: ['Student', 'Class', 'Fee'],
			mergedNumbers: [0, 1, 0]
		});
		const source = { book: 0, sheet: 0, header: 2, label: 'classes' };
		const rows = (repeat: boolean) =>
			sheets.preview({ sources: [{ ...source, repeat }], choices: {}, each: 9 }).rows;
		expect(rows(false)).toEqual([
			['Asha', '5', '9'],
			['Imran', '', '8']
		]);
		expect(rows(true)[1]).toEqual(['Imran', '5', '8']);
		expect(rows(false)[1]).toEqual(['Imran', '', '8']);
		// A row that someone chose stays, whatever else changes.
		const look = (header?: number) => sheets.look({ book: 0, sheet: 0, header, visible: true });
		expect(look()).toMatchObject({ header: 2, headers: ['Student', 'Class'] });
		expect(look(1)).toMatchObject({ header: 1, headers: ['STU_NM', 'CLS_NO'] });
	});
});

describe('compare', () => {
	it('pages through what changed, by the row numbers a spreadsheet shows', async () => {
		for (const [id, next] of compareSamples().entries())
			await sheets.open({ id, file: next, limits });
		const [before, after] = [0, 1].map((book) => ({ book, sheet: 0, header: 1 }));
		const pair = { before: before!, after: after! };
		const { suggested } = sheets.pair(pair);
		expect(suggested).toBe('sku');
		const options = { keys: ['sku'], ignoreCase: false, ignoreSpaces: false, numbers: true };
		expect(sheets.compare({ ...pair, options })).toEqual({
			changed: 2,
			cells: 3,
			added: 1,
			removed: 1,
			unchanged: 2,
			repeated: 0,
			unkeyed: 0
		});
		expect(sheets.changes({ from: 1, count: 5 })).toEqual([
			{
				before: 4,
				after: 4,
				key: ['0043'],
				cells: [{ column: 'In stock', before: '112', after: '97' }]
			}
		]);
		expect(sheets.rowsOf({ kind: 'removed', from: 0, count: 5 }).rows).toEqual([
			{ side: 'before', number: 5, cells: ['0044', 'Spoon set', '120', '0'] }
		]);
		const names = { before: 'monday', after: 'friday' };
		const report = await cells(await sheets.saveComparison({ format: 'xlsx', names, safe: true }));
		expect(report.map(([sheet]) => sheet)).toEqual([
			'Summary',
			'Changed cells',
			'Added rows',
			'Removed rows'
		]);
		const csv = await (await sheets.saveComparison({ format: 'csv', names, safe: true })).text();
		expect(csv).toContain('Changed,2,3,0041,Price,899,949');
	});
});

describe('split', () => {
	it('makes the parts it promised, headings first', async () => {
		await sheets.open({ id: 0, file: splitSample(), limits });
		const request = {
			from: { book: 0, sheet: 0, header: 1 },
			by: { by: 'column' as const, column: 2, ignoreCase: true },
			base: 'visits',
			format: 'csv' as const,
			header: true,
			safe: true
		};
		expect(sheets.suggest(request.from)).toBe(2);
		expect(sheets.split(request)).toEqual([
			{ name: 'visits-Pune.csv', label: 'Pune', rows: 3 },
			{ name: 'visits-Delhi.csv', label: 'Delhi', rows: 2 },
			{ name: 'visits-Chennai.csv', label: 'Chennai', rows: 2 }
		]);
		const one = await sheets.savePart({ ...request, index: 1 });
		expect(one.name).toBe('visits-Delhi.csv');
		expect(await one.blob.text()).toBe(
			'Visit,Date,City,Officer\r\n0102,2026-03-02,Delhi,Imran\r\n0105,2026-03-04,Delhi,Imran\r\n'
		);
		const zip = await sheets.saveParts({ ...request, format: 'xlsx' }, ctx);
		const list = await listZip(
			{ name: 'parts.zip', type: 'application/zip', blob: zip },
			new AbortController().signal
		);
		expect(list.map(({ path }) => path)).toEqual([
			'visits-Pune.xlsx',
			'visits-Delhi.xlsx',
			'visits-Chennai.xlsx'
		]);
	});

	it('leaves out what a sheet hides, however it is split or merged', async () => {
		const none = 'style="display:none"';
		const page = `<table><tr ${none}><td>c1</td><td ${none}>c2</td><td>c3</td></tr>
			<tr><td>City</td><td ${none}>Our cost</td><td>Item</td></tr>
			<tr><td>Pune</td><td ${none}>7</td><td>Lid</td></tr>
			<tr ${none}><td>Leh</td><td ${none}>9</td><td>Box</td></tr></table>`;
		const [info] = await sheets.open({
			id: 0,
			file: file('prices.xls', page),
			limits,
			visible: true
		});
		expect(info).toMatchObject({ header: 2, headers: ['City', 'Item'], rows: 1 });
		expect(info).toMatchObject({ hiddenRows: 2, hiddenColumns: 1 });
		const from = { book: 0, sheet: 0, header: 2, visible: true };
		const request = { from, base: 'prices', format: 'csv' as const, header: true, safe: true };
		const text = async (part: Parameters<typeof sheets.savePart>[0]) =>
			(await sheets.savePart(part)).blob.text();
		for (const by of [
			{ by: 'column' as const, column: 0, ignoreCase: true },
			{ by: 'rows' as const, size: 9 },
			{ by: 'sheet' as const, sheets: [0] }
		]) {
			expect(sheets.split({ ...request, by })).toHaveLength(1);
			expect(await text({ ...request, by, index: 0 })).toBe('City,Item\r\nPune,Lid\r\n');
		}
		const whole = { ...request, by: { by: 'sheet' as const, sheets: [0] }, index: 0 };
		expect(await text({ ...whole, from: { ...from, visible: false } })).toBe(
			'c1,c2,c3\r\nCity,Our cost,Item\r\nPune,7,Lid\r\nLeh,9,Box\r\n'
		);
		const sources = [true, false].map((visible) => ({ ...from, visible, label: 'prices' }));
		expect(sheets.preview({ sources: sources.slice(0, 1), choices: {}, each: 9 })).toMatchObject({
			headers: ['City', 'Item'],
			total: 1
		});
		expect(sheets.preview({ sources: sources.slice(1), choices: {}, each: 9 })).toMatchObject({
			headers: ['City', 'Our cost', 'Item'],
			total: 2
		});
	});
});

describe('a picture with something in it', () => {
	const look = async (text: string, change = 0) => {
		const samples = new Uint8Array(100 * 100 * 3).fill(120);
		const raster = { width: 100, height: 100, channels: 'rgb', depth: 8, samples };
		await hide(raster, { text });
		samples[200]! ^= change;
		const blob = new Blob([await writePng(raster)]);
		return stego.look({ file: { name: 'a.png', type: 'image/png', blob } });
	};

	it('says so when that was damaged later', async () => {
		const { ours, damaged } = await look('Meet me at nine, where the tiffins are washed.', 1);
		expect(ours).toBeNull();
		expect(renderMessage(damaged!)).toMatch(/^What’s hidden here is damaged\. The picture was/);
		expect(await look('Meet me at nine.')).toMatchObject({ ours: { text: 'Meet me at nine.' } });
	});

	it('gives a long text as a file, and its start to read', async () => {
		const { ours } = await look('long '.repeat(9000));
		const { text, blob } = ours as { text: string; blob: Blob };
		expect(text).toBe('long '.repeat(4000));
		expect(await blob.text()).toBe('long '.repeat(9000));
	});
});

describe('Parquet', () => {
	it('reads the example a page at a time and saves chosen columns', async () => {
		const blob = sampleParquet();
		const info = await parquet.open({ file: { name: 'trips.parquet', type: blob.type, blob } });
		expect(info).toMatchObject({
			rows: 300,
			groups: [{ rows: 100 }, { rows: 100 }, { rows: 100 }]
		});
		const page = await parquet.rows({ columns: ['trip_id', 'fare'], start: 99, count: 2 });
		expect(page.rows).toEqual([
			['00100', '92.47'],
			['00101', '93.00']
		]);
		const saved = await parquet.save(
			{ columns: ['trip_id', 'city'], format: 'csv', safe: true },
			ctx
		);
		const lines = (await saved.blob.text()).split('\r\n');
		expect(lines.slice(0, 3)).toEqual(['trip_id,city', '00001,Pune', '00002,नागपुर']);
		expect(saved.rows).toBe(300);
	});
});

describe('contacts', () => {
	it('goes from vCard to a table and back without losing a digit', async () => {
		const vcf = file('a.vcf', contacts.sample());
		const read = await contacts.read({ files: [vcf, vcf] });
		expect(read).toMatchObject({ versions: ['2.1', '3.0', '4.0'], unread: [], cut: false });
		expect(read.contacts).toHaveLength(6);
		expect(contacts.duplicates({ contacts: read.contacts }).map((g) => g.members)).toEqual([
			[0, 2, 3, 5],
			[1, 4]
		]);
		const blob = await contacts.saveTable({
			contacts: read.contacts.slice(0, 3),
			layout: 'plain',
			format: 'csv'
		});
		await contacts.open({ id: 0, file: { name: 'c.csv', type: 'text/csv', blob }, limits });
		const ref = { book: 0, sheet: 0, header: 1 };
		const uses = contacts.columns(ref).map(({ use }) => use);
		const back = contacts.fromTable({ ref, uses, order: 'dmy', hiddenYears: false });
		const digits = (people: typeof back.contacts) =>
			people.map(({ phones }) => phones.map(({ value }) => value.replace(/\D/g, '')));
		expect(digits(back.contacts)).toEqual(digits(read.contacts.slice(0, 3)));
		expect(back.contacts[1]!.name).toBe(read.contacts[1]!.name);
		const cards = contacts.saveVcards({ contacts: back.contacts, version: '3.0' });
		expect((await contacts.read({ files: [{ ...vcf, blob: cards }] })).contacts).toHaveLength(3);
	});

	it('marks a CSV file as UTF-8 only when it has letters Excel would misread', async () => {
		const { contacts: people } = await contacts.read({ files: [file('a.vcf', contacts.sample())] });
		for (const layout of ['plain', 'google', 'outlook'] as const) {
			const starts = async (list: typeof people) => {
				const blob = await contacts.saveTable({ contacts: list, layout, format: 'csv' });
				return [...new Uint8Array(await blob.slice(0, 3).arrayBuffer())];
			};
			expect(await starts(people)).toEqual([0xef, 0xbb, 0xbf]);
			// Outlook for Windows takes the mark for a part of the first heading.
			expect(await starts(people.slice(0, 1))).not.toContain(0xef);
		}
	});

	it('gives everyone beside a merged cell the number in it', async () => {
		const page = `<table><tr><td>Name</td><td>Phone</td></tr>
			<tr><td>Asha</td><td rowspan="2">2025678901</td></tr><tr><td>Imran</td></tr></table>`;
		await contacts.open({ id: 0, file: file('office.xls', page), limits });
		const { contacts: people } = contacts.fromTable({
			ref: { book: 0, sheet: 0, header: 1 },
			uses: [{ field: 'name' }, { field: 'phone' }],
			order: 'dmy',
			hiddenYears: false
		});
		expect(people.map(({ phones }) => phones[0]?.value)).toEqual(['2025678901', '2025678901']);
	});

	/** Reads birthdays that are stored and shown like this. */
	const born = async (...cells: [text: string, format: string][]) => {
		const rows = cells.map(([t, z]) => ['Asha', { v: Date.parse(t) / 864e5 + 25_569, t, z }]);
		const blob = await writeWorkbook([{ name: 'People', rows: [['Name', 'Birthday'], ...rows] }]);
		await contacts.open({ id: 0, file: { name: 'b.xlsx', type: '', blob }, limits });
		return (hiddenYears: boolean) => {
			const made = contacts.fromTable({
				ref: { book: 0, sheet: 0, header: 1 },
				uses: [{ field: 'name' }, { field: 'birthday' }],
				order: 'dmy',
				hiddenYears
			});
			return { ...made, birthdays: made.contacts.map(({ birthday }) => birthday) };
		};
	};

	it('leaves out the year or day that Excel adds to a birthday', async () => {
		const read = await born(
			['2026-03-15', 'd-mmm'],
			['2024-12-01', '[$-409]d\\-mmm;@'],
			['1984-03-01', 'mmm-yy'],
			['1984-03-15', 'dd/mm/yyyy']
		);
		const { birthdays, unread } = read(false);
		expect(birthdays).toEqual(['--03-15', '--12-01', '', '1984-03-15']);
		expect(unread).toEqual([{ row: 4, text: '1984-03' }]);
	});

	it('says how many years a table hides, and uses them only when told', async () => {
		// Only the first is sure to be a year of birth. The others may be when someone typed them.
		const read = await born(
			['1984-03-15', 'd-mmm'],
			['2015-06-02', 'd-mmm'],
			['2016-07-20', 'dd/mm']
		);
		expect(read(false)).toMatchObject({
			birthdays: ['1984-03-15', '--06-02', '--07-20'],
			hidden: 2
		});
		expect(read(true)).toMatchObject({
			birthdays: ['1984-03-15', '2015-06-02', '2016-07-20'],
			hidden: 2
		});
	});
});

describe('calendar', () => {
	it('asks about dates that could be either way round, then reads them the way it’s told', async () => {
		const table = file('e.csv', 'Event,Date,Time\nCall,03/04/2026,9:00\nParty,,\n');
		await calendar.open({ id: 0, file: table, limits });
		const ref = { book: 0, sheet: 0, header: 1 };
		const fields = calendar.columns(ref).map(({ field }) => field);
		expect(fields).toEqual(['title', 'startDate', 'startTime']);
		expect(calendar.order({ ref, fields })).toBe('unclear');
		for (const [order, date] of [
			['dmy', '2026-04-03'],
			['mdy', '2026-03-04']
		] as const) {
			const made = calendar.fromTable({ ref, fields, order, zone: 'Asia/Kolkata' });
			expect(made.events[0]).toMatchObject({ startDate: date, startTime: '09:00' });
			expect(made.problems.map(({ row, message }) => [row, renderMessage(message)])).toEqual([
				[3, 'There is no start date.']
			]);
		}
	});
});
