/**
 * Files and pasted text made to be slow: a long run of the same few characters, which a careless pattern goes through
 * again from every place in it. Without care, each of these takes from several seconds to hours.
 */
import { PDFDocument, PDFHexString, PDFName } from '@cantoo/pdf-lib';
import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { subtitlesToText } from '../src/lib/builtin-ai';
import { fillField, guessColumns } from '../src/lib/certificates';
import { parseTiff, readMetadata } from '../src/lib/exif';
import { readEmail } from '../src/lib/email';
import { readCards } from '../src/lib/flashcards';
import { minifyJs } from '../src/lib/format';
import { checkCalendar } from '../src/lib/ics-check';
import { eventsFromTable, readTime } from '../src/lib/ics-table';
import { inferModel, words } from '../src/lib/json-types';
import { convertWord, fontLayout } from '../src/lib/krutidev-word';
import { readHeading } from '../src/lib/list-headings';
import { markdownToBlocks } from '../src/lib/markdown';
import { portableName } from '../src/lib/names';
import { chartBlocks } from '../src/lib/office-blocks';
import { xlsxHasPaperSize } from '../src/lib/office-layout';
import { officeToMarkdown } from '../src/lib/office-markdown';
import { findPictures, openOffice, setPicture } from '../src/lib/office-package';
import { block, run as text, wordFile } from '../src/lib/office-samples';
import { child, OfficePackage, parseXml } from '../src/lib/ooxml';
import { labelFor } from '../src/lib/pdf-form';
import { spansToMarkdown } from '../src/lib/pdf-layout';
import { dropArchiveClaim } from '../src/lib/pdf-metadata';
import { parseBookmarks } from '../src/lib/pdf-outline';
import { pdfRemains } from '../src/lib/pdf-remains';
import { officeFont } from '../src/lib/pdf-slides';
import { webTables } from '../src/lib/sheet-files';
import { readBook, sheetNames, tableOf } from '../src/lib/sheets';
import { convertCase } from '../src/lib/text';
import { normalizeHindi, normalizeText } from '../src/lib/tts';
import { parseVcards } from '../src/lib/vcard';
import { readWord } from '../src/lib/word-read';
import { reviewSpreadsheet } from '../src/security/spreadsheet';
import { editZip, file } from './helpers';
import { msg } from './make-files';

const run = (part: string, length = 100_000) => part.repeat(length / part.length);
/** For patterns that only go wrong with many tags in a file. */
const tags = (tag: string) => run(tag, 500_000);
const gap = (part: string) => `a${run(part)}b`;
const n = PDFName.of;

