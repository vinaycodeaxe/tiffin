/** The differences between two Word documents as one web page that opens and prints anywhere. */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { htmlEncode } from './codec';
import type { Compared, ComparedCell, Comparison, FormatChange, PartName, Piece, Status } from './word-compare';

export type Translate = (message: UiMessage) => string;

export const PART_NAMES: Record<PartName, UiMessage> = { body: uiLabel('Main text'), notes: uiLabel('Footnotes and endnotes'), headers: uiLabel('Headers'), footers: uiLabel('Footers') };
export const STATUS_NAMES: Record<Exclude<Status, 'same'>, UiMessage> = {
	changed: uiLabel('Changed'), added: uiLabel('Added'), removed: uiLabel('Removed'), 'moved-away': uiLabel('Moved from here'), 'moved-here': uiLabel('Moved here'), format: uiLabel('Formatting only')
};

const PROPERTIES: Record<string, UiMessage> = {
	link: uiLabel('Link address'), style: uiLabel('Style'), align: uiLabel('Alignment'), font: uiLabel('Font'), size: uiLabel('Font size'), colour: uiLabel('Text colour'), highlight: uiLabel('Highlight'), shading: uiLabel('Background colour'),
	bold: uiLabel('Bold'), italic: uiLabel('Italic'), underline: uiLabel('Underline'), strike: uiLabel('Strikethrough'), capitals: uiLabel('All capitals'), smallcaps: uiLabel('Small capitals'), hidden: uiLabel('Hidden text'), position: uiLabel('Superscript or subscript'),
	list: uiLabel('List or numbering'), indent: uiLabel('Indentation'), space: uiLabel('Paragraph spacing')
};
const ALIGNMENTS: Record<string, UiMessage> = { '': uiLabel('start'), left: uiLabel('left'), right: uiLabel('right'), center: uiLabel('centre'), both: uiLabel('justified'), distribute: uiLabel('justified') };
const TOGGLES = new Set(['bold', 'italic', 'underline', 'strike', 'capitals', 'smallcaps', 'hidden', 'position']);
/** Their values are in units nobody uses, so only say that they changed. */
const UNITLESS = new Set(['list', 'indent', 'space']);

const short = (text: string) => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

/** Each change in words, such as "Font size: 11 → 12". */
export function formatTexts(changes: readonly FormatChange[], t: Translate): string[] {
	const texts = changes.map(({ property, from, to, text }) => {
		const kind = property.split('-')[0]!;
		const name = t(PROPERTIES[kind] ?? property);
		if (property === 'link-new') return `${name}: ${to} (“${short(text!)}”)`;
		const value = (raw: string) => {
			if (kind === 'align') return t(ALIGNMENTS[raw] ?? raw);
			if (!raw) return t(kind === 'link' || kind === 'shading' ? uiLabel('none') : uiLabel('automatic'));
			return kind === 'colour' || kind === 'shading' ? `#${raw}` : raw;
		};
		const what = UNITLESS.has(kind)
			? name
			: TOGGLES.has(kind) && (!from || !to)
				? t(to ? phrase('{property} added', { property: name }) : phrase('{property} removed', { property: name }))
				: TOGGLES.has(kind) ? name : `${name}: ${value(from)} → ${value(to)}`;
		return text ? `${what} (“${short(text)}”)` : what;
	});
	return [...new Set(texts)];
}

/** Pieces next to each other that are all hidden or struck out, or all not. A change inside such a sentence doesn't split it. */
export function passages(pieces: readonly Piece[]): { hidden: boolean; struck: boolean; pieces: Piece[] }[] {
	const out: { hidden: boolean; struck: boolean; pieces: Piece[] }[] = [];
	for (const piece of pieces) {
		const top = out.at(-1);
		const [hidden, struck] = [!!piece.hidden, !!piece.struck];
		if (top?.hidden === hidden && top.struck === struck) top.pieces.push(piece);
		else out.push({ hidden, struck, pieces: [piece] });
	}
	return out;
}

/** What is counted in an entry: the paragraph itself, or each row of a table. */
export function countedIn(block: Compared): { status: Status; formats: readonly FormatChange[] }[] {
	if (block.kind === 'text') return [block];
	const moved = block.status === 'moved-here' || block.status === 'moved-away';
	return block.rows.map((row) => ({ status: moved ? block.status : row.status, formats: row.cells.flatMap((cell) => cell.formats) }));
}

