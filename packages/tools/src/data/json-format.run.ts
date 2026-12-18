import { phrase, formatBytes, type RunFn } from '@tiffin/core';
import { parseJson, sortKeysDeep } from '../lib/table';
import { bool, makeFile, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	let value = parseJson(await f.blob.text(), f.name);
	if (bool(params.sortKeys)) value = sortKeysDeep(value);
	const indent = str(params.indent, '2');
	const text = str(params.style, 'pretty') === 'minify' ? JSON.stringify(value) : JSON.stringify(value, null, indent === 'tab' ? '\t' : Number(indent));
	ctx.log(phrase('Valid JSON · {size} → {new}', { size: formatBytes(f.blob.size), new: formatBytes(new Blob([text]).size) }));
	return [makeFile(f.name, 'application/json', text + '\n')];
};
