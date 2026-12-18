import { phrase, formatBytes, mimeFromName, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { encryptedZip, openArchive, prepareArchive } from '../lib/archive';
import { parseSelection } from '../lib/archive-tree';
import { bool, makeFile, str, u8Part } from '../lib/util';
import { readProtectedZip } from '../lib/zip';
import { safeEntryName } from './unzip.run';

const MAX_ENTRIES = 10_000;
const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
const HIDDEN = /(^|\/)(__MACOSX|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const skipHidden = bool(params.skipHidden);
	const selection = parseSelection(str(params.only));
	const only = selection && selection.name === f.name ? new Set(selection.paths) : null;
	if (only && !only.size) throw new ToolError('No files are selected.', 'Tick the files you want in the list, or press Select all.');
	const skip = (path: string) => path.endsWith('/') || (skipHidden && HIDDEN.test(path)) || (only !== null && !only.has(path));

	ctx.progress(0.02, 'Opening archive');
	const prepared = await prepareArchive(f.blob, f.name, f.type, MAX_TOTAL);
	if (prepared.kind === 'single') {
		// A plain .gz holds exactly one file.
		const name = safeEntryName(prepared.name) || 'file';
		ctx.log(`${f.name} → ${name} (${formatBytes(prepared.data.length)})`);
		return [makeFile(name, mimeFromName(name), u8Part(prepared.data))];
	}

	const bytes = new Uint8Array(await prepared.blob.arrayBuffer());
	let extracted: { path: string; data: Uint8Array }[];
	if (encryptedZip(bytes)) {
		// Password-protected ZIP: zip.js reads WinZip AES and ZipCrypto.
		ctx.progress(0.15, 'Decrypting');
		extracted = (await readProtectedZip(prepared.blob, f.name, str(params.password), { maxEntries: MAX_ENTRIES, maxTotal: MAX_TOTAL, maxRatio: 200, skip })).map((e) => ({ path: e.name, data: e.data }));
	} else {
		const archive = await openArchive(bytes, prepared.name, ctx.signal);
		try {
			const wanted = archive.entries.filter((e) => !skip(e.path));
			if (wanted.length > MAX_ENTRIES) throw new ToolError('This archive has too many files to open safely.');
			if (wanted.reduce((n, e) => n + e.size, 0) > MAX_TOTAL) throw new ToolError('This archive expands to more than 2 GB — too large to open safely here.', 'Pick fewer files, or use a desktop tool.');
			ctx.progress(
				0.15,
				phrase(wanted.length === 1 ? 'Extracting {count} file' : 'Extracting {count} files', { count: wanted.length })
			);
			const keep = new Set(wanted.map((e) => e.path));
			extracted = await archive.extract((path) => keep.has(path), { maxTotal: MAX_TOTAL });
			if (!extracted.length) {
				if (only) throw new ToolError(phrase('None of the selected files are in “{name}”.', { name: f.name }));
				// libarchive reports some damage as an early end, so "no files" may mean either.
				throw new ToolError(
					phrase('No files could be read from “{name}”.', { name: f.name }),
					archive.entries.length ? 'It only holds folders or system files.' : 'The archive is empty or damaged.'
				);
			}
		} finally {
			archive.close();
		}
	}

	const out: TFile[] = [];
	for (const e of extracted) {
		const name = safeEntryName(e.path);
		if (name) out.push(makeFile(name, mimeFromName(name), u8Part(e.data)));
	}
	if (!out.length) throw new ToolError(
		phrase('No files could be read from “{name}”.', { name: f.name }),
		'The archive is empty or damaged.'
	);
	ctx.log(
		phrase('{name}: {count} file(s), {reduce}', {
			name: f.name,
			count: out.length,
			reduce: formatBytes(out.reduce((n, x) => n + x.blob.size, 0))
		})
	);
	return out;
};
