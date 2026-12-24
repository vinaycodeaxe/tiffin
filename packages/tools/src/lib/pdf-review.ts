import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, sniffBlob, ToolError, type TFile } from '@tiffin/core';
import { loadUnlockedPdf, mayBeSigned, PDF_MIME, savePdf } from './pdf';
import { bytesOf, makeFile, throwIfAborted, tick, u8Part } from './util';

export interface ReviewPdf {
	file: TFile;
	doc: PDFDocument;
	signed: boolean | null;
}

// An unreadable optional PDF structure must be reported as unavailable, not as an empty result.
export function available<T>(read: () => T): T | null {
	try {
		return read();
	} catch {
		return null;
	}
}

export interface PdfLimits {
	megabytes: number;
	pages: number;
}

export async function reviewPdf(file: TFile, signal: AbortSignal, limits?: PdfLimits): Promise<ReviewPdf> {
	throwIfAborted(signal);
	if (file.blob.size > (limits?.megabytes ?? 25) * 1_000_000)
		throw new ToolError(limits ? phrase('Choose a PDF no larger than {size} MB.', { size: limits.megabytes }) : 'Choose a PDF no larger than 25 MB.');
	if (await sniffBlob(file.blob) !== PDF_MIME)
		throw new ToolError('The file contents are not PDF.', 'Export a PDF instead of renaming a file.');
	throwIfAborted(signal);
	const doc = await loadUnlockedPdf(await bytesOf(file), file.name);
	throwIfAborted(signal);
	const count = doc.getPageCount();
	if (!count || count > (limits?.pages ?? 100))
		throw new ToolError(limits ? phrase('Choose a PDF with 1 to {pages} pages.', { pages: limits.pages }) : 'Choose a PDF with 1 to 100 pages.');
	return reviewedDocument(file, doc);
}

export function reviewedDocument(file: TFile, doc: PDFDocument): ReviewPdf {
	return { file, doc, signed: available(() => mayBeSigned(doc)) };
}

export function requireEditable(pdf: ReviewPdf) {
	if (pdf.signed !== false) throw new ToolError('This PDF may be digitally signed. Check only.', 'Choose an unsigned copy to make changes.');
}

const n = PDFName.of;

/** Count file specifications, not streams. The same spec often appears in both Names and AF. */
function attachmentCount(doc: PDFDocument) {
	const files = new Set<PDFDict>();
	const seen = new Set<PDFDict>();
	function add(spec: PDFDict) {
		const embedded = spec.lookup(n('EF'), PDFDict);
		if (!embedded.keys().some((key) => embedded.lookup(key) instanceof PDFStream)) throw new Error('Unsupported file specification');
		files.add(spec);
	}
	function tree(node: PDFDict, depth: number) {
		if (seen.has(node) || depth > 32) throw new Error('Invalid name tree');
		seen.add(node);
		if (node.has(n('Kids'))) {
			const kids = node.lookup(n('Kids'), PDFArray);
			if (node.has(n('Names'))) throw new Error('Ambiguous name tree');
			for (let i = 0; i < kids.size(); i++) tree(kids.lookup(i, PDFDict), depth + 1);
		} else {
			const entries = node.lookup(n('Names'), PDFArray);
			if (entries.size() % 2) throw new Error('Incomplete name tree');
			for (let i = 1; i < entries.size(); i += 2) add(entries.lookup(i, PDFDict));
		}
	}
	function associated(dict: PDFDict) {
		if (!dict.has(n('AF'))) return;
		const af = dict.lookup(n('AF'), PDFArray);
		for (let i = 0; i < af.size(); i++) add(af.lookup(i, PDFDict));
	}
	if (doc.catalog.has(n('Names'))) {
		const names = doc.catalog.lookup(n('Names'), PDFDict);
		if (names.has(n('EmbeddedFiles'))) tree(names.lookup(n('EmbeddedFiles'), PDFDict), 0);
	}
	associated(doc.catalog);
	for (const page of doc.getPages()) {
		associated(page.node);
		if (!page.node.has(n('Annots'))) continue;
		const annotations = page.node.lookup(n('Annots'), PDFArray);
		for (let i = 0; i < annotations.size(); i++) {
			const annot = annotations.lookup(i, PDFDict);
			if (annot.lookup(n('Subtype')) === n('FileAttachment')) add(annot.lookup(n('FS'), PDFDict));
		}
	}
	return files.size;
}

