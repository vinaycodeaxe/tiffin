import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { CASE_MODES, convertCase, readText, type CaseMode } from '../lib/text';
import { makeFile, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const mode = CASE_MODES.find((m) => m.value === str(params.mode, 'title'))?.value ?? ('title' as CaseMode);
	const out = convertCase(await readText(f), mode);
	ctx.log(phrase('{name}: converted to {value}', { name: f.name, value: phrase(CASE_MODES.find((m) => m.value === mode)!.label) }));
	return [makeFile(renameFile(f.name, { suffix: mode }), f.type || 'text/plain', out)];
};