/** A photo's details with only the name of a program in them. */
function software(name: string) {
	const tiff = new Uint8Array(26 + name.length);
	tiff.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x31, 1, 2, 0]);
	new DataView(tiff.buffer).setUint32(14, name.length, true);
	tiff[18] = 26;
	tiff.set(strToU8(name), 26);
	const info = readMetadata(new Uint8Array());
	parseTiff(tiff, info);
	return info.software;
}
const markdown = async (bytes: Uint8Array, name = 'a.docx') => (await officeToMarkdown(bytes, name, { pictures: false, notes: false, hidden: false })).markdown;
const mono = (code: string) => block(text(code, '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>'));
function workbook(format: string, change: (sheet: string) => string = (sheet) => sheet) {
	const sheet = { '!ref': 'A1:B2', A1: { t: 's', v: 'Item' }, B1: { t: 's', v: 'Price' }, A2: { t: 's', v: 'Tea' }, B2: { t: 'n', v: 0, f: '1-1', z: format } };
	const bytes = new Uint8Array(XLSX.write({ SheetNames: ['S'], Sheets: { S: sheet } } as XLSX.WorkBook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
	return editZip(bytes, { 'xl/worksheets/sheet1.xml': change });
}
/** The name of a presentation's only picture once it's a JPEG. Every part that's read for that ends with the same junk. */
function renamed(junk: string) {
	const office = openOffice(zipSync({
		'[Content_Types].xml': strToU8(`<Types><Default Extension="png" ContentType="image/png"/>${junk}`),
		'ppt/slides/slide1.xml': strToU8(`<p:sld><p:blipFill><a:blip r:embed="r1"/></p:blipFill>${junk}`),
		'ppt/slides/_rels/slide1.xml.rels': strToU8(`<Relationships><Relationship Id="r1" Target="../media/one.png"/>${junk}`),
		'ppt/media/one.png': new Uint8Array(9)
	}), 'a.pptx');
	return [...findPictures(office).keys()].map((part) => setPicture(office, part, new Uint8Array(5), 'jpeg'));
}
/** A workbook whose only sheet is in this folder. */
function sheetIn(folder: string) {
	const part = `xl/worksheets/${folder}/sheet1.xml`;
	const [types, office] = ['http://schemas.openxmlformats.org/package/2006', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'];
	const kind = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
	return zipSync({
		'[Content_Types].xml': strToU8(`<Types xmlns="${types}/content-types"><Override PartName="/xl/workbook.xml" ContentType="${kind}.sheet.main+xml"/><Override PartName="/${part}" ContentType="${kind}.worksheet+xml"/></Types>`),
		'xl/workbook.xml': strToU8(`<workbook xmlns:r="${office}"><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`),
		'xl/_rels/workbook.xml.rels': strToU8(`<Relationships xmlns="${types}/relationships"><Relationship Id="r1" Type="${office}/worksheet" Target="/${part}"/></Relationships>`),
		[part]: strToU8('<worksheet><sheetData/></worksheet>')
	});
}
async function pdf(fill: (doc: PDFDocument) => void) {
	const doc = await PDFDocument.create();
	doc.addPage();
	fill(doc);
	return doc;
}
const calendar = (zone: string) => strToU8(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:x', 'BEGIN:VEVENT', 'UID:1', 'DTSTAMP:20260101T000000Z', `DTSTART;TZID=${zone}:20260101T100000`, 'SUMMARY:Tea', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
const chart = (format: string) => child(parseXml(`<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:ser><c:cat><c:numRef><c:numCache><c:formatCode>${format}</c:formatCode><c:pt idx="0"><c:v>45000</c:v></c:pt></c:numCache></c:numRef></c:cat></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`), 'c:chartSpace');
const page = (html: string) => webTables(html, { name: 'a.xls', cells: 1e6, used: 0, bytes: 1e9 }).map((table) => table.rows);
const mail = (props: Parameters<typeof msg>[0]) => readEmail(file('a.msg', '', msg({ '0037001F': 'Tea', '1000001F': 'x', ...props }).slice()));

const cases: [what: string, read: () => unknown, result: unknown][] = [
	// PDFs and photos.
	['a font whose name has two meanings', () => officeFont({ name: `Foo${'psmt'.repeat(25)}!` }), 'Arial'],
	['a font with a long name', () => officeFont({ name: `Foo${run('bold')}!` }), 'Arial'],
	['the program that made a photo', () => software(gap('\0')), gap('\0')],
	['a gap in a PDF’s text', () => spansToMarkdown([{ text: gap(' ') }]), gap(' ')],
	['dots in bold', () => spansToMarkdown([{ text: gap('.'), bold: true }, { text: 'c' }]), `**${gap('.')}**c`],
	['the text beside a form’s field', () => labelFor([{ x: 10, y: 10, w: 80, h: 10, text: gap(':') }], { x: 95, y: 8, w: 100, h: 14 }, 'text'), gap(':')],
	['a path in a PDF', async () => pdfRemains(await pdf(({ catalog, context }) => catalog.set(n('Odd'), context.obj({ Path: PDFHexString.fromText(`C:\\${gap('\0')}`) })))), []],
	['a PDF’s claim to be for archives', async () => dropArchiveClaim(await pdf(({ catalog, context }) => catalog.set(n('Metadata'), context.register(context.stream(`<x pdfaid:part="1">${tags('<pdfaid:part ')}</x>`))))), true],
	// Office files, and web pages called .xls.
	['a line of dashes', () => markdown(wordFile(block(text(`${run('-')}x`)))), `${run('-')}x\n`],
	['code with a gap', () => markdown(wordFile(mono(gap(' ')) + block(text(run('More words than code. ', 132_000))))), expect.stringContaining(`\`\`\`\n${gap(' ')}\n\`\`\``)],
	['tabs in a list of contents', () => {
		const bytes = editZip(wordFile(block(text(`${run('\t')}x y`), '<w:pStyle w:val="TOC1"/>')), { 'word/styles.xml': (xml) => xml.replace('</w:styles>', '<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/></w:style></w:styles>') });
		return readWord(OfficePackage.open(bytes, 'a.docx'), { changes: 'accept', hidden: false }).blocks.length;
	}, 1],
	['the format of a chart’s numbers', () => chartBlocks(chart(run('['))).length, 1],
	['the format of a cell in Markdown', () => markdown(workbook(run('0\\')), 'a.xlsx'), '## S\n\n| Item | Price |\n| --- | --- |\n| Tea | 0 |\n'],
	['the format of a cell', async () => (await readBook(file('a.xlsx', '', workbook(run('[')).slice()))).sheets[0]!.rows.length, 2],
	['formulas without a result', () => markdown(workbook('0', (xml) => xml.replace('</sheetData>', `</sheetData><!--${tags('<c r="A1">')}-->`)), 'a.xlsx'), '## S\n\n| Item | Price |\n| --- | --- |\n| Tea | 0 |\n'],
	['a merged cell', () => tableOf({ name: 'S', rows: [['Sum'], [`(${run(' ')}x`], ['']], merged: [{ column: 0, from: 1, to: 2 }] }, 1).rows, [[`(${run(' ')}x`]]],
	['a sheet’s name', () => sheetNames([gap("'")])[0], 'a'],
	['the paper of a workbook', () => xlsxHasPaperSize(workbook('0', (xml) => xml.replace('</worksheet>', `<!--${tags('<pageSetup ')}--></worksheet>`))), false],
	['links in a presentation', () => renamed(tags('<Relationship ')), ['ppt/media/one.jpeg']],
	['pictures in a presentation', () => renamed(tags('<p:blipFill>')), ['ppt/media/one.jpeg']],
	['a presentation’s list of parts', () => renamed(tags('<Default ')), ['ppt/media/one.jpeg']],
	['a folder in a workbook', () => reviewSpreadsheet(new Blob([sheetIn('a'.repeat(60_000))])), expect.objectContaining({ sheets: 1 })],
	['an open tag in a web page', () => page(`<table><tr><td>Tea</td></tr></table><${run('a')}`), [[['Tea']]]],
	['how far a cell of a web page reaches', () => page(`<table><tr><td colspan=${run(' ')}x>Tea</td></tr></table>`), [[['Tea']]]],
	['a font in a Kruti Dev file', () => fontLayout(`Kruti Dev 010${run('bold', 200_000)}x`), 'unchecked'],
	['the language in a Kruti Dev file', () => convertWord(wordFile(block(`<w:r><w:rPr><w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010"/><w:lang w:val="en-IN"${run(' ')}w:eastAsia="en-US"/></w:rPr><w:t>dk</w:t></w:r>`)), 'a.docx', { font: 'Mangal', resize: false }).report.words, 1],
	// Messages, contacts and calendars.
	['an Outlook message’s subject', async () => (await mail({ '0037001F': gap('\0') })).subject.length, 100_002],
	['an Outlook message’s page', async () => (await mail({ '10130102': strToU8(gap('\0')) })).unsafeHtml?.length, 100_002],
	['a phone number', () => parseVcards(strToU8(`BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Asha\r\nTEL:tel:100${run(';')}\\nx\r\nEND:VCARD\r\n`)).contacts[0]!.phones[0]!.value, '100'],
	['a time zone', () => checkCalendar(calendar(`/a/${run('1')}`)).events.length, 1],
	['a time in a table', () => readTime(`1${run(' ')}x`), null],
	['a reminder in a table', () => eventsFromTable([['Tea', '2026-01-02', `1${run(' ')}x`]], ['title', 'startDate', 'reminder'], { order: 'dmy', zone: '', numbers: [2] }).problems.length, 1],
	// Lists, notes and code.
	['title case', () => convertCase(`to ${gap('&')}`, 'title'), `To A${run('&')}b`],
	['subtitles', () => subtitlesToText(run('<')), run('<')],
	['tags in Markdown', () => markdownToBlocks(`<div>\n${run('<')}`), [{ kind: 'paragraph', spans: [{ text: run('<') }] }]],
	['a gap in text to read aloud', () => normalizeText(`क${run(' ')}ख`), 'क ख'],
	['digits in text to read aloud', () => normalizeText(`${run('1')}x`), `${run('1')}x`],
	['digits in Hindi to read aloud', () => normalizeHindi(`${run('1')}x`), `${run('1')}x`],
	['initials in text to read aloud', () => normalizeText(run('x.')).length, 100_000],
	['a pasted list of bookmarks', () => parseBookmarks(gap(' '), 9).length, 1],
	['cards', () => readCards(gap(' '), '=').incomplete.length, 1],
	['a heading of a list', () => readHeading(gap(':')).known, false],
	['letters in a list of names', () => guessColumns(['Name', 'x'], [['Asha', `${run('a')}1`]]).name, 'Name'],
	['digits in a list of names', () => guessColumns(['Name', 'x'], [['Asha', `${run('1')}\nx`]]).name, 'Name'],
	['a name on a certificate', () => fillField({ text: '{Name}' }, ['Name'], [gap(' ')]), gap(' ')],
	['the name of a file', () => portableName(gap('.')), gap('.')],
	['an email address in JSON', () => inferModel(JSON.stringify({ to: `a@${run('.')} ` })).model.defs.length, 1],
	['capitals in JSON', () => words(run('A')), [run('A')]],
	['blank lines in a script', () => minifyJs(`${run('\n')}x()`), 'x();']
];

it.each(cases)('isn’t held up by %s', async (_, read, result) => {
	const started = process.cpuUsage();
	expect(await read()).toEqual(result);
	// Processor time, so that a busy computer makes no difference.
	expect(process.cpuUsage(started).user / 1000).toBeLessThan(3000);
}, 60_000);
