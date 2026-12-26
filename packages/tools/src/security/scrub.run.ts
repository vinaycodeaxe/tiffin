import { phrase, type RunFn } from '@tiffin/core';
import { inspectBytes, scrubBytes } from '../lib/scrub';
import { bool, bytesOf, makeFile, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const found = await inspectBytes(bytes, f.type, f.name);
	const clean = await scrubBytes(bytes, f.type, f.name, bool(params.keepColor));
	const left = await inspectBytes(clean, f.type, f.name);
	const gone = new Set(found.filter((x) => !left.some((y) => y.label === x.label && y.value === x.value)).map((x) => x.label.toLowerCase()));
	if (gone.size) ctx.log(phrase('{name}: removed {value}', { name: f.name, value: [...gone].join(', ') }));
	else if (!left.length) ctx.log(phrase('{name}: no hidden metadata found — saved a tidy copy anyway', { name: f.name }));
	const out = makeFile(f.name, f.type, u8Part(clean));
	if (!left.length) return [out];
	const labels = phrase(left.map((_, i) => `{label${i}}`).join(', '), Object.fromEntries(left.map((x, i) => [`label${i}`, phrase(x.label)])));
	const note = phrase('{name}: still contains {value}', { name: f.name, value: labels });
	ctx.log(note);
	return [{ ...out, note }];
};
