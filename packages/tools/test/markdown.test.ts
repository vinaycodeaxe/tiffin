import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { blocksToDocx } from '../src/lib/docx';
import { countWords, htmlToMarkdown, markdownToBlocks, renderMarkdown } from '../src/lib/markdown';
import { blocksToMarkdown } from '../src/lib/pdf-layout';

const DOC = `# Trip plan

Leave **early** on *Friday* — see [the map](https://example.org/map) and \`route.txt\`.
Line two after a break.

- Pack bags
  - Chargers
- [x] Book tickets

1. Delhi
2. Agra

> Travel light.

| City | Days |
| --- | --- |
| Delhi | 2 |
| Agra | 1 |

\`\`\`
npm run trip
\`\`\`

---
`;

describe('Markdown to document blocks', () => {
	it('keeps headings, emphasis, code and links', async () => {
		const blocks = await markdownToBlocks(DOC);
		expect(blocks[0]).toEqual({ kind: 'heading', level: 1, spans: [{ text: 'Trip plan' }] });
		const para = blocks[1]!;
		expect(para.kind).toBe('paragraph');
		const spans = para.kind === 'paragraph' ? para.spans : [];
		expect(spans).toContainEqual({ text: 'early', bold: true });
		expect(spans).toContainEqual({ text: 'Friday', italic: true });
		expect(spans).toContainEqual({ text: 'the map', link: 'https://example.org/map' });
		expect(spans).toContainEqual({ text: 'route.txt', code: true });
	});

	it('flattens nested lists and marks tasks', async () => {
		const lists = (await markdownToBlocks(DOC)).filter((b) => b.kind === 'list');
		expect(lists.map((l) => (l.kind === 'list' ? [l.ordered, l.items.map((i) => i.map((s) => s.text).join(''))] : null))).toEqual([
			[false, ['Pack bags', '– Chargers', '☑ Book tickets']],
			[true, ['Delhi', 'Agra']]
		]);
	});

	it('turns quotes, tables, code and rules into their own blocks', async () => {
		const blocks = await markdownToBlocks(DOC);
		expect(blocks).toContainEqual({ kind: 'quote', spans: [{ text: 'Travel light.' }] });
		expect(blocks).toContainEqual({ kind: 'table', rows: [['City', 'Days'], ['Delhi', '2'], ['Agra', '1']] });
		expect(blocks).toContainEqual({ kind: 'code', text: 'npm run trip' });
		expect(blocks.at(-1)).toEqual({ kind: 'rule' });
	});

	it('makes a Word file with the headings, links, line breaks and table', async () => {
		const blob = await blocksToDocx(await markdownToBlocks(`# Notes\n\nOne  \ntwo [site](https://example.org)\n\n| A | B |\n| - | - |\n| 1 | 2 |\n`), { title: 'Notes' });
		const xml = strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['word/document.xml']!);
		expect(xml).toContain('Heading1');
		expect(xml).toContain('<w:br/>');
		expect(xml).toContain('w:hyperlink');
		expect(xml).toMatch(/<w:tbl>[\s\S]*>1<[\s\S]*>2</);
	});
});

describe('rendering', () => {
	it('renders GitHub-flavoured tables and task lists', async () => {
		const html = await renderMarkdown('| a | b |\n| - | - |\n| 1 | 2 |\n\n- [ ] todo\n');
		expect(html).toContain('<table>');
		expect(html).toMatch(/<input[^>]*type="checkbox"/);
	});

	it('can move headings down a level for showing inside a page', async () => {
		expect(await renderMarkdown('# Title\n\n###### Small\n', { headingOffset: 1 })).toBe('<h2 class="md-h1">Title</h2>\n<h6 class="md-h6">Small</h6>\n');
	});

	it('counts words, not markup', () => {
		expect(countWords('# Hello world\n\n- **one** two\n\n```\nnot counted\n```\n')).toBe(4);
	});
});

describe('HTML to Markdown', () => {
	it('converts structure and drops scripts and styles', async () => {
		const md = await htmlToMarkdown(
			'<style>p{}</style><h2>Menu</h2><p>Hot <b>tea</b> and <i>samosa</i>, <a href="https://example.org">order</a>.</p><ul><li>One</li><li>Two</li></ul><pre><code>x = 1</code></pre><p><del>old</del></p><script>alert(1)</script>'
		);
		expect(md).toBe('## Menu\n\nHot **tea** and *samosa*, [order](https://example.org).\n\n-   One\n-   Two\n\n```\nx = 1\n```\n\n~~old~~\n');
	});

	it('writes tables as pipe tables', async () => {
		const md = await htmlToMarkdown('<table><tr><th>City</th><th>Pin</th></tr><tr><td>Pune</td><td>411001</td></tr></table>');
		expect(md).toBe('| City | Pin |\n| --- | --- |\n| Pune | 411001 |\n');
	});

	it('writes cells that read back as they were, also with bars and backslashes', async () => {
		const rows = [['Folder', 'Choice'], ['\\\\server\\_new', 'a\\|b'], ['C:\\', 'a | b']];
		const html = `<table>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`;
		for (const md of [await htmlToMarkdown(html), blocksToMarkdown([{ kind: 'table', rows }])]) expect(await markdownToBlocks(md)).toEqual([{ kind: 'table', rows }]);
	});
});
