/** Reads the text, tables, pictures and speaker notes of a PowerPoint file, slide by slide. */
import { ToolError } from '@tiffin/core';
import { formatListNumber } from './list-number';
import { drawingBlocks, drawingPictures, mathToTex, paragraph, pictureName, type Block, type Cell, type Inline, type ListPlace, type Marks } from './office-blocks';
import { alternative, at, child, childrenOf, descendants, elements, textOf, type OfficePackage, type Xml } from './ooxml';

export interface Slide {
	/** From 1. */
	number: number;
	title: string;
	/** A title slide, as opposed to one with content under its title. */
	cover: boolean;
	blocks: Block[];
	notes: Block[];
	hidden: boolean;
	/** Hidden shapes, pictures and tables that were left out. */
	left: number;
}

type Found = Pick<Slide, 'title' | 'cover' | 'blocks'>;

const isOn = (value: string | undefined) => value === '1' || value === 'true';
/** Whether the eye in the Selection pane is closed for a shape. Takes its `cNvPr`. */
export const isHidden = (about: Xml | undefined) => isOn(about?.attrs.hidden);

/** Where a slide's placeholders get their bullets from: its layout, then the design behind that. */
interface Sources {
	shapes: Xml[][];
	styles: Xml | undefined;
}

const placeholder = (shape: Xml) => at(shape, 'p:nvSpPr', 'p:nvPr', 'p:ph') ?? at(shape, 'p:nvGraphicFramePr', 'p:nvPr', 'p:ph') ?? at(shape, 'p:nvPicPr', 'p:nvPr', 'p:ph');
const TITLES = new Set(['title', 'ctrTitle']);
/** Placeholders for page furniture, which would repeat on every slide. */
const FURNITURE = new Set(['dt', 'ftr', 'sldNum', 'hdr', 'sldImg']);

class SlideReader {
	private readonly layouts = new Map<string, Sources>();
	private left = 0;

	constructor(
		private readonly pkg: OfficePackage,
		private readonly hidden = false
	) {}

	private sources(slide: string): Sources {
		const layout = this.pkg.related(slide, 'slideLayout') ?? '';
		let found = this.layouts.get(layout);
		if (!found) {
			const master = this.pkg.related(layout, 'slideMaster') ?? '';
			const shapes = (path: string) => [...descendants(at(this.pkg.xml(path), 'p:cSld', 'p:spTree'), 'p:sp')];
			found = { shapes: [shapes(layout), shapes(master)], styles: child(this.pkg.xml(master), 'p:txStyles') };
			this.layouts.set(layout, found);
		}
		return found;
	}

	/** The bullet or number style of each level, from the shape outwards. */
	private bullets(shape: Xml, { shapes, styles }: Sources): (level: number) => Xml | undefined {
		const own = placeholder(shape);
		const { type, idx } = own?.attrs ?? {};
		const lists = [at(shape, 'p:txBody', 'a:lstStyle')];
		if (own)
			for (const [i, group] of shapes.entries()) {
				const same = group.find((other) => {
					const theirs = placeholder(other)?.attrs;
					if (!theirs) return false;
					return i === 0 && idx !== undefined ? theirs.idx === idx : (theirs.type ?? 'body') === (type === 'ctrTitle' ? 'title' : type === 'subTitle' ? 'body' : (type ?? 'body'));
				});
				lists.push(at(same, 'p:txBody', 'a:lstStyle'));
			}
		const kind = !own ? 'p:otherStyle' : TITLES.has(type ?? '') ? 'p:titleStyle' : 'p:bodyStyle';
		lists.push(child(styles, kind));
		return (level) => {
			for (const list of lists) {
				const found = bulletIn(child(list, `a:lvl${level + 1}pPr`));
				if (found) return found;
			}
			return undefined;
		};
	}