/** What to say in front of a passage that doesn't read like the rest. */
export const passageNames = ({ hidden, struck }: { hidden: boolean; struck: boolean }): UiMessage[] => [...(hidden ? [uiLabel('hidden')] : []), ...(struck ? [uiLabel('struck out')] : [])];

/** How the comparison treats what isn't plain text. Shown with every result, so that nobody takes silence for "no change". */
export function comparisonNotes({ parts, first, second, embedded }: Comparison, changes: 'accept' | 'reject'): UiMessage[] {
	const texts = parts.flatMap((part) => part.blocks).flatMap((block) => (block.kind === 'text' ? [block.pieces] : block.rows.flatMap((row) => row.cells.map((cell) => cell.pieces))));
	const hidden = texts.flatMap(passages).filter((passage) => passage.hidden).length;
	const tracked = first.tracked.text + second.tracked.text;
	const comments = first.comments + second.comments;
	return [
		!tracked
			? uiLabel('Neither document has tracked changes to its text.')
			: changes === 'accept'
				? phrase('Tracked changes ({first} in the first document, {second} in the second) were compared as if they had been accepted.', { first: first.tracked.text, second: second.tracked.text })
				: phrase('Tracked changes ({first} in the first document, {second} in the second) were compared as if they had been rejected.', { first: first.tracked.text, second: second.tracked.text }),
		comments ? phrase('Comments aren’t compared. The first document has {first}, the second {second}.', { first: first.comments, second: second.comments }) : uiLabel('Neither document has comments.'),
		...(hidden ? [phrase('{count} piece(s) of hidden text are included, and marked as hidden.', { count: hidden })] : []),
		uiLabel('Formatting is compared for the words that both documents have. Borders, page layout, drawn lines and shapes without text, the insides of pictures and links to places inside a document aren’t compared.'),
		...(embedded ? [uiLabel('Other files inside the documents are only compared as a whole, not by what is in them.')] : []),
		uiLabel('Extra spaces, empty paragraphs, tables of contents, automatic numbers and straight or curly quotes don’t count as changes.')
	];
}

const CSS = `:root{color-scheme:light dark;--line:#c9ced6;--soft:#5b6472;--add:#0b5c2b;--add-bg:#dcf5e4;--del:#9b1c1c;--del-bg:#fde3e1;--note:#7a4a00;--note-bg:#fff1d6}
@media (prefers-color-scheme:dark){:root{--line:#3d4552;--soft:#a6afbd;--add:#8fe3ad;--add-bg:#123621;--del:#ffb3ad;--del-bg:#47191a;--note:#ffd591;--note-bg:#3b2a0a}}
@media print{:root{color-scheme:light;--line:#c9ced6;--soft:#444;--add:#0b5c2b;--add-bg:#dcf5e4;--del:#9b1c1c;--del-bg:#fde3e1;--note:#7a4a00;--note-bg:#fff1d6}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
body{font:16px/1.55 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:24px 16px;overflow-wrap:anywhere}
h1{font-size:1.6em;line-height:1.25}h2{font-size:1.25em;margin-top:2em;border-bottom:1px solid var(--line)}
ins{color:var(--add);background:var(--add-bg);text-decoration:underline}del{color:var(--del);background:var(--del-bg);text-decoration:line-through}del+ins{margin-inline-start:3px}
.block{margin:.6em 0;padding:.1em 0 .1em 12px;border-inline-start:3px solid transparent;white-space:pre-line}.block.added{border-color:var(--add)}.block.removed{border-color:var(--del)}.block.changed,.block.moved-away,.block.moved-here,.block.format{border-color:var(--note)}
.tag{display:block;font-size:.75em;font-weight:600;color:var(--soft)}.formats{margin:.2em 0;padding-inline-start:1.2em;font-size:.85em;color:var(--note)}
.hid{border-bottom:1px dotted var(--soft)}.h{font-weight:700}table{border-collapse:collapse;width:100%;margin:.6em 0}td{border:1px solid var(--line);padding:4px 8px;vertical-align:top;white-space:pre-line}tr.added td,td.added{background:var(--add-bg)}tr.removed td,td.removed{background:var(--del-bg)}td.format{background:var(--note-bg)}
details{color:var(--soft);margin:.6em 0}summary{cursor:pointer}ul.facts{padding-inline-start:1.2em}.scroll{overflow-x:auto}`;

