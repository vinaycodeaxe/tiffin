import { renderMessage } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { block, heading, item, run, sampleAgreement, sampleGuide, table, wordFile } from '../src/lib/office-samples';
import { align, compareWord, type Compared, type ComparedCell, type Piece } from '../src/lib/word-compare';
import { comparisonNotes, formatTexts, wordReport } from '../src/lib/word-report';
import { editZip } from './helpers';

const t = (message: Parameters<typeof renderMessage>[0]) => renderMessage(message);
const labels = { picture: 'picture', note: 'note', file: 'embedded file' };
const compare = (a: Uint8Array | string, b: Uint8Array | string, changes: 'accept' | 'reject' = 'accept') => {
	const open = (body: Uint8Array | string, name: string) => ({ bytes: typeof body === 'string' ? wordFile(body) : body, name });
	return compareWord(open(a, 'first.docx'), open(b, 'second.docx'), { changes, labels });
};
/** [-removed-] and {+added+}. */
const words = (pieces: Piece[]) => pieces.map(({ text, kind }) => (kind === 'added' ? `{+${text}+}` : kind === 'removed' ? `[-${text}-]` : text)).join('');
const cells = (row: ComparedCell[]) => row.map((cell) => words(cell.pieces)).join(' | ');
const lines = (blocks: Compared[]) => blocks.flatMap((entry) => (entry.kind === 'text' ? [`${entry.status}: ${words(entry.pieces)}`] : entry.rows.map((row) => `${row.status} row: ${cells(row.cells)}`)));
const body = (...args: Parameters<typeof compare>) => lines(compare(...args).parts[0]!.blocks);
/** What it says about the look of each paragraph or cell that isn't the same. */
const looks = (...args: Parameters<typeof compare>) =>
	compare(...args).parts[0]!.blocks.flatMap((entry) => (entry.kind === 'text' ? [entry] : entry.rows.flatMap((row) => row.cells))).filter(({ status }) => status !== 'same').flatMap(({ status, formats }) => [status, ...formatTexts(formats, t)]);
const by = 'w:author="A" w:date="2026-01-01T00:00:00Z"';

