import { phrase, ToolError } from '@tiffin/core';
import packsJson from '@tiffin/tools/ai/packs.json';
import { download, HttpError } from '@tiffin/tools/lib/download';
import { downloadFailure, packFileUrl, sha256Hex } from '@tiffin/tools/lib/packs';
import { VENDOR_MANIFEST, vendorPath } from '@tiffin/tools/lib/vendor';
import { PACK_CACHE } from './cache-names';
import { ENGINE_BYTES } from './engine-bytes';
import { assetUrl, packsUrl } from './paths';

export interface AssetFile {
	/** Root-style site path such as '/models/u2netp.onnx'; fetch and cache it as fileUrl(path). */
	path: string;
	bytes: number;
	sha256?: string;
	/** Bytes on the wire when the host compresses the file (the Office engine's chunks, and Harper). */
	transfer?: number;
}

export interface Pack {
	id: string;
	title: string;
	summary: string;
	kind: 'engine' | 'model';
	license?: string;
	/** Downloaded separately on demand; excluded from the combined download in Settings. */
	optional?: boolean;
	files: AssetFile[];
}

/** Where a pack file downloads from and is cached under: models and Office come from PACKS_URL. */
export const fileUrl = (path: string) => packFileUrl({ assetUrl, packsUrl: packsUrl() }, path);

const ENGINES: {
	id: string;
	prefix: string | string[];
	title: string;
	summary: string;
	optional?: boolean;
	/** Download size of its WebAssembly, which the host compresses. */
	transfer?: number;
}[] = [
	{
		id: 'pdf',
		prefix: '/vendor/pdfjs/',
		title: 'PDF fonts & character maps',
		summary: 'Lets the PDF tools display and convert any PDF, including Asian scripts.'
	},
	{
		id: 'ocr',
		prefix: '/vendor/tesseract/',
		title: 'Text recognition (OCR)',
		summary: 'Tesseract engine and English model for scans, photos and screenshots.'
	},
	{
		id: 'ai',
		prefix: '/vendor/ort/',
		title: 'AI runtime',
		summary: 'ONNX Runtime (WebAssembly) — needed by every on-device AI tool.'
	},
	{
		id: 'scan',
		prefix: '/vendor/zxing/',
		title: 'Barcode reader & writer',
		summary: 'Reads QR codes and barcodes in any browser, and draws barcodes for the generator.'
	},
	{
		id: 'denoise',
		prefix: '/vendor/rnnoise/',
		title: 'Noise removal',
		summary: 'RNNoise, which takes hum, fans and traffic out of voice recordings.'
	},
	{
		id: 'trace',
		prefix: '/vendor/vtracer/',
		title: 'Picture tracing',
		summary: 'VTracer, which turns logos, drawings and photos into SVG shapes.'
	},
	{
		id: 'speech',
		prefix: '/vendor/phonemizer/',
		title: 'Speech engine',
		summary: 'eSpeak NG pronunciation rules that text to speech needs.'
	},
	{
		id: 'grammar',
		prefix: '/vendor/harper/',
		title: 'English grammar',
		summary: 'Harper, for the Grammar checker. Downloads only when you ask for it.',
		optional: true,
		transfer: ENGINE_BYTES.harper
	},
	{
		id: 'yara',
		prefix: '/vendor/yara-x/',
		title: 'YARA rules',
		summary: 'YARA-X, for the YARA rule tester. Downloads when you first check rules.',
		optional: true,
		transfer: ENGINE_BYTES.yara
	},
	{
		id: 'fonts',
		prefix: ['/vendor/fonts/', '/vendor/harfbuzz/'],
		title: 'Fonts & text shaping',
		summary:
			'Noto fonts for India’s scripts, Office-compatible fonts and HarfBuzz, for PDFs in Hindi, Tamil and more, and Word to PDF.'
	}
];

/** Model packs with every file pinned by SHA-256 (unpinned extras are left out). */
export const MODEL_PACKS: Pack[] = (packsJson as (Omit<Pack, 'kind'> & { optional?: boolean })[])
	.filter((p) => p.files.every((f) => f.path.startsWith('/models/') && f.sha256))
	.map((p) => ({
		id: p.id,
		title: p.title,
		summary: p.summary,
		license: p.license,
		optional: !!p.optional,
		files: p.files,
		kind: 'model' as const
	}));

/** Engine groups, built from the hashed vendor manifest written at build time. */
export async function enginePacks(): Promise<Pack[]> {
	const url = assetUrl(VENDOR_MANIFEST);
	const res = navigator.onLine
		? await fetch(url)
		: await caches.match(url, { cacheName: PACK_CACHE, ignoreVary: true });
	if (!res?.ok) return [];
	const files = (await res.json()) as AssetFile[];
	return ENGINES.map((g) => ({
		id: `engine-${g.id}`,
		title: g.title,
		summary: g.summary,
		kind: 'engine' as const,
		optional: !!g.optional,
		files: files
			.filter((f) => [g.prefix].flat().some((p) => f.path.startsWith(vendorPath(p))))
			.map((f) => (g.transfer && f.path.endsWith('.wasm') ? { ...f, transfer: g.transfer } : f))
	})).filter((p) => p.files.length);
}

