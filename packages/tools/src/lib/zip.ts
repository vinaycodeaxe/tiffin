/** ZIP helpers: a tiny central-directory scanner plus AES/ZipCrypto archives via zip.js (lazy). */
import { phrase, ToolError, type TFile } from '@tiffin/core';
import type { FileEntry, ZipReader } from '@zip.js/zip.js';
import { sameBytes } from './file-set';
import type { ResultFile } from './result-file';
import { streamOf, throwIfAborted } from './util';

export interface ZipEntryInfo {
	name: string;
	encrypted: boolean;
	method: number;
	crc32: number;
	compressedSize: number;
	size: number;
	/** Where the part's own header starts. */
	offset: number;
}

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;

/** Read the central directory (supports ZIP64). Returns null when this isn't a readable ZIP. */
export function scanZip(bytes: Uint8Array): ZipEntryInfo[] | null {
	const min = Math.max(0, bytes.length - 22 - 0xffff);
	let eocd = -1;
	for (let i = bytes.length - 22; i >= min; i--) {
		if (u32(bytes, i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) return null;
	let count = u16(bytes, eocd + 10);
	let offset = u32(bytes, eocd + 16);
	if (count === 0xffff || offset === 0xffffffff) {
		const loc = eocd - 20;
		if (loc < 0 || u32(bytes, loc) !== 0x07064b50) return null;
		const rec = u64(bytes, loc + 8);
		if (rec + 56 > bytes.length || u32(bytes, rec) !== 0x06064b50) return null;
		count = u64(bytes, rec + 32);
		offset = u64(bytes, rec + 48);
	}
	return readDirectory(bytes, offset, count);
}

/** The entries of the central directory that starts at `p`. Null when it's damaged. */
export function readDirectory(bytes: Uint8Array, p: number, count: number): ZipEntryInfo[] | null {
	const utf8 = new TextDecoder();
	const out: ZipEntryInfo[] = [];
	for (let i = 0; i < count; i++) {
		if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) return null;
		const flags = u16(bytes, p + 8);
		const n = u16(bytes, p + 28);
		const e = u16(bytes, p + 30);
		const c = u16(bytes, p + 32);
		let size = u32(bytes, p + 24);
		let compressedSize = u32(bytes, p + 20);
		let start = u32(bytes, p + 42);
		// At their largest value, the real ones are in a ZIP64 field. Some writers do that for small files too.
		for (let x = p + 46 + n; x + 4 <= p + 46 + n + e; x += 4 + u16(bytes, x + 2)) {
			if (u16(bytes, x) !== 1) continue;
			let at = x + 4;
			const next = (value: number) => (value === 0xffffffff && at + 8 <= x + 4 + u16(bytes, x + 2) ? u64(bytes, (at += 8) - 8) : value);
			size = next(size);
			compressedSize = next(compressedSize);
			start = next(start);
			break;
		}
		out.push({
			name: utf8.decode(bytes.subarray(p + 46, p + 46 + n)),
			encrypted: (flags & 1) === 1,
			method: u16(bytes, p + 10),
			crc32: u32(bytes, p + 16),
			compressedSize,
			size,
			offset: start
		});
		p += 46 + n + e + c;
	}
	return out;
}

/** Files that are already compressed gain nothing from deflate. */
export const STORED = /^(image\/(jpeg|png|webp|avif|gif|heic|heif)|video\/|audio\/(mpeg|mp4|aac|ogg)|application\/(zip|pdf|x-age-encrypted|gzip|x-7z-compressed|vnd\.rar|x-xz|x-bzip2))/;

/** Loads the ZIP code. Called ahead of time, it's saved for offline use before the first ZIP is made. */
export async function zipjs() {
	// The "native" build uses the browser's CompressionStream (with a JS fallback): no WASM, no inline
	// workers. Neither the tool worker nor the batch rename studio needs another worker.
	const lib = await import('@zip.js/zip.js/lib/zip-core-native.js');
	lib.configure({ useWebWorkers: false });
	return lib;
}

/** Check a freshly made archive against its preview, one copy at a time, without extracting to disk. */
export async function verifyZipCopies(blob: Blob, expected: TFile[], signal: AbortSignal, onEntry: (index: number) => void) {
	const { BlobReader, BlobWriter, ZipReader } = await zipjs();
	const reader = new ZipReader(new BlobReader(blob));
	const mismatch = () => new ToolError('The ZIP did not match the preview. No file was downloaded.');
	try {
		throwIfAborted(signal);
		const entries = await reader.getEntries();
		if (entries.length !== expected.length) throw mismatch();
		for (const [i, e] of entries.entries()) {
			throwIfAborted(signal);
			onEntry(i);
			const file = expected[i]!;
			if (e.directory || e.filename !== file.name || e.uncompressedSize !== file.blob.size) throw mismatch();
			const copy = await e.getData(new BlobWriter(), { checkSignature: true, signal });
			if (!(await sameBytes(file.blob, copy, signal))) throw mismatch();
		}
	} finally {
		await reader.close();
	}
}

export interface ZipWriteOptions {
	password?: string;
	/** Legacy PKWARE encryption — weak, only for very old unzip tools. */
	zipCrypto?: boolean;
	level: 'auto' | 'store' | 'max';
	signal?: AbortSignal;
	onProgress?: (fraction: number, name: string) => void;
	/** Where a large one goes. */
	file?: ResultFile | null;
}

/** Build a password-protected ZIP (WinZip AES-256 by default). */
export function writeProtectedZip(files: TFile[], o: ZipWriteOptions & { password: string }): Promise<Blob> {
	return writeZip(files, o);
}

export async function writeZip(files: TFile[], o: ZipWriteOptions): Promise<Blob> {
	const { BlobWriter, ZipWriter } = await zipjs();
	const { file } = o;
	const target = file ? new WritableStream<Uint8Array>({ write: (chunk) => file.write(chunk) }) : new BlobWriter('application/zip');
	const writer = new ZipWriter<unknown>(target as WritableStream, {
		password: o.password,
		encryptionStrength: 3,
		zipCrypto: !!o.zipCrypto,
		signal: o.signal
	});
	for (let i = 0; i < files.length; i++) {
		if (o.signal) throwIfAborted(o.signal);
		const f = files[i]!;
		o.onProgress?.(i / files.length, f.name);
		const store = o.level === 'store' || (o.level === 'auto' && STORED.test(f.type));
		const source = { readable: streamOf(f.blob), size: f.blob.size };
		await writer.add(f.name, source, { level: store ? 0 : o.level === 'max' ? 9 : 6, lastModDate: new Date() });
	}
	const blob = await writer.close();
	return file ? file.finish('application/zip') : (blob as Blob);
}

export interface ZipReadLimits {
	maxEntries: number;
	maxTotal: number;
	maxRatio: number;
	skip?: (name: string) => boolean;
	only?: ReadonlySet<string>;
	signal?: AbortSignal;
}

export const zipLimits = { maxEntries: 10_000, maxTotal: 2 * 1024 ** 3, maxRatio: 200 };
export const zipSystemFile = (name: string) => /(^|\/)(__MACOSX|\.DS_Store$|Thumbs\.db$)/.test(name);

/** Also used for names returned by libarchive. The ZIP reader rejects unsafe names before this step. */
export function safeEntryName(name: string): string {
	return name.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
}

export interface ListedZipFile {
	path: string;
	/** What it's called in the ZIP, if that's the name of a file before it. */
	name?: string;
	size: number;
	encrypted: boolean;
}

/**
 * Use the same decoder and admission checks for the preview and the worker, including ZIP64.
 * @param inMemory nothing is written under these names, so odd and equal ones are fine
 */
async function zipDirectory(reader: ZipReader<Blob>, name: string, limits: ZipReadLimits, inMemory = false) {
	const files: { entry: FileEntry; path: string }[] = [];
	const paths = new Set<string>();
	const folders = new Set<string>();
	let total = 0;
	let count = 0;
	/** Refuses names that aren't safe to write to a disk, and ones that would end up in the same place. */
	const admit = (path: string, link: boolean) => {
		const parts = path.normalize('NFKC').split('/');
		if (!path || path.length > 4096 || parts.length > 64 || link ||
			parts.some((p) => !p.trim() || /[. ]$|[\\:\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(p) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(p)))
			throw new ToolError('This ZIP contains a link or unsafe file path. Choose an archive with ordinary relative names.');
		const key = parts.join('/').toLowerCase().toUpperCase();
		const ambiguous = () => new ToolError('Two ZIP paths would collide. Rename the entries before extracting.');
		if (paths.has(key) || folders.has(key)) throw ambiguous();
		for (let i = key.indexOf('/'); i !== -1; i = key.indexOf('/', i + 1)) {
			const folder = key.slice(0, i);
			if (paths.has(folder)) throw ambiguous();
			folders.add(folder);
		}
		paths.add(key);
	};
	try {
		for await (const entry of reader.getEntriesGenerator({ filenameValidation: inMemory ? 'tolerant' : 'balanced' })) {
			limits.signal?.throwIfAborted();
			if (++count > limits.maxEntries) throw new ToolError('This archive has too many entries to open safely.');
			// Many programs unpack a file that's only marked as a folder or a link like any other.
			if (entry.directory && !(inMemory && entry.uncompressedSize)) continue;
			const path = inMemory ? entry.filename : safeEntryName(entry.filename);
			if (!inMemory) admit(path, !!entry.symlink);
			if (limits.skip?.(path)) continue;
			const { compressedSize, uncompressedSize } = entry;
			total += uncompressedSize;
			if (![compressedSize, uncompressedSize].every((v) => Number.isSafeInteger(v) && v >= 0) ||
				total > limits.maxTotal || (uncompressedSize > 50 * 1024 * 1024 && uncompressedSize > compressedSize * limits.maxRatio))
				throw new ToolError('This archive expands to an unsafe size (possible “zip bomb”).', 'If you trust this archive, open it with an app on your computer.');
			files.push({ entry: entry as FileEntry, path });
		}
	} catch (err) {
		limits.signal?.throwIfAborted();
		if (err instanceof ToolError) throw err;
		throw new ToolError(phrase("Couldn't open “{name}”.", { name }), 'The ZIP may be damaged or contain unsafe paths.');
	}
	return files;
}

export async function listZip(file: TFile, signal: AbortSignal): Promise<ListedZipFile[]> {
	const { BlobReader, ZipReader } = await zipjs();
	const reader = new ZipReader(new BlobReader(file.blob));
	try {
		signal.throwIfAborted();
		const files = await zipDirectory(reader, file.name, { ...zipLimits, signal });
		return files.map(({ entry, path }) => ({ path, size: entry.uncompressedSize, encrypted: entry.encrypted }));
	} finally {
		await reader.close();
	}
}

/** One checked file from an open ZIP. */
async function readEntry(e: FileEntry, path: string, name: string, signal?: AbortSignal): Promise<Uint8Array> {
	const { Uint8ArrayWriter, WARNING_MISMATCHED_LOCAL_FILE_HEADER_BIT_FLAG } = await zipjs();
	signal?.throwIfAborted();
	try {
		const data = await e.getData(new Uint8ArrayWriter(), {
			signal: signal, checkCrc32: true, checkLocalFilename: true, checkLocalDirectory: e.encrypted, checkOverlappingEntry: true
		});
		// Our streaming fflate writer sets the descriptor bit only on local headers.
		// Accept that one discrepancy only with a checked descriptor, never other mismatches.
		const local = e.localDirectory;
		const streaming = !e.encrypted && local?.dataDescriptor && e.rawBitFlag !== undefined && local.rawBitFlag === (e.rawBitFlag | 8);
		if (e.warnings?.some((w) => !streaming || w.reason !== WARNING_MISMATCHED_LOCAL_FILE_HEADER_BIT_FLAG))
			throw new ToolError(phrase('“{path}” has inconsistent ZIP headers.', { path }));
		if (data.length !== e.uncompressedSize) throw new ToolError(phrase('“{path}” has an incorrect size.', { path }));
		return data;
	} catch (err) {
		signal?.throwIfAborted();
		if (err instanceof ToolError) throw err;
		const msg = (err as Error).message ?? '';
		if (/password/i.test(msg)) throw new ToolError(
			phrase('Wrong password for “{name}”.', { name }),
			'Check the password (it is case-sensitive) and try again.'
		);
		if (/signature|crc|authentication/i.test(msg)) throw new ToolError(
			phrase('“{filename}” failed its integrity check.', { filename: e.filename }),
			'Check the ZIP and, if needed, the password.'
		);
		if (/compression method/i.test(msg)) throw new ToolError(
			phrase("“{filename}” uses a compression method this browser can't read.", {
				filename: e.filename
			})
		);
		throw new ToolError(
			phrase("Couldn't extract “{filename}” from “{name}”.", { filename: e.filename, name }),
			'The ZIP may be damaged.'
		);
	}
}

/** Extract every file from a (possibly encrypted) ZIP with zip.js. */
export async function readProtectedZip(blob: Blob, name: string, password: string, limits: ZipReadLimits): Promise<{ name: string; data: Uint8Array }[]> {
	const { BlobReader, ZipReader } = await zipjs();
	const reader = new ZipReader(new BlobReader(blob), password ? { password } : {});
	const out: { name: string; data: Uint8Array }[] = [];
	try {
		const entries = await zipDirectory(reader, name, limits);
		const files = entries.filter(({ path }) => !limits.only || limits.only.has(path));
		if (limits.only && files.length !== limits.only.size) throw new ToolError('The ZIP selection no longer matches. Select the files again.');
		if (files.some(({ entry }) => entry.encrypted) && !password) {
			throw new ToolError(phrase('“{name}” is password-protected.', { name }), 'Enter its password in Options, then try again.');
		}
		for (const { entry: e, path } of files) {
			out.push({ name: path, data: await readEntry(e, path, name, limits.signal) });
		}
	} finally {
		await reader.close();
	}
	return out;
}

export interface OpenZip {
	files: ListedZipFile[];
	read(path: string, signal?: AbortSignal): Promise<Uint8Array>;
	close(): Promise<void>;
}

/** Tells files of the same name apart: a.txt and a (2).txt. The first one keeps it. */
function apart(names: string[]): string[] {
	const taken = new Set(names);
	const counts = new Map<string, number>();
	return names.map((name) => {
		let n = counts.get(name) ?? 0;
		let path = name;
		if (n) {
			const [, stem = name, ending = ''] = /^(.*[^/\\])(\.[^./\\]+)$/s.exec(name) ?? [];
			do path = `${stem} (${++n})${ending}`;
			while (taken.has(path));
			taken.add(path);
		}
		counts.set(name, n || 1);
		return path;
	});
}

/** A ZIP whose files are unpacked one at a time, when they're needed. Close it when done. */
export async function openZip(file: TFile, limits: ZipReadLimits, password = ''): Promise<OpenZip> {
	const { BlobReader, ZipReader } = await zipjs();
	const reader = new ZipReader(new BlobReader(file.blob), password ? { password } : {});
	try {
		const listed = (await zipDirectory(reader, file.name, limits, true)).map(({ entry }) => entry);
		const entries = new Map(apart(listed.map(({ filename }) => filename)).map((path, i) => [path, listed[i]!]));
		return {
			files: [...entries].map(([path, { filename, uncompressedSize: size, encrypted }]) => ({ path, ...(path !== filename && { name: filename }), size, encrypted })),
			async read(path, signal) {
				const entry = entries.get(path);
				if (!entry) throw new ToolError(phrase('“{path}” isn’t in this ZIP.', { path }));
				if (entry.encrypted && !password) throw new ToolError(phrase('“{name}” is password-protected.', { name: file.name }), 'Unpack it first, then add the files inside.');
				return readEntry(entry, path, file.name, signal);
			},
			close: () => reader.close()
		};
	} catch (e) {
		await reader.close();
		throw e;
	}
}
