import { strToU8, unzipSync, zipSync } from 'fflate';
import PptxGenJS from 'pptxgenjs';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { renderMessage } from '@tiffin/core';
import { htmlDecode } from '../src/lib/codec';
import { readMetadata } from '../src/lib/exif';
import { renderMarkdown } from '../src/lib/markdown';
import { chartBlocks, paragraph, plain, plainText, type Marks } from '../src/lib/office-blocks';
import { MarkdownWriter, officeToMarkdown } from '../src/lib/office-markdown';
import { block, heading, item, run as text, sampleGuide, table, wordFile } from '../src/lib/office-samples';
import { child, childrenOf, OfficePackage, parseXml, textOf } from '../src/lib/ooxml';
import { run } from '../src/office/to-markdown.run';
import { bytes, ctx, editZip, file, jpegWithGps } from './helpers';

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

	it('isn’t held up by files made to be slow or to fill the memory', async () => {
		const started = performance.now();
		expect(child(parseXml(`<a ${'x'.repeat(200_000)} b="1"/>`), 'a')!.attrs).toEqual({ b: '1' });
		expect(() => parseXml('<a><b/><c/><d/></a>', { elements: 3 })).toThrow(/too large/);
		// Equal elements are only kept once, so that a long table isn't too large.
		expect(childrenOf(child(parseXml('<a><b x="1"/><b x="1"/><b x="2"/></a>', { elements: 3.5 }), 'a'), 'b').map(({ attrs }) => attrs.x)).toEqual(['1', '1', '2']);
		// A cell that claims to be four million columns wide.
		const { markdown: md } = await convert(wordFile(`<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="4000000"/></w:tcPr>${block('Wide')}</w:tc><w:tc>${block('x')}</w:tc></w:tr><w:tr><w:tc>${block('y')}</w:tc></w:tr></w:tbl>`));
		expect(md).toMatch(/^\| Wide \|/);
		expect(md.length).toBeLessThan(1500);
		// Long runs of what a careless search would go through again and again.
		for (const [part, times] of [['https://a.example/)', 1], [')', 40_000], ['\u00a0', 40_000]] as const) expect(await markdown(block(text(`https://a.example/${part.repeat(times)}y`)))).toBeTruthy();
		await markdown(block(`<w:r><w:drawing><wp:docPr descr="${'a' + ' '.repeat(40_000)}b"/><a:blip r:embed="picture"/></w:drawing></w:r>`), { picture: new Uint8Array([1]) });
		await markdown(block(Array.from({ length: 10_000 }, (_, i) => text('*', i % 2 ? '<w:b/>' : '')).join('')));
		expect(performance.now() - started).toBeLessThan(10_000);
	}, 60_000);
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

		// What isn't text can be hidden too: by the text it stands in, or in the list of a page's shapes.
		const box = (settings: string, look = '') => `<w:r>${look}<w:drawing><wp:anchor><wp:docPr id="1" name="B"${settings}/><a:graphic><w:txbxContent>${block('In a box')}</w:txbxContent></a:graphic></wp:anchor></w:drawing></w:r>`;
		const unseen = '<w:rPr><w:vanish/></w:rPr>';
		const parts = wordFile(block(text('Fee') + `<w:r>${unseen}<w:footnoteReference w:id="1"/></w:r>` + box(' hidden="1"') + box('', unseen)), { footnotes: `<w:footnote w:id="1">${block('Secret note')}</w:footnote>` });
		expect(await convert(parts)).toMatchObject({ markdown: 'Fee\n', log: '1 piece(s) of hidden text were left out.\n2 hidden object(s) were left out.' });
		expect((await convert(parts, { hidden: true })).markdown).toBe('Fee[^1]\n\nIn a box\n\nIn a box\n\n[^1]: Secret note\n');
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

	it('reads the boxes of every symbol font, and names the signs it has no counterpart for', async () => {
		const sign = (font: string, code: string) => `<w:r><w:sym w:font="${font}" w:char="${code}"/></w:r>`;
		const boxes = [['Wingdings', 'F06F'], ['Wingdings', 'F078'], ['Wingdings', 'F0FE'], ['Wingdings 2', 'F0A3'], ['Wingdings 2', 'F052'], ['Wingdings 2', 'F050'], ['Wingdings 2', 'F04F'], ['Webdings', 'F024']];
		expect(await markdown(block(boxes.map(([font, code]) => sign(font!, code!) + text(' ')).join('')))).toBe('□ ☒ ☑ □ ☑ ✓ ✗ [Webdings 24]');
	});

	it('reads chosen answers, boxed words and watermarks, and says when a file holds others', async () => {
		const chosen = '<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:ddList><w:result w:val="1"/><w:listEntry w:val="India"/><w:listEntry w:val="Singapore"/></w:ddList></w:ffData></w:fldChar></w:r><w:r><w:instrText>FORMDROPDOWN</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
		const circled = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> EQ \\o(○,3) </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
		const old = 'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';
		const mark = `<w:r><w:pict ${old}><v:shape><v:textpath string="DRAFT"/></v:shape></w:pict></w:r>`;
		const parts = `<w:altChunk r:id="part"/>${block(`<w:r><w:object ${old}><o:OLEObject r:id="sheet"/></w:object></w:r>`)}`;
		const { markdown: md, log } = await convert(wordFile(block(`${text('Law of ')}${chosen}${text(' ')}${circled}${mark}`) + parts, { links: { part: 'part.html', sheet: 'sheet.xlsx' } }));
		expect(md).toBe('Law of Singapore ③\n\nDRAFT\n');
		expect(log).toMatch(/2 embedded file\(s\) or imported part\(s\) were left out/);
		await expect(convert(wordFile('<w:altChunk r:id="part"/>', { links: { part: 'part.html' } }))).rejects.toThrow(/only holds other files/);
	});

	it('leaves out a contents list that became text, but not other text in the same styles', async () => {
		const styles = ['TOC Heading', 'toc 1'].map((name, i) => `<w:style w:type="paragraph" w:styleId="C${i}"><w:name w:val="${name}"/></w:style>`).join('');
		const file = wordFile(block('Limits of liability', '<w:pStyle w:val="C0"/>') + block('Up to 5 lakh.', '<w:pStyle w:val="C1"/>') + block(`${text('Fees')}<w:r><w:tab/><w:t>12</w:t></w:r>`, '<w:pStyle w:val="C1"/>'));
		expect((await convert(editZip(file, { 'word/styles.xml': (xml) => xml.replace('</w:styles>', `${styles}</w:styles>`) }))).markdown).toBe('Limits of liability\n\nUp to 5 lakh.\n');
	});

	it('goes on counting where the file says so', async () => {
		const file = wordFile(item('One', 1) + item('first', 1, 1) + item('Two', 1) + item('second', 1, 1));
		expect((await convert(file)).markdown).toMatch(/a\) first[^]*a\) second/);
		expect((await convert(editZip(file, { 'word/numbering.xml': (xml) => xml.replace('<w:numFmt w:val="lowerLetter"/>', '<w:numFmt w:val="lowerLetter"/><w:lvlRestart w:val="0"/>') }))).markdown).toMatch(/a\) first[^]*b\) second/);
	});

	it('unfolds layout tables, joins paragraphs in cells and escapes their edges', async () => {
		const cells = (content: string) => `<w:tbl><w:tr><w:tc>${content}</w:tc></w:tr></w:tbl>`;
		expect(await markdown(cells(block('Just a box') + block('with two lines')) + table([['A|B', 'C'], [text('one') + '<w:r><w:br/></w:r>' + text('two'), '']]))).toBe('Just a box\n\nwith two lines\n\n| A\\|B | C |\n| --- | --- |\n| one<br>two |  |');
	});

	it('keeps words apart at page breaks and before tables, and a heading’s address with the heading', async () => {
		const page = '<w:r><w:br w:type="page"/></w:r>';
		expect(await markdown(block(text('End of one.') + page + text('Next.')))).toBe('End of one.\\\nNext.');
		expect(await markdown(block(text('Prices'), `<w:rPr><w:del w:id="1" ${by}/></w:rPr>`) + table([['Hall', '40'], ['Garden', '20']]))).toBe('Prices\n\n| Hall | 40 |\n| --- | --- |\n| Garden | 20 |');
		const place = '<w:bookmarkStart w:id="1" w:name="_Fees"/><w:bookmarkEnd w:id="1"/>';
		const mark = '<w:r><w:footnoteReference w:id="1"/></w:r>';
		const file = wordFile(block(`<w:hyperlink w:anchor="_Fees">${text('See fees')}</w:hyperlink>`) + heading(place + text('Fees') + mark), { footnotes: `<w:footnote w:id="1">${block('Per hour')}</w:footnote>` });
		expect((await convert(file)).markdown).toMatch(/^\[See fees\]\(#fees\)\n\n# Fees\[\^1\]/);
	});

	it('doesn’t number on from a list that began on a deeper level', () => {
		const at = (depth: number, number: number) => paragraph([plain(`${depth}-${number}`)], { list: { depth, label: `${number}.`, number } });
		expect(new MarkdownWriter().document([at(1, 1), at(1, 2), at(0, 1), at(1, 1), at(0, 2)])).toBe('1. 1-1\n2. 1-2\n\n<!-- -->\n\n1. 0-1\n   1. 1-1\n2. 0-2\n');
	});

	it('writes a chart’s numbers as they are, and dates as dates', () => {
		const cache = (kind: string, format: string, values: number[]) => `<c:${kind}><c:numRef><c:numCache><c:formatCode>${format}</c:formatCode>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:${kind}>`;
		const chart = (...series: string[]) => chartBlocks(child(parseXml(`<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea>${series.map((one, i) => `<c:ser><c:tx><c:v>S${i + 1}</c:v></c:tx>${one}</c:ser>`).join('')}</c:plotArea></c:chart></c:chartSpace>`), 'c:chartSpace'))
			.flatMap((made) => (made.kind === 'table' ? made.rows.map((row) => row.map(({ blocks }) => blocks.map((b) => (b.kind === 'paragraph' ? plainText(b.inlines) : '')).join()).join(' | ')) : []));
		expect(chart(cache('cat', 'd/m/yyyy', [45413]) + cache('val', '&quot;USD&quot; #,##0', [45000]))).toEqual([' | S1', '2024-05-01 | 45000']);
		expect(chart(cache('cat', 'mmm', [45413]) + cache('val', '0', [7]))).toEqual([' | S1', '2024-05-01 | 7']);
		expect(chart(cache('val', '0 &quot;days&quot;', [45000]), cache('val', '[Red]0', [45001]))).toEqual([' | S1 | S2', '1 | 45000 | 45001']);
		// Each series of a scatter chart has places of its own.
		expect(chart(cache('xVal', '0', [1, 2]) + cache('yVal', '0', [5, 6]), cache('xVal', '0', [3, 4]) + cache('yVal', '0', [7, 8]))).toEqual(['S1 (x) | S1 | S2 (x) | S2', '1 | 5 | 3 | 7', '2 | 6 | 4 | 8']);
		const level = (...labels: [number, string][]) => `<c:lvl>${labels.map(([i, label]) => `<c:pt idx="${i}"><c:v>${label}</c:v></c:pt>`).join('')}</c:lvl>`;
		const quarters = `<c:cat><c:multiLvlStrRef><c:multiLvlStrCache>${level([0, 'Q1'], [1, 'Q2'], [2, 'Q1'])}${level([0, '2024'], [2, '2025'])}</c:multiLvlStrCache></c:multiLvlStrRef></c:cat>`;
		expect(chart(quarters + cache('val', 'General', [4.4000000000000004, 5, 6]))).toEqual([' | S1', '2024 Q1 | 4.4', '2024 Q2 | 5', '2025 Q1 | 6']);
		const cities = `<c:cat><c:multiLvlStrRef><c:multiLvlStrCache>${level([0, 'Delhi'], [2, 'Chennai'])}${level([0, 'North'], [1, 'South'])}</c:multiLvlStrCache></c:multiLvlStrRef></c:cat>`;
		expect(chart(cities + cache('val', '0', [1, 2, 3]))).toEqual([' | S1', 'North Delhi | 1', 'South | 2', 'South Chennai | 3']);
	});

	it('reads the titles of a chart and its axes, typed or taken from a cell', () => {
		const typed = (...lines: string[]) => `<c:title><c:tx><c:rich>${lines.map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join('')}</c:rich></c:tx></c:title>`;
		const linked = '<c:title><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>₹ lakh</c:v></c:pt></c:strCache></c:strRef></c:tx><c:txPr><a:p><a:endParaRPr/></a:p></c:txPr></c:title>';
		const space = child(parseXml(`<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>${typed('Revenue', 'by month')}<c:plotArea><c:catAx>${typed('Month')}</c:catAx><c:valAx>${linked}</c:valAx></c:plotArea></c:chart></c:chartSpace>`), 'c:chartSpace');
		expect(chartBlocks(space).map((made) => (made.kind === 'paragraph' ? plainText(made.inlines) : ''))).toEqual(['Revenue by month', 'Month · ₹ lakh']);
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
		['raised', [['m', {}], ['2', { raised: true }]], 'm<sup>2</sup>'],
		['a full stop after bold in italic', [['not refundable', { bold: true, italic: true }], ['.', { italic: true }]], '<em><strong>not refundable</strong>.</em>'],
		['marks that touch', [['a', { bold: true }], ['b', { italic: true }], ['c~', { strike: true }]], '<strong>a</strong><em>b</em><del>c~</del>'],
		['two in one', [['(x)', { bold: true, italic: true }], [' y ', { italic: true }], ['(z)', { bold: true, italic: true }]], '<em><strong>(x)</strong> y <strong>(z)</strong></em>'],
		['beside an emoji', [['😀', {}], ['(x)', { bold: true }]], '😀<strong>(x)</strong>']
	])('formats %s', async (_, parts, html) => {
		const md = new MarkdownWriter().document([paragraph(parts.map(([words, marks]) => plain(words, marks)))]);
		expect(htmlDecode((await renderMarkdown(md)).trim())).toBe(`<p>${html}</p>`);
	});

	it('lets no text turn into a link, a tag or a picture, however it is cut up', async () => {
		for (const parts of [['[pay', '](https://evil.example)'], ['[a]', '[b]'], ['[a]', ': https://evil.example'], ['!', '[a](x.png)'], ['<', 'img src=x>'], ['&', 'lt;b>'], ['`', 'code`'], ['~', 'struck~']]) {
			const md = new MarkdownWriter().document([paragraph(parts.map((part, i) => plain(part, i ? { italic: true } : {})))]);
			expect(await seen(md)).toBe(parts.join(''));
			expect((await renderMarkdown(md)).replace(/<a href="https:\/\/evil\.example">https:\/\/evil\.example<\/a>/, '')).not.toMatch(/<(?!\/?(?:p|em)>)/);
		}
		const [list] = [new MarkdownWriter().document([{ kind: 'table', rows: [[{ blocks: [paragraph([plain('x')], { list: { depth: 0, label: '<img src=x>' } })] }, { blocks: [] }]] }])];
		expect(list).toContain('\\<img src=x>');
	});

	it('keeps only links that open a page or a message, and writes typed addresses so that they work', async () => {
		const link = (address: string) => new MarkdownWriter().document([paragraph([plain('go', { link: address })])]).trim();
		for (const bad of ['javascript:alert(1)', 'java\nscript:alert(1)', 'javascript&colon;alert(1)', '&#106;avascript:alert(1)', 'data:text/html,x', 'file:///C:/secret.docx', 'C:\\secret.docx', '\\\\server\\share', '//evil.example']) expect(link(bad), bad).not.toMatch(/\((?!javascript&amp;colon;|&amp;#106;)/);
		expect(link('javascript&colon;alert(1)')).toBe('[go](javascript&amp;colon;alert%281%29)');
		expect([link('mailto:a@b.example'), link('..\\plans\\May.docx'), link('https://a.example/?a=1&copy;=2')]).toEqual(['[go](mailto:a@b.example)', '[go](../plans/May.docx)', '[go](https://a.example/?a=1&amp;copy;=2)']);
		const html = await renderMarkdown(new MarkdownWriter().document([paragraph([plain('See https://en.wikipedia.org/wiki/Lease_(law), or www.a.example/_layouts/b_c*d.')])]));
		expect(html).toMatch(/href="https:\/\/en\.wikipedia\.org\/wiki\/Lease_\(law\)".*href="https:\/\/www\.a\.example\/_layouts\/b_c\*d">www\.a\.example\/_layouts\/b_c\*d<\/a>\./);
	});

	it('keeps lines apart that would run into the one above, and copes with very long tables', () => {
		const item = (words: string, depth: number, number?: number) => paragraph([plain(words)], { list: { depth, label: number ? `${number}.` : '', ...(number ? { number } : {}) } });
		expect(new MarkdownWriter().document([{ kind: 'rule' }, item('Steps', 0), item('third', 1, 3), item('fourth', 1, 4), paragraph([plain('a | b'), { kind: 'break' }, plain('--- | ---')])])).toBe('***\n\n- Steps\n\n  3. third\n  4. fourth\n\na | b\\\n\\--- | ---\n');
		const rows = Array.from({ length: 130_000 }, () => [{ blocks: [paragraph([plain('1')])] }]);
		expect(new MarkdownWriter().document([{ kind: 'table', rows }]).split('\n')).toHaveLength(130_002);
	}, 30_000);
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

	it('leaves out what was hidden on a slide, and begins a list again where its numbers do', async () => {
		const deck = new PptxGenJS();
		const slide = deck.addSlide();
		slide.addText(['Peas', 'Beans', 'Boil', 'Serve'].map((words, i) => ({ text: words, options: { bullet: { type: 'number', numberStartAt: i > 1 ? 5 : 1 } } })), { x: 1, y: 1, w: 5, h: 2 });
		slide.addText('Internal price', { x: 1, y: 4, objectName: 'Price' });
		const data = editZip(new Uint8Array((await deck.write({ outputType: 'arraybuffer' })) as ArrayBuffer), { 'ppt/slides/slide1.xml': (xml) => xml.replace('name="Price"', 'name="Price" hidden="1"') });
		const { markdown: md, log } = await convert(data);
		expect(md).toBe('## Slide 1\n\n1. Peas\n2. Beans\n\n<!-- -->\n\n5. Boil\n6. Serve\n');
		expect(log).toBe('1 hidden object(s) were left out.');
		expect((await convert(data, { hidden: true })).markdown).toMatch(/Internal price/);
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

	it('writes numbers the way their formats say, and counts those whose format it can’t read', async () => {
		const cases: [format: string, value: number, shown: string][] = [
			['0.00\\ %', 0.125, '12.50 %'], ['0 %', 0.19, '19 %'], ['0.00_ %', 0.125, '12.50 %'], ['0.00%', 0.125, '12.50%'], ['#,##0.0\\ %;[Red]\\-#,##0.0\\ %', -0.125, '-12.5 %'],
			['dd.mm.yyyy', 45413, '01.05.2024'], ['[$-407]d. mmmm yyyy;@', 45413, '1. May 2024'], ['dd.mm.yyyy\\ hh:mm:ss.0', 45413.5, '01.05.2024 12:00:00.0'], ['yyyy年m月d日', 45413, '2024年5月1日'], ['hh.mm', 0.5, '12.00'],
			['0.0°C', 21.5, '21.5°C'], ['_-* #,##0.00\\ _€_-', 1234.5, '1,234.50'], ['[$₹-4009]\\ #,##,##0.00', 1234567.5, '₹ 12,34,567.50'],
			// Not in a language that files are written in, before the first date there is, and words the library leaves out.
			// Excel rounds a number as it's written. What the computer stores for these is a little less.
			['#,##0.00', 1.075, '1.08'], ['#,##0.0', 4.85, '4.9'], ['0.0%', 0.00585, '0.6%'], ['#,##0.00', -1234.565, '-1,234.57'], ['0.00', 2.5, '2.50'], ['#,##0,', 1500.5, '2'], ['# ?/?', 0.375, '3/8'],
			['[=0]"-";0.0%', 0.125, '12.5%'], ['0.00;@', -12.345, '-12.35'], ['0;-0;"none";@', 0.4, '0'],
			['TT.MM.JJJJ', 45413, '45413'], ['d.m.yyyy', -5, '-5'], ['General" kg"', 12.5, '12.5']
		];
		const sheet = XLSX.utils.aoa_to_sheet([['Id', 'Value'], ...cases.map(([, value], i) => [`r${i}`, value])]);
		for (const [i, [format]] of cases.entries()) sheet[`B${i + 2}`]!.z = format;
		const { markdown: md, log } = await convert(workbook({ May: sheet }));
		expect(md.split('\n').slice(4, -1).map((line) => line.split(' | ')[1]!.replace(/ \|$/, ''))).toEqual(cases.map(([, , shown]) => shown));
		expect(log).toBe('3 cell(s) have a number format that can’t be read here, so they show a plain number, even for dates. Check them in Excel.');
	});

	it('leaves hidden sheets, rows and columns out unless they are asked for', async () => {
		const sheet = XLSX.utils.aoa_to_sheet([['Name', 'Salary', 'Desk'], ['Ana', '4000', '1'], ['Ben', '3900', '2']]);
		sheet['!cols'] = [{}, { hidden: true }, {}];
		sheet['!rows'] = [{}, {}, { hidden: true }];
		const data = workbook({ Desks: sheet, Private: XLSX.utils.aoa_to_sheet([['secret', 'x']]) }, ['Private']);
		const { markdown: md, log } = await convert(data);
		expect(md).toBe('## Desks\n\n| Name | Desk |\n| --- | --- |\n| Ana | 1 |\n');
		expect(log).toBe('1 hidden sheet(s) were left out.\n2 hidden row(s) and column(s) were left out.');
		expect((await convert(data, { hidden: true })).markdown).toMatch(/Salary[\s\S]*Ben[\s\S]*## Private/);
	});

	it('doesn’t split a table at hidden rows, make up results or misread numbers', async () => {
		const sheet = XLSX.utils.aoa_to_sheet([['Id', 'Price', 'Due', 'Sum'], [919876543210, 1234567.5, 45413.5, 1], [919876543211, 45000, 45414, 2], [919876543212, 900, 45415, 3]]);
		sheet['!rows'] = [{}, {}, { hidden: true }];
		sheet.A2!.z = '@';
		sheet.B2!.z = '"₹" #,##,##0.00';
		sheet.B4!.z = '₹#,##,##0';
		sheet.C2!.z = 'm/d/yy h:mm';
		const data = editZip(workbook({ May: sheet }), {
			// Written by a program that leaves the sums to Excel, on a Mac that counts days from 1904.
			'xl/worksheets/sheet1.xml': (xml) => xml.replace(/<c r="D(\d)"[^>]*><v>\d<\/v><\/c>/g, '<c r="D$1"><f>SUM(B2:B4)</f></c>'),
			'xl/workbook.xml': (xml) => xml.replace(/<workbookPr[^>]*\/>/, '<workbookPr date1904="1"/>')
		});
		const { markdown: md, log } = await convert(data);
		expect(md).toBe('## May\n\n| Id | Price | Due | Sum |\n| --- | --- | --- | --- |\n| 919876543210 | ₹ 12,34,567.50 | 2028-05-02 12:00 |  |\n| 919876543212 | ₹900 | 45415 |  |\n');
		expect(log).toMatch(/2 formula\(s\) have no saved result/);
	});

	it('drops columns that are empty all the way down, and refuses tables that would be mostly empty', async () => {
		const sheet = XLSX.utils.aoa_to_sheet([['Name'], ['Ana'], ['Ben']]);
		for (const [cell, v] of [['XFD1', 'Desk'], ['XFD2', '1'], ['XFD3', '2']] as const) sheet[cell] = { t: 's', v };
		sheet['!ref'] = 'A1:XFD3';
		expect((await convert(workbook({ Desks: sheet }))).markdown).toBe('## Desks\n\n| Name | Desk |\n| --- | --- |\n| Ana | 1 |\n| Ben | 2 |\n');
		const diagonal = XLSX.utils.aoa_to_sheet([['x']]);
		for (let i = 0; i < 1100; i++) diagonal[XLSX.utils.encode_cell({ r: i, c: i })] = { t: 'n', v: i };
		diagonal['!ref'] = `A1:${XLSX.utils.encode_cell({ r: 1099, c: 1099 })}`;
		await expect(convert(workbook({ Diagonal: diagonal }))).rejects.toThrow(/more than 1000000 cells/);
	}, 30_000);

	it('includes text boxes on a sheet', async () => {
		const drawing = 'http://schemas.openxmlformats.org/drawingml/2006';
		const box = (words: string, more = '') => `<xdr:twoCellAnchor><xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="Box"${more}/></xdr:nvSpPr><xdr:txBody><a:p><a:r><a:t>${words}</a:t></a:r></a:p></xdr:txBody></xdr:sp></xdr:twoCellAnchor>`;
		const data = editZip(workbook({ May: XLSX.utils.aoa_to_sheet([['x']]) }), {
			'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>',
			'xl/drawings/drawing1.xml': `<xdr:wsDr xmlns:xdr="${drawing}/spreadsheetDrawing" xmlns:a="${drawing}/main">${box('Prices include tax')}${box('Not shown', ' hidden="1"')}<xdr:twoCellAnchor><xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="3" name="Group" hidden="1"/></xdr:nvGrpSpPr>${box('In a hidden group')}</xdr:grpSp></xdr:twoCellAnchor></xdr:wsDr>`
		});
		const { markdown: md, log } = await convert(data);
		expect(md).toBe('## May\n\nx\n\nPrices include tax\n');
		expect(log).toBe('2 hidden object(s) were left out.');
		expect((await convert(data, { hidden: true })).markdown).toContain('In a hidden group');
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

	it('takes the place out of photos, because a README goes on the web', async () => {
		const guide = { ...unzipSync(sampleGuide()), 'word/media/image1.png': jpegWithGps() };
		const [zip] = await run([file('Guide.docx', 'x', zipSync(guide) as never)], { ...all }, ctx());
		const [photo] = Object.entries(unzipSync(await bytes(zip!))).flatMap(([name, data]) => (name.startsWith('images/') ? [data] : []));
		expect(photo!.length).toBeGreaterThan(20);
		expect(readMetadata(photo!)).toMatchObject({ bytes: 0 });
	});
});
