import { CancelledError, type RunContext } from '@tiffin/core';
import type { Worker as TessWorker } from 'tesseract.js';
import { easierToRead, type Pixels } from './ocr-borders';
import type { Read } from './ocr-text';
import { throwIfAborted } from './util';

type Report = (p: number, status: string) => void;

interface Engine {
	lang: string;
	worker: TessWorker;
	/** Whoever has it now. */
	report?: Report;
}
/** An engine that nobody uses. It stays for a minute, so that the next run needn't start one. */
let spare: Engine | undefined;
let end: ReturnType<typeof setTimeout> | undefined;
function keep(engine?: Engine) {
	clearTimeout(end);
	void spare?.worker.terminate();
	spare = engine;
	if (engine) end = setTimeout(keep, 60_000);
}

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

async function start(lang: string, assetUrl: (p: string) => string, report: Report): Promise<Engine> {
	const { createWorker, OEM } = await import('tesseract.js');
	const engine: Partial<Engine> = { lang, report };
	engine.worker = await createWorker(lang, OEM.LSTM_ONLY, {
		...localOptions(assetUrl),
		logger: (m: { progress: number; status: string }) => engine.report?.(m.progress, m.status)
	});
	return engine as Engine;
}

/**
 * Lends `use` a self-hosted Tesseract (no CDN downloads). It has it for itself, as an engine reads one picture at a time,
 * and Stop ends it in the middle of one.
 */
export async function withOcr<T>(lang: string, { assetUrl, signal }: Pick<RunContext, 'assetUrl' | 'signal'>, report: Report, use: (engine: Pick<TessWorker, 'recognize'>) => Promise<T>): Promise<T> {
	const idle = spare?.lang === lang ? spare : undefined;
	if (idle) spare = undefined;
	const engine = idle ?? (await start(lang, assetUrl, report));
	engine.report = report;
	let stop!: () => void;
	// Ending the worker alone leaves whoever waits for it waiting.
	const stopped = new Promise<never>((_, reject) => (stop = () => reject(new CancelledError())));
	stopped.catch(() => {});
	signal.addEventListener('abort', stop);
	let good = false;
	try {
		throwIfAborted(signal);
		const result = await use({ recognize: (...picture) => Promise.race([engine.worker.recognize(...picture), stopped]) });
		good = true;
		return result;
	} finally {
		signal.removeEventListener('abort', stop);
		engine.report = undefined;
		if (good) keep(engine);
		else void engine.worker.terminate();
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
	worker: Pick<TessWorker, 'recognize'>,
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

/** A private screenshot must never enter a worker that others use later, its filesystem or a run's log. */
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
