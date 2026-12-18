import { phrase, formatBytes, ToolError, type RunContext } from '@tiffin/core';
import manifest from '../ai/packs.json';
import { PACK_CACHE, packFileUrl, sha256Hex } from './packs';

/**
 * The Office engine pack (LibreOffice for WebAssembly, apps/web/scripts/office-pack.mjs): soffice.wasm and
 * soffice.data in 16 MiB chunks at PACKS_URL, each pinned by its decoded size and SHA-256 and served
 * brotli-encoded. Chunks are downloaded on the main thread (where the user asked for them), checked one by
 * one and kept in the pack cache, so an interrupted download resumes with the chunks it still needs. The
 * engine worker reads them back from the cache.
 */

export const OFFICE_PACK = 'office';

export interface PackChunk {
	path: string;
	/** Decoded size. */
	bytes: number;
	sha256: string;
	/** Size on the wire (brotli). */
	transfer: number;
}

export interface OfficeChunks {
	wasm: PackChunk[];
	data: PackChunk[];
}

type UrlContext = Pick<RunContext, 'assetUrl' | 'packsUrl'>;

interface ManifestFile {
	path: string;
	bytes: number;
	sha256: string;
	transfer?: number;
}

const pinned = ((manifest as { id: string; files: ManifestFile[] }[]).find((p) => p.id === OFFICE_PACK)?.files ?? []).map(
	(f): PackChunk => ({ path: f.path, bytes: f.bytes, sha256: f.sha256, transfer: f.transfer ?? f.bytes })
);

/** The pinned chunks of each runtime file, in order (soffice.wasm.00, .01, …). */
export function officeChunks(files: PackChunk[] = pinned): OfficeChunks {
	const part = (name: string) =>
		files.filter((f) => f.path.split('/').pop()!.startsWith(`${name}.`)).sort((a, b) => a.path.localeCompare(b.path));
	return { wasm: part('soffice.wasm'), data: part('soffice.data') };
}

/** Download size and space taken on the device. */
export function officeSize(files: PackChunk[] = pinned): { download: number; disk: number } {
	return {
		download: files.reduce((n, f) => n + f.transfer, 0),
		disk: files.reduce((n, f) => n + f.bytes, 0)
	};
}

/** "48 MB download" style label for buttons and notes. */
export const officeDownloadLabel = (files: PackChunk[] = pinned) => formatBytes(officeSize(files).download);

/** Where downloaded chunks are kept: the pack cache, or memory when the browser has no Cache Storage. */
export interface ChunkStore {
	/** Is this chunk stored, with these exact contents? */
	has(url: string, sha256: string): Promise<boolean>;
	get(url: string): Promise<Uint8Array | null>;
	/** Stores a chunk that matched its pinned SHA-256. */
	put(url: string, bytes: Uint8Array, sha256: string): Promise<void>;
	delete(url: string): Promise<void>;
	/** Every key, for clean-up of older versions. */
	keys(): Promise<string[]>;
}

export function memoryStore(): ChunkStore {
	const map = new Map<string, Uint8Array>();
	return {
		has: async (url) => map.has(url),
		get: async (url) => map.get(url) ?? null,
		put: async (url, bytes) => void map.set(url, bytes),
		delete: async (url) => void map.delete(url),
		keys: async () => [...map.keys()]
	};
}

/** Header on chunks this module checked and stored: the SHA-256 they matched. */
const VERIFIED = 'X-Tiffin-SHA256';