export const packBytes = (p: Pack) => p.files.reduce((n, f) => n + f.bytes, 0);

/** The Office engine's pack: chunked, with its own loader (loaded only when the pack is handled). */
export const OFFICE_PACK = 'office';

/** Download size, when it differs from the size on the device. */
export const packTransfer = (p: Pack) => p.files.reduce((n, f) => n + (f.transfer ?? f.bytes), 0);

export async function cachedBytes(p: Pack): Promise<number> {
	if (!('caches' in globalThis)) return 0;
	const cache = await caches.open(PACK_CACHE);
	let n = 0;
	for (const f of p.files) if (await cache.match(fileUrl(f.path))) n += f.bytes;
	return n;
}

/** Whether all that a first run with these packs downloads is on this device already. */
export async function onDevice(ids: string[]): Promise<boolean> {
	if (!('caches' in globalThis)) return false;
	const requests = await (await caches.open(PACK_CACHE)).keys();
	const saved = new Set(requests.map((request) => request.url));
	/** Files named after their content, in a folder of its own for each engine. */
	const engine = (name: string) => {
		const folder = fileUrl(`/vendor/${name}/`);
		return [...saved].some((url) => url.startsWith(folder));
	};
	return ids.every((id) => {
		const model = MODEL_PACKS.find((pack) => pack.id === id);
		// Text recognition brings its own engine, and Office is one. All other models run on ONNX.
		if (!model) return id === 'ocr-eng' && engine('tesseract');
		const complete = model.files.every((file) => saved.has(fileUrl(file.path)));
		return complete && (id === OFFICE_PACK || engine('ort'));
	});
}

/** How much of these pack files (root-style paths) still has to download. */
export async function missingBytes(paths: string[]): Promise<number> {
	const files = MODEL_PACKS.flatMap((p) => p.files).filter((f) => paths.includes(f.path));
	const cache = 'caches' in globalThis ? await caches.open(PACK_CACHE) : null;
	let n = 0;
	for (const f of files) if (!(await cache?.match(fileUrl(f.path)))) n += f.bytes;
	return n;
}

/** Download every file of a pack into the offline cache, verifying SHA-256 where pinned. */
export async function downloadPack(
	p: Pack,
	onProgress: (fraction: number) => void,
	signal?: AbortSignal
): Promise<void> {
	// The Office engine: resumable, in checked chunks, and shared with an Office tool downloading it.
	if (p.id === OFFICE_PACK) {
		const { cacheStore, downloadOffice } = await import('@tiffin/tools/lib/office-pack');
		const store = await cacheStore();
		if (!store) throw new Error("This browser can't keep the Office engine for offline use.");
		return downloadOffice({ assetUrl, packsUrl: packsUrl() }, store, {
			signal,
			onProgress: (q) => onProgress(q.transferTotal ? q.transferred / q.transferTotal : 0)
		});
	}
	const cache = await caches.open(PACK_CACHE);
	const total = packBytes(p) || 1;
	let done = 0;
	for (const f of p.files) {
		const url = fileUrl(f.path);
		if (await cache.match(url)) {
			done += f.bytes;
			onProgress(done / total);
			continue;
		}
		const { bytes, headers } = await download(url, {
			signal,
			cache: 'no-store',
			// The host sends engines compressed.
			resume: p.kind === 'model',
			onBytes: (n) => onProgress(Math.min(1, (done + n) / total))
		}).catch((error: unknown) => {
			if (signal?.aborted) throw error;
			if (!(error instanceof HttpError)) throw downloadFailure(error);
			throw new ToolError(
				phrase("Couldn't download {value} (HTTP {status}).", {
					value: f.path.split('/').pop(),
					status: error.status
				})
			);
		});
		done += bytes.length;
		if (f.sha256 && (await sha256Hex(bytes)) !== f.sha256) {
			throw new ToolError(
				phrase('{value} failed its integrity check — try again.', {
					value: f.path.split('/').pop()
				})
			);
		}
		// With the host's headers: a worker script needs its Cross-Origin-Embedder-Policy (Chromium refuses
		// one without it on a cross-origin isolated page), and its CSP. The body is already decoded.
		const kept = new Headers(headers);
		kept.delete('Content-Encoding');
		kept.delete('Content-Range');
		kept.set('Content-Length', String(bytes.length));
		await cache.put(url, new Response(bytes, { headers: kept }));
	}
	// enginePacks() needs it offline. On a first visit no service worker was there yet to save it.
	if (p.kind === 'engine') await cache.add(assetUrl(VENDOR_MANIFEST));
	onProgress(1);
}

export async function removePack(p: Pack): Promise<void> {
	if (p.id === OFFICE_PACK) {
		const { cacheStore, removeChunks } = await import('@tiffin/tools/lib/office-pack');
		const store = await cacheStore();
		if (store) await removeChunks({ assetUrl, packsUrl: packsUrl() }, store);
		return;
	}
	const cache = await caches.open(PACK_CACHE);
	await Promise.all(p.files.map((f) => cache.delete(fileUrl(f.path))));
}
