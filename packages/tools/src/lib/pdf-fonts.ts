/**
 * Whether a PDF's font is bold or italic, by its name: PDFs embed fonts without saying so any other way. PDF.js
 * only passes the names on for documents opened with `fontNames` (pdfjs.ts); without them everything looks regular.
 */
export interface FontStyle {
	/** As in the PDF, e.g. 'ABCDEF+Calibri-BoldItalic'. */
	name: string;
	/** What PDF.js says itself, about fonts that aren't embedded. */
	bold?: boolean;
	italic?: boolean;
}

/** The name without the tag of an embedded subset. */
export const bareName = (font: FontStyle) => font.name.replace(/^[A-Z]{6}\+/, '').trim();
/** 'NimbusRomNo9L-MediItal' → 'MediItal', 'HelveticaNeueLTStd-BdIt' → 'BdIt'. */
const styleOf = (font: FontStyle) => /[-,]([A-Za-z]+)$/.exec(bareName(font))?.[1] ?? '';

export const isBold = (font: FontStyle) => !!font.bold || /bold|black|heavy|demi|^(cmbx|cmssbx|sfbx|ptmb|phvb)/i.test(bareName(font)) || /^(medi(?!um)|bd|bl[kc]?(?![a-z]{3})|hv|xb)/i.test(styleOf(font));
export const isItalic = (font: FontStyle) => !!font.italic || /italic|oblique|^(cmti|cmmi|cmsl|cmbxti|sfti|ptmri|ptmbi|phvro)/i.test(bareName(font)) || /(^|[a-z])(it|ital|obl|ita)$|^i$/i.test(styleOf(font));