describe('comparing Word documents', () => {
	it('finds changed words, rows, list items, moves and looks in the example', () => {
		const result = compare(sampleAgreement(1), sampleAgreement(2));
		expect(lines(result.parts[0]!.blocks)).toEqual([
			'same: Room hire agreement',
			'changed: This agreement is between Willow Lane Hall and the hirer named below. It covers [-one event only-]{+up to three events+}.',
			'same: Times and fees',
			'format: The hall is open from 8 am until 10 pm.',
			'changed: A deposit of [-100-]{+150+} is due [-two weeks-]{+ten days+} before the event.',
			'same row: Room | Fee per hour',
			'changed row: Main hall | [-40-]{+45+}',
			'removed row: [-Kitchen-] | [-15-]',
			'same row: Garden room | 20',
			'added row: {+Stage+} | {+25+}',
			'same: Care of the hall',
			'moved-away: The hirer pays for any damage to the building or its furniture during the event.',
			'same: Leave the hall as you found it.',
			'removed: [-Do not move the piano.-]',
			'same: Turn off the heating when you leave.',
			'added: {+Take your rubbish home with you.+}',
			'format: Smoking is not allowed anywhere on the site.',
			'moved-here: The hirer pays for any damage to the building or its furniture during the event.',
			'same: Please sign both copies and return one of them to the office.'
		]);
		expect(lines(result.parts[1]!.blocks)).toEqual(['changed: Draft [-1-]{+2+}, [-2-]{+9+} June']);
		expect(result.counts).toEqual({ changed: 4, added: 2, removed: 2, moved: 1, format: 2 });
		expect(result.second).toMatchObject({ comments: 1, tracked: { text: 2, format: 0 } });
		const looks = result.parts[0]!.blocks.flatMap((entry) => (entry.kind === 'text' ? formatTexts(entry.formats, t) : []));
		expect(looks).toEqual(['Bold added (“8 am”)', 'Alignment: start → centre']);
	});

	it('finds nothing between a document and itself', () => {
		const { counts, styles, parts } = compare(sampleGuide(), sampleGuide());
		expect(Object.values(counts)).toEqual([0, 0, 0, 0, 0]);
		expect(styles).toEqual([]);
		expect(parts.map(({ name }) => name)).toEqual(['body', 'notes']);
	});

	it('takes tracked changes as accepted or as rejected', () => {
		const tracked = block(`${run('Pay ')}<w:del w:id="1" ${by}><w:r><w:delText>today</w:delText></w:r></w:del><w:ins w:id="2" ${by}>${run('tomorrow')}</w:ins>`) + block(`<w:ins w:id="3" ${by}>${run('A new line.')}</w:ins>`, `<w:rPr><w:ins w:id="4" ${by}/></w:rPr>`) + block('End.');
		expect(body(block('Pay today') + block('End.'), tracked, 'reject')).toEqual(['same: Pay today', 'same: End.']);
		expect(body(block('Pay today') + block('End.'), tracked)).toEqual(['changed: Pay [-today-]{+tomorrow+}', 'added: {+A new line.+}', 'same: End.']);
		const result = compare(block('Pay today'), tracked);
		expect(comparisonNotes(result, 'accept').map(t).join('\n')).toMatch(/0 in the first document, 4 in the second\) were compared as if they had been accepted/);
		expect(comparisonNotes(result, 'reject').map(t).join('\n')).toMatch(/as if they had been rejected/);
	});

	it('lines up columns that were added or removed', () => {
		const before = table([['Room', 'Fee', 'Seats'], ['Hall', '40', '120'], ['Garden', '20', '30']]);
		const after = table([['Room', 'Seats'], ['Hall', '120'], ['Garden', '35']]);
		expect(body(before, after)).toEqual(['changed row: Room | [-Fee-] | Seats', 'changed row: Hall | [-40-] | 120', 'changed row: Garden | [-20-] | [-30-]{+35+}']);
	});

	it('copes with a table that became text and with documents that share nothing', () => {
		expect(body(table([['Apples', 'Pears', 'Plums', 'Figs']]), block('Apples Pears Plums Figs'))).toEqual(['removed row: [-Apples-] | [-Pears-] | [-Plums-] | [-Figs-]', 'added: {+Apples Pears Plums Figs+}']);
		expect(body(block('One thing.') + block('And another.'), block('Something else entirely'))).toEqual(['removed: [-One thing.-]', 'removed: [-And another.-]', 'added: {+Something else entirely+}']);
		expect(body(block(run('')), block('Text'))).toEqual(['added: {+Text+}']);
	});

	it('compares words in scripts with and without spaces', () => {
		expect(body(block('किराया सौ रुपये है।'), block('किराया दो सौ रुपये है।'))).toEqual(['changed: किराया {+दो +}सौ रुपये है।']);
		const [chinese] = body(block('会议将于星期三上午举行，请准时参加。'), block('会议将于星期五上午举行，请准时参加。'));
		expect(chinese).toMatch(/^changed: 会议将于.*\[-.*三-\]\{\+.*五\+\}上午举行，请准时参加。$/);
		expect(body(block('Der Straßenbelag'), block('Der Straßenbau'))).toEqual(['changed: Der [-Straßenbelag-]{+Straßenbau+}']);
	});

	it('doesn’t count spaces, empty paragraphs, quote styles, contents lists or automatic numbers', () => {
		const contents = `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>${block('Fees 2')}</w:sdtContent></w:sdt>`;
		expect(body(block('He said  "yes".') + item('Same item', 1), contents + block(run('')) + block('He said “yes”. ') + item('Another', 1) + item('Same item', 1))).toEqual(['same: He said “yes”.', 'added: {+Another+}', 'same: Same item']);
	});

	it('tells formatting that was set by hand from a style that changed', () => {
		const paragraph = block(run('Read ') + run('this', '<w:color w:val="C00000"/><w:b/>') + run(' first'), '<w:ind w:left="720"/>');
		expect(looks(block('Read this first'), paragraph)).toEqual(['format', 'Indentation', 'Text colour: automatic → #C00000 (“this”)', 'Bold added (“this”)']);
		// A heading is larger and blue because of its style, so only the style is worth a mention.
		expect(looks(block('Fees'), heading('Fees'))).toEqual(['format', 'Style: Normal → heading 1']);
	});

	it('notices a picture that was replaced and a note that was added', () => {
		const picture = '<w:r><w:drawing><a:blip r:embed="picture"/></w:drawing></w:r>';
		const file = (data: number[]) => wordFile(block(run('Logo ') + picture), { picture: new Uint8Array(data) });
		expect(body(file([1, 2, 3]), file([1, 2, 3]))).toEqual(['same: Logo [picture]']);
		expect(body(file([1, 2, 3]), file([1, 2, 4]))).toEqual(['changed: Logo [-[picture]-]{+[picture]+}']);
		const note = wordFile(block(run('Fee') + '<w:r><w:footnoteReference w:id="1"/></w:r>'), { footnotes: `<w:footnote w:id="1">${block('Paid monthly')}</w:footnote>` });
		const { parts } = compare(block('Fee'), note);
		expect(lines(parts[0]!.blocks)).toEqual(['changed: Fee{+[note]+}']);
		expect(parts[1]).toMatchObject({ name: 'notes', blocks: [{ status: 'added' }] });
	});

	it('reports a link that leads somewhere else, though its words are the same', () => {
		const link = (address: string) => wordFile(block(`${run('Pay ')}<w:hyperlink r:id="to">${run('here')}</w:hyperlink>`), { links: { to: address } });
		expect(looks(link('https://bank.example/pay'), link('https://evil.example/pay'))).toEqual(['changed', 'Link address: https://bank.example/pay → https://evil.example/pay (“here”)']);
		expect(compare(link('https://bank.example/pay'), link('https://evil.example/pay')).counts.changed).toBe(1);
		// Word gives places inside the document new names all the time.
		const place = (name: string) => block(`<w:hyperlink w:anchor="${name}">${run('See fees')}</w:hyperlink>`);
		expect(looks(place('_Ref1'), place('_Ref2'))).toEqual([]);
	});

	it('reports boxes, chosen answers, watermarks and other files that changed', () => {
		const sign = (font: string, code: string) => block(`<w:r><w:sym w:font="${font}" w:char="${code}"/></w:r>${run(' I agree')}`);
		expect(body(sign('Wingdings', 'F06F'), sign('Wingdings', 'F078'))).toEqual(['changed: [-□-]{+☒+} I agree']);
		expect(body(sign('Wingdings 2', 'F0A3'), sign('Wingdings 2', 'F052'))).toEqual(['changed: [-□-]{+☑+} I agree']);
		expect(body(sign('Wingdings 3', 'F021'), sign('Wingdings 3', 'F022'))).toEqual(['changed: [Wingdings 3 [-21-]{+22+}] I agree']);
		const answer = (index: number) => block(`<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:ddList><w:result w:val="${index}"/><w:listEntry w:val="India"/><w:listEntry w:val="Singapore"/></w:ddList></w:ffData></w:fldChar></w:r><w:r><w:instrText>FORMDROPDOWN</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>${run(' law applies')}`);
		expect(body(answer(0), answer(1))).toEqual(['changed: [-India-]{+Singapore+} law applies']);
		const old = 'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';
		const mark = (words: string) => wordFile(block('Text'), { header: block(`<w:r><w:pict ${old}><v:shape><v:textpath string="${words}"/></v:shape></w:pict></w:r>`) });
		expect(lines(compare(mark('DRAFT'), mark('FINAL')).parts[1]!.blocks)).toEqual(['removed: [-DRAFT-]', 'added: {+FINAL+}']);
		const sheet = (data: string) => editZip(wordFile(block(`${run('Prices ')}<w:r><w:object ${old}><o:OLEObject r:id="sheet"/></w:object></w:r>`)), {
			'word/_rels/document.xml.rels': (xml) => xml.replace('</Relationships>', '<Relationship Id="sheet" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="embeddings/Sheet1.xlsx"/></Relationships>'),
			'word/embeddings/Sheet1.xlsx': data
		});
		const replaced = compare(sheet('500'), sheet('900'));
		expect(lines(replaced.parts[0]!.blocks)).toEqual(['changed: Prices [-[embedded file]-]{+[embedded file]+}']);
		expect(comparisonNotes(replaced, 'accept').map(t).join()).toMatch(/only compared as a whole/);
	});

	it('reports text that was struck out or hidden, by hand or by its style, also beside changed words', () => {
		const clause = 'and deliver the goods free of charge';
		expect(looks(block(run('Pay 500 today ') + run(clause)), block(run('Pay 600 today ') + run(clause, '<w:strike/>')))).toEqual(['changed', `Strikethrough added (“${clause}”)`]);
		const styled = (look: string) => editZip(wordFile(block('Liability is limited.', '<w:pStyle w:val="ListParagraph"/>') + block('End.')), { 'word/styles.xml': (xml) => xml.replace('<w:name w:val="List Paragraph"/>', `<w:name w:val="List Paragraph"/><w:rPr>${look}</w:rPr>`) });
		for (const [look, words] of [['<w:strike/>', 'Strikethrough added'], ['<w:vanish/>', 'Hidden text added']] as const) {
			const result = compare(styled(''), styled(look));
			expect(result.counts.format).toBe(1);
			expect(looks(styled(''), styled(look))).toEqual(['format', words]);
			expect(result.styles).toMatchObject([{ names: ['List Paragraph'] }]);
		}
	});

	it('marks hidden text, also in the report', () => {
		const body = block(run('Our price is 900. ') + run('We would accept 700.', '<w:vanish/>'));
		const result = compare(body, body);
		expect(result.parts[0]!.blocks).toMatchObject([{ pieces: [{ text: 'Our price is 900. ' }, { text: 'We would accept 700.', hidden: true }] }]);
		expect(comparisonNotes(result, 'accept').map(t).join()).toMatch(/1 piece\(s\) of hidden text are included, and marked as hidden/);
		expect(wordReport(result, { first: 'a', second: 'b' }, { changes: 'accept', lang: 'en', dir: 'ltr' }, t)).toContain('[hidden: We would accept 700.]');

		// A change inside a hidden sentence doesn't make it several.
		const changed = compare(body, body.replace('700', '650'));
		expect(comparisonNotes(changed, 'accept').map(t).join()).toMatch(/1 piece\(s\) of hidden text/);
		expect(wordReport(changed, { first: 'a', second: 'b' }, { changes: 'accept', lang: 'en', dir: 'ltr' }, t)).toContain('[hidden: We would accept <del>700</del><ins>650</ins>.]');
	});

	it('counts tracked changes in notes and headers, and takes back tracked formatting when they are rejected', () => {
		const added = `<w:ins w:id="1" ${by}>${run(' and five')}</w:ins>`;
		const note = (more: string) => wordFile(block(run('Fee') + '<w:r><w:footnoteReference w:id="1"/></w:r>'), { footnotes: `<w:footnote w:id="1">${block(run('Forty') + more)}</w:footnote>`, header: block(run('Page') + more) });
		expect(compare(note(''), note(added)).second.tracked.text).toBe(2);
		expect(compare(note(''), note(added), 'reject').counts).toEqual({ changed: 0, added: 0, removed: 0, moved: 0, format: 0 });
		const bold = block(run('Now bold', `<w:b/><w:rPrChange w:id="2" ${by}><w:rPr/></w:rPrChange>`));
		expect([looks(block('Now bold'), bold), looks(block('Now bold'), bold, 'reject')]).toEqual([['format', 'Bold added'], []]);
		const sum = (parts: string) => block(`<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x=</m:t></m:r>${parts}</m:oMath>`);
		const digit = (value: number) => `<m:r><m:t>${value}</m:t></m:r>`;
		const changed = sum(`<w:del w:id="3" ${by}>${digit(2)}</w:del><w:ins w:id="4" ${by}>${digit(3)}</w:ins>`);
		expect(body(sum(digit(3)), changed)).toEqual(['same: x=3']);
		expect(body(sum(digit(2)), changed, 'reject')).toEqual(['same: x=2']);
	});

	it('doesn’t call spaces that came or went a change, in text or in a table', () => {
		expect(body(block('Add 5 % tax') + table([['Rate', '5 %'], ['Fee', '4']]), block('Add 5% tax') + table([['Rate', '5%'], ['Fee', '4']]))).toEqual(['same: Add 5% tax', 'same row: Rate | 5%', 'same row: Fee | 4']);
	});

	it('takes a table with the same headings or columns as the same table, and counts its rows', () => {
		const before = table([['Item', 'Price'], ['Chairs', '40'], ['Tables', '90']]);
		const after = table([['Article', 'Cost'], ['Stage', '300'], ['Lights', '120'], ['Sound', '80']]);
		const result = compare(block('Prices') + before + block('End'), block('Prices') + after + block('End'));
		expect(result.parts[0]!.blocks.map(({ status }) => status)).toEqual(['same', 'changed', 'same']);
		expect(compare(block('Prices'), block('Prices') + after).counts).toMatchObject({ added: 4 });
	});

	it('notices the colour behind a cell or a paragraph, and formatting for scripts that have their own', () => {
		const shaded = (fill: string) => `<w:tbl><w:tr><w:tc><w:tcPr><w:shd w:val="clear" w:fill="${fill}"/></w:tcPr>${block('40')}</w:tc><w:tc>${block('x')}</w:tc></w:tr></w:tbl>`;
		expect(looks(shaded('auto'), shaded('FFFF00'))).toEqual(['format', 'Background colour: none → #FFFF00']);
		expect(looks(block('Due'), block('Due', '<w:shd w:val="clear" w:fill="FFFF00"/>'))).toEqual(['format', 'Background colour: none → #FFFF00']);
		expect(looks(block('किराया'), block(run('किराया', '<w:bCs/><w:szCs w:val="40"/>')))).toEqual(['format', 'Bold added', 'Font size: automatic → 20']);
		// It means nothing for Latin letters.
		expect(looks(block('Rent'), block(run('Rent', '<w:bCs/><w:szCs w:val="40"/>')))).toEqual([]);
	});

	it('stays quick when every paragraph of a long document changed', () => {
		const long = (word: string) => wordFile(Array.from({ length: 6000 }, (_, i) => block(`Clause ${i} says that the ${word} number ${i * 7} is kept for ${i % 90} days.`)).join(''));
		const started = performance.now();
		const { counts } = compare(long('file'), long('record'));
		expect(counts).toEqual({ changed: 6000, added: 0, removed: 0, moved: 0, format: 0 });
		expect(performance.now() - started).toBeLessThan(30_000);
	}, 60_000);

	it('refuses other kinds of file', () => {
		expect(() => compare(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), block('x'))).toThrow(/older Office format/);
		expect(() => compare(new Uint8Array(200), block('x'))).toThrow(/Couldn't open “first.docx”/);
	});
});

