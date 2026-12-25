/** An email's text, for a .txt or PDF copy. Works on HTML that has already been cleaned and written out again. */
import type { EmailMessage, Person } from './email';
import type { Block, Span } from './pdf-layout';

interface Node {
	tag: string;
	attrs: string;
	children: (Node | string)[];
}

const VOID = new Set(['br', 'hr', 'img', 'input', 'col']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', apos: "'" };
const decode = (text: string) =>
	text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
		const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : NaN;
		if (!Number.isNaN(code)) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
		return ENTITIES[name!.toLowerCase()] ?? whole;
	});
const attribute = (node: Node, name: string) => decode(new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(node.attrs)?.[1] ?? '');

/** A browser writes tidy HTML: quotes around every attribute, and a closing tag for all that need one. */
function parse(html: string): Node {
	const root: Node = { tag: '', attrs: '', children: [] };
	const open = [root];
	for (const [, close, name, attrs, text] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:[^>"]|"[^"]*")*)>|<!--[\s\S]*?-->|([^<]+|<)/gi)) {
		const parent = open.at(-1)!;
		if (text !== undefined) parent.children.push(decode(text));
		else if (name === undefined) continue;
		else if (close) {
			const at = open.findLastIndex((node) => node.tag === name.toLowerCase());
			if (at > 0) open.length = at;
		} else {
			const node: Node = { tag: name.toLowerCase(), attrs: attrs!, children: [] };
			parent.children.push(node);
			if (!VOID.has(node.tag)) open.push(node);
		}
	}
	return root;
}

function* within(node: Node): Generator<Node> {
	for (const child of node.children)
		if (typeof child !== 'string') {
			yield child;
			yield* within(child);
		}
}

const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.tag === 'br' ? ' ' : node.tag === 'img' ? attribute(node, 'alt') : node.children.map(textOf).join(''));
const tidy = (text: string) => text.replace(/[\s\u00a0]+/g, ' ').trim();
const BLOCKS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'dt', 'dd', 'li', 'blockquote', 'pre', 'table', 'tr', 'td', 'th', 'tbody', 'thead', 'tfoot', 'caption', 'figure', 'figcaption', 'details', 'summary', 'hr']);

/** Newsletters are laid out with tables. Only a table of short plain cells is really one. */
function dataTable(table: Node): string[][] | null {
	const rows: string[][] = [];
	for (const node of within(table)) {
		if (['table', 'ul', 'ol', 'blockquote', 'h1', 'h2', 'h3', 'pre', 'img'].includes(node.tag)) return null;
		if (node.tag === 'tr') rows.push(node.children.filter((cell): cell is Node => typeof cell !== 'string' && (cell.tag === 'td' || cell.tag === 'th')).map((cell) => tidy(textOf(cell))));
	}
	const filled = rows.filter((row) => row.some(Boolean));
	const wide = filled.filter((row) => row.filter(Boolean).length > 1).length;
	return filled.length > 1 && wide >= filled.length / 2 && filled.every((row) => row.every((cell) => cell.length < 200)) ? filled : null;
}

export function blocksFromHtml(clean: string): Block[] {
	const blocks: Block[] = [];
	let spans: Span[] = [];
	const flush = (make: (spans: Span[]) => Block = (list) => ({ kind: 'paragraph', spans: list })) => {
		const list = trim(spans);
		spans = [];
		if (list.length) blocks.push(make(list));
	};
	const walk = (nodes: readonly (Node | string)[], style: Omit<Span, 'text'>, make?: (spans: Span[]) => Block) => {
		for (const node of nodes) {
			if (typeof node === 'string') {
				const text = node.replace(/[ \t\r\n\f\u00a0]+/g, ' ');
				if (text) spans.push({ ...style, text });
				continue;
			}
			switch (node.tag) {
				case 'br': spans.push({ text: '\n' }); continue;
				case 'hr': flush(make); blocks.push({ kind: 'rule' }); continue;
				case 'img': {
					const alt = tidy(attribute(node, 'alt'));
					if (alt) spans.push({ ...style, text: `[${alt}]` });
					continue;
				}
				case 'b': case 'strong': walk(node.children, { ...style, bold: true }, make); continue;
				case 'i': case 'em': walk(node.children, { ...style, italic: true }, make); continue;
				case 'a': {
					const link = attribute(node, 'href');
					walk(node.children, /^(?:https?|mailto|tel):/i.test(link) ? { ...style, link } : style, make);
					continue;
				}
				case 'pre': flush(make); blocks.push({ kind: 'code', text: textOf(node).replace(/^\n|\s+$/g, '') }); continue;
				case 'ul': case 'ol': {
					flush(make);
					const items = node.children.filter((item): item is Node => typeof item !== 'string' && item.tag === 'li').map((item) => {
						const from = blocks.length;
						walk(item.children, {});
						flush();
						const inner = blocks.splice(from);
						return inner.flatMap((block, i): Span[] => [...(i ? [{ text: '\n' }] : []), ...('spans' in block ? block.spans : [{ text: blocksToText([block]) }])]);
					}).filter((item) => item.length);
					if (items.length) blocks.push({ kind: 'list', ordered: node.tag === 'ol', items });
					continue;
				}
				case 'table': {
					flush(make);
					const rows = dataTable(node);
					if (rows) blocks.push({ kind: 'table', rows });
					else walk(node.children, style, make);
					flush(make);
					continue;
				}
				case 'blockquote':
					flush(make);
					walk(node.children, style, (list) => ({ kind: 'quote', spans: list }));
					flush((list) => ({ kind: 'quote', spans: list }));
					continue;
			}
			const heading = /^h([1-6])$/.exec(node.tag);
			if (BLOCKS.has(node.tag)) flush(make);
			walk(node.children, heading ? { ...style, bold: undefined } : style, make);
			if (heading) flush((list) => ({ kind: 'heading', level: Number(heading[1]) as 1, spans: list }));
			else if (BLOCKS.has(node.tag)) flush(make);
		}
	};
	walk(parse(clean).children, {});
	flush();
	return blocks;
}

