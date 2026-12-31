/** What Word, PowerPoint and Excel files have in common once they are read, and the parts they share. */
import { at, child, childrenOf, descendants, elements, isElement, textOf, type OfficePackage, type Xml } from './ooxml';

export interface Marks {
	bold?: boolean;
	italic?: boolean;
	strike?: boolean;
	code?: boolean;
	raised?: boolean;
	lowered?: boolean;
	/** An address, or # and the name of a place in the document. */
	link?: string;
}

/** How something looks, by property. Only read when it is asked for. */
export type Look = Readonly<Record<string, string>>;

export type Inline =
	| { kind: 'text'; text: string; marks: Marks; look?: Look }
	| { kind: 'break' }
	/** A picture inside the file, or one it only links to. Its look says whether it is hidden and where it leads. */
	| { kind: 'picture'; path?: string; url?: string; alt: string; look?: Look }
	/** Another file inside this one, or a part in another format that Word only takes in when it opens the document. */
	| { kind: 'object'; path?: string; url?: string; look?: Look }
	| { kind: 'note'; id: string; look?: Look }
	| { kind: 'math'; tex: string; block: boolean };

export interface ListPlace {
	/** From 0. */
	depth: number;
	/** As it is shown, such as "3." or "(b)". Empty for bullets. */
	label: string;
	/** For labels that are a plain number. */
	number?: number;
}

export interface Paragraph {
	kind: 'paragraph';
	inlines: Inline[];
	/** 1 to 9, or 0 for ordinary text. */
	heading: number;
	/** 'contents': a table of contents that the app made. */
	role: 'body' | 'quote' | 'code' | 'contents';
	list?: ListPlace;
	/** Names that links in the document use for this place. */
	places?: string[];
	look?: Look;
}

export interface Cell {
	blocks: Block[];
	look?: Look;
	/** Under a merged cell that starts further left or up. */
	covered?: boolean;
}

export interface TableBlock {
	kind: 'table';
	rows: Cell[][];
}

export type Block = Paragraph | TableBlock | { kind: 'rule' };

export const plain = (text: string, marks: Marks = {}): Inline => ({ kind: 'text', text, marks });
export const paragraph = (inlines: Inline[], more: Partial<Paragraph> = {}): Paragraph => ({ kind: 'paragraph', inlines, heading: 0, role: 'body', ...more });
export const tableOf = (rows: string[][]): TableBlock => ({ kind: 'table', rows: rows.map((row) => row.map((text) => ({ blocks: text ? [paragraph([plain(text)])] : [] }))) });

/** Every paragraph, also those in tables. */
export const paragraphsIn = (blocks: readonly Block[]): Paragraph[] => blocks.flatMap((block) => (block.kind === 'paragraph' ? [block] : block.kind === 'table' ? block.rows.flatMap((row) => row.flatMap((cell) => paragraphsIn(cell.blocks))) : []));

export function plainText(inlines: readonly Inline[]): string {
	return inlines.map((item) => (item.kind === 'text' ? item.text : item.kind === 'break' ? '\n' : item.kind === 'math' ? item.tex : '')).join('');
}

/** What Word adds to a description that it wrote itself. */
const BY_WORD = /(?:Description automatically generated[^\n]*|AI-generated content may be incorrect\.?)$/i;
const TAIL = 200;

/** Older versions of Word used the picture's path as its description. */
export function pictureName(node: Xml | undefined): string {
	const whole = (node?.attrs.descr || node?.attrs.title || '').trimEnd();
	const start = Math.max(0, whole.length - TAIL);
	const added = whole.slice(start).search(BY_WORD);
	const text = (added < 0 ? whole : whole.slice(0, start + added)).replace(/\s+/g, ' ').trim();
	return /^(?:[a-z]:\\|\/|file:)|\.(?:png|jpe?g|gif|bmp|tiff?|emf|wmf)$/i.test(text) ? '' : text;
}

// ── Charts and diagrams ────────────────────────────────────────────────────