export function wordReport(result: Comparison, names: { first: string; second: string }, options: { changes: 'accept' | 'reject'; lang: string; dir: 'ltr' | 'rtl' }, t: Translate): string {
	const marked = (list: readonly Piece[]) =>
		list.map(({ text, kind }) => (kind === 'added' ? `<ins>${htmlEncode(text)}</ins>` : kind === 'removed' ? `<del>${htmlEncode(text)}</del>` : htmlEncode(text))).join('');
	const pieces = (list: readonly Piece[]) =>
		passages(list).map((passage) => {
			const names = passageNames(passage).map((name) => htmlEncode(t(name)));
			return names.length ? `<span class="hid">[${names.join(', ')}: ${marked(passage.pieces)}]</span>` : marked(passage.pieces);
		}).join('');
	const formats = (list: readonly FormatChange[]) => (list.length ? `<ul class="formats">${formatTexts(list, t).map((text) => `<li dir="auto">${htmlEncode(text)}</li>`).join('')}</ul>` : '');
	const tag = (status: Status) => (status === 'same' ? '' : `<span class="tag">${htmlEncode(t(STATUS_NAMES[status]))}</span>`);
	const cell = ({ status, pieces: list, formats: looks }: ComparedCell) => `<td class="${status}" dir="auto">${pieces(list)}${formats(looks)}</td>`;
	const block = (item: Compared) =>
		item.kind === 'table'
			? `<div class="block ${item.status}">${tag(item.status)}<div class="scroll"><table>${item.rows.map((row) => `<tr class="${row.status}">${row.cells.map(cell).join('')}</tr>`).join('')}</table></div></div>`
			: `<div class="block ${item.status}${item.heading ? ' h' : ''}">${tag(item.status)}<div dir="auto">${item.label ? `${htmlEncode(item.label)} ` : ''}${pieces(item.pieces)}</div>${formats(item.formats)}</div>`;
	const part = (blocks: readonly Compared[]) => {
		let out = '';
		for (let i = 0; i < blocks.length; ) {
			if (blocks[i]!.status !== 'same') {
				out += block(blocks[i++]!);
				continue;
			}
			let end = i;
			while (end < blocks.length && blocks[end]!.status === 'same') end++;
			// Keep one paragraph on each side to show where a change is.
			const [from, to] = [i ? i + 1 : i, end < blocks.length ? end - 1 : end];
			out += blocks.slice(i, Math.min(from, end)).map(block).join('');
			if (to > from) out += `<details><summary>${htmlEncode(t(phrase('{count} unchanged paragraph(s) or table(s)', { count: to - from })))}</summary>${blocks.slice(from, to).map(block).join('')}</details>`;
			out += blocks.slice(Math.max(from, to), end).map(block).join('');
			i = end;
		}
		return out;
	};
	const { counts } = result;
	const title = t(phrase('Comparison of “{first}” and “{second}”', names));
	const facts = [
		phrase('{count} changed', { count: counts.changed }), phrase('{count} added', { count: counts.added }), phrase('{count} removed', { count: counts.removed }),
		phrase('{count} moved', { count: counts.moved }), phrase('{count} with only formatting changed', { count: counts.format })
	];
	const styles = result.styles.map(({ names: used, changes }) => `<li>${htmlEncode(used.join(', '))}: ${htmlEncode(formatTexts(changes, t).join('; '))}</li>`).join('');
	return `<!doctype html>
<html lang="${options.lang}" dir="${options.dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${htmlEncode(title)}</title><style>${CSS}</style></head>
<body>
<h1>${htmlEncode(title)}</h1>
<p><ins>${htmlEncode(t(uiLabel('Only in the second document')))}</ins> · <del>${htmlEncode(t(uiLabel('Only in the first document')))}</del></p>
<ul class="facts">${facts.map((fact) => `<li>${htmlEncode(t(fact))}</li>`).join('')}</ul>
<p>${htmlEncode(t(uiLabel('Paragraphs and table rows are counted.')))}</p>
<ul class="facts">${comparisonNotes(result, options.changes).map((note) => `<li>${htmlEncode(t(note))}</li>`).join('')}</ul>
${styles ? `<h2>${htmlEncode(t(uiLabel('Styles that look different')))}</h2><ul class="facts">${styles}</ul>` : ''}
${result.parts.map(({ name, blocks }) => `<h2>${htmlEncode(t(PART_NAMES[name]))}</h2>${part(blocks)}`).join('\n')}
</body></html>
`;
}