function fontDetails(font: PDFDict) {
	const subtype = font.lookupMaybe(n('Subtype'), PDFName)?.decodeText();
	const descendant = font.lookupMaybe(n('DescendantFonts'), PDFArray)?.lookup(0, PDFDict);
	const base = font.lookupMaybe(n('BaseFont'), PDFName) ?? descendant?.lookupMaybe(n('BaseFont'), PDFName);
	const descriptor = (descendant ?? font).lookupMaybe(n('FontDescriptor'), PDFDict);
	const embedded = available(() => {
		if (subtype === 'Type3') return font.has(n('CharProcs')) ? true : null;
		if (subtype === 'Type0' && !descendant) return null;
		if (!descriptor) return subtype ? false : null;
		for (const key of ['FontFile', 'FontFile2', 'FontFile3']) {
			if (descriptor.has(n(key))) return descriptor.lookup(n(key)) instanceof PDFStream ? true : null;
		}
		return false;
	});
	return { name: base?.decodeText(), subtype, embedded };
}

function resourceFonts(doc: PDFDocument) {
	const fonts = new Set<PDFDict>();
	const seen = new Set<PDFDict>();
	function collect(resources: PDFDict, depth: number) {
		if (seen.has(resources)) return;
		if (depth > 32) throw new Error('Too many nested forms');
		seen.add(resources);
		if (resources.has(n('Font'))) {
			const dict = resources.lookup(n('Font'), PDFDict);
			for (const key of dict.keys()) fonts.add(dict.lookup(key, PDFDict));
		}
		if (!resources.has(n('XObject'))) return;
		const objects = resources.lookup(n('XObject'), PDFDict);
		for (const key of objects.keys()) {
			const { dict } = objects.lookup(key, PDFStream);
			if (dict.lookup(n('Subtype')) === n('Form') && dict.has(n('Resources')))
				collect(dict.lookup(n('Resources'), PDFDict), depth + 1);
		}
	}
	for (const page of doc.getPages()) {
		const ref = page.node.getInheritableAttribute(n('Resources'));
		if (ref) collect(doc.context.lookup(ref, PDFDict), 0);
		else if (page.node.Contents()) throw new Error('Page resources unavailable');
	}
	return [...fonts].map(fontDetails);
}

export function inspectPdf({ doc, signed }: ReviewPdf) {
	return {
		signed,
		properties: {
			Title: available(() => doc.getTitle()),
			Author: available(() => doc.getAuthor()),
			Subject: available(() => doc.getSubject()),
			Keywords: available(() => doc.getKeywords()),
			Creator: available(() => doc.getCreator()),
			Producer: available(() => doc.getProducer()),
			Created: available(() => doc.getCreationDate()?.toISOString()),
			Modified: available(() => doc.getModificationDate()?.toISOString())
		},
		attachments: available(() => attachmentCount(doc)),
		fonts: available(() => resourceFonts(doc)),
		pages: doc.getPages().map((p) => ({
			rotation: available(() => p.getRotation().angle),
			unit: available(() => p.node.lookupMaybe(n('UserUnit'), PDFNumber)?.asNumber() ?? 1),
			boxes: {
				MediaBox: available(() => p.getMediaBox()),
				CropBox: available(() => p.getCropBox()),
				TrimBox: available(() => p.getTrimBox()),
				BleedBox: available(() => p.getBleedBox()),
				ArtBox: available(() => p.getArtBox())
			}
		}))
	};
}

function streams(page: PDFPage) {
	const contents = page.node.Contents();
	if (!contents) return [];
	if (contents instanceof PDFStream) return [contents];
	return Array.from({ length: contents.size() }, (_, i) => contents.lookup(i, PDFStream));
}

/** Reopen the written page tree. References distinguish even otherwise identical blank sheets. */
export async function checkedPdf(doc: PDFDocument, order: PDFPage[], name: string, signal: AbortSignal) {
	throwIfAborted(signal);
	const bytes = await savePdf(doc);
	throwIfAborted(signal);
	const reopened = await loadUnlockedPdf(bytes, name);
	const mismatch = () => new ToolError('The saved PDF did not match the preview. No file was downloaded.');
	if (reopened.getPageCount() !== order.length) throw mismatch();
	for (const [index, expected] of order.entries()) {
		if (index % 10 === 0) await tick();
		throwIfAborted(signal);
		const actual = reopened.getPage(index);
		if (actual.ref.toString() !== expected.ref.toString() || actual.getRotation().angle !== expected.getRotation().angle) throw mismatch();
		for (const box of ['getMediaBox', 'getCropBox'] as const) {
			const a = actual[box]();
			const b = expected[box]();
			if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) throw mismatch();
		}
		const before = streams(expected);
		const after = streams(actual);
		if (before.length !== after.length) throw mismatch();
		for (const [i, stream] of before.entries()) {
			const a = stream.getContents();
			const b = after[i]!.getContents();
			if (a.length !== b.length) throw mismatch();
			for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) throw mismatch();
		}
	}
	return makeFile(name, PDF_MIME, u8Part(bytes));
}