	text(body: Xml | undefined, part: string, bulletOf: (level: number) => Xml | undefined = () => undefined): Block[] {
		const rels = this.pkg.rels(part);
		const counts: { number: number; kind: string }[] = [];
		const out: Block[] = [];
		for (const p of childrenOf(body, 'a:p')) {
			const inlines: Inline[] = [];
			const visit = (nodes: Xml[]) => {
				for (const node of nodes) {
					const { name } = node;
					if (name === 'a:r' || name === 'a:fld') {
						const text = textOf(child(node, 'a:t'));
						if (!text) continue;
						const rPr = child(node, 'a:rPr');
						const marks: Marks = {};
						if (isOn(rPr?.attrs.b)) marks.bold = true;
						if (isOn(rPr?.attrs.i)) marks.italic = true;
						if (rPr?.attrs.strike && rPr.attrs.strike !== 'noStrike') marks.strike = true;
						const shift = Number(rPr?.attrs.baseline ?? 0);
						if (shift > 0) marks.raised = true;
						if (shift < 0) marks.lowered = true;
						const link = rels.get(child(rPr, 'a:hlinkClick')?.attrs['r:id'] ?? '');
						if (link?.external) marks.link = link.target;
						// A vertical tab is a line break within a title.
						for (const [i, line] of text.split(/[\v\n]/).entries()) {
							if (i) inlines.push({ kind: 'break' });
							if (line) inlines.push({ kind: 'text', text: line, marks });
						}
					} else if (name === 'a:br') inlines.push({ kind: 'break' });
					else if (name === 'mc:AlternateContent') visit(alternative(node).filter((item): item is Xml => typeof item !== 'string'));
					else
						for (const math of descendants(node, 'm:oMath')) {
							const tex = mathToTex(math).trim();
							if (tex) inlines.push({ kind: 'math', tex, block: false });
						}
				}
			};
			visit(elements(p));
			const pPr = child(p, 'a:pPr');
			const depth = Number(pPr?.attrs.lvl ?? 0);
			if (!inlines.some((item) => item.kind !== 'break' && !(item.kind === 'text' && !item.text.trim()))) continue;
			const bullet = bulletIn(pPr) ?? bulletOf(depth);
			let list: ListPlace | undefined;
			counts.length = Math.min(counts.length, depth + 1);
			if (bullet?.name === 'a:buAutoNum') {
				const { type = 'arabicPeriod', startAt = '1' } = bullet.attrs;
				// Another kind of number, or another first one, begins another list.
				const kind = `${type} ${startAt}`;
				const before = counts[depth];
				const number = before?.kind === kind ? before.number + 1 : Number(startAt) || 1;
				counts[depth] = { number, kind };
				list = { depth, ...autoNumber(type, number) };
			} else {
				counts.length = depth;
				if (bullet && bullet.name !== 'a:buNone') list = { depth, label: '' };
			}
			out.push(paragraph(inlines, list ? { list } : {}));
		}
		return out;
	}

	private shapes(nodes: Xml[], part: string, sources: Sources, found: Found) {
		for (const node of nodes) {
			const { name } = node;
			if (!this.hidden && /^p:(?:sp|grpSp|pic|graphicFrame)$/.test(name) && isHidden(child(elements(node)[0], 'p:cNvPr'))) {
				if (name !== 'p:sp' || textOf(child(node, 'p:txBody')).trim()) this.left++;
				continue;
			}
			if (name === 'p:grpSp') this.shapes(elements(node), part, sources, found);
			else if (name === 'mc:AlternateContent') {
				const pick = (list: (Xml | string)[]) => {
					const inner: Found = { title: '', cover: false, blocks: [] };
					this.shapes(list.filter((item): item is Xml => typeof item !== 'string'), part, sources, inner);
					return inner;
				};
				const { title, cover, blocks } = [alternative(node), child(node, 'mc:Fallback')?.children ?? []].map(pick).find((made) => made.title || made.blocks.length) ?? { title: '', cover: false, blocks: [] };
				found.title ||= title;
				found.cover ||= cover;
				found.blocks.push(...blocks);
			} else if (name === 'p:sp') {
				const type = placeholder(node)?.attrs.type;
				if (FURNITURE.has(type ?? '')) continue;
				const blocks = this.text(child(node, 'p:txBody'), part, this.bullets(node, sources));
				if (type === 'ctrTitle') found.cover = true;
				if (TITLES.has(type ?? '') && !found.title) found.title = blocks.map((block) => (block.kind === 'paragraph' ? block.inlines.map((item) => (item.kind === 'text' ? item.text : item.kind === 'math' ? `$${item.tex}$` : ' ')).join('') : '')).join(' ').replace(/\s+/g, ' ').trim();
				else found.blocks.push(...blocks);
			} else if (name === 'p:pic') {
				const about = at(node, 'p:nvPicPr', 'p:cNvPr');
				const pictures = drawingPictures(node, this.pkg, part, pictureName(about));
				if (pictures.length) found.blocks.push(paragraph(pictures));
			} else if (name === 'p:graphicFrame') {
				for (const table of descendants(node, 'a:tbl')) found.blocks.push(this.table(table, part));
				found.blocks.push(...drawingBlocks(node, this.pkg, part));
				// Embedded objects only leave a picture of themselves.
				const preview = drawingPictures(node, this.pkg, part, pictureName(at(node, 'p:nvGraphicFramePr', 'p:cNvPr')));
				if (preview.length) found.blocks.push(paragraph(preview));
			}
		}
	}

