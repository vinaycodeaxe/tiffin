/** Markdown for the Markdown studio: rendering, Word export (as document blocks) and HTML → Markdown. */
import type { Token, Tokens } from 'marked';
import type { Block, Span } from './pdf-layout';

type Style = Omit<Span, 'text'>;

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m);
const stripTags = (html: string) => {
	// No tag ends after the last >, so there's no need to look for one from every < there.
	const end = html.lastIndexOf('>') + 1;
	return decode(html.slice(0, end).replace(/<[^>]*>/g, '') + html.slice(end));
};

/**
 * Markdown → HTML (GitHub-flavoured). The result still needs sanitising before it goes into a page.
 * `headingOffset` moves headings down a level or more (keeping the original level as an `md-hN` class), for
 * showing a document inside a page that has its own `h1`.
 */
export async function renderMarkdown(md: string, opts: { headingOffset?: number } = {}): Promise<string> {
	const { Marked } = await import('marked');
	const marked = new Marked({ gfm: true, async: false });
	const offset = opts.headingOffset ?? 0;
	if (offset)
		marked.use({
			renderer: {
				heading({ tokens, depth }) {
					const level = Math.min(6, depth + offset);
					return `<h${level} class="md-h${depth}">${this.parser.parseInline(tokens)}</h${level}>\n`;
				}
			}
		});
	return marked.parse(md) as string;
}

function inline(tokens: Token[] | undefined, style: Style = {}): Span[] {
	const out: Span[] = [];
	for (const t of tokens ?? []) {
		switch (t.type) {
			case 'strong':
				out.push(...inline((t as Tokens.Strong).tokens, { ...style, bold: true }));
				break;
			case 'em':
				out.push(...inline((t as Tokens.Em).tokens, { ...style, italic: true }));
				break;
			case 'codespan':
				out.push({ ...style, code: true, text: decode((t as Tokens.Codespan).text) });
				break;
			case 'link':
				out.push(...inline((t as Tokens.Link).tokens, { ...style, link: (t as Tokens.Link).href }));
				break;
			case 'image': {
				const alt = (t as Tokens.Image).text;
				out.push({ ...style, italic: true, text: alt ? `[${alt}]` : '[picture]' });
				break;
			}
			case 'br':
				out.push({ ...style, text: '\n' });
				break;
			case 'html':
				out.push({ ...style, text: stripTags((t as Tokens.HTML).text) });
				break;
			case 'text': {
				const text = t as Tokens.Text;
				if (text.tokens?.length) out.push(...inline(text.tokens, style));
				else out.push({ ...style, text: decode(text.text) });
				break;
			}
			default:
				if ('tokens' in t && Array.isArray(t.tokens)) out.push(...inline(t.tokens as Token[], style));
				else if ('text' in t && typeof t.text === 'string') out.push({ ...style, text: decode(t.text) });
		}
	}
	return out.filter((s) => s.text);
}

const plain = (tokens: Token[] | undefined) =>
	inline(tokens)
		.map((s) => s.text)
		.join('');

/** A list's items, with nested lists flattened in after their parent and marked with a dash. */
function listItems(list: Tokens.List, depth = 0): Span[][] {
	const items: Span[][] = [];
	for (const item of list.items) {
		const spans: Span[] = [];
		const nested: Span[][] = [];
		for (const t of item.tokens) {
			if (t.type === 'list') nested.push(...listItems(t as Tokens.List, depth + 1));
			else if (t.type === 'checkbox') continue;
			else spans.push(...(t.type === 'paragraph' || t.type === 'text' ? inline((t as Tokens.Text).tokens ?? [t]) : inline([t])));
		}
		const prefix = (depth ? '– ' : '') + (item.task ? (item.checked ? '☑ ' : '☐ ') : '');
		if (prefix) spans.unshift({ text: prefix });
		items.push(spans, ...nested);
	}
	return items;
}

