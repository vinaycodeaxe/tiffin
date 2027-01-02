/** Opens a PDF for a look inside, also one that's encrypted. */
import { PDFDocument } from '@cantoo/pdf-lib';
import type { TFile } from '@tiffin/core';
import { loadPdf } from '../../lib/pdf';
import { reviewPdf, type PdfLimits, type ReviewPdf } from '../../lib/pdf-review';

/** Null when it needs a password, or another one than this. Many are encrypted and open without any. */
export async function openForCheck(file: TFile, signal: AbortSignal, limits: PdfLimits, password?: string): Promise<ReviewPdf | null> {
	let locked = false;
	try {
		return await reviewPdf(file, signal, limits, async (bytes, name) => {
			try {
				return await loadPdf(bytes, name, password);
			} catch (error) {
				locked = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }).then(({ isEncrypted }) => isEncrypted, () => false);
				throw error;
			}
		});
	} catch (error) {
		if (locked) return null;
		throw error;
	}
}
