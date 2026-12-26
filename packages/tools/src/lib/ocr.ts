import type { Worker as TessWorker } from 'tesseract.js';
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