/** The pack cache (shared with the service worker), or null where Cache Storage isn't available. */
export async function cacheStore(): Promise<ChunkStore | null> {
	if (typeof caches === 'undefined') return null;
	let cache: Cache;
	try {
		cache = await caches.open(PACK_CACHE);
	} catch {
		return null; // e.g. some private-browsing modes
	}
	const put = (url: string, bytes: Uint8Array, sha256: string) =>
		cache.put(
			url,
			new Response(bytes as BodyInit, {
				headers: {
					'Content-Type': 'application/octet-stream',
					'Content-Length': String(bytes.length),
					[VERIFIED]: sha256
				}
			})
		);
	return {
		has: async (url, sha256) => {
			const res = await cache.match(url);
			if (!res) return false;
			if (res.headers.get(VERIFIED) === sha256) return true;
			// Cached by someone else (the service worker keeps what it fetches; Settings downloads packs
			// too): checked once here, then marked, so nothing unchecked reaches the engine.
			const bytes = new Uint8Array(await res.arrayBuffer());
			if ((await sha256Hex(bytes)) !== sha256) {
				await cache.delete(url);
				return false;
			}
			await put(url, bytes, sha256);
			return true;
		},
		get: async (url) => {
			const res = await cache.match(url);
			return res ? new Uint8Array(await res.arrayBuffer()) : null;
		},
		put,
		delete: async (url) => void (await cache.delete(url)),
		keys: async () => (await cache.keys()).map((r) => r.url)
	};
}

export const chunkUrl = (ctx: UrlContext, chunk: PackChunk) => packFileUrl(ctx, chunk.path);

/** Chunks that aren't stored yet, in download order. */
export async function missingChunks(ctx: UrlContext, store: ChunkStore, files: PackChunk[] = pinned): Promise<PackChunk[]> {
	const missing: PackChunk[] = [];
	for (const f of files) if (!(await store.has(chunkUrl(ctx, f), f.sha256))) missing.push(f);
	return missing;
}

export interface DownloadProgress {
	/** Decoded bytes stored or received so far, across all chunks (including ones stored before). */
	done: number;
	total: number;
	/** The same, in (approximate) bytes on the wire. */
	transferred: number;
	transferTotal: number;
}

export interface DownloadOptions {
	signal?: AbortSignal;
	onProgress?: (p: DownloadProgress) => void;
	/** Chunks downloaded at once. */
	concurrency?: number;
	/** Attempts per chunk after network errors. */
	attempts?: number;
	fetch?: typeof fetch;
	/** Waits between attempts (tests pass a fast one). */
	sleep?: (ms: number) => Promise<void>;
}

const abortError = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Downloads, checks and stores every missing chunk. Resumable: stored chunks are skipped, so after a lost
 * connection or a cancel, calling it again fetches only what's left. Each chunk must match its pinned size
 * and SHA-256 (a mismatch is fetched once more, then reported as an error). Chunks are fetched with
 * `cache: 'no-store'`: this function keeps the checked copy itself, so neither the HTTP cache nor the
 * service worker should store a second, unchecked one (the service worker's would race the checked copy).
 */
export async function downloadChunks(
	ctx: UrlContext,
	store: ChunkStore,
	opts: DownloadOptions = {},
	files: PackChunk[] = pinned
): Promise<void> {
	const { signal, onProgress, concurrency = 3, attempts = 4, sleep = defaultSleep } = opts;
	const doFetch = opts.fetch ?? fetch;
	const total = files.reduce((n, f) => n + f.bytes, 0);
	const transferTotal = files.reduce((n, f) => n + f.transfer, 0);
	const missing = await missingChunks(ctx, store, files);
	let done = total - missing.reduce((n, f) => n + f.bytes, 0);
	let transferred = transferTotal - missing.reduce((n, f) => n + f.transfer, 0);
	const live = new Map<PackChunk, number>();
	const report = () => {
		let partial = 0;
		let partialWire = 0;
		for (const [f, n] of live) {
			partial += n;
			partialWire += (n / f.bytes) * f.transfer;
		}
		onProgress?.({ done: done + partial, total, transferred: Math.round(transferred + partialWire), transferTotal });
	};
	report();

	async function fetchChunk(f: PackChunk): Promise<Uint8Array> {
		const res = await doFetch(chunkUrl(ctx, f), { signal, cache: 'no-store' });
		if (!res.ok || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { http: res.status });
		const out = new Uint8Array(f.bytes);
		const reader = res.body.getReader();
		let at = 0;
		for (;;) {
			const { done: end, value } = await reader.read();
			if (end) break;
			if (at + value.length > out.length) throw Object.assign(new Error('too long'), { integrity: true });
			out.set(value, at);
			at += value.length;
			live.set(f, at);
			report();
		}
		if (at !== f.bytes || (await sha256Hex(out)) !== f.sha256)
			throw Object.assign(new Error('checksum mismatch'), { integrity: true });
		return out;
	}

	async function one(f: PackChunk) {
		let refetched = false;
		for (let attempt = 1; ; attempt++) {
			if (signal?.aborted) throw abortError();
			try {
				const bytes = await fetchChunk(f);
				await store.put(chunkUrl(ctx, f), bytes, f.sha256);
				live.delete(f);
				done += f.bytes;
				transferred += f.transfer;
				report();
				return;
			} catch (e) {
				live.delete(f);
				report();
				const err = e as Error & { integrity?: boolean; http?: number };
				if (signal?.aborted || err.name === 'AbortError') throw abortError();
				if (err.integrity) {
					// Drop any stored copy (one from an older version of the app may have been kept unchecked).
					await store.delete(chunkUrl(ctx, f));
					if (refetched)
						throw new ToolError(
							'Part of the Office engine failed its integrity check.',
							'The download was damaged or changed on the way — please try again later.'
						);
					refetched = true;
					continue;
				}
				if (err.http && err.http >= 400 && err.http < 500 && err.http !== 408 && err.http !== 429)
					throw new ToolError(phrase("The Office engine isn't available (HTTP {http}).", { http: err.http }), 'Please try again later.');
				if (attempt >= attempts) {
					const online = typeof navigator === 'undefined' || navigator.onLine;
					throw new ToolError(
						online ? 'The Office engine download keeps failing.' : "You're offline, so the Office engine can't download.",
						'Press the button again to resume — finished parts are kept.'
					);
				}
				await sleep(Math.min(8000, 500 * 2 ** (attempt - 1)));
			}
		}
	}

	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
			while (next < missing.length) await one(missing[next++]!);
		})
	);
}

