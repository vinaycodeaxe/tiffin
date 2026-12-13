import { formatBytes, mimeFromName, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { unzipSync } from 'fflate';
import { bool, bytesOf, makeFile, u8Part } from '../lib/util';

const MAX_ENTRIES = 10_000;
const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
const MAX_RATIO = 200;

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
	let count = 0;
	let total = 0;
	const skipHidden = bool(params.skipHidden);
	let entries: Record<string, Uint8Array>;
	try {
		entries = unzipSync(bytes, {
			filter: (file) => {
				if (file.name.endsWith('/')) return false;
				if (skipHidden && /(^|\/)(__MACOSX|\.DS_Store$|Thumbs\.db$)/.test(file.name)) return false;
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
		throw new ToolError(`Couldn't open “${f.name}”.`, 'The ZIP may be damaged, encrypted, or use an unsupported compression method.');
	}
	const out: TFile[] = [];
	for (const [raw, data] of Object.entries(entries)) {
		const name = safeEntryName(raw);
		if (!name) continue;
		out.push(makeFile(name, mimeFromName(name), u8Part(data)));
	}
	ctx.log(`Extracted ${out.length} file(s), ${formatBytes(total)}`);
	return out;
};