	private table(node: Xml, part: string): Block {
		return {
			kind: 'table',
			rows: childrenOf(node, 'a:tr').map((row) => childrenOf(row, 'a:tc').map((cell): Cell => (isOn(cell.attrs.hMerge) || isOn(cell.attrs.vMerge) ? { blocks: [], covered: true } : { blocks: this.text(child(cell, 'a:txBody'), part) })))
		};
	}

	slide(part: string, number: number): Slide {
		const root = this.pkg.xml(part);
		const found: Found = { title: '', cover: false, blocks: [] };
		this.left = 0;
		this.shapes(elements(at(root, 'p:cSld', 'p:spTree')), part, this.sources(part), found);
		const notesPart = this.pkg.related(part, 'notesSlide');
		const notes = notesPart ? [...descendants(at(this.pkg.xml(notesPart), 'p:cSld', 'p:spTree'), 'p:sp')].filter((shape) => (placeholder(shape)?.attrs.type ?? '') === 'body').flatMap((shape) => this.text(child(shape, 'p:txBody'), notesPart)) : [];
		return { number, ...found, notes, hidden: root?.attrs.show === '0' || root?.attrs.show === 'false', left: this.left };
	}
}

const bulletIn = (pPr: Xml | undefined) => elements(pPr).find(({ name }) => /^a:bu(?:None|Char|AutoNum|Blip)$/.test(name));

function autoNumber(type: string, number: number): Pick<ListPlace, 'label' | 'number'> {
	const format = /^alphaLc/.test(type) ? 'lowerLetter' : /^alphaUc/.test(type) ? 'upperLetter' : /^romanLc/.test(type) ? 'lowerRoman' : /^romanUc/.test(type) ? 'upperRoman' : 'decimal';
	const text = formatListNumber(number, format);
	const label = /ParenBoth$/.test(type) ? `(${text})` : /ParenR$/.test(type) ? `${text})` : /Period$/.test(type) ? `${text}.` : text;
	return format === 'decimal' ? { label, number } : { label };
}

/** The paragraphs of a text box on an Excel sheet, which are written like those on a slide. */
export const shapeText = (pkg: OfficePackage, part: string, body: Xml | undefined): Block[] => new SlideReader(pkg).text(body, part);

export function readSlides(pkg: OfficePackage, { hidden = false } = {}): Slide[] {
	const root = pkg.xml(pkg.main);
	if (root?.name !== 'p:presentation') throw new ToolError('This isn’t a PowerPoint presentation.', 'Choose a PPTX file.');
	const rels = pkg.rels(pkg.main);
	const reader = new SlideReader(pkg, hidden);
	return childrenOf(child(root, 'p:sldIdLst'), 'p:sldId')
		.map((slide) => rels.get(slide.attrs['r:id'] ?? '')?.target)
		.filter((part) => part !== undefined && pkg.has(part))
		.map((part, i) => reader.slide(part!, i + 1));
}