let inflight: { promise: Promise<void>; listeners: Set<(p: DownloadProgress) => void> } | null = null;

/**
 * downloadChunks, once at a time: a second caller (say, the Run button while the engine card is already
 * downloading) waits for the same download and gets its progress too.
 */
export function downloadOffice(ctx: UrlContext, store: ChunkStore, opts: DownloadOptions = {}, files: PackChunk[] = pinned): Promise<void> {
	const listen = opts.onProgress;
	if (inflight) {
		const current = inflight;
		if (listen) current.listeners.add(listen);
		return current.promise.finally(() => listen && current.listeners.delete(listen));
	}
	const listeners = new Set<(p: DownloadProgress) => void>(listen ? [listen] : []);
	const promise = downloadChunks(ctx, store, { ...opts, onProgress: (p) => listeners.forEach((l) => l(p)) }, files).finally(() => {
		inflight = null;
	});
	inflight = { promise, listeners };
	return promise;
}

/** Is a download of the engine running (in this page)? */
export const officeDownloading = () => inflight !== null;

/** Removes the engine's chunks — and any from older versions — from the store. */
export async function removeChunks(ctx: UrlContext, store: ChunkStore, files: PackChunk[] = pinned): Promise<void> {
	const current = new Set(files.map((f) => chunkUrl(ctx, f)));
	for (const url of current) await store.delete(url);
	await pruneOldChunks(store, current);
}

/** Deletes chunks of earlier engine versions (other folders under …/libreoffice/). */
export async function pruneOldChunks(store: ChunkStore, current: Set<string>): Promise<void> {
	for (const url of await store.keys())
		if (/\/libreoffice\/[^/]+\/soffice\.(wasm|data)\.\d+$/.test(url) && !current.has(url)) await store.delete(url);
}

/** Space left in this origin's storage quota, when the browser says. */
export async function freeSpace(): Promise<number | null> {
	try {
		const est = await navigator.storage?.estimate?.();
		return est?.quota !== undefined ? Math.max(0, est.quota - (est.usage ?? 0)) : null;
	} catch {
		return null;
	}
}
