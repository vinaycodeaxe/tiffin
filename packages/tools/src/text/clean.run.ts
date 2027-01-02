import { formatCount, messageDetail, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { cleanOptions, cleanText, readText, type CleanResult } from '../lib/text';
import { makeFile } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	let res: CleanResult;
	try {
		res = cleanText(await readText(f), cleanOptions(params));
	} catch (e) {
		if (e instanceof ToolError) throw e;
		throw new ToolError(messageDetail(e), 'Check the Find pattern, or turn off “Find is a regular expression”.');
	}
	const parts = [
		res.duplicates && `${formatCount(res.duplicates)} duplicate${res.duplicates === 1 ? '' : 's'}`,
		res.empty && `${formatCount(res.empty)} empty line${res.empty === 1 ? '' : 's'}`
	].filter(Boolean);
	ctx.log(
		`${f.name}: ${formatCount(res.linesIn)} → ${formatCount(res.linesOut)} lines` +
			(parts.length ? ` (removed ${parts.join(' and ')})` : '') +
			(res.replacements ? ` · ${formatCount(res.replacements)} replacement${res.replacements === 1 ? '' : 's'}` : '')
	);
	return [makeFile(renameFile(f.name, { suffix: 'clean' }), f.type || 'text/plain', res.text)];
};
