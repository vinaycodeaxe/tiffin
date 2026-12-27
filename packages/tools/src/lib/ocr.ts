import type { Worker as TessWorker } from 'tesseract.js';
import { easierToRead, type Pixels } from './ocr-borders';
import type { Read } from './ocr-text';
import { throwIfAborted } from './util';

let workerPromise: Promise<TessWorker> | null = null;
let currentLang = '';
/** Who is waiting now: the worker outlives the run that started it. */
let listener: ((p: number, status: string) => void) | undefined;

function localOptions(assetUrl: (p: string) => string) {
	return {
		workerPath: assetUrl('/vendor/tesseract/worker.min.js'),
		corePath: assetUrl('/vendor/tesseract/'),
		langPath: assetUrl('/vendor/tesseract/lang/'),
		workerBlobURL: false,
		// eng.traineddata is gzipped under that name; Tesseract detects the gzip header.
		gzip: false,
		cacheMethod: 'none'
	};
}

/** One shared, self-hosted Tesseract worker (no CDN downloads). */
export async function getOcrWorker(
	lang: string,
	assetUrl: (p: string) => string,
	onProgress?: (p: number, status: string) => void
): Promise<TessWorker> {
	listener = onProgress;
	if (workerPromise && currentLang === lang) return workerPromise;
	if (workerPromise) {
		const old = await workerPromise;
		await old.terminate();
	}
	currentLang = lang;
	workerPromise = (async () => {
		const { createWorker, OEM } = await import('tesseract.js');
		return createWorker(lang, OEM.LSTM_ONLY, {
			...localOptions(assetUrl),
			logger: (m: { progress: number; status: string }) => listener?.(m.progress, m.status)
		});
	})();
	try {
		return await workerPromise;
	} catch (e) {
		workerPromise = null;
		throw e;
	}
}

/** A page for the engine: as it is, and without its ruled lines. The pixels are those of the second one. */
export interface Picture extends Pixels {
	png: Blob;
	easier: Blob;
}
/** The picture on this canvas, which is changed. */
export async function pictureOf(drawn: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, toPng: () => Promise<Blob>): Promise<Picture> {
	const { width, height } = drawn.canvas;
	const png = await toPng();
	const pixels = drawn.getImageData(0, 0, width, height);
	const { data } = pixels;
	if (!easierToRead(pixels)) return { data, width, height, png, easier: png };
	drawn.putImageData(pixels, 0, 0);
	return { data, width, height, png, easier: await toPng() };
}

/** Reads a picture for `readPage`. `onRead` is told how much of it each reading takes in, before and after. */
export function readerOf(
	worker: TessWorker,
	{ png, easier, width, height }: Omit<Picture, 'data'>,
	{ dpi, straighten }: { dpi: number; straighten: boolean },
	onRead?: (share: number, isDone: boolean) => void
): Read {
	return async (mode, area) => {
		const [left, top] = [area?.x0 ?? 0, area?.y0 ?? 0].map((n) => Math.max(0, Math.floor(n))) as [number, number];
		const rectangle = area && { left, top, width: Math.min(width, Math.ceil(area.x1)) - left, height: Math.min(height, Math.ceil(area.y1)) - top };
		const share = rectangle ? (rectangle.width * rectangle.height) / width / height : 1;
		onRead?.(share, false);
		// Only mode 4 can deal with ruled lines, and with them it finds the parts of a page more easily. Without a resolution the
		// engine assumes 70 dpi, and takes thicker lines for a picture. Its notes stay out of the console. All of this is for this
		// reading only.
		const { data } = await worker.recognize(mode === '4' ? png : easier, { tessedit_pageseg_mode: mode, rotateAuto: straighten, user_defined_dpi: String(dpi), debug_file: '/dev/null', ...(rectangle && { rectangle }) } as object, { blocks: true, text: false });
		onRead?.(share, true);
		return data;
	};
}

/** A private screenshot must never enter the shared worker, its filesystem or a run's log. */
export async function privateOcr(png: Blob, assetUrl: (p: string) => string, corePath: string, signal: AbortSignal) {
	const { createWorker, OEM, PSM } = await import('tesseract.js');
	throwIfAborted(signal);
	let worker: TessWorker | undefined;
	let finished = false;
	let stop!: () => void;
	// Termination alone doesn't settle in-flight recognition; startup failures can also arrive via errorHandler.
	const stopped = new Promise<never>((_, reject) => {
		stop = () => reject(new Error('Text recognition stopped.'));
	});
	signal.addEventListener('abort', stop, { once: true });
	const timer = setTimeout(stop, 60_000);
	try {
		const loading = createWorker('eng', OEM.LSTM_ONLY, {
			...localOptions(assetUrl), corePath, errorHandler: stop
		}).then((w) => {
			if (finished) void w.terminate();
			else worker = w;
			return w;
		});
		const reader = await Promise.race([loading, stopped]);
		await Promise.race([reader.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '300' }), stopped]);
		const { data } = await Promise.race([reader.recognize(png, {}, { blocks: true, text: false }), stopped]);
		return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
	} finally {
		finished = true;
		clearTimeout(timer);
		signal.removeEventListener('abort', stop);
		await worker?.terminate();
	}
}

export async function terminateOcr(): Promise<void> {
	if (!workerPromise) return;
	const w = await workerPromise.catch(() => null);
	workerPromise = null;
	await w?.terminate();
}
