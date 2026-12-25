import { strFromU8, unzipSync } from 'fflate';
import { marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { blocksToDocx } from '../src/lib/docx';
import { multiply } from '../src/lib/pdf-extract';
import { blocksToMarkdown, bodySize, buildBlocks, findTables, groupLines, joinRuns, spansToMarkdown, splitColumns, type PageText, type Span, type TextRun } from '../src/lib/pdf-layout';

const run = (text: string, x: number, y: number, size = 11, extra: Partial<TextRun> = {}): TextRun => ({ text, x, y, w: text.length * size * 0.5, size, ...extra });

const report: PageText = {
	width: 600,
	height: 800,
	runs: [
		run('Quarterly Report', 72, 80, 24, { bold: true }),
		run('Sales grew strongly this quarter across all', 72, 120),
		run('regions, led by Pune and Delhi.', 72, 134),
		run('Next steps', 72, 170, 16, { bold: true }),
		run('•', 72, 200),
		run('Hire two engineers', 84, 200),
		run('•', 72, 214),
		run('Open the Chennai office', 84, 214),
		run('City', 72, 250, 11, { bold: true }),
		run('Revenue', 250, 250, 11, { bold: true }),
		run('Pune', 72, 264),
		run('1,200', 250, 264),
		run('Delhi', 72, 278),
		run('950', 250, 278),
		run('See our site', 72, 310)
	],
	links: [{ x: 70, y: 300, w: 80, h: 14, url: 'https://example.org' }]
};

describe('pdf layout', () => {
	it('groups runs into lines and spans', () => {
		const lines = groupLines([run('world', 130, 100), run('Hello', 72, 100.5), run('Next', 72, 120)]);
		expect(lines).toHaveLength(2);
		expect(joinRuns(lines[0]!.runs)).toEqual([{ text: 'Hello world' }]);
		expect(joinRuns([run('bold', 0, 0, 10, { bold: true }), run('plain', 30, 0)])).toEqual([{ text: 'bold ', bold: true }, { text: 'plain' }]);
		expect(bodySize(report.runs)).toBe(11);
	});

	it('writes emphasis that Markdown can read between letters and punctuation', () => {
		const html = (...spans: Span[]) => marked.parseInline(spansToMarkdown(spans), { async: false });
		expect(html({ text: 'Table 1' }, { text: ': Results', bold: true })).toBe('Table 1: <strong>Results</strong>');
		expect(html({ text: 'x', italic: true }, { text: '1' }, { text: ', ..., xn', italic: true }, { text: ')' })).toBe('<em>x</em>1, ..., <em>xn</em>)');
		expect(html({ text: 'Note:', bold: true }, { text: 'see below' })).toBe('<strong>Note</strong>:see below');
		expect(html({ text: 'It is ' }, { text: '(very)', italic: true }, { text: ' ' }, { text: 'late!', bold: true })).toBe('It is <em>(very)</em> <strong>late!</strong>');
		// Vowel signs aren't punctuation: they stay with their letter.
		expect(html({ text: 'गाड़ी', bold: true }, { text: 'में' })).toBe('<strong>गाड़ी</strong>में');
	});

	it('finds aligned tables but not bullet lists', () => {
		const lines = groupLines(report.runs);
		const tables = findTables(lines);
		expect(tables).toHaveLength(1);
		expect(tables[0]!.rows).toEqual([
			['City', 'Revenue'],
			['Pune', '1,200'],
			['Delhi', '950']
		]);
	});

	it('rebuilds headings, paragraphs, lists, tables and links', () => {
		const blocks = buildBlocks([report]);
		expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'heading', 'list', 'table', 'paragraph']);
		const md = blocksToMarkdown(blocks);
		expect(md).toContain('# Quarterly Report\n');
		expect(md).toContain('Sales grew strongly this quarter across all regions, led by Pune and Delhi.');
		expect(md).toContain('## Next steps');
		expect(md).toContain('- Hire two engineers\n- Open the Chennai office');
		expect(md).toContain('| City | Revenue |\n| --- | --- |\n| Pune | 1,200 |\n| Delhi | 950 |');
		expect(md).toContain('[See our site](https://example.org)');
	});

	it('joins hyphenated words, numbers lists and marks pages', () => {
		const page = (runs: TextRun[]): PageText => ({ width: 600, height: 800, runs });
		const blocks = buildBlocks(
			[page([run('An inter-', 72, 100), run('national team.', 72, 114)]), page([run('1. First', 72, 100), run('2. Second', 72, 114)])],
			{ pageBreaks: true }
		);
		const md = blocksToMarkdown(blocks, { pageMarkers: true });
		expect(md).toBe('An international team.\n\n---\n\n<!-- Page 2 -->\n\n1. First\n2. Second\n');
	});

	it('splits two-column pages and reads the left column first', () => {
		const runs: TextRun[] = [];
		for (let i = 0; i < 10; i++) {
			runs.push(run(`Left line ${i} words`, 50, 100 + i * 14));
			runs.push(run(`Right line ${i} words`, 330, 100 + i * 14));
		}
		const cols = splitColumns(groupLines(runs), 600);
		expect(cols).toHaveLength(2);
		expect(cols[0]!.every((l) => l.x < 300)).toBe(true);
		const md = blocksToMarkdown(buildBlocks([{ width: 600, height: 800, runs }]));
		expect(md.indexOf('Left line 9')).toBeLessThan(md.indexOf('Right line 0'));
	});

	it('multiplies matrices like pdf.js', () => {
		expect(multiply([1, 0, 0, -1, 0, 800], [12, 0, 0, 12, 72, 700])).toEqual([12, 0, 0, -12, 72, 100]);
	});
});

describe('docx', () => {
	it('writes headings, lists, tables and links as Word structures', async () => {
		const blob = await blocksToDocx(buildBlocks([report]), { pageWidth: 612, pageHeight: 792 });
		const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
		const xml = strFromU8(parts['word/document.xml']!);
		expect(xml).toContain('w:val="Heading1"');
		expect(xml).toContain('Quarterly Report');
		expect(xml).toContain('<w:tbl>');
		expect(xml).toContain('Chennai');
		expect(xml).toContain('<w:hyperlink');
		expect(xml).toContain('w:w="12240"');
		expect(parts['word/numbering.xml']).toBeDefined();
	});
});
