import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { convertWord, fontLayout, type WordOptions } from '../src/lib/krutidev-word';
import { OfficePackage, parseXml } from '../src/lib/ooxml';
import { readWord } from '../src/lib/word-read';
import { makeDocx } from './office-fixtures';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const TYPES = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>`;
const RELS = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const PICTURE = Uint8Array.from({ length: 400 }, (_, i) => (i * 37) % 251);

type Parts = Record<string, string | Uint8Array>;
/** A Word file with this body. Other parts can be added or replaced. */
function word(body: string, parts: Parts = {}): Uint8Array {
	const all: Parts = { '[Content_Types].xml': TYPES, '_rels/.rels': RELS, 'word/document.xml': `${HEAD}<w:document ${NS} mc:Ignorable="w14"><w:body>${body}<w:sectPr/></w:body></w:document>`, 'word/media/image1.png': PICTURE, ...parts };
	return zipSync(Object.fromEntries(Object.entries(all).map(([name, data]) => [name, typeof data === 'string' ? strToU8(data) : data])));
}
const styles = (body: string) => ({ 'word/styles.xml': `${HEAD}<w:styles ${NS}>${body}</w:styles>` });
const FONT = '<w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010"/>';
const run = (text: string, more = '', font = FONT) => `<w:r><w:rPr>${font}${more}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const plain = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;

const convert = (file: Uint8Array, more: Partial<WordOptions> = {}) => convertWord(file, 'letter.docx', { font: 'Nirmala UI', resize: true, ...more });
const part = (data: Uint8Array, name = 'word/document.xml') => strFromU8(unzipSync(data)[name]!);
/** The text of a part, paragraph by paragraph. */
const lines = (xml: string) => xml.split(/<\/w:p>/).map((p) => [...p.matchAll(/<w:(?:t|delText)(?:\s[^>]*)?>([^<]*)</g)].map(([, text]) => text).join('')).filter(Boolean);
const message = (work: () => unknown) => {
	try {
		work();
	} catch (e) {
		return `${(e as Error).message} ${(e as { hint?: string }).hint ?? ''}`;
	}
	return '';
};