describe('lining up', () => {
	it('uses text that appears once to split up what repeats', () => {
		const unit = (key: string) => ({ key, bag: Uint32Array.from([...key].map((c) => c.charCodeAt(0))).sort() });
		const pairs = align([...'x', ...'x', 'one', ...'x', 'two'].map(unit), [...'x', 'one', ...'x', ...'x', 'two'].map(unit));
		expect(pairs).toEqual([[0, 0], [1, null], [2, 1], [null, 2], [3, 3], [4, 4]]);
	});
});

describe('the report', () => {
	it('shows every change with its context, folds the rest away and lets no markup through', () => {
		const filler = Array.from({ length: 6 }, (_, i) => block(`Line ${i}`)).join('');
		const result = compare(filler + block('Old <b>bold</b>'), filler + block('New <b>bold</b>'));
		const html = wordReport(result, { first: 'a & b.docx', second: '<script>.docx' }, { changes: 'accept', lang: 'en', dir: 'ltr' }, t);
		expect(html).toMatch(/<title>Comparison of “a &amp; b\.docx” and “&lt;script&gt;\.docx”<\/title>/);
		expect(html).toMatch(/<del>Old<\/del><ins>New<\/ins> &lt;b&gt;bold&lt;\/b&gt;/);
		expect(html).toMatch(/<summary>5 unchanged paragraph\(s\) or table\(s\)<\/summary>/);
		expect(html).toMatch(/<\/details><div class="block same"><div dir="auto">Line 5<\/div><\/div>/);
		expect(html).not.toMatch(/<script|https?:/);
		expect(html).toMatch(/Neither document has comments/);
	});
});
