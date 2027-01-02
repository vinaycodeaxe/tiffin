import type { PdfLimits } from '@tiffin/tools/lib/pdf-review';
import type { StudioComponent } from './loaders';

interface PdfTool {
	load: () => Promise<{ default: StudioComponent }>;
	/** For the front and back of a stack: one or two PDFs. */
	pair?: boolean;
	/** Instead of 25 MB and 100 pages. */
	limits?: PdfLimits;
	/** It has an invented file to try. */
	example?: boolean;
}

export const bookmarkLimits: PdfLimits = { megabytes: 100, pages: 3000 };
export const letterheadLimits: PdfLimits = { megabytes: 50, pages: 500 };

/** The tools that start with a PDF, by their `ui`: what PdfDoor.svelte shows before there is one, and where the tool is. */
export const pdfTools: Record<string, PdfTool> = {
	'pdf-inspector': {
		load: () => import('./PdfInspector.svelte'),
		limits: letterheadLimits,
		example: true
	},
	'pdf-layout': { load: () => import('./PdfLayout.svelte') },
	'pdf-images': { load: () => import('./PdfImages.svelte') },
	'pdf-reader': { load: () => import('./PdfReader.svelte') },
	'pdf-duplex': { load: () => import('./DuplexStudio.svelte'), pair: true },
	'pdf-annotator': { load: () => import('./PdfAnnotator.svelte') },
	'pdf-form-maker': { load: () => import('./PdfFormMaker.svelte'), example: true },
	'pdf-letterhead': {
		load: () => import('./PdfLetterhead.svelte'),
		limits: letterheadLimits,
		example: true
	},
	'pdf-bookmarks': {
		load: () => import('./PdfBookmarks.svelte'),
		limits: bookmarkLimits,
		example: true
	}
};

/** Context that PdfDoor.svelte sets: whether the tool opens with its example. */
export const EXAMPLE = Symbol('example');
