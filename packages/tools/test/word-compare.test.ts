import { renderMessage } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { block, heading, item, run, sampleAgreement, sampleGuide, table, wordFile } from '../src/lib/office-samples';
import { align, compareWord, type Compared, type ComparedCell, type Piece } from '../src/lib/word-compare';
import { comparisonNotes, formatTexts, wordReport } from '../src/lib/word-report';

const t = (message: Parameters<typeof renderMessage>[0]) => renderMessage(message);
const labels = { picture: 'picture', note: 'note' };
const compare = (a: Uint8Array | string, b: Uint8Array | string, changes: 'accept' | 'reject' = 'accept') => {
	const open = (body: Uint8Array | string, name: string) => ({ bytes: typeof body === 'string' ? wordFile(body) : body, name });
	return compareWord(open(a, 'first.docx'), open(b, 'second.docx'), { changes, labels });
};
/** [-removed-] and {+added+}. */
const words = (pieces: Piece[]) => pieces.map(({ text, kind }) => (kind === 'added' ? `{+${text}+}` : kind === 'removed' ? `[-${text}-]` : text)).join('');
const cells = (row: ComparedCell[]) => row.map((cell) => words(cell.pieces)).join(' | ');
const lines = (blocks: Compared[]) => blocks.flatMap((entry) => (entry.kind === 'text' ? [`${entry.status}: ${words(entry.pieces)}`] : entry.rows.map((row) => `${row.status} row: ${cells(row.cells)}`)));
const body = (...args: Parameters<typeof compare>) => lines(compare(...args).parts[0]!.blocks);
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
		const looks = (a: string, b: string) => compare(a, b).parts[0]!.blocks.flatMap((entry) => (entry.kind === 'text' ? [entry.status, ...formatTexts(entry.formats, t)] : []));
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
		expect(html).toMatch(/<\/details><div class="block same">Line 5<\/div>/);
		expect(html).not.toMatch(/<script|https?:/);
		expect(html).toMatch(/Neither document has comments/);
	});
});
