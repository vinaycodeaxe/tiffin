import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from 'fflate';

/**
 * Page setup for Office → PDF, applied by rewriting an OpenDocument file's page layouts (styles.xml):
 * LibreOffice saves any text document or spreadsheet as ODF, the layouts are changed, and the PDF is
 * exported from that copy. Presentations have no page setup to change.
 */

export type Orientation = 'auto' | 'portrait' | 'landscape';
export type Paper = 'auto' | 'a4' | 'letter' | 'legal';
/** Spreadsheets: 'width' fits all columns on the page width, 'page' fits each sheet on one page. */
export type Fit = 'auto' | 'width' | 'page';

export interface PageSetup {
	orientation: Orientation;
	paper: Paper;
	fit: Fit;
	/** Spreadsheets: print cell gridlines. */
	gridlines: boolean;
	/** Remove page headers and footers (sources that have none, e.g. CSV, get LibreOffice's defaults). */
	noHeaders: boolean;
	/** Paper for pages without a size of their own, e.g. text or CSV files. */
	defaultPaper: 'a4' | 'letter';
	/** Apply defaultPaper to every page layout, e.g. when the source format has no page size at all. */
	forceDefaultPaper?: boolean;
}

const PAPERS = { a4: [210, 297], letter: [215.9, 279.4], legal: [215.9, 355.6] } as const;

/** Countries that use US Letter (the rest of the world uses A4). */
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'CR', 'PA', 'DO', 'PR', 'SV', 'NI', 'BO']);

/** Default paper for a BCP 47 locale such as 'en-IN' (A4) or 'en-US' (Letter). */
export function paperForLocale(locale: string | undefined): 'a4' | 'letter' {
	const region = /[-_]([A-Za-z]{2})\b/.exec(locale ?? '')?.[1]?.toUpperCase();
	return region && LETTER_REGIONS.has(region) ? 'letter' : 'a4';
}

/** Does this setup change anything for a document of this kind? */
export function changesLayout(setup: PageSetup, kind: 'text' | 'spreadsheet'): boolean {
	if (setup.orientation !== 'auto' || setup.paper !== 'auto' || setup.forceDefaultPaper) return true;
	return kind === 'spreadsheet' && (setup.fit !== 'auto' || setup.gridlines || setup.noHeaders);
}

const MM_PER: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 };

/** '8.5in' → 215.9 (mm), or null for anything else. */
export function toMm(length: string | undefined): number | null {
	const m = /^\s*(-?[\d.]+)\s*(mm|cm|in|pt|pc|px)\s*$/.exec(length ?? '');
	return m ? Number(m[1]) * MM_PER[m[2]!]! : null;
}

const fmt = (mm: number) => `${Number(mm.toFixed(2))}mm`;

/** Value of an attribute in a start tag, or undefined. */
function attr(tag: string, name: string): string | undefined {
	const m = new RegExp(`\\s${name.replace(':', '\\:')}="([^"]*)"`).exec(tag);
	return m?.[1];
}

/** Sets (or, with undefined, removes) an attribute on a start tag such as `<a b="1"/>`. */
function setAttr(tag: string, name: string, value: string | undefined): string {
	const re = new RegExp(`\\s${name.replace(':', '\\:')}="[^"]*"`);
	if (value === undefined) return tag.replace(re, '');
	if (re.test(tag)) return tag.replace(re, ` ${name}="${value}"`);
	return tag.replace(/\s*(\/?>)$/, ` ${name}="${value}"$1`);
}

/** Rewrites the page layouts and master pages of an ODF styles.xml. */
export function patchStylesXml(xml: string, setup: PageSetup, kind: 'text' | 'spreadsheet'): string {
	const sheet = kind === 'spreadsheet';
	let out = xml.replace(/<style:page-layout-properties\b[^>]*?\/?>/g, (tag) => {
		let t = tag;
		let w = toMm(attr(t, 'fo:page-width'));
		let h = toMm(attr(t, 'fo:page-height'));
		if (setup.paper !== 'auto' || setup.forceDefaultPaper || w === null || h === null) {
			const [pw, ph] = PAPERS[setup.paper === 'auto' ? setup.defaultPaper : setup.paper];
			const landscape = w !== null && h !== null && w > h;
			[w, h] = landscape ? [ph, pw] : [pw, ph];
		}
		if (setup.orientation === 'portrait' && w > h) [w, h] = [h, w];
		if (setup.orientation === 'landscape' && h > w) [w, h] = [h, w];
		t = setAttr(t, 'fo:page-width', fmt(w));
		t = setAttr(t, 'fo:page-height', fmt(h));
		t = setAttr(t, 'style:print-orientation', w > h ? 'landscape' : 'portrait');
		if (sheet) {
			if (setup.fit !== 'auto') {
				for (const a of ['style:scale-to', 'style:scale-to-pages', 'style:scale-to-X', 'style:scale-to-Y', 'loext:scale-to-X', 'loext:scale-to-Y'])
					t = setAttr(t, a, undefined);
				if (setup.fit === 'page') t = setAttr(t, 'style:scale-to-pages', '1');
				else {
					t = setAttr(t, 'style:scale-to-X', '1');
					t = setAttr(t, 'style:scale-to-Y', '0');
				}
			}
			if (setup.gridlines) {
				const print = (attr(t, 'style:print') ?? 'charts drawings objects zero-values').split(/\s+/).filter(Boolean);
				if (!print.includes('grid')) print.push('grid');
				t = setAttr(t, 'style:print', print.join(' '));
			}
		}
		return t;
	});
	if (sheet && setup.noHeaders) {
		out = out.replace(/<style:(header|footer)(-left|-first)?\b(?![-\w])[^>]*?>/g, (tag) =>
			setAttr(tag, 'style:display', 'false')
		);
	}
	return out;
}

/** An ODF package with its page layouts changed; `mimetype` stays the first, uncompressed entry. */
export function patchOdf(odf: Uint8Array, setup: PageSetup, kind: 'text' | 'spreadsheet'): Uint8Array {
	const files = unzipSync(odf);
	const styles = files['styles.xml'];
	if (!styles) throw new Error('Not an OpenDocument file (no styles.xml)');
	files['styles.xml'] = strToU8(patchStylesXml(strFromU8(styles), setup, kind));
	const zip: Zippable = {};
	if (files['mimetype']) zip['mimetype'] = [files['mimetype'], { level: 0 }];
	for (const [name, data] of Object.entries(files)) if (name !== 'mimetype') zip[name] = data;
	return zipSync(zip, { level: 6 });
}

/**
 * Does any worksheet of this .xlsx set a paper size? (Without one, OOXML means US Letter, while Excel would
 * use the printer's paper — so such files get the reader's default paper instead.)
 */
export function xlsxHasPaperSize(xlsx: Uint8Array): boolean {
	try {
		const files = unzipSync(xlsx, { filter: (f) => /^xl\/worksheets\/[^/]+\.xml$/.test(f.name) });
		return Object.values(files).some((x) => /<(?:\w+:)?pageSetup\b[^>]*\spaperSize="/.test(strFromU8(x)));
	} catch {
		return true;
	}
}
