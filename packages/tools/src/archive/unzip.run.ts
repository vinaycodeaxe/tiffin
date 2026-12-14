import { formatBytes, mimeFromName, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { unzipSync } from 'fflate';
import { bool, bytesOf, makeFile, str, u8Part } from '../lib/util';
import { readProtectedZip, scanZip } from '../lib/zip';

const MAX_ENTRIES = 10_000;
const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
const MAX_RATIO = 200;
const HIDDEN = /(^|\/)(__MACOSX|\.DS_Store$|Thumbs\.db$)/;

/** Strip directory traversal and absolute paths from archive entry names. */
export function safeEntryName(name: string): string {
	return name
		.replace(/\\/g, '/')
		.split('/')
		.filter((p) => p && p !== '.' && p !== '..')
		.join('/');
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const skipHidden = bool(params.skipHidden);
	const out: TFile[] = [];
	let total = 0;

	if (scanZip(bytes)?.some((e) => e.encrypted)) {
		// Password-protected: zip.js handles WinZip AES and legacy ZipCrypto.
		const entries = await readProtectedZip(f.blob, f.name, str(params.password), {
			maxEntries: MAX_ENTRIES,
			maxTotal: MAX_TOTAL,
			maxRatio: MAX_RATIO,
			skip: (n) => n.endsWith('/') || (skipHidden && HIDDEN.test(n))
		});
		for (const e of entries) {
			const name = safeEntryName(e.name);
			if (!name) continue;
			total += e.data.length;
			out.push(makeFile(name, mimeFromName(name), u8Part(e.data)));
		}
		ctx.log(`Decrypted and extracted ${out.length} file(s), ${formatBytes(total)}`);
		return out;
	}

	let count = 0;
	let entries: Record<string, Uint8Array>;
	try {
		entries = unzipSync(bytes, {
			filter: (file) => {
				if (file.name.endsWith('/')) return false;
				if (skipHidden && HIDDEN.test(file.name)) return false;
				count++;
				total += file.originalSize;
				if (count > MAX_ENTRIES) throw new ToolError('This archive has too many files to open safely.');
				if (total > MAX_TOTAL || (file.size > 0 && file.originalSize / file.size > MAX_RATIO && file.originalSize > 50 * 1024 * 1024)) {
					throw new ToolError('This archive expands to an unsafe size (possible “zip bomb”).', 'Extract it with a desktop tool if you trust it.');
				}
				return true;
			}
		});
	} catch (e) {
		if (e instanceof ToolError) throw e;
		throw new ToolError(`Couldn't open “${f.name}”.`, 'The ZIP may be damaged or use an unsupported compression method.');
	}
	for (const [raw, data] of Object.entries(entries)) {
		const name = safeEntryName(raw);
		if (!name) continue;
		out.push(makeFile(name, mimeFromName(name), u8Part(data)));
	}
	ctx.log(`Extracted ${out.length} file(s), ${formatBytes(total)}`);
	return out;
};
