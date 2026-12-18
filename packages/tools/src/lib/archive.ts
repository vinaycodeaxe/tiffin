/**
 * Archive extraction (RAR, 7z, TAR, GZ, BZ2, XZ, Zstandard, ISO, CAB …). The engine, libarchive in
 * archive-wasm, is a separate program in its own worker (archive/libarchive.worker.ts): this module only
 * starts it and exchanges plain data with it. Encrypted ZIPs are left to zip.js (lib/zip.ts).
 */
import { phrase, formatBytes, ToolError, uiLabel } from '@tiffin/core';
import type { EngineEntry } from '../archive/libarchive-engine';
import type { EngineRequest, EngineResponse } from '../archive/libarchive.worker';
import { scanZip } from './zip';

export type ArchiveEntry = EngineEntry;

export interface ExtractLimits {
	/** Stop before the extracted files would add up to more than this many bytes. */
	maxTotal: number;
}

export interface OpenedArchive {
	/** Files and folders in archive order. Links and devices are left out: a browser can't save them. */
	entries: ArchiveEntry[];
	/** Read the files `want` accepts, in one pass (solid RAR and 7z archives can't be read out of order). */
	extract(want: (path: string) => boolean, limits: ExtractLimits): Promise<{ path: string; data: Uint8Array }[]>;
	/** Stop the engine and free its memory. */
	close(): void;
}

/**
 * Open an archive in a new engine worker and list it. `data` is handed over (transferred) to the worker,
 * so don't use it afterwards. Password-protected RAR and 7z archives, and damaged ones, reject with a
 * friendly ToolError. Call close() when done; aborting `signal` closes it too.
 */
export async function openArchive(data: Uint8Array, name: string, signal?: AbortSignal): Promise<OpenedArchive> {
	signal?.throwIfAborted();
	const worker = new Worker(new URL('../archive/libarchive.worker.ts', import.meta.url), { type: 'module', name: 'tiffin-libarchive' });
	let pending: ((err: unknown) => void) | null = null;
	const close = () => {
		worker.terminate();
		signal?.removeEventListener('abort', close);
		pending?.(signal?.reason ?? new DOMException(uiLabel('The operation was aborted.'), 'AbortError'));
		pending = null;
	};
	signal?.addEventListener('abort', close, { once: true });
	/** One request at a time; engine errors come back as libarchive's message. */
	const call = <T>(req: EngineRequest, transfer: Transferable[] = []) =>
		new Promise<T>((resolve, reject) => {
			pending = reject;
			worker.onmessage = (e: MessageEvent<EngineResponse>) => {
				pending = null;
				if (e.data.ok) resolve(e.data as T);
				else if (e.data.error === TOO_LARGE) reject(tooLarge);
				else if (e.data.error === ENGINE_UNAVAILABLE) reject(unavailable());
				else reject(friendly(e.data.error, name));
			};
			worker.onerror = (e) => {
				e.preventDefault();
				pending = null;
				reject(unavailable());
			};
			worker.postMessage(req, transfer);
		});
	let tooLarge = new ToolError(phrase('“{name}” is too large to open safely here.', { name }));
	try {
		const buffer = (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer) as ArrayBuffer;
		const { entries } = await call<{ entries: ArchiveEntry[] }>({ op: 'list', data: buffer }, [buffer]);
		return {
			entries,
			async extract(want, limits) {
				tooLarge = new ToolError(
					phrase('“{name}” expands to more than {maxTotal} — too large to open safely here.', {
						name,
						maxTotal: formatBytes(limits.maxTotal)
					}),
					'Pick fewer files, or use a desktop tool.'
				);
				const paths = entries.filter((e) => !e.path.endsWith('/') && want(e.path)).map((e) => e.path);
				const { files } = await call<{ files: { path: string; data: ArrayBuffer }[] }>({ op: 'extract', paths, maxTotal: limits.maxTotal });
				return files.map((f) => ({ path: f.path, data: new Uint8Array(f.data) }));
			},
			close
		};
	} catch (err) {
		worker.terminate();
		throw err;
	}
}

// The engine's signals, from archive/libarchive-engine.ts and libarchive.worker.ts (app code mustn't import those).
const TOO_LARGE = 'tiffin:too-large';
const ENGINE_UNAVAILABLE = 'tiffin:engine-unavailable';
const unavailable = () => new ToolError('The archive engine couldn’t start.', 'Check your connection and try again — it downloads once, then works offline.');

const SUPPORTED = uiLabel('Supported: RAR, 7z, TAR (also .tar.gz, .tar.bz2, .tar.xz and .tar.zst), GZ, ZIP, ISO, CAB, LHA and CPIO.');

