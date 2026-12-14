import type { Worker as TessWorker } from 'tesseract.js';

let workerPromise: Promise<TessWorker> | null = null;
let currentLang = '';

/** One shared, self-hosted Tesseract worker (no CDN downloads). */
export async function getOcrWorker(
	lang: string,
	assetUrl: (p: string) => string,
	onProgress?: (p: number, status: string) => void
): Promise<TessWorker> {
	if (workerPromise && currentLang === lang) return workerPromise;
	if (workerPromise) {
		const old = await workerPromise;
		await old.terminate();
	}
	currentLang = lang;
	workerPromise = (async () => {
		const { createWorker, OEM } = await import('tesseract.js');
		return createWorker(lang, OEM.LSTM_ONLY, {
			workerPath: assetUrl('/vendor/tesseract/worker.min.js'),
			corePath: assetUrl('/vendor/tesseract/'),
			langPath: assetUrl('/vendor/tesseract/lang/'),
			workerBlobURL: false,
			// Fetch eng.traineddata, which is gzipped under that name (see apps/web/scripts/copy-vendor.mjs);
			// Tesseract unpacks gzip data whatever this says.
			gzip: false,
			cacheMethod: 'none',
			logger: (m: { progress: number; status: string }) => onProgress?.(m.progress, m.status)
		});
	})();
	try {
		return await workerPromise;
	} catch (e) {
		workerPromise = null;
		throw e;
	}
}

export async function terminateOcr(): Promise<void> {
	if (!workerPromise) return;
	const w = await workerPromise.catch(() => null);
	workerPromise = null;
	await w?.terminate();
}
