/**
 * Set pages (typeset.ts) as a PDF: real text in embedded fonts, links that work, and tags that give programs and
 * screen readers the order, the headings and the language.
 */
import {
	clip,
	concatTransformationMatrix,
	drawObject,
	endMarkedContent,
	endPath,
	PDFHexString,
	PDFName,
	PDFOperator,
	PDFOperatorNames,
	PDFString,
	popGraphicsState,
	pushGraphicsState,
	type PDFDocument,
	type PDFObject,
	type PDFPage,
	type PDFRef
} from '@cantoo/pdf-lib';
import { scriptsIn, type Script } from './fonts';
import type { PathStep } from './page-art';
import { inkColour, pathOperators, shapeOperators } from './page-pdf';
import { MM } from './pdf-crop';
import type { PdfTextFonts } from './pdf-text';
import { rounded, type Group, type Mark, type PathMark, type PhotoMark, type SetPage, type TextMark } from './typeset';

/** The language of text in each script, when the document's own language uses another. */
const SCRIPT_LANGUAGE: Record<Script, string> = {
	latin: 'en',
	devanagari: 'hi',
	bengali: 'bn',
	gurmukhi: 'pa',
	gujarati: 'gu',
	oriya: 'or',
	tamil: 'ta',
	telugu: 'te',
	kannada: 'kn',
	malayalam: 'ml'
};

/** The language of a line that has none of the main language's letters. */
export function otherLanguage(text: string, main: Script): string | undefined {
	const [first, ...more] = scriptsIn(text);
	return first && first !== main && !more.includes(main) ? SCRIPT_LANGUAGE[first] : undefined;
}

export interface PdfPhoto {
	jpeg: Uint8Array;
	/** What it shows, in the document's language. */
	alt: string;
}

export interface PdfDetails {
	title: string;
	/** A language tag, such as en-IN. */
	language: string;
	/** The script that language is written in. */
	script: Script;
	photo?: PdfPhoto;
}

const begin = (tag: string, properties: string) =>
	PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of(tag), properties]);

// page-pdf.ts takes millimetres.
const inMillimetres = (path: PathStep[]) => path.map(([step, ...at]) => [step, ...at.map((n) => n / MM)] as PathStep);
const shapeOf = ({ path, fill, stroke, round, width, dash }: PathMark) => ({
	path: inMillimetres(path), fill, stroke, round, width: width && width / MM, dash: dash?.map((n) => n / MM)
});

