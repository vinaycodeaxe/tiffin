import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';

/**
 * Load a PDF with friendly errors. Encrypted PDFs are decrypted when a password is given;
 * owner-only (empty user password) PDFs open without one.
 */
export async function loadPdf(bytes: Uint8Array, name: string, password?: string): Promise<PDFDocument> {
	let probe: PDFDocument;
	try {
		probe = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
	} catch {
		throw new ToolError(
			`Couldn't read “${name}” as a PDF.`,
			'The file may be damaged or not really a PDF. Try re-saving it from the app that made it.'
		);
	}
	if (!probe.isEncrypted) return probe;
	try {
		return await PDFDocument.load(bytes, { password: password ?? '', updateMetadata: false });
	} catch {
		throw new ToolError(
			`“${name}” is password-protected.`,
			password ? "That password didn't work — check it and try again." : 'Add its password in Options to open it.'
		);
	}
}

/** Remove document-info and XMP metadata (author, software, dates, etc.). */
export function stripPdfMetadata(doc: PDFDocument): void {
	doc.setTitle('');
	doc.setAuthor('');
	doc.setSubject('');
	doc.setKeywords([]);
	doc.setCreator('');
	doc.setProducer('');
	const info = doc.context.trailerInfo.Info;
	if (info) doc.context.trailerInfo.Info = undefined;
	doc.catalog.delete(PDFName.of('Metadata'));
	doc.catalog.delete(PDFName.of('PieceInfo'));
}

export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
	return doc.save({ useObjectStreams: true, addDefaultPage: false });
}

export const PDF_MIME = 'application/pdf';