/** Whether a number format shows a date. Text in quotes, such as "USD", and colours in brackets aren't part of it. */
const showsDate = (format: string) => /[dy]|m{3}/i.test(format.replace(/"[^"]*"|\[[^[\]]*\]|\\./g, ''));

/** The values behind a chart, as the file last saw them. */
export function chartBlocks(root: Xml | undefined): Block[] {
	const chart = child(root, 'c:chart');
	const read = (cache: Xml): Map<number, string> => {
		const out = new Map<number, string>();
		const dates = showsDate(textOf(child(cache, 'c:formatCode')));
		for (const point of childrenOf(cache, 'c:pt')) {
			const value = textOf(child(point, 'c:v'));
			const number = Number(value);
			const isDate = dates && number > 0 && number < 2_958_466;
			// 4.4 can be stored as 4.4000000000000004.
			const short = cache.name === 'c:numCache' && value.length > 15 && Number.isFinite(number) ? String(Number(number.toPrecision(15))) : value;
			out.set(Number(point.attrs.idx), isDate ? new Date(Date.UTC(1899, 11, 30) + Math.round(number * 86_400_000)).toISOString().slice(0, 10) : short);
		}
		return out;
	};
	const points = (node: Xml | undefined): Map<number, string> => {
		const caches = [...descendants(node, 'c:numCache'), ...descendants(node, 'c:strCache')].slice(0, 1);
		const [inner, ...outer] = (caches.length ? caches : [...descendants(node, 'c:lvl')]).map(read);
		if (!inner) return new Map();
		// A year over its quarters stands there once, for all of them.
		const above = outer.map(() => '');
		const places = new Set([inner, ...outer].flatMap((labels) => [...labels.keys()]));
		return new Map([...places].sort((a, b) => a - b).map((i) => {
			for (const [level, labels] of outer.entries()) above[level] = labels.get(i) ?? above[level]!;
			return [i, [...above].reverse().concat(inner.get(i) ?? '').filter(Boolean).join(' ')];
		}));
	};
	/** A title that someone typed, in one line, or that comes from a cell. */
	const titleOf = (node: Xml | undefined): string => {
		const title = child(node, 'c:title');
		const typed = [...descendants(title, 'a:p')].map((line) => [...descendants(line, 'a:t')].map(textOf).join(''));
		return (typed.join('').trim() ? typed : [...descendants(title, 'c:v')].map(textOf)).join(' ').replace(/\s+/g, ' ').trim();
	};
	const series = [...descendants(child(chart, 'c:plotArea'), 'c:ser')].map((node) => ({
		name: [...descendants(child(node, 'c:tx'), 'c:v')].map(textOf)[0] ?? '',
		labels: points(child(node, 'c:cat') ?? child(node, 'c:xVal')),
		values: points(child(node, 'c:val') ?? child(node, 'c:yVal'))
	}));
	const title = titleOf(chart);
	const blocks: Block[] = title ? [paragraph([plain(title, { bold: true })])] : [];
	const axes = elements(child(chart, 'c:plotArea')).filter(({ name }) => /^c:(?:cat|date|val|ser)Ax$/.test(name)).map(titleOf).filter(Boolean);
	if (axes.length) blocks.push(paragraph([plain(axes.join(' · '))]));
	const indexes = [...new Set(series.flatMap(({ labels, values }) => [...labels.keys(), ...values.keys()]))].sort((a, b) => a - b).slice(0, 2000);
	// Series usually share their labels. In a scatter chart each can have its own.
	const labelled = series.filter(({ labels }) => labels.size);
	const shared = labelled.every(({ labels }) => indexes.every((i) => (labels.get(i) ?? '') === (labelled[0]!.labels.get(i) ?? '')));
	const columns = shared
		? [{ name: '', values: new Map(indexes.map((i) => [i, labelled[0]?.labels.get(i) || String(i + 1)])) }, ...series]
		: series.flatMap(({ name, labels, values }) => [{ name: `${name} (x)`, values: labels }, { name, values }]);
	if (indexes.length) blocks.push(tableOf([columns.map(({ name }) => name), ...indexes.map((i) => columns.map(({ values }) => values.get(i) ?? ''))]));
	return blocks;
}

/** The text of a SmartArt diagram, as the list it was made from. */
export function diagramBlocks(root: Xml | undefined): Block[] {
	const points = new Map(childrenOf(child(root, 'dgm:ptLst'), 'dgm:pt').map((point) => [point.attrs.modelId, point]));
	const inside = new Map<string, { id: string; order: number }[]>();
	for (const { attrs } of childrenOf(child(root, 'dgm:cxnLst'), 'dgm:cxn')) if ((attrs.type ?? 'parOf') === 'parOf') inside.set(attrs.srcId!, [...(inside.get(attrs.srcId!) ?? []), { id: attrs.destId!, order: Number(attrs.srcOrd) }]);
	const blocks: Block[] = [];
	const seen = new Set<string>();
	const visit = (id: string, depth: number) => {
		if (seen.has(id)) return;
		seen.add(id);
		const text = [...descendants(child(points.get(id), 'dgm:t'), 'a:p')].map((p) => [...descendants(p, 'a:t')].map(textOf).join('')).join(' ').trim();
		if (text) blocks.push(paragraph([plain(text)], { list: { depth, label: '' } }));
		for (const next of (inside.get(id) ?? []).sort((a, b) => a.order - b.order)) visit(next.id, text ? depth + 1 : depth);
	};
	for (const [id, point] of points) if (point.attrs.type === 'doc') visit(id!, 0);
	return blocks;
}

/** A text box holds paragraphs of its own, which are read separately. */
const TEXT_BOX = 'w:txbxContent';

/** Whatever a drawing shows that can be put into words. `part` is where its relationships are listed. */
export function drawingBlocks(node: Xml, pkg: OfficePackage, part: string): Block[] {
	const rels = pkg.rels(part);
	const find = (id: string | undefined) => pkg.xml(rels.get(id ?? '')?.target ?? '');
	return [
		...[...descendants(node, 'c:chart', TEXT_BOX)].flatMap((chart) => chartBlocks(find(chart.attrs['r:id']))),
		...[...descendants(node, 'dgm:relIds', TEXT_BOX)].flatMap((diagram) => diagramBlocks(find(diagram.attrs['r:dm'])))
	];
}

export function drawingPictures(node: Xml, pkg: OfficePackage, part: string, alt: string): Inline[] {
	const rels = pkg.rels(part);
	const out: Inline[] = [];
	for (const blip of descendants(node, 'a:blip', TEXT_BOX)) {
		const relation = rels.get(blip.attrs['r:embed'] ?? blip.attrs['r:link'] ?? '');
		if (relation) out.push(relation.external ? { kind: 'picture', url: relation.target, alt } : { kind: 'picture', path: relation.target, alt });
	}
	return out;
}

// ── Equations ──────────────────────────────────────────────────────────────

const SYMBOLS = new Map(
	(
		'α alpha β beta γ gamma δ delta ε varepsilon ϵ epsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu ν nu ξ xi π pi ρ rho σ sigma ς varsigma τ tau υ upsilon φ varphi ϕ phi χ chi ψ psi ω omega ' +
		'Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon Φ Phi Ψ Psi Ω Omega ' +
		'× times ÷ div ± pm ∓ mp · cdot ⋅ cdot ∙ bullet ∗ ast ≤ le ≥ ge ≠ ne ≈ approx ≡ equiv ∼ sim ≅ cong ∝ propto ∞ infty ∂ partial ∇ nabla ∈ in ∉ notin ⊂ subset ⊆ subseteq ∪ cup ∩ cap ∅ emptyset ∀ forall ∃ exists ¬ neg ∧ wedge ∨ vee ' +
		'→ to ← leftarrow ↔ leftrightarrow ⇒ Rightarrow ⇐ Leftarrow ⇔ Leftrightarrow ↦ mapsto … dots ⋯ cdots ⋮ vdots ⋱ ddots ∘ circ ∠ angle ⊥ perp ∥ parallel ∑ sum ∏ prod ∫ int ∬ iint ∭ iiint ∮ oint ⋃ bigcup ⋂ bigcap'
	)
		.split(' ')
		.reduce<[string, string][]>((pairs, word, i, all) => (i % 2 ? pairs : [...pairs, [word, all[i + 1]!]]), [])
);
const ACCENTS: Record<string, string> = { '\u0302': 'hat', '\u0303': 'tilde', '\u0304': 'bar', '\u0305': 'bar', '\u20d7': 'vec', '\u0307': 'dot', '\u0308': 'ddot', '\u030c': 'check', '\u0306': 'breve' };
const FUNCTIONS = /^(?:sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|arcsin|arccos|arctan|log|ln|lg|exp|lim|max|min|sup|inf|det|dim|gcd|arg|ker|deg|Pr)$/;

function texChars(text: string): string {
	let out = '';
	for (const c of text) {
		const symbol = SYMBOLS.get(c);
		if (symbol) out += `\\${symbol} `;
		else if ('#$%&_{}'.includes(c)) out += `\\${c}`;
		// Pages that show Markdown could take < and > for HTML.
		else if (c === '<' || c === '>') out += c === '<' ? '\\lt ' : '\\gt ';
		else out += c === '\\' ? '\\backslash ' : c === '~' ? '\\sim ' : c === '\u2212' ? '-' : c === '\u2061' || c === '\u2062' ? '' : /\s/.test(c) ? ' ' : c;
	}
	return out;
}

const NOTHING: ReadonlySet<string> = new Set();

/**
 * A Word equation as LaTeX. Anything unusual comes out as the text it holds. `drop`: the kinds of tracked change
 * whose text isn't wanted.
 */
export function mathToTex(node: Xml | undefined, drop = NOTHING): string {
	if (!node || drop.has(node.name)) return '';
	const tex = (item: Xml | undefined) => mathToTex(item, drop);
	const of = (name: string) => tex(child(node, name)).trim();
	const all = () => node.children.filter(isElement).map(tex).join('');
	// A fraction or root can be deleted on its own, which leaves what was in it.
	if (elements(at(node, `${node.name}Pr`, 'm:ctrlPr')).some(({ name }) => drop.has(name)) || elements(at(node, `${node.name}Pr`, 'm:ctrlPr', 'w:rPr')).some(({ name }) => drop.has(name))) return all();
	const setting = (name: string, own = 'm:val') => at(node, `${node.name}Pr`, name)?.attrs[own];
	const base = () => {
		const text = of('m:e');
		return text.length > 1 && !/^\\[a-z]+$/i.test(text) && !/^\{.*\}$/.test(text) ? `{${text}}` : text;
	};
	switch (node.name) {
		case 'm:r': {
			const text = childrenOf(node, 'm:t').map(textOf).join('');
			return at(node, 'm:rPr', 'm:nor') && /[a-z]{2}/i.test(text) ? `\\text{${text.replace(/[{}\\$]/g, '').replace(/</g, '\\textless ').replace(/>/g, '\\textgreater ')}}` : texChars(text);
		}
		case 'm:f': {
			const kind = setting('m:type');
			if (kind === 'lin') return `${of('m:num')}/${of('m:den')}`;
			return kind === 'noBar' ? `{${of('m:num')} \\atop ${of('m:den')}}` : `\\frac{${of('m:num')}}{${of('m:den')}}`;
		}
		case 'm:sSup': return `${base()}^{${of('m:sup')}}`;
		case 'm:sSub': return `${base()}_{${of('m:sub')}}`;
		case 'm:sSubSup': return `${base()}_{${of('m:sub')}}^{${of('m:sup')}}`;
		case 'm:sPre': return `{}_{${of('m:sub')}}^{${of('m:sup')}}${base()}`;
		case 'm:rad': return of('m:deg') ? `\\sqrt[${of('m:deg')}]{${of('m:e')}}` : `\\sqrt{${of('m:e')}}`;
		case 'm:nary': {
			const sign = texChars(setting('m:chr') ?? '∫').trim();
			return `${sign}${of('m:sub') ? `_{${of('m:sub')}}` : ''}${of('m:sup') ? `^{${of('m:sup')}}` : ''} ${of('m:e')}`;
		}
		case 'm:d': {
			const edge = (c: string) => (!c ? '.' : '{}'.includes(c) ? `\\${c}` : '⟨<'.includes(c) ? '\\langle ' : '⟩>'.includes(c) ? '\\rangle ' : c);
			const [open, close] = [setting('m:begChr') ?? '(', setting('m:endChr') ?? ')'];
			return `\\left${edge(open)}${childrenOf(node, 'm:e').map((e) => tex(e).trim()).join(` \\middle${edge(setting('m:sepChr') ?? '|')} `)}\\right${edge(close)}`;
		}
		case 'm:func': {
			const name = of('m:fName').replace(/^\\text\{(.*)\}$/, '$1');
			const [, word = name, rest = ''] = /^([a-z]+)(.*)$/is.exec(name) ?? [];
			return `${FUNCTIONS.test(word) ? `\\${word}${rest}` : `\\operatorname{${name}}`} ${of('m:e')}`;
		}
		case 'm:limLow': return `${of('m:e').replace(/^\\text\{(.*)\}$/, '$1')}_{${of('m:lim')}}`;
		case 'm:limUpp': return `${of('m:e')}^{${of('m:lim')}}`;
		case 'm:m': return `\\begin{matrix} ${childrenOf(node, 'm:mr').map((row) => childrenOf(row, 'm:e').map((e) => tex(e).trim()).join(' & ')).join(' \\\\ ')} \\end{matrix}`;
		case 'm:eqArr': return `\\begin{aligned} ${childrenOf(node, 'm:e').map((e) => tex(e).trim()).join(' \\\\ ')} \\end{aligned}`;
		case 'm:acc': return `\\${ACCENTS[setting('m:chr') ?? '\u0302'] ?? 'hat'}{${of('m:e')}}`;
		case 'm:bar': return `\\${setting('m:pos') === 'top' ? 'overline' : 'underline'}{${of('m:e')}}`;
		case 'm:groupChr': return `\\${setting('m:pos') === 'top' ? 'overbrace' : 'underbrace'}{${of('m:e')}}`;
		case 'm:borderBox': return `\\boxed{${of('m:e')}}`;
		default: return node.name.endsWith('Pr') ? '' : all();
	}
}
