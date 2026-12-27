import { ToolError, type TFile, type UiMessage } from '@tiffin/core';
import type { Face } from '@tiffin/tools/lib/document-pdf';
import { withRegion } from '@tiffin/tools/lib/document-text';
import type { PdfTextFonts } from '@tiffin/tools/lib/pdf-text';
import type { Layout, SetPage } from '@tiffin/tools/lib/typeset';
import { DOCX_MIME } from '@tiffin/tools/lib/docx';
import { createCanvas, ctx2d } from '@tiffin/tools/lib/image';
import { fontPath, type Script } from '@tiffin/tools/lib/fonts';
import { makeFile, u8Part } from '@tiffin/tools/lib/util';
import { photoBytes } from '@tiffin/tools/lib/work-file';
import { assetUrl } from '#lib/paths.js';
import { previewProblem, type PreviewProblem } from '../print/preview-problem.js';
import type { Form } from './work.svelte.js';

export type SaveAs = 'pdf' | 'word' | 'picture';
type Photo = { jpeg: Uint8Array; alt: string };
type Paint = (page: SetPage) => Promise<Uint8Array>;

/** A document set in pages, and what saving it takes. */
export interface Laid extends Layout {
	fonts: PdfTextFonts;
	/** Why it can't be saved as it is. */
	problem?: UiMessage;
	/** Symbols that no font here has. They're left out. */
	symbols: string[];
	/** Nothing is filled in yet. */
	blank: boolean;
	/** Starts the files' names. */
	name: string;
	/** What the photo shows, in the document's language. */
	alt: string;
	title: string;
	language: string;
	script: Script;
	word: (o: { language: string; photo?: Photo }, paint: Paint) => Promise<Blob>;
}

/** Loads the fonts that these texts need, and says what none of them can print. */
export type Prepare = (texts: string[], faces: Face[]) => ReturnType<Sheets<Form>['prepare']>;
export type Lay<T> = (work: T, prepare: Prepare) => Promise<Laid>;

/** What a maker still needs after its first preview. */
export interface Stock {
	/** Where the fonts of its other designs and scripts are. */
	fonts: string[];
	code: () => Promise<unknown>;
}
/** Typefaces in regular and bold. */
export const bothWeights = (...fonts: Parameters<typeof fontPath>[0][]) =>
	fonts.flatMap((font) => [fontPath(font), fontPath(font, 'bold')]);

/** Dots per inch of a picture: sharp on a phone, and still small enough to send. */
const PICTURE_DPI = 200;

/** The pages of the form as it is now, for the preview and for every file. */
export class Sheets<T extends Form> {
	laid = $state.raw<Laid>();
	problem = $state.raw<PreviewProblem>();
	photo = $state.raw<ImageBitmap>();
	private shown = '';
	private fonts: Promise<PdfTextFonts> | undefined;

	constructor(private readonly lay: Lay<T>) {}

	prepare = async (texts: string[], faces: Face[]) => {
		const lib = await import('@tiffin/tools/lib/document-pdf');
		this.fonts ??= lib.layoutFonts({ assetUrl });
		this.fonts.catch(() => (this.fonts = undefined));
		const fonts = await this.fonts;
		const uses = lib.everyUse(texts, faces);
		await lib.loadDocumentFonts(fonts, uses);
		return { fonts, ...lib.unprintable(fonts, uses) };
	};

	/** Shows this work, unless `current` says that something newer is on its way. */
	async show(work: T, current: () => boolean) {
		try {
			const laid = await this.lay(work, this.prepare);
			const photo = work.photo && work.photo !== this.shown ? await bitmap(work.photo) : undefined;
			if (!current()) return photo?.close();
			if (work.photo !== this.shown) {
				this.photo?.close();
				this.photo = photo;
				this.shown = work.photo;
			}
			this.laid = laid;
			this.problem = undefined;
		} catch (e) {
			if (current()) this.problem = previewProblem(e);
		}
	}

	/** A file of the work, laid out afresh so that it has the last word typed. */
	async save(work: T, as: SaveAs, page = 0): Promise<TFile> {
		const laid = await this.lay(work, this.prepare);
		const { pages, title, language, script, alt, name, blank, problem } = laid;
		if (problem) throw new ToolError(problem);
		if (blank) throw new ToolError('Fill in the form or try the sample to see your pages here.');
		const photo = work.photo ? { jpeg: photoBytes(work.photo), alt } : undefined;
		if (as === 'pdf') {
			const { documentPdf } = await import('@tiffin/tools/lib/document-pdf');
			const bytes = await documentPdf(pages, { title, language, script, photo }, { assetUrl });
			return makeFile(`${name}.pdf`, 'application/pdf', u8Part(bytes));
		}
		const paint = async (sheet: SetPage, dpi: number) => {
			const { paintPage } = await import('@tiffin/tools/lib/typeset-canvas');
			const scale = dpi / 72;
			const canvas = createCanvas(
				Math.round(sheet.width * scale),
				Math.round(sheet.height * scale)
			);
			const source = photo && (await bitmap(work.photo));
			paintPage(ctx2d(canvas), sheet, laid.fonts, scale, source);
			source?.close();
			return canvas.convertToBlob({ type: 'image/png' });
		};
		if (as === 'word') {
			const tag = withRegion(language, navigator.languages);
			const blob = await laid.word(
				{ language: tag, photo },
				async (sheet) => new Uint8Array(await (await paint(sheet, 144)).arrayBuffer())
			);
			return makeFile(`${name}.docx`, DOCX_MIME, blob);
		}
		const png = await paint(pages[page]!, PICTURE_DPI);
		const number = pages.length > 1 ? ` ${page + 1}` : '';
		return makeFile(`${name}${number}.png`, 'image/png', png);
	}

	/** Fetches what saving and the other designs need, so that they also work offline after this visit. */
	async stock({ fonts, code }: Stock) {
		const { connection } = navigator as { connection?: { saveData?: boolean } };
		if (connection?.saveData) return;
		await Promise.allSettled([
			code(),
			import('@tiffin/tools/lib/document-docx').then((lib) => lib.loadDocx()),
			import('@tiffin/tools/lib/typeset-canvas'),
			// The service worker keeps them.
			...fonts.map(async (path) => (await fetch(assetUrl(path))).arrayBuffer())
		]);
	}

	close() {
		this.photo?.close();
		this.photo = undefined;
	}
}

export async function bitmap(photo: string): Promise<ImageBitmap> {
	return createImageBitmap(new Blob([u8Part(photoBytes(photo))], { type: 'image/jpeg' }));
}

export const photoOpens = (photo: string) =>
	bitmap(photo).then(
		(opened) => {
			opened.close();
			return true;
		},
		() => false
	);

/** A person's name as the start of a file's name. */
export function fileName(name: string, kind: string): string {
	const safe = name
		.replace(/[\\/:*?"<>|]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 80)
		.trim();
	return safe ? `${safe} - ${kind}` : kind;
}
