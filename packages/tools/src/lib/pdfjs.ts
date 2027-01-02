import { phrase, CancelledError, ToolError } from '@tiffin/core';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { around, multiply, UNIT, type Matrix } from './pdf-drawing';
import type { PageText } from './pdf-form';

type Pdfjs = typeof import('pdfjs-dist');
export type { PDFDocumentProxy, PageViewport } from 'pdfjs-dist';

let loading: Promise<Pdfjs> | null = null;

/** pdf.js on the main thread with its own self-hosted worker (no CDN). */
export function loadPdfjs(): Promise<Pdfjs> {
	loading ??= (async () => {
		const [lib, worker] = await Promise.all([
			import('pdfjs-dist'),
			import('pdfjs-dist/build/pdf.worker.min.mjs?url')
		]);
		lib.GlobalWorkerOptions.workerSrc = worker.default;
		return lib;
	})();
	// A failed download can be tried again.
	loading.catch(() => (loading = null));
	return loading;
}

export async function openPdfjs(
	data: Uint8Array,
	name: string,
	assetUrl: (p: string) => string,
	password?: string,
	options?: {
		signal?: AbortSignal;
		strict?: boolean;
		/** Fonts keep the names they have in the PDF, such as 'Calibri-Bold'. Without this only missing fonts do. */
		fontNames?: boolean;
	}
): Promise<PDFDocumentProxy> {
	const lib = await loadPdfjs();
	const signal = options?.signal;
	if (signal?.aborted) throw new CancelledError();
	const task = lib.getDocument({
		// pdf.js transfers the buffer to its worker; pass a copy so callers can reuse theirs.
		data: data.slice(),
		password,
		cMapUrl: assetUrl('/vendor/pdfjs/cmaps/'),
		cMapPacked: true,
		standardFontDataUrl: assetUrl('/vendor/pdfjs/standard_fonts/'),
		wasmUrl: assetUrl('/vendor/pdfjs/wasm/'),
		iccUrl: assetUrl('/vendor/pdfjs/iccs/'),
		enableXfa: false,
		stopAtErrors: options?.strict,
		fontExtraProperties: options?.fontNames,
		disableAutoFetch: true,
		disableStream: true,
		useSystemFonts: false
	});
	const cancel = () => void task.destroy();
	signal?.addEventListener('abort', cancel, { once: true });
	try {
		return await task.promise;
	} catch (e) {
		if (signal?.aborted) throw new CancelledError();
		await task.destroy();
		const err = e as { name?: string };
		if (err?.name === 'PasswordException') {
			throw new ToolError(
				phrase('“{name}” is password-protected.', { name }),
				password
					? "That password didn't work — check it and try again."
					: options?.strict
						? 'Choose an unlocked copy you have permission to use.'
						: 'Add its password in Options to open it.'
			);
		}
		throw new ToolError(phrase("Couldn't read “{name}” as a PDF.", { name }), 'The file may be damaged.');
	} finally {
		signal?.removeEventListener('abort', cancel);
	}
}

/** Largest scale that keeps the canvas under iOS-safe limits. */
export function safeScale(width: number, height: number, wanted: number, maxPixels = 16_000_000, maxSide = 8192): number {
	let s = wanted;
	if (width * s * height * s > maxPixels) s = Math.sqrt(maxPixels / (width * height));
	if (Math.max(width, height) * s > maxSide) s = maxSide / Math.max(width, height);
	return s;
}

export interface RenderOptions {
	signal?: AbortSignal;
	/** Page content only, without comments or form fields. */
	staticOnly?: boolean;
	/** IDs of comments and form fields that aren't drawn. */
	without?: string[];
	/** Asked before each drawing operation; false leaves it out. */
	filter?: (index: number, ops: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }) => boolean;
}

/** Render one page to a canvas at the given DPI (72 = 1:1). */
export async function renderPage(doc: PDFDocumentProxy, pageNumber: number, dpi: number, options?: RenderOptions) {
	const page = await doc.getPage(pageNumber);
	options?.signal?.throwIfAborted();
	const base = page.getViewport({ scale: 1 });
	const scale = safeScale(base.width, base.height, dpi / 72);
	const viewport = page.getViewport({ scale });
	const canvas = document.createElement('canvas');
	// 960 × 150 / 72 comes out a hair over 2,000: that isn't another, empty, column of pixels.
	canvas.width = Math.ceil(viewport.width - 0.001);
	canvas.height = Math.ceil(viewport.height - 0.001);
	const ctx = canvas.getContext('2d', { alpha: false });
	if (!ctx) throw new ToolError('Could not create a canvas to render the page.');
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	for (const id of options?.without ?? []) doc.annotationStorage.setValue(id, { noView: true });
	// The reader draws only page content: no annotations, actions or live form appearance layer.
	const task = page.render({
		canvas,
		viewport,
		...(options?.staticOnly ? { annotationMode: 0 } : options?.without ? { annotationMode: 3 } : {}),
		...(options?.filter ? { operationsFilter: options.filter } : {})
	});
	const cancel = () => task.cancel();
	options?.signal?.addEventListener('abort', cancel, { once: true });
	try {
		await task.promise;
	} catch (e) {
		page.cleanup();
		canvas.width = canvas.height = 0;
		throw e;
	} finally {
		options?.signal?.removeEventListener('abort', cancel);
	}
	return { page, viewport, canvas, ctx, base };
}

/** The words on a page and where they are, in points from the top left of the page as it is shown. */
export async function pageTexts(doc: PDFDocumentProxy, pageNumber: number): Promise<PageText[]> {
	const page = await doc.getPage(pageNumber);
	const view = page.getViewport({ scale: 1 }).transform as Matrix;
	const { items } = await page.getTextContent();
	page.cleanup();
	return items.flatMap((item) => {
		if (!('str' in item) || !item.str.trim()) return [];
		const [a, b, c, d, x, y] = multiply(item.transform as Matrix, view);
		const [along, up] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
		// Its width is in points already, and its height is the size of the letters.
		const box = around(UNIT, [(a / along) * item.width, (b / along) * item.width, c, d, x, y]);
		return up > 0.5 ? [{ text: item.str, x: box.left, y: box.bottom, w: box.right - box.left, h: box.top - box.bottom }] : [];
	});
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
	return new Promise((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new ToolError('Could not encode the image.'))), type, quality)
	);
}

/** Release a document and its worker resources (pdf.js 6 moved destroy() to the loading task). */
export async function closePdfjs(doc: PDFDocumentProxy): Promise<void> {
	await doc.loadingTask.destroy();
}

/** PDF-space rectangle → canvas rectangle for a viewport (any rotation). */
export function toViewportRect(
	viewport: { convertToViewportPoint(x: number, y: number): number[] },
	x1: number,
	y1: number,
	x2: number,
	y2: number
): { x: number; y: number; w: number; h: number } {
	const [ax, ay] = viewport.convertToViewportPoint(x1, y1) as [number, number];
	const [bx, by] = viewport.convertToViewportPoint(x2, y2) as [number, number];
	return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}