describe('Kruti Dev in Word files', () => {
	it('changes only the text in the old font, and nothing else in the file', () => {
		const file = word(`<w:p w:rsidR="00A1"><w:pPr><w:jc w:val="center"/></w:pPr>${run('Hkkjr ljdkj', '<w:b/><w:sz w:val="32"/>')}</w:p><w:p>${plain('Government of India, ')}${run('fnYyh')}${plain(' &amp; Mumbai')}</w:p>`);
		const { data, direction, report } = convert(file);
		expect(direction).toBe('unicode');
		const xml = part(data);
		expect(lines(xml)).toEqual(['भारत सरकार', 'Government of India, दिल्ली &amp; Mumbai']);
		// English runs, page settings and everything around them are the same characters as before.
		expect(xml).toContain(plain('Government of India, '));
		expect(xml).toContain(plain(' &amp; Mumbai'));
		expect(xml).toContain('<w:p w:rsidR="00A1"><w:pPr><w:jc w:val="center"/></w:pPr>');
		// Devanagari has a size, bold and italic of its own in Word. 16 points in the old font look like 13.5.
		expect(xml).toContain('<w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI" w:cs="Nirmala UI"/><w:b/><w:bCs/><w:sz w:val="27"/><w:szCs w:val="27"/><w:lang w:bidi="hi-IN"/></w:rPr><w:t xml:space="preserve">भारत सरकार</w:t>'.replace(' xml:space="preserve"', ''));
		const before = unzipSync(file);
		const after = unzipSync(data);
		expect(Object.keys(after)).toEqual(Object.keys(before));
		for (const name of Object.keys(before)) if (name !== 'word/document.xml') expect(after[name], name).toEqual(before[name]);
		expect(report).toMatchObject({ words: 3, left: [], unknown: [], guesses: [] });
	});

	it('can keep the size, and use another font', () => {
		const xml = part(convert(word(`<w:p>${run('dk', '<w:sz w:val="28"/>')}</w:p>`), { resize: false, font: 'Mangal' }).data);
		expect(xml).toContain('<w:rFonts w:ascii="Mangal" w:hAnsi="Mangal" w:cs="Mangal"/><w:sz w:val="28"/><w:szCs w:val="28"/>');
	});

	it('puts words together that Word split into several runs, with markers between them', () => {
		const xml = part(convert(word(`<w:p>${run('f')}<w:proofErr w:type="spellStart"/>${run("'k{k", '<w:i/>')}<w:bookmarkStart w:id="0" w:name="a"/>${run('k dk;')}${run('Z')}${run('ky;')}</w:p>`)).data);
		expect(lines(xml)).toEqual(['शिक्षा कार्यालय']);
		expect(xml).toContain('<w:proofErr w:type="spellStart"/>');
		// Where a page ended the last time makes no difference, and neither does an empty text.
		expect(lines(part(convert(word(`<w:p><w:r><w:rPr>${FONT}</w:rPr><w:t>f</w:t><w:lastRenderedPageBreak/><w:t/><w:t>'k{kk</w:t></w:r></w:p>`)).data))).toEqual(['शिक्षा']);
		// A tab ends a word: this is not one syllable.
		expect(lines(part(convert(word(`<w:p><w:r><w:rPr>${FONT}</w:rPr><w:t>uke</w:t><w:tab/><w:t>jke</w:t></w:r></w:p>`)).data))).toEqual(['नामराम']);
	});

	it('finds the font in styles, themes and defaults, and gives their text the right look', () => {
		const sheet = styles(
			`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi" w:cstheme="minorBidi"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
			<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
			<w:style w:type="paragraph" w:styleId="Hindi"><w:name w:val="Hindi"/><w:basedOn w:val="Normal"/><w:rPr>${FONT}<w:b/><w:sz w:val="36"/></w:rPr></w:style>
			<w:style w:type="paragraph" w:styleId="Deep"><w:basedOn w:val="Hindi"/></w:style>
			<w:style w:type="character" w:styleId="Strong"><w:rPr><w:b/></w:rPr></w:style>
			<w:style w:type="character" w:styleId="English"><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr></w:style>`
		);
		const theme = (font: string) => ({ 'word/theme/theme1.xml': `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="x"><a:majorFont><a:latin typeface="Cambria"/></a:majorFont><a:minorFont><a:latin typeface="${font}"/><a:cs typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>` });
		const file = word(`<w:p><w:pPr><w:pStyle w:val="Deep"/></w:pPr>${plain('vkns\'k')}<w:r><w:rPr><w:rStyle w:val="English"/></w:rPr><w:t>Order</w:t></w:r><w:r><w:rPr><w:rStyle w:val="Strong"/></w:rPr><w:t>la[;k</w:t></w:r></w:p><w:p>${plain('Plain')}</w:p>`, { ...sheet, ...theme('Calibri') });
		const { data, report } = convert(file);
		const xml = part(data);
		expect(lines(xml)).toEqual(['आदेशOrderसंख्या', 'Plain']);
		// From the style: 18 points and bold. Strong inside a bold style isn't bold, as in Word.
		expect(xml).toMatch(/<w:bCs\/><w:sz w:val="31"\/><w:szCs w:val="31"\/><w:lang w:bidi="hi-IN"\/><\/w:rPr><w:t>आदेश/);
		expect(xml).toMatch(/<w:rStyle w:val="Strong"\/><w:rFonts [^>]*\/><w:sz w:val="31"\/><w:szCs w:val="31"\/>/);
		expect(report.left).toEqual([['Calibri', 2]]);
		// What people type next in that style isn't in the old font any more. The theme had nothing to change.
		expect(part(data, 'word/styles.xml')).toContain('<w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI"/><w:b/><w:sz w:val="36"/>');
		expect(part(data, 'word/theme/theme1.xml')).toBe(part(file, 'word/theme/theme1.xml'));

		const themed = convert(word(`<w:p>${plain('uke')}</w:p>`, { ...sheet, ...theme('DevLys 010') })).data;
		expect(lines(part(themed))).toEqual(['नाम']);
		expect(part(themed, 'word/theme/theme1.xml')).toContain('<a:latin typeface="Nirmala UI"/>');
	});

	it('goes through tables, headers, notes, comments, text boxes and symbols', () => {
		const box = (text: string) => `<w:txbxContent><w:p>${run(text)}</w:p></w:txbxContent>`;
		const body = `<w:tbl><w:tblPr><w:tblStyle w:val="T"/></w:tblPr><w:tr><w:tc><w:p>${plain('Øekad')}</w:p></w:tc></w:tr></w:tbl>
			<w:p>${run('igys')}<w:r><mc:AlternateContent><mc:Choice Requires="wps"><wps:txbx>${box('ckWDl')}</wps:txbx></mc:Choice><mc:Fallback><w:pict><v:textbox>${box('ckWDl')}</v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>${run(' ckn')}</w:p>
			<w:p>${plain('Mark: ')}<w:r><w:sym w:font="Kruti Dev 010" w:char="F0D8"/></w:r><w:r><w:sym w:font="Wingdings" w:char="F0FC"/></w:r></w:p>
			<w:p><w:r><w:pict><v:shape><v:textpath style="font-family:&quot;Kruti Dev 010&quot;;font-size:36pt" string="lwpuk"/></v:shape></w:pict></w:r></w:p>`;
		const { data, report } = convert(word(body, {
			...styles(`<w:style w:type="table" w:styleId="T"><w:rPr>${FONT}</w:rPr></w:style>`),
			'word/header1.xml': `${HEAD}<w:hdr ${NS}><w:p>${run('jktLFkku')}</w:p></w:hdr>`,
			'word/footer2.xml': `${HEAD}<w:ftr ${NS}><w:p>${run('i`"B ')}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr>${FONT}</w:rPr><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run('1')}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
			'word/footnotes.xml': `${HEAD}<w:footnotes ${NS}><w:footnote w:id="1"><w:p>${run('fVIi.kh')}</w:p></w:footnote></w:footnotes>`,
			'word/comments.xml': `${HEAD}<w:comments ${NS}><w:comment w:id="0"><w:p>${run('ns[ksa')}</w:p></w:comment></w:comments>`,
			'word/charts/chart1.xml': '<c:chart><a:latin typeface="Kruti Dev 010"/></c:chart>'
		}));
		const xml = part(data);
		expect(lines(xml)).toEqual(['क्रमांक', 'पहलेबॉक्स', 'बॉक्स', ' बाद', 'Mark: क्र']);
		expect(xml).toContain('<w:sym w:font="Wingdings" w:char="F0FC"/>');
		expect(xml).toContain('font-family:&quot;Nirmala UI&quot;;font-size:36pt" string="सूचना"');
		expect(lines(part(data, 'word/header1.xml'))).toEqual(['राजस्थान']);
		expect(lines(part(data, 'word/footer2.xml'))).toEqual(['पृष्ठ 1']);
		// A field's code is an instruction, whatever its font.
		expect(part(data, 'word/footer2.xml')).toContain('<w:instrText> PAGE </w:instrText>');
		expect(lines(part(data, 'word/footnotes.xml'))).toEqual(['टिप्पणी']);
		expect(lines(part(data, 'word/comments.xml'))).toEqual(['देखें']);
		expect(report.drawings).toBe(true);
	});

	it('keeps tracked changes apart, and rejecting one doesn’t bring the old font back', () => {
		const body = `<w:p>${run('dk')}<w:del w:id="1" w:author="a"><w:r><w:rPr>${FONT}</w:rPr><w:delText>jk</w:delText></w:r></w:del>${run('Z;')}</w:p>
			<w:p>${run('uke', `<w:rPrChange w:id="2" w:author="a"><w:rPr>${FONT}<w:b/></w:rPr></w:rPrChange>`)}</w:p>`;
		const xml = part(convert(word(body)).data);
		// Accepted: र्का य. The deleted letters are read on their own.
		expect(xml).toContain('<w:delText>रा</w:delText>');
		expect(xml).toMatch(/<w:t>र्का<\/w:t>[\s\S]*<w:t>य<\/w:t>/);
		expect(xml).toMatch(/<w:rPrChange [^>]*><w:rPr><w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI"\/><w:b\/><\/w:rPr><\/w:rPrChange><\/w:rPr>/);
		expect(xml).not.toContain('Kruti');
	});

	it('gives list numbers their dots and brackets', () => {
		const level = (i: number, text: string, more = '') => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${text}"/>${more}</w:lvl>`;
		const numbering = `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${level(0, '%1-')}${level(1, '¼%2½', `<w:rPr>${FONT}<w:sz w:val="28"/><w:szCs w:val="20"/></w:rPr>`)}${level(2, '%3-')}</w:abstractNum><w:abstractNum w:abstractNumId="1">${level(0, '%1.')}</w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="6"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
		const item = (id: number, level: number, content: string, mark = '') => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>${mark}</w:pPr>${content}</w:p>`;
		const { data } = convert(word(item(5, 0, run(',d'), `<w:rPr>${FONT}<w:sz w:val="28"/></w:rPr>`) + item(6, 0, plain('one')), { 'word/numbering.xml': numbering }));
		const xml = part(data, 'word/numbering.xml');
		// The first by the font of the paragraph, the second by its own. The third isn't used, the last is in English.
		expect([...xml.matchAll(/lvlText w:val="([^"]*)"/g)].map(([, text]) => text)).toEqual(['%1.', '(%2)', '%3-', '%1.']);
		expect(xml).toContain('<w:rPr><w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>');
		expect(part(data)).toContain('<w:rPr><w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI" w:cs="Nirmala UI"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:bidi="hi-IN"/></w:rPr></w:pPr>');
		// A list can change a level of another one, or take all of them through a style.
		const linked = `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${level(0, '%1-')}</w:abstractNum><w:abstractNum w:abstractNumId="2"><w:styleLink w:val="L"/>${level(0, '%1½')}</w:abstractNum><w:abstractNum w:abstractNumId="3"><w:numStyleLink w:val="L"/></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0">${level(0, '¼%1½')}</w:lvlOverride></w:num><w:num w:numId="6"><w:abstractNumId w:val="3"/></w:num></w:numbering>`;
		const mark = `<w:rPr>${FONT}</w:rPr>`;
		const both = convert(word(item(5, 0, run(',d'), mark) + item(6, 0, run('nks'), mark), { 'word/numbering.xml': linked })).data;
		expect([...part(both, 'word/numbering.xml').matchAll(/lvlText w:val="([^"]*)"/g)].map(([, text]) => text)).toEqual(['%1.', '%1)', '(%1)']);
	});

	it('sets the other way in Kruti Dev, and splits runs so that English keeps its font', () => {
		const look = '<w:rFonts w:ascii="Arial" w:cs="Mangal"/><w:bCs/><w:sz w:val="20"/><w:szCs w:val="24"/>';
		const { data, direction, report } = convert(word(`<w:p><w:r w:rsidR="7"><w:rPr>${look}</w:rPr><w:t>भारत सरकार, Ref No. 12/2026 (दिनांक 5) 50%</w:t><w:tab/><w:t>शिक्षा</w:t><w:tab/><w:t>&#9;५</w:t></w:r></w:p><w:p>${plain('English only.')}</w:p>`));
		expect(direction).toBe('krutidev');
		const xml = part(data);
		const runs = [...xml.matchAll(/<w:r w:rsidR="7">(<w:rPr>.*?<\/w:rPr>)(.*?)<\/w:r>/g)].map(([, rPr, content]) => [rPr!.includes('Kruti Dev 010'), content!.replace(/ xml:space="preserve"/g, '')]);
		expect(runs).toEqual([[true, '<w:t>Hkkjr ljdkj] </w:t>'], [false, '<w:t>Ref No. 12/2026 </w:t>'], [true, '<w:t>¼fnukad 5½ </w:t>'], [false, '<w:t>50%</w:t><w:tab/>'], [true, "<w:t>f'k{kk</w:t>"], [false, '<w:tab/><w:t>\t</w:t>'], [true, '<w:t>‡</w:t>']]);
		// 12 points become 14, and bold comes from what Devanagari had.
		expect(xml).toContain('<w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010" w:cs="Kruti Dev 010"/><w:b/><w:bCs/><w:noProof/><w:sz w:val="28"/><w:szCs w:val="24"/>');
		expect(xml).toContain(plain('English only.'));
		expect(report.words).toBe(6);
		// And back: the same words.
		expect(lines(part(convert(data).data))[0]).toBe('भारत सरकार, Ref No. 12/2026 (दिनांक 5) 50%शिक्षा\t५');
	});

	it('ends words at tabs, line breaks and notes the other way too', () => {
		// Else the half letter at the end of श्रीमान् takes the short i of जिला along.
		const { data } = convert(word('<w:p><w:r><w:t>श्रीमान्</w:t><w:br/><w:t>जिला कलेक्टर</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:t>िक</w:t></w:r></w:p>'));
		expect(part(data).replace(/<w:rPr>.*?<\/w:rPr>| xml:space="preserve"/g, '')).toContain('<w:t>Jheku~</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>ftyk dysDVj</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r>');
	});

	it('goes by the font for Devanagari where a run says so', () => {
		const sheet = styles(`<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:rPr><w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010" w:cs="Mangal"/><w:sz w:val="28"/><w:szCs w:val="24"/></w:rPr></w:style>`);
		// Typed with a Hindi keyboard, so the bracket is a bracket. The run stays as it is.
		const typed = ['<w:rFonts w:hint="cs"/>', '<w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010" w:cs="Mangal"/>'].map((font) => `<w:r><w:rPr>${font}<w:cs/></w:rPr><w:t>पत्र संख्या: 45/2026 (गोपनीय), जयपुर - 302001.</w:t></w:r>`).join('');
		expect(part(convert(word(`<w:p>${plain('uke ')}${typed}</w:p>`, sheet)).data)).toContain(typed);
		// Its size, bold and italic are the ones for Devanagari as well.
		const old = '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:cs="Kruti Dev 010"/><w:b/><w:sz w:val="20"/><w:szCs w:val="40"/><w:cs/></w:rPr><w:t>Hkkjr</w:t></w:r>';
		expect(part(convert(word(`<w:p>${old}</w:p>`)).data)).toContain('w:cs="Nirmala UI"/><w:b w:val="0"/><w:sz w:val="34"/><w:szCs w:val="34"/><w:cs/><w:lang w:bidi="hi-IN"/></w:rPr><w:t>भारत</w:t>');
		// The other way, the letters it's typed in must not get them.
		expect(part(convert(word('<w:p><w:r><w:rPr><w:rFonts w:cs="Mangal"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:cs/></w:rPr><w:t>भारत</w:t></w:r></w:p>')).data)).toContain('<w:sz w:val="28"/><w:szCs w:val="24"/><w:cs w:val="0"/></w:rPr><w:t>Hkkjr</w:t>');
	});

	it('changes a font only where the text changed', () => {
		const M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
		const field = (code: string, shown = '') => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${shown}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
		const cell = (text: string, more = '') => `<w:tc><w:p>${more}${plain(text)}</w:p></w:tc>`;
		const body = `<w:p>${run('igyk')}<m:oMath ${M}><m:r><m:rPr><m:nor/></m:rPr><w:rPr>${FONT}</w:rPr><m:t>ifjf/k</m:t></m:r><m:r><w:rPr>${FONT}</w:rPr><m:t>x</m:t></m:r></m:oMath></w:p>
			<w:p><w:pPr><w:pStyle w:val="Old"/></w:pPr>${field(' EQ \\f(ifjf/k,O;kl) ')}${field(' PAGE ', plain('1'))}</w:p>
			<w:tbl><w:tblPr><w:tblStyle w:val="T"/></w:tblPr><w:tr><w:trPr><w:cnfStyle w:val="100000000000"/></w:trPr>${cell('Øekad')}</w:tr><w:tr>${cell('Total')}${cell('uke', '<w:pPr><w:cnfStyle w:firstRow="0" w:lastColumn="1"/></w:pPr>')}</w:tr></w:tbl>`;
		const region = (type: string, rPr: string) => `<w:tblStylePr w:type="${type}"><w:rPr>${rPr}</w:rPr></w:tblStylePr>`;
		const sheet = styles(`<w:style w:type="paragraph" w:styleId="Old"><w:rPr>${FONT}</w:rPr></w:style><w:style w:type="table" w:styleId="Base">${region('lastCol', FONT)}</w:style><w:style w:type="table" w:styleId="T"><w:basedOn w:val="Base"/>${region('firstRow', FONT)}</w:style>`);
		const chart = { 'word/charts/chart1.xml': '<c:chart/>', 'word/theme/theme1.xml': `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="x"><a:minorFont><a:latin typeface="DevLys 010"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>` };
		const { data, report } = convert(word(body, { ...sheet, ...chart }));
		const xml = part(data);
		// Words in an equation do. A letter in it is a letter, in a font of Word's own.
		expect(xml).toMatch(/<m:rPr><m:nor\/><\/m:rPr><w:rPr><w:rFonts w:ascii="Nirmala UI"[^>]*\/>.*?<m:t>परिधि<\/m:t>/);
		expect(xml).toContain(`<m:r><w:rPr>${FONT}</w:rPr><m:t>x</m:t></m:r>`);
		// Their size can come from the paragraph's style, and the other way their font goes after the equation's own properties.
		const equation = (text: string, rPr: string) => `<w:p><w:pPr><w:pStyle w:val="Big"/></w:pPr><m:oMath ${M}><m:r><m:rPr><m:nor/></m:rPr>${rPr}<m:t>${text}</m:t></m:r></m:oMath></w:p>`;
		const big = styles('<w:style w:type="paragraph" w:styleId="Big"><w:rPr><w:sz w:val="28"/><w:szCs w:val="24"/></w:rPr></w:style>');
		expect(part(convert(word(equation('ifjf/k', `<w:rPr>${FONT}</w:rPr>`), big)).data)).toContain('<w:sz w:val="24"/>');
		expect(part(convert(word(equation('परिधि', ''), big)).data)).toMatch(/<\/m:rPr><w:rPr><w:rFonts w:ascii="Kruti Dev 010"[^>]*\/><w:noProof\/>(?:<w:sz [^>]*\/>)?<\/w:rPr><m:t>ifjf\/k<\/m:t>/);
		// A field that draws its own text keeps the font its style had, and is reported.
		expect(xml).toContain('<w:r><w:rPr><w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010" w:cs="Kruti Dev 010"/></w:rPr><w:instrText> EQ \\f(ifjf/k,O;kl) </w:instrText></w:r>');
		expect(report.left).toEqual([['Kruti Dev 010', 1]]);
		expect(xml).toMatch(/w:ascii="Nirmala UI"[^>]*\/>.{0,120}<\/w:rPr><w:instrText> PAGE </);
		// Rows and columns with a look of their own, by what the table says about each cell.
		expect(lines(xml).slice(2)).toEqual(['क्रमांक', 'Total', 'नाम']);
		expect(part(data, 'word/styles.xml')).toContain(region('firstRow', FONT));
		expect(part(data, 'word/styles.xml')).toContain('w:styleId="Old"><w:rPr><w:rFonts w:ascii="Nirmala UI"');
		// Charts can use the theme's font, and their text isn't converted.
		expect(part(data, 'word/theme/theme1.xml')).toContain('DevLys 010');
		expect(report.drawings).toBe(true);
	});

	it('changes the choices of a form with its text, and doesn’t let Word fetch the old text again', () => {
		const list = '<w:sdtPr><w:dataBinding w:xpath="/a"/><w:rPr><w:rFonts w:ascii="Kruti Dev 010"/></w:rPr><w:dropDownList><w:listItem w:value="Choose an item."/><w:listItem w:displayText="t;iqj" w:value="t"/><w:listItem w:value="dksVk"/></w:dropDownList></w:sdtPr>';
		const field = (font: string, entry: string) => `<w:r><w:rPr>${font}</w:rPr><w:fldChar w:fldCharType="begin"><w:ffData><w:ddList><w:listEntry w:val="${entry}"/></w:ddList></w:ffData></w:fldChar></w:r>`;
		const xml = part(convert(word(`<w:p><w:sdt>${list}<w:sdtContent>${run('t;iqj')}</w:sdtContent></w:sdt>${field(FONT, 'gk¡')}${field('', 'Yes')}</w:p><w:sdt>${list}<w:sdtContent><w:p>${plain('English')}</w:p></w:sdtContent></w:sdt>`)).data);
		expect(xml).toContain('<w:sdtPr><w:rPr><w:rFonts w:ascii="Nirmala UI"/></w:rPr><w:dropDownList><w:listItem w:value="Choose an item."/><w:listItem w:displayText="जयपुर" w:value="t"/><w:listItem w:value="कोटा"/></w:dropDownList></w:sdtPr>');
		expect(xml).toContain('<w:listEntry w:val="हाँ"/>');
		expect(xml).toContain('<w:listEntry w:val="Yes"/>');
		// The chosen one is in Kruti Dev for sure, even when it's split and the others are English.
		const mixed = `<w:sdt><w:sdtPr><w:dropDownList>${['fgUnh', 'English'].map((text) => `<w:listItem w:value="${text}"/>`).join('')}</w:dropDownList></w:sdtPr><w:sdtContent>${run('fgU')}${run('nh')}</w:sdtContent></w:sdt>`;
		expect(part(convert(word(`<w:p>${mixed}</w:p>`)).data)).toContain('<w:listItem w:value="हिन्दी"/><w:listItem w:value="English"/>');
		// Where nothing else changed, this doesn't either.
		expect(xml).toContain(list);
	});

	it('leaves other old fonts alone and names them', () => {
		expect(['Kruti Dev 010', 'KrutiDev010', 'Kruti Dev 010 ', 'Kruti Dev 011', 'KRUTI DEV 010 Bold', 'DevLys 010', 'DevLys-040', 'Kruti Dev 10'].map(fontLayout)).toEqual(Array(8).fill('kruti-dev'));
		expect(['Kruti Dev 290', 'DevLys 100', 'Kruti Dev 010 Wide', 'Kruti Dev'].map(fontLayout)).toEqual(Array(4).fill('unchecked'));
		expect(['Mangal', 'Chanakya', 'Calibri', undefined].map(fontLayout)).toEqual(Array(4).fill(undefined));
		const other = '<w:rFonts w:ascii="Kruti Dev 290" w:hAnsi="Kruti Dev 290"/>';
		const { data, report } = convert(word(`<w:p>${run('dk')}${run(' [k x', '', other)}</w:p>`));
		expect(lines(part(data))).toEqual(['का [k x']);
		expect(part(data)).toContain(run(' [k x', '', other));
		expect(report).toMatchObject({ unchecked: ['Kruti Dev 290'], left: [['Kruti Dev 290', 2]] });
	});

	it('hands back a file with nothing to convert as it is', () => {
		const file = word(`<w:p>${plain('Only English')}</w:p>`);
		const { data, report } = convert(file);
		expect(data).toBe(file);
		expect(report).toMatchObject({ words: 0, left: [] });
	});

	it('writes files that other code can open', async () => {
		const made = await makeDocx(['dk;kZy; vkns\'k', 'Hkkjr ljdkj', 'iz/kkuea=h'], { font: 'Kruti Dev 010' });
		const { data } = convert(made);
		for (const [name, bytes] of Object.entries(unzipSync(data))) if (/\.(?:xml|rels)$/.test(name)) expect(() => parseXml(strFromU8(bytes)), name).not.toThrow();
		const { blocks } = readWord(OfficePackage.open(data, 'a.docx'), { changes: 'accept' });
		expect(JSON.stringify(blocks)).toContain('प्रधानमंत्री');
	});
});

describe('damaged and hostile Word files', () => {
	const document = (xml: string, parts: Parts = {}) => word('', { 'word/document.xml': xml, ...parts });
	it.each([
		['cut short', () => word(`<w:p>${run('dk')}</w:p>`).slice(0, -40), /can’t be read/],
		['only text', () => strToU8('Hkkjr'), /can’t be read/],
		['a spreadsheet', () => zipSync({ '[Content_Types].xml': strToU8(TYPES), 'xl/workbook.xml': strToU8('<workbook/>') }), /isn’t a Word document/],
		['an old Word file', () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(300)]), /older Office file.*DOC to DOCX/],
		['signed', () => word('<w:p/>', { '_xmlsignatures/origin.sigs': 'x' }), /digitally signed.*break the signature/],
		['tags that don’t match', () => document(`<w:document ${NS}><w:body><w:p></w:body></w:p></w:document>`), /damaged/],
		['a tag that never ends', () => document(`<w:document ${NS}><w:body><w:p`), /damaged/],
		['never closed', () => document(`<w:document ${NS}><w:body>`), /damaged/],
		['entities that grow', () => document(`<!DOCTYPE w [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><w:document ${NS}><w:body><w:p>${run('&b;')}</w:p></w:body></w:document>`), /damaged|isn’t a Word/],
		['nested without end', () => document(`<w:document ${NS}>${'<w:sdt>'.repeat(5_000)}${'</w:sdt>'.repeat(5_000)}</w:document>`), /damaged/],
		['a checksum that doesn’t fit', () => {
			const file = zipSync({ '[Content_Types].xml': strToU8(TYPES), 'word/document.xml': strToU8(`<w:document ${NS}><w:body>Hkkjr</w:body></w:document>`) }, { level: 0 });
			file[strFromU8(file, true).indexOf('Hkkjr')] = 0x58;
			return file;
		}, /can’t be read/]
	])('refuses one that is %s', (_, make, reason) => {
		expect(message(() => convert(make()))).toMatch(reason);
	});

	it('gets through odd but valid XML', () => {
		const odd = `<?xml version='1.0'?><!-- <w:p> --><w:document ${NS}><w:body><w:p/><w:p><w:pPr/><w:r/><w:r><w:rPr/></w:r><w:r><w:rPr><w:rFonts w:ascii='Kruti Dev 010' w:hAnsi = "Kruti Dev 010"/></w:rPr><w:t>&#72;&#x6b;<![CDATA[k<]]>&unknown;</w:t><w:t/></w:r></w:p><w:t>dk</w:t></w:body></w:document>`;
		const xml = part(convert(document(odd)).data);
		expect(xml).toContain("<?xml version='1.0'?><!-- <w:p> -->");
		expect(lines(xml)[0]).toMatch(/^भा?/);
		expect(() => parseXml(xml)).not.toThrow();
	});

	it('reads files that have another name for Word’s own elements', () => {
		const rename = (xml: string) => xml.replace(/xmlns:w=/, 'xmlns:ns0=').replace(/(<\/?|\s)w:/g, '$1ns0:');
		const body = `<w:p>${run('Hkkjr')}</w:p><w:p><w:pPr><w:pStyle w:val="Hindi"/></w:pPr>${plain('uke ')}${run('Order No. 5', '', '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>')}</w:p>`;
		const sheet = styles(`<w:style w:type="paragraph" w:styleId="Hindi"><w:rPr>${FONT}</w:rPr></w:style>`);
		const parts = Object.fromEntries(Object.entries({ 'word/document.xml': `${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`, ...sheet }).map(([name, xml]) => [name, rename(xml)]));
		const xml = part(convert(word('', parts)).data);
		expect(lines(xml.replaceAll('ns0:', 'w:'))).toEqual(['भारत', 'नाम Order No. 5']);
		expect(xml).toContain('<ns0:rFonts ns0:ascii="Nirmala UI" ns0:hAnsi="Nirmala UI" ns0:cs="Nirmala UI"/>');
	});

	it('survives styles that lead in circles', () => {
		const loop = styles(`<w:style w:type="paragraph" w:styleId="A"><w:basedOn w:val="B"/></w:style><w:style w:type="paragraph" w:styleId="B"><w:basedOn w:val="A"/><w:rPr>${FONT}</w:rPr></w:style>`);
		expect(lines(part(convert(word(`<w:p><w:pPr><w:pStyle w:val="A"/></w:pPr>${plain('uke')}</w:p>`, loop)).data))).toEqual(['नाम']);
	});

	it('reads XML in UTF-16, and stays quick with a long document', () => {
		const xml = `<?xml version="1.0" encoding="UTF-16"?><w:document ${NS}><w:body><w:p>${run('Hkkjr')}</w:p></w:body></w:document>`;
		const wide = new Uint8Array(2 + xml.length * 2);
		wide.set([0xff, 0xfe]);
		for (let i = 0; i < xml.length; i++) wide[2 + i * 2] = xml.charCodeAt(i);
		expect(part(convert(word('', { 'word/document.xml': wide })).data)).toMatch(/encoding="UTF-8"[\s\S]*भारत/);

		const started = process.cpuUsage();
		const { report } = convert(word(`<w:p>${run("dk;kZy; vkns'k ")}${plain('Order ')}</w:p>`.repeat(10_000)));
		expect(report.words).toBe(20_000);
		// Processor time, so that a busy computer makes no difference.
		expect(process.cpuUsage(started).user / 1000).toBeLessThan(10_000);
	}, 120_000);

	it('isn’t slowed down by files made for that', () => {
		const chain = styles(Array.from({ length: 5_000 }, (_, i) => `<w:style w:type="paragraph" w:styleId="S${i}"><w:basedOn w:val="S${i + 1}"/></w:style>`).join('') + `<w:style w:type="paragraph" w:styleId="S5000"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:rPr>${FONT}</w:rPr></w:style>`);
		const started = process.cpuUsage();
		expect(lines(part(convert(word(`<w:p><w:pPr><w:pStyle w:val="S0"/></w:pPr>${plain('uke')}</w:p>`.repeat(50), chain)).data))).toEqual(Array(50).fill('नाम'));
		convert(word(`<w:p>${'<w:r><w:t>राम</w:t><w:tab/></w:r>'.repeat(10_000)}</w:p>`));
		expect(message(() => convert(word(`<w:p><w:pPr ${'<w:numId '.repeat(20_000)}/>${run('dk')}</w:p>`)))).toMatch(/damaged/);
		// The chain alone took minutes once.
		expect(process.cpuUsage(started).user / 1000).toBeLessThan(10_000);
	}, 120_000);
});