/** libarchive's messages, in words people can act on. */
export function friendly(msg: string, name: string): ToolError {
	if (/encrypt|passphrase|password/i.test(msg)) return new ToolError(phrase('“{name}” is password-protected.', { name }), CANT_DECRYPT);
	if (/unrecognized archive format/i.test(msg)) return new ToolError(
		phrase("“{name}” isn't an archive format this tool can read.", { name }),
		SUPPORTED
	);
	if (/truncated|premature|unexpected end/i.test(msg)) return new ToolError(
		phrase('“{name}” is incomplete.', { name }),
		'The download may have stopped early — get the archive again. Archives split into parts (.part1.rar, .7z.001) aren’t supported yet.'
	);
	if (/not supported|unsupported/i.test(msg)) return new ToolError(
		phrase("“{name}” uses a feature this tool can't read yet.", { name }),
		phrase('libarchive says: {msg}', { msg })
	);
	if (/memory|allocat|out of bounds/i.test(msg)) return new ToolError(
		phrase('“{name}” is too large to open in this browser tab.', { name }),
		'Try a desktop archive tool for very large archives.'
	);
	return new ToolError(phrase("Couldn't read “{name}” — it may be damaged.", { name }), 'Try downloading it again.');
}

// ── Encryption ──────────────────────────────────────────────────────

/** A ZIP with encrypted entries: zip.js opens those (AES and ZipCrypto); libarchive here doesn't. */
export function encryptedZip(bytes: Uint8Array): boolean {
	return !!scanZip(bytes)?.some((e) => e.encrypted);
}

export const CANT_DECRYPT = uiLabel('Tiffin can’t decrypt RAR or 7z archives yet — 7-Zip, WinRAR, PeaZip or Keka can open it.');

// ── Single-file .gz ──────────────────────────────────────────────

/** Name stored in a gzip header (FNAME), if any. */
export function gzipName(bytes: Uint8Array): string | null {
	if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || !((bytes[3] ?? 0) & 0x08)) return null;
	let p = 10;
	if ((bytes[3] ?? 0) & 0x04) p += 2 + (bytes[10]! | (bytes[11]! << 8));
	const start = p;
	while (p < bytes.length && bytes[p] !== 0) p++;
	if (p >= bytes.length) return null;
	return new TextDecoder('latin1').decode(bytes.subarray(start, p)) || null;
}

/** Uncompressed size recorded in a gzip trailer (mod 2³²). */
export function gzipSize(bytes: Uint8Array): number {
	const n = bytes.length;
	return n < 18 ? 0 : (bytes[n - 4]! | (bytes[n - 3]! << 8) | (bytes[n - 2]! << 16) | (bytes[n - 1]! << 24)) >>> 0;
}

export function isTar(bytes: Uint8Array): boolean {
	return bytes.length > 262 && String.fromCharCode(...bytes.subarray(257, 262)) === 'ustar';
}

/** "logs.json.gz" → "logs.json", "site.tgz" → "site.tar". */
export function gunzippedName(name: string): string {
	if (/\.tgz$/i.test(name)) return name.replace(/\.tgz$/i, '.tar');
	return name.replace(/\.gz$/i, '') || 'file';
}

// ── Gzip layer ────────────────────────────────────────────────────

const GZIP_TYPES = new Set(['application/gzip', 'application/x-gzip']);

/** Decompress gzip without blocking (native DecompressionStream, fflate as a fallback). */
export async function gunzipBlob(blob: Blob): Promise<Uint8Array> {
	if (typeof DecompressionStream !== 'undefined') {
		const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
		return new Uint8Array(await new Response(stream).arrayBuffer());
	}
	const { gunzipSync } = await import('fflate');
	return gunzipSync(new Uint8Array(await blob.arrayBuffer()));
}

export type Prepared = { kind: 'archive'; blob: Blob; name: string } | { kind: 'single'; name: string; data: Uint8Array };

/** Peel a .gz layer: a tarball goes on to libarchive, anything else is the single file inside. */
export async function prepareArchive(blob: Blob, name: string, type: string, maxBytes: number): Promise<Prepared> {
	if (!GZIP_TYPES.has(type)) return { kind: 'archive', blob, name };
	const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 4)).arrayBuffer());
	if (blob.size >= 18 && (tail[0]! | (tail[1]! << 8) | (tail[2]! << 16) | (tail[3]! << 24)) >>> 0 > maxBytes) {
		throw new ToolError(
			phrase('“{name}” expands to more than {maxBytes} GB — too large to open safely here.', {
				name,
				maxBytes: Math.round(maxBytes / 1024 ** 3)
			})
		);
	}
	let inner: Uint8Array;
	try {
		inner = await gunzipBlob(blob);
	} catch {
		throw new ToolError(phrase("Couldn't decompress “{name}”.", { name }), 'The file may be damaged or not really gzip.');
	}
	if (isTar(inner)) return { kind: 'archive', blob: new Blob([inner as BlobPart], { type: 'application/x-tar' }), name: gunzippedName(name) };
	const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
	return { kind: 'single', name: gzipName(head) ?? gunzippedName(name), data: inner };
}
