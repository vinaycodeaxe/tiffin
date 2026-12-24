import { strToU8, unzipSync, zipSync } from 'fflate';
import PptxGenJS from 'pptxgenjs';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { renderMessage } from '@tiffin/core';
import { htmlDecode } from '../src/lib/codec';
import { renderMarkdown } from '../src/lib/markdown';
import { paragraph, plain, type Marks } from '../src/lib/office-blocks';
import { MarkdownWriter, officeToMarkdown } from '../src/lib/office-markdown';
import { block, heading, item, run as text, sampleGuide, table, wordFile } from '../src/lib/office-samples';
import { child, OfficePackage, parseXml, textOf } from '../src/lib/ooxml';
import { run } from '../src/office/to-markdown.run';
import { bytes, ctx, file } from './helpers';

const all = { pictures: true, notes: true, hidden: false };
const convert = async (data: Uint8Array, options: Partial<typeof all> = {}) => {
	const made = await officeToMarkdown(data, 'file.docx', { ...all, ...options });
	return { ...made, log: made.notes.map((note) => renderMessage(note)).join('\n') };
};
const markdown = async (body: string, more: Parameters<typeof wordFile>[1] = {}) => (await convert(wordFile(body, more))).markdown.trim();
/** What a reader sees after the Markdown is shown as a page. */
const seen = async (md: string) => htmlDecode((await renderMarkdown(md)).replace(/<[^>]+>/g, '')).trim();
const field = (code: string, result: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${result}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const by = 'w:author="A" w:date="2026-01-01T00:00:00Z"';

describe('reading the parts of Office files', () => {
	it('knows elements by namespace, keeps spaces and expands only the standard entities', () => {
		const xml = parseXml(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY big "boom">]><q:document xmlns:q="http://purl.oclc.org/ooxml/wordprocessingml/main"><!-- <no> --><q:t q:space='a>b'>  &amp;&#x1F371;&big; </q:t><plain><![CDATA[<raw>]]></plain></q:document>`);
		const root = child(xml, 'w:document');
		expect(textOf(child(root, 'w:t'))).toBe('  &🍱&big; ');
		expect(child(root, 'w:t')!.attrs).toEqual({ 'w:space': 'a>b' });
		expect(textOf(child(root, 'plain'))).toBe('<raw>');
		for (const broken of ['<a><b></a>', '<a', '<a>', '<a b="1', '<!-- x', '</a>', '<a>'.repeat(1000)]) expect(() => parseXml(broken), broken.slice(0, 12)).toThrow(/damaged/);
	});

	it('explains locked, older, damaged and unrelated files', async () => {
		const old = new Uint8Array(4096);
		old.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
		await expect(convert(old)).rejects.toThrow(/older Office format/);
		const locked = old.slice();
		locked.set([...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0]), 2000);
		await expect(convert(locked)).rejects.toThrow(/password-protected/);
		await expect(convert(sampleGuide().slice(0, 900))).rejects.toThrow(/Couldn't open/);
		await expect(convert(strToU8('just text'))).rejects.toThrow(/Couldn't open/);
		await expect(convert(zipSync({ 'notes.txt': strToU8('hi') }))).rejects.toThrow(/isn’t a Word, PowerPoint or Excel file/);
		await expect(convert(wordFile(''))).rejects.toThrow(/nothing to convert/);
	});

	it('refuses files that unpack to an unreasonable size', () => {
		const bomb = zipSync({ 'word/document.xml': [strToU8('<a/>'), { level: 0 }] });
		// The size a ZIP claims is checked before anything is unpacked.
		const at = bomb.findIndex((byte, i) => byte === 0x50 && bomb[i + 1] === 0x4b && bomb[i + 2] === 1 && bomb[i + 3] === 2);
		new DataView(bomb.buffer, bomb.byteOffset).setUint32(at + 24, 0x7fffffff, true);
		expect(() => OfficePackage.open(bomb, 'x.docx')).toThrow(/too large/);
	});
});

describe('Word to Markdown', () => {
	it('keeps headings, lists, tables, links, notes and pictures', async () => {
		const { markdown: md, pictures } = await convert(sampleGuide());
		expect(md).toBe(`# Stallholder guide

Welcome to the **Canal Street night market**. Please read this before your first Friday.

![A row of striped market stalls at night](images/image1.png)

# Setting up

1. Arrive between 3 and 4 in the afternoon.
2. Find your pitch number on the kerb.
3. Check that you have:
   - a) a cover for rain
   - b) a light that runs on batteries
4. Tell a steward when you are ready.

# Fees

| Pitch | Size | Fee |
| --- | --- | --- |
| Small | 2 × 2 m | 35 |
| Large | 4 × 2 m | 60 |

Fees are due a week ahead.[^1]

# Questions

- Ask a steward in a *yellow* vest.
- Read more on [our website](https://nightmarket.example/stalls).

[^1]: First-time stallholders pay half.
`);
		expect(pictures.map(({ name, data }) => [name, data[1], data[2], data[3]])).toEqual([['image1.png', 0x50, 0x4e, 0x47]]);
		expect((await convert(sampleGuide(), { pictures: false })).markdown).not.toMatch(/!\[/);
	});

	it('takes tracked changes as accepted, also when they join paragraphs', async () => {
		const { markdown: md, log } = await convert(
			wordFile(
				block(`${text('One ')}<w:ins w:id="1" ${by}>${text('new ')}</w:ins><w:del w:id="2" ${by}><w:r><w:delText>old </w:delText></w:r></w:del>${text('word')}`) +
					block(text('First half,'), `<w:rPr><w:del w:id="3" ${by}/></w:rPr>`) + block(text(' second half')) +
					`<w:moveFrom w:id="4" ${by}>${text('gone')}</w:moveFrom>`
			)
		);
		expect(md).toBe('One new word\n\nFirst half, second half\n');
		expect(log).toMatch(/Tracked changes are included as if they were accepted/);
	});

	it('leaves out hidden text, comments and contents lists, and says so where it matters', async () => {
		const contents = `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>${block('Contents')}${block('Fees 2')}</w:sdtContent></w:sdt>`;
		const body = contents + block(text('Shown') + text(' secret', '<w:vanish/>')) + block(field(' TOC \\o "1-3" ', text('Fees 3')));
		const file = wordFile(body, { comments: '<w:comment w:id="0"><w:p/></w:comment>' });
		const { markdown: md, log } = await convert(file);
		expect(md).toBe('Shown\n');
		expect(log).toBe('1 comment(s) were left out.\n1 piece(s) of hidden text were left out.');
		expect((await convert(file, { hidden: true })).markdown).toBe('Shown secret\n');
	});

	it('follows links in fields and to headings, and drops the ones that lead nowhere or could run code', async () => {
		const place = '<w:bookmarkStart w:id="1" w:name="_Fees"/><w:bookmarkEnd w:id="1"/>';
		expect(
			await markdown(
				block(`<w:hyperlink w:anchor="_Fees">${text('See fees')}</w:hyperlink>${text(', ')}<w:hyperlink w:anchor="nowhere">${text('here')}</w:hyperlink>${text(', ')}${field(' HYPERLINK "https://a.example/x y(1)" ', text('field'))}${text(', ')}<w:hyperlink r:id="bad">${text('script')}</w:hyperlink>${text(', ')}<w:hyperlink r:id="same">${text('https://b.example/')}</w:hyperlink>`) +
					heading(place + text('Fees & times')),
				{ links: { bad: 'javascript:alert(1)', same: 'https://b.example/' } }
			)
		).toBe('[See fees](#fees--times), here, [field](https://a.example/x%20y%281%29), script, <https://b.example/>\n\n# Fees & times');
	});

	it('numbers lists as Word does and keeps labels Markdown has no way to write', async () => {
		expect(await markdown(item('one', 1) + block('Between') + item('two', 1) + item('sub', 1, 1) + item('three', 1) + item('dot', 2) + item('deep', 2, 1))).toBe('1. one\n\nBetween\n\n2. two\n   - a) sub\n3. three\n- dot\n  - deep');
	});

	it('reads text boxes, symbols, form ticks and equations, and shows code as code', async () => {
		const box = `<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps"><w:drawing><wps:txbx xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:txbxContent>${block('In a box')}</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback>${text('stand-in')}</mc:Fallback></mc:AlternateContent></w:r>`;
		const tick = '<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:checked/></w:checkBox></w:ffData></w:fldChar></w:r><w:r><w:instrText>FORMCHECKBOX</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
		const math = '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:rad><m:deg/><m:e><m:r><m:t>π</m:t></m:r></m:e></m:rad></m:den></m:f></m:oMath>';
		const mono = '<w:rFonts w:ascii="Consolas"/>';
		expect(await markdown(block(text('Before') + box) + block(`${tick}${text(' Paid ')}<w:r><w:sym w:font="Wingdings" w:char="F0FC"/></w:r>`) + block(text('Costs $5, ') + math) + block(text('Run ') + text('npm `x`', mono)) + block(text('let a = 1;', mono)) + block(text('  a++;', mono)) + block('A long ordinary paragraph after it.'))).toBe(
			'Before\n\nIn a box\n\n☒ Paid ✓\n\nCosts \\$5, $\\frac{1}{\\sqrt{\\pi}}$\n\nRun `` npm `x` ``\n\n```\nlet a = 1;\n  a++;\n```\n\nA long ordinary paragraph after it.'
		);
	});

	it('unfolds layout tables, joins paragraphs in cells and escapes their edges', async () => {
		const cells = (content: string) => `<w:tbl><w:tr><w:tc>${content}</w:tc></w:tr></w:tbl>`;
		expect(await markdown(cells(block('Just a box') + block('with two lines')) + table([['A|B', 'C'], [text('one') + '<w:r><w:br/></w:r>' + text('two'), '']]))).toBe('Just a box\n\nwith two lines\n\n| A\\|B | C |\n| --- | --- |\n| one<br>two |  |');
	});

	it('stays quick with a very long document', async () => {
		const started = performance.now();
		const { markdown: md } = await convert(wordFile(Array.from({ length: 20_000 }, (_, i) => (i % 50 ? block(`Paragraph ${i} of a very long report.`) : heading(`Part ${i / 50}`))).join('')));
		expect(md.split('\n\n')).toHaveLength(20_000);
		expect(performance.now() - started).toBeLessThan(20_000);
	}, 40_000);
});

describe('writing Markdown that reads back the same', () => {
	it.each([
		'# not a heading', '1. not a list', '- nor this', '+ or this', '> no quote', '===', '---', '* star', '2 * 3 * 4', '*emphasis*', 'snake_case and _this_', '__init__', '`code`', 'a\\*b \\ c', '[link](x)', '[^1]', '[a]: b', '<b>tag</b> & &copy;', '1) one', '~5 to ~~9~~',
		'5 < 6 > 4', 'C# and F#', '#tag', '100% [sic]', 'A | B', '2024. A year', '!', '\\', 'x_', '#', '-', '1.'
	])('%s', async (source) => {
		expect(await seen(new MarkdownWriter().document([paragraph([plain(source)])]))).toBe(source);
		expect(await seen(new MarkdownWriter().document([paragraph([plain(source)], { list: { depth: 0, label: '' } })]))).toBe(source);
	});

	it.each<[string, [string, Marks][], string]>([
		['spaces', [['a', {}], [' bold ', { bold: true }], ['b', {}]], 'a <strong>bold</strong> b'],
		['punctuation inside a word', [['Name:', { bold: true }], ['Ana', {}]], '<strong>Name:</strong>Ana'],
		['Chinese', [['请', {}], ['“注意”', { bold: true }], ['安全', {}]], '请<strong>“注意”</strong>安全'],
		['nested', [['a ', { bold: true }], ['b', { bold: true, italic: true }], [' c', { italic: true }]], '<strong>a <em>b</em></strong> <em>c</em>'],
		['part of a word', [['un', {}], ['believ', { italic: true }], ['able', {}]], 'un<em>believ</em>able'],
		['struck', [['old', { strike: true }], [' new', {}]], '<del>old</del> new'],
		['link', [['the ', { link: 'https://a.example' }], ['site', { link: 'https://a.example', bold: true }], ['!', {}]], '<a href="https://a.example">the <strong>site</strong></a>!'],
		['raised', [['m', {}], ['2', { raised: true }]], 'm<sup>2</sup>']
	])('formats %s', async (_, parts, html) => {
		const md = new MarkdownWriter().document([paragraph(parts.map(([words, marks]) => plain(words, marks)))]);
		expect(htmlDecode((await renderMarkdown(md)).trim())).toBe(`<p>${html}</p>`);
	});
});

describe('PowerPoint to Markdown', () => {
	it('takes slides in order with lists, tables, pictures and notes, and leaves hidden ones out', async () => {
		const deck = new PptxGenJS();
		const first = deck.addSlide();
		first.addText([{ text: 'Seeds', options: { bullet: true } }, { text: 'Beans', options: { bullet: true, indentLevel: 1, bold: true } }], { x: 1, y: 1, w: 5, h: 2 });
		first.addText([{ text: 'Read more', options: { hyperlink: { url: 'https://garden.example' } } }], { x: 1, y: 3, w: 5, h: 1 });
		first.addNotes('Say hello.\nThen begin.');
		const second = deck.addSlide();
		second.addTable([[{ text: 'Crop' }, { text: 'Kilos' }], [{ text: 'Peas' }, { text: '12' }]]);
		second.addImage({ data: 'image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf/lj5T4AAAAAElFTkSuQmCC', x: 0, y: 0, w: 1, h: 1, altText: 'Two pixels' });
		const third = deck.addSlide();
		third.addText('Not for today', { x: 1, y: 1 });
		third.hidden = true;
		const data = new Uint8Array((await deck.write({ outputType: 'arraybuffer' })) as ArrayBuffer);
		const { markdown: md, pictures, log } = await convert(data);
		expect(md).toBe(`## Slide 1

- Seeds
  - **Beans**

[Read more](https://garden.example)

> **Notes:**
>
> Say hello.\\
> Then begin.

## Slide 2

| Crop | Kilos |
| --- | --- |
| Peas | 12 |

![Two pixels](images/${pictures[0]!.name})
`);
		expect(log).toBe('1 hidden slide(s) were left out.');
		expect((await convert(data, { hidden: true, notes: false })).markdown).toMatch(/## Slide 3\n\nNot for today\n$/);
	});
});

describe('Excel to Markdown', () => {
	const workbook = (sheets: Record<string, XLSX.WorkSheet>, hidden: string[] = []) => {
		const book = XLSX.utils.book_new();
		for (const [name, sheet] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, sheet, name);
		book.Workbook = { Sheets: book.SheetNames.map((name) => ({ name, Hidden: hidden.includes(name) ? 1 : 0 })) };
		return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx', cellDates: false }) as ArrayBuffer);
	};

	it('keeps long numbers whole, dates readable, links and separate tables', async () => {
		const sheet = XLSX.utils.aoa_to_sheet([['Orders for May'], [], ['Id', 'Date', 'Total', 'Site'], [123456789012345, 45413, 0.1 + 0.2, 'shop'], [7, 45414, 1234.5, 'two\nlines'], [], ['Notes', 'x']]);
		sheet.B4!.z = 'm/d/yy';
		sheet.B5!.z = 'd mmm yyyy';
		sheet.C5!.z = '#,##0.00';
		sheet.D4!.l = { Target: 'https://shop.example/' };
		expect((await convert(workbook({ May: sheet }))).markdown).toBe(`## May

Orders for May

| Id | Date | Total | Site |
| --- | --- | --- | --- |
| 123456789012345 | 2024-05-01 | 0.3 | [shop](https://shop.example/) |
| 7 | 2 May 2024 | 1,234.50 | two<br>lines |

| Notes | x |
| --- | --- |
`);
	});

	it('leaves hidden sheets, rows and columns out unless they are asked for', async () => {
		const sheet = XLSX.utils.aoa_to_sheet([['Name', 'Salary', 'Desk'], ['Ana', '4000', '1'], ['Ben', '3900', '2']]);
		sheet['!cols'] = [{}, { hidden: true }, {}];
		sheet['!rows'] = [{}, {}, { hidden: true }];
		const data = workbook({ Desks: sheet, Private: XLSX.utils.aoa_to_sheet([['secret', 'x']]) }, ['Private']);
		const { markdown: md, log } = await convert(data);
		expect(md).toBe('## Desks\n\n| Name | Desk |\n| --- | --- |\n| Ana | 1 |\n');
		expect(log).toBe('1 hidden sheet(s) were left out.');
		expect((await convert(data, { hidden: true })).markdown).toMatch(/Salary[\s\S]*Ben[\s\S]*## Private/);
	});
});

describe('the Office to Markdown tool', () => {
	it('saves one Markdown file, or a ZIP when there are pictures', async () => {
		const logs: string[] = [];
		const params = { pictures: true, notes: true, hidden: false };
		const [zip] = await run([file('Guide.docx', 'x', sampleGuide() as never)], params, ctx(logs));
		expect(zip).toMatchObject({ name: 'Guide.zip', type: 'application/zip' });
		const parts = unzipSync(await bytes(zip!));
		expect(Object.keys(parts)).toEqual(['Guide.md', 'images/image1.png']);
		expect(logs.join()).toMatch(/1 picture\(s\)/);
		const [md] = await run([file('Guide.docx', 'x', sampleGuide() as never)], { ...params, pictures: false }, ctx());
		expect(md).toMatchObject({ name: 'Guide.md', type: 'text/markdown' });
	});
});
