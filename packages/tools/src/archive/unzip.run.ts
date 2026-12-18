import { phrase, formatBytes, mimeFromName, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { parseSelection } from '../lib/archive-tree';
import { bool, makeFile, str, u8Part } from '../lib/util';
import { readProtectedZip, zipLimits, zipSystemFile } from '../lib/zip';
export { safeEntryName } from '../lib/zip';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const raw = str(params.only);
	const selection = parseSelection(raw);
	if (raw && (!selection || selection.name !== f.name)) throw new ToolError('The ZIP selection no longer matches. Select the files again.');
	const skipHidden = params.skipHidden === undefined || bool(params.skipHidden);
	const only = selection ? new Set(selection.paths.filter((path) => !skipHidden || !zipSystemFile(path))) : undefined;
	if (only && !only.size) throw new ToolError('No files are selected.', 'Tick at least one file or select all.');
	const entries = await readProtectedZip(f.blob, f.name, str(params.password), {
		...zipLimits, signal: ctx.signal, only, skip: skipHidden ? zipSystemFile : undefined
	});
	if (!entries.length) throw new ToolError('There are no files to extract.', 'Check the system files option or choose a different ZIP.');
	const out: TFile[] = [];
	let total = 0;
	for (const { name, data } of entries) {
		total += data.length;
		out.push(makeFile(name, mimeFromName(name), u8Part(data)));
	}
	ctx.log(phrase('Extracted {count} file(s), {total}', { count: out.length, total: formatBytes(total) }));
	return out;
};
