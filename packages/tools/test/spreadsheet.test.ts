import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { reviewSpreadsheet } from '../src/security/spreadsheet';

const reviewParts = {
	'[Content_Types].xml': '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
	'xl/workbook.xml': `<workbook xmlns:r="relationships"><sheets>
		<sheet r:id="s1"/><sheet name="HiddenSample" state="hidden" r:id="s2"/><sheet r:id="s3" state="veryHidden"/>
	</sheets></workbook>`,
	'xl/_rels/workbook.xml.rels': '<Relationships>' + [1, 2, 3].map((i) =>
		`<Relationship Type="rel/worksheet" Id="s${i}" Target="/xl/worksheets/sheet${i}.xml"/>`).join('') + '</Relationships>',
	'xl/worksheets/sheet1.xml': `<x:worksheet xmlns:x="sheet" xmlns:r="relationships">
		<x:cols><x:col min="2" max="4" hidden='true'/><x:col min="4" max="4" hidden="1"/></x:cols>
		<x:sheetData><x:row r="2" hidden="&#49;"><x:c><x:f>HiddenSample()</x:f><x:v>HiddenSample</x:v></x:c></x:row></x:sheetData>
		<x:autoFilter ref="A1:C2"><x:filterColumn colId="2"><x:filters/></x:filterColumn></x:autoFilter>
		<x:tableParts><x:tablePart r:id="t"/></x:tableParts>
	</x:worksheet>`,
	'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships>
		<Relationship Type="rel/comments" Id="note" Target="../comments/comment1.xml"/>
		<Relationship Type="rel/threadedComment" Id="c" Target="../threadedComments/threadedComment1.xml"/>
		<Relationship Type="rel/table" Id="t" Target="../tables/table1.xml"/>
		<Relationship Type="rel/hyperlink" Id="other" TargetMode="External" Target="https://example.invalid/HiddenSample"/>
	</Relationships>`,
	'xl/worksheets/sheet2.xml': '<worksheet><sheetData/></worksheet>',
	'xl/worksheets/sheet3.xml': '<worksheet><sheetData><row hidden="0"/></sheetData></worksheet>',
	'xl/comments/comment1.xml': '<comments><commentList><comment><text>HiddenSample</text></comment></commentList></comments>',
	'xl/threadedComments/threadedComment1.xml': '<ThreadedComments><ThreadedComment/><ThreadedComment/></ThreadedComments>',
	'xl/tables/table1.xml': '<table><autoFilter ref="A1:C2"/></table>'
};

function workbook(changes: Record<string, string> = {}) {
	const parts = Object.entries({ ...reviewParts, ...changes }).map(([k, v]) => [k, strToU8(v)]);
	return new Blob([zipSync(Object.fromEntries(parts)).slice()]);
}

describe('count-only workbook review', () => {
	it('counts hidden spans, both sheet states, notes, threads and table filters, never cell values', async () => {
		const result = await reviewSpreadsheet(workbook());
		expect(result).toEqual({ sheets: 3, hiddenSheets: 2, veryHidden: 1, hiddenRows: 1, hiddenColumns: 3, filters: 2, filtered: 1, comments: 1, threaded: 2 });
	});

	it('reads an independently written XLSX including note relationships', async () => {
		const wb = utils.book_new();
		const sheet = utils.aoa_to_sheet([['label'], ['HiddenSample']]);
		sheet['!rows'] = [{}, { hidden: true }];
		utils.cell_add_comment(sheet.A1!, 'HiddenSample');
		utils.book_append_sheet(wb, sheet, 'Tab');
		const data: ArrayBuffer = write(wb, { type: 'array', bookType: 'xlsx' });
		expect(await reviewSpreadsheet(new Blob([data]))).toMatchObject({ sheets: 1, hiddenRows: 1, comments: 1 });
	});

	it('never reports zero on missing, corrupt, unsupported or inaccessible sections', async () => {
		for (const blob of [
			new Blob([new Uint8Array([208, 207, 17, 224, 161, 177, 26, 225])]),
			new Blob([new Uint8Array(12 * 1024 * 1024 + 1)]),
			workbook({ 'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row hidden="maybe"/></sheetData></worksheet>' }),
			workbook({ 'xl/worksheets/sheet2.xml': '<worksheet><sheetFormatPr zeroHeight="1"/><sheetData/></worksheet>' }),
			workbook({ 'xl/worksheets/sheet2.xml': '<worksheet><sheetData></HiddenSample>' }),
			workbook({ 'xl/_rels/workbook.xml.rels': '<Relationships/>' }),
			workbook({ 'xl/comments2.xml': '<comments/>' }),
			workbook({ 'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="ext" Type="rel/comments" Target="https://example.invalid/" TargetMode="External"/></Relationships>' })
		]) await expect(reviewSpreadsheet(blob)).rejects.toThrow(/^Incomplete review\.(?!.*HiddenSample)/);
	});
});