/** Markdown → document blocks, for Word export with `blocksToDocx`. */
export async function markdownToBlocks(md: string): Promise<Block[]> {
	const { marked } = await import('marked');
	const blocks: Block[] = [];
	const walk = (tokens: Token[]) => {
		for (const t of tokens) {
			switch (t.type) {
				case 'heading': {
					const h = t as Tokens.Heading;
					blocks.push({ kind: 'heading', level: Math.min(6, Math.max(1, h.depth)) as 1 | 2 | 3 | 4 | 5 | 6, spans: inline(h.tokens) });
					break;
				}
				case 'paragraph':
					blocks.push({ kind: 'paragraph', spans: inline((t as Tokens.Paragraph).tokens) });
					break;
				case 'blockquote': {
					const lines = (t as Tokens.Blockquote).tokens.filter((x) => x.type !== 'space');
					const spans = lines.flatMap((x, i) => [...(i ? [{ text: '\n' }] : []), ...('tokens' in x && Array.isArray(x.tokens) ? inline(x.tokens as Token[]) : inline([x]))]);
					blocks.push({ kind: 'quote', spans });
					break;
				}
				case 'list': {
					const list = t as Tokens.List;
					blocks.push({ kind: 'list', ordered: list.ordered, items: listItems(list) });
					break;
				}
				case 'code':
					blocks.push({ kind: 'code', text: (t as Tokens.Code).text });
					break;
				case 'table': {
					const table = t as Tokens.Table;
					blocks.push({ kind: 'table', rows: [table.header.map((c) => plain(c.tokens)), ...table.rows.map((r) => r.map((c) => plain(c.tokens)))] });
					break;
				}
				case 'hr':
					blocks.push({ kind: 'rule' });
					break;
				case 'html': {
					const text = stripTags((t as Tokens.HTML).text).trim();
					if (text) blocks.push({ kind: 'paragraph', spans: [{ text }] });
					break;
				}
				case 'space':
				case 'def':
					break;
				default:
					if ('tokens' in t && Array.isArray(t.tokens)) blocks.push({ kind: 'paragraph', spans: inline(t.tokens as Token[]) });
			}
		}
	};
	walk(marked.lexer(md, { gfm: true }));
	return blocks;
}

const importTurndown = () => import('turndown');
let turndown: ReturnType<typeof importTurndown> | null = null;

/**
 * turndown checks when it loads whether DOMParser can parse '' — a plain string, which a page enforcing Trusted
 * Types refuses (and reports). Answer just that probe with an empty document; nodes are what it gets from us.
 */
function loadTurndown(): ReturnType<typeof importTurndown> {
	turndown ??= (async () => {
		const proto = typeof DOMParser === 'undefined' ? null : DOMParser.prototype;
		const parse = proto?.parseFromString;
		if (proto && parse) {
			proto.parseFromString = function (this: DOMParser, html, type) {
				return html === '' ? document.implementation.createHTMLDocument('') : parse.call(this, html, type);
			} as typeof parse;
		}
		try {
			return await importTurndown();
		} finally {
			if (proto && parse) proto.parseFromString = parse;
		}
	})();
	return turndown;
}

/**
 * HTML → Markdown with turndown (MIT), GitHub-flavoured: fenced code, `-` bullets, `#` headings and pipe tables.
 * Pass a parsed (and sanitised) node in the browser, where parsing a string would need a Trusted Types policy.
 */
export async function htmlToMarkdown(html: string | Node): Promise<string> {
	const { default: TurndownService } = await loadTurndown();
	const service = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', hr: '---' });
	service.remove(['script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link']);
	service.addRule('strikethrough', {
		filter: ['del', 's'],
		replacement: (content) => `~~${content}~~`
	});
	service.addRule('table', {
		filter: 'table',
		replacement: (_content, node) => {
			const rows = Array.from((node as HTMLTableElement).querySelectorAll('tr')).map((tr) =>
				Array.from(tr.querySelectorAll('th, td')).map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/[\\|]/g, '\\$&'))
			);
			if (!rows.length) return '';
			const cols = Math.max(...rows.map((r) => r.length));
			const line = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`;
			return `\n\n${[line(rows[0]!), line(Array(cols).fill('---')), ...rows.slice(1).map(line)].join('\n')}\n\n`;
		}
	});
	return service.turndown(html as string).trim() + '\n';
}

/** Word count for the status line. */
export function countWords(md: string): number {
	const text = md.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~[\]()|-]/g, ' ');
	return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