/** As PDF text, where these mean something. */
const uri = (href: string) => PDFString.of(href.replace(/[\\()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`));

/** Runs of marks that are read as one: text, a link, or something to skip. */
function runs(marks: Mark[]): { href?: string; skip: boolean; marks: Mark[] }[] {
	const out: ReturnType<typeof runs> = [];
	for (const mark of marks) {
		const skip = mark.kind === 'path';
		const href = mark.kind === 'text' ? mark.href : undefined;
		const last = out.at(-1);
		if (last && last.skip === skip && last.href === href) last.marks.push(mark);
		else out.push({ href, skip, marks: [mark] });
	}
	return out;
}

/** Draws the pages and fills in what a PDF says about itself. The caller saves the document. */
export async function typesetPdf(doc: PDFDocument, pages: SetPage[], fonts: PdfTextFonts, details: PdfDetails): Promise<void> {
	const { context, catalog } = doc;
	const n = PDFName.of;
	doc.setTitle(details.title, { showInWindowTitleBar: true });
	doc.setLanguage(details.language);
	doc.setProducer('Tiffin (on-device)');
	doc.setCreator('Tiffin');
	const picture = details.photo && (await doc.embedJpg(details.photo.jpeg));

	const tree = context.nextRef();
	const root = context.nextRef();
	const top: PDFRef[] = [];
	/** By key: a page's marked pieces in order, or the one link that an annotation belongs to. */
	const parents: (PDFRef[] | PDFRef)[] = pages.map(() => []);
	/** What each element holds. They're written at the end, when that's known. */
	const elements = new Map<PDFRef, { type: string; parent: PDFRef; kids: (PDFObject | number)[]; page?: PDFRef; alt?: string }>();
	const element = (type: string, parent: PDFRef, page?: PDFRef, alt?: string) => {
		const ref = context.nextRef();
		elements.set(ref, { type, parent, kids: [], page, alt });
		if (parent === root) top.push(ref);
		else elements.get(parent)!.kids.push(ref);
		return ref;
	};
	const known = new Map<number, PDFRef>();
	/** By their last point. The next point of the same list has the number after that, also on another page (see Flow.list). */
	const lists = new Map<number, PDFRef>();

	const paint = (page: PDFPage, mark: Mark, height: number) => {
		if (mark.kind === 'path') page.pushOperators(...shapeOperators([shapeOf(mark)], height / MM));
		else if (mark.kind === 'photo') drawPhoto(page, mark, height);
		else {
			const language = otherLanguage(mark.text, details.script);
			if (language) page.pushOperators(begin('Span', `<</Lang (${language})>>`));
			fonts.draw(page, mark.text, {
				x: mark.x, y: height - mark.y, size: mark.size, bold: mark.bold, italic: mark.italic, family: mark.family, color: inkColour(mark.colour)
			});
			if (language) page.pushOperators(endMarkedContent());
		}
	};
	const drawPhoto = (page: PDFPage, { x, y, width, height: tall, radius }: PhotoMark, height: number) => {
		if (!picture) return;
		const frame = pathOperators(inMillimetres(rounded(x, y, width, tall, radius)), height / MM);
		page.pushOperators(
			pushGraphicsState(), ...frame, clip(), endPath(),
			concatTransformationMatrix(width, 0, 0, tall, x, height - y - tall),
			drawObject(page.node.newXObject('Photo', picture.ref)), popGraphicsState()
		);
	};

	pages.forEach((sheet, index) => {
		const page = doc.addPage([sheet.width, sheet.height]);
		const here = parents[index] as PDFRef[];
		const { height } = sheet;
		page.node.set(n('StructParents'), context.obj(index));
		page.node.set(n('Tabs'), n('S'));

		const owner = (group: Group): PDFRef => {
			let ref = known.get(group.id);
			if (ref) return ref;
			if (group.role === 'LI') {
				const list = lists.get(group.id - 1) ?? element('L', root);
				lists.set(group.id, list);
				ref = element('LBody', element('LI', list));
			} else ref = element(group.role, root, undefined, group.role === 'Figure' ? details.photo?.alt : undefined);
			known.set(group.id, ref);
			return ref;
		};
		const tagged = (type: string, ref: PDFRef, marks: Mark[]) => {
			const { kids } = elements.get(ref)!;
			kids.push(context.obj({ Type: 'MCR', Pg: page.ref, MCID: here.length }));
			page.pushOperators(begin(type, `<</MCID ${here.length}>>`));
			here.push(ref);
			for (const mark of marks) paint(page, mark, height);
			page.pushOperators(endMarkedContent());
		};
		const link = (parent: PDFRef, href: string, marks: Mark[]) => {
			const ref = element('Link', parent);
			tagged('Link', ref, marks);
			const texts = marks as TextMark[];
			const contents = PDFHexString.fromText(texts.map((t) => t.text).join('').trim());
			// A link over two lines can be pressed on both, and only there.
			for (let start = 0, end = 0; start < texts.length; start = end) {
				const first = texts[start]!;
				while (texts[end]?.y === first.y) end++;
				const last = texts[end - 1]!;
				const annotation = context.register(context.obj({
					Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0], F: 4,
					Rect: [first.x, height - first.y - first.size * 0.28, last.x + last.width, height - first.y + first.size * 0.92],
					A: { Type: 'Action', S: 'URI', URI: uri(href) }, Contents: contents, StructParent: parents.length
				}));
				parents.push(ref);
				page.node.addAnnot(annotation);
				elements.get(ref)!.kids.push(context.obj({ Type: 'OBJR', Pg: page.ref, Obj: annotation }));
			}
		};

		for (const group of sheet.groups) {
			if (group.role === 'Artifact') {
				page.pushOperators(begin('Artifact', group.marks.some((m) => m.kind === 'text') ? '<</Type /Pagination>>' : '<</Type /Layout>>'));
				for (const mark of group.marks) paint(page, mark, height);
				page.pushOperators(endMarkedContent());
				continue;
			}
			const ref = owner(group);
			for (const run of runs(group.marks)) {
				if (run.skip) {
					page.pushOperators(begin('Artifact', '<</Type /Layout>>'));
					for (const mark of run.marks) paint(page, mark, height);
					page.pushOperators(endMarkedContent());
				} else if (run.href) link(ref, run.href, run.marks);
				else tagged(group.role === 'LI' ? 'LBody' : group.role, ref, run.marks);
			}
		}
	});

	for (const [ref, { type, parent, kids, alt }] of elements)
		context.assign(ref, context.obj({ Type: 'StructElem', S: type, P: parent, K: kids as never, ...(alt ? { Alt: PDFHexString.fromText(alt) } : {}) }));
	context.assign(root, context.obj({ Type: 'StructElem', S: 'Document', P: tree, K: top }));
	const numbers = parents.flatMap((entry, key) => [key, Array.isArray(entry) ? context.register(context.obj(entry)) : entry]);
	context.assign(tree, context.obj({ Type: 'StructTreeRoot', K: [root], ParentTree: context.register(context.obj({ Nums: numbers })), ParentTreeNextKey: parents.length }));
	catalog.set(n('StructTreeRoot'), tree);
	catalog.set(n('MarkInfo'), context.obj({ Marked: true }));
}