/** One space between words across spans, and none around line breaks or at either end. */
function trim(spans: Span[]): Span[] {
	const out: Span[] = [];
	let end = '\n';
	for (const span of spans) {
		let text = span.text;
		if (/\s$/.test(end)) text = text.replace(/^ +/, '');
		if (text === '\n') {
			const last = out.at(-1);
			if (last) last.text = last.text.trimEnd();
		}
		if (!text) continue;
		out.push({ ...span, text });
		end = text;
	}
	while (out.length && !out.at(-1)!.text.trim()) out.pop();
	while (out.length && !out[0]!.text.trim()) out.shift();
	if (out.length) out[out.length - 1]!.text = out.at(-1)!.text.trimEnd();
	return out;
}

/** Where a link goes, after its text, unless the text already says so. */
export function spanText(spans: readonly Span[]): string {
	let out = '';
	spans.forEach((span, i) => {
		out += span.text;
		if (!span.link || spans[i + 1]?.link === span.link) return;
		let shown = '';
		for (let j = i; j >= 0 && spans[j]!.link === span.link; j--) shown = spans[j]!.text + shown;
		const target = span.link.replace(/^mailto:|^tel:/i, '');
		const plain = (text: string) => text.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
		if (!plain(shown).includes(plain(target))) out += ` (${target})`;
	});
	return out;
}

export function blocksToText(blocks: readonly Block[]): string {
	return blocks.map((block) => {
		switch (block.kind) {
			case 'heading': case 'paragraph': return spanText(block.spans);
			case 'quote': return spanText(block.spans).split('\n').map((line) => `> ${line}`).join('\n');
			case 'list': return block.items.map((item, i) => `${block.ordered ? `${i + 1}.` : '•'} ${spanText(item).replace(/\n/g, '\n  ')}`).join('\n');
			case 'table': return block.rows.map((row) => row.join(' | ')).join('\n');
			case 'code': return block.text;
			case 'rule': return '----';
			default: return '';
		}
	}).filter(Boolean).join('\n\n');
}

/** Plain text keeps its lines. A blank line starts a new paragraph. */
export function blocksFromText(text: string): Block[] {
	return text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map((part) => part.replace(/[ \t]+$/gm, '')).filter((part) => part.trim())
		.map((part) => ({ kind: 'paragraph', spans: [{ text: part.replace(/^\n+|\n+$/g, '') }] }));
}

export const personText = ({ name, address }: Person) => (name && address ? `${name} <${address}>` : name || address);

/** The moment it was sent, in this device's time zone, or the header as it was. */
export function sentText(date: string, timeZone?: string): string {
	const time = Date.parse(date);
	if (Number.isNaN(time)) return date;
	return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short', timeZone }).format(time);
}

export function detailRows(message: EmailMessage, timeZone?: string): [string, string][] {
	const list = (people: Person[]) => people.map(personText).join(', ');
	const files = message.attachments.filter((file) => !file.inline).map((file) => file.name).join(', ');
	return ([
		['From', list(message.from)], ['To', list(message.to)], ['Cc', list(message.cc)], ['Bcc', list(message.bcc)],
		['Date', message.date && sentText(message.date, timeZone)], ['Subject', message.subject], ['Attachments', files]
	] satisfies [string, string][]).filter(([, value]) => value);
}

export function emailText(message: EmailMessage, blocks: readonly Block[], timeZone?: string): string {
	const head = detailRows(message, timeZone).map(([name, value]) => `${name}: ${value.replace(/\s+/g, ' ')}`).join('\n');
	return `${head}\n\n${message.unsafeHtml || !message.text ? blocksToText(blocks) : message.text.replace(/\r\n?/g, '\n').trimEnd()}\n`;
}
