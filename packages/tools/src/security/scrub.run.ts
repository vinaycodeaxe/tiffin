import { phrase, type RunFn } from '@tiffin/core';
import { SIGNED_COPY } from '../lib/pdf-review';
import { inspectBytes, keyOf, scrubBytes, SIGNATURE, type Finding } from '../lib/scrub';
import { bool, bytesOf, makeFile, u8Part } from '../lib/util';

/** What was found, each in the reader's language. */
function named(found: Finding[]) {
	const labels = [...new Set(found.map(({ label }) => label))];
	return phrase(labels.map((_, i) => `{label${i}}`).join(', '), Object.fromEntries(labels.map((label, i) => [`label${i}`, phrase(label)])));
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const found = await inspectBytes(bytes, f.type, f.name);
	const clean = await scrubBytes(bytes, f.type, f.name, bool(params.keepColor));
	const left = await inspectBytes(clean, f.type, f.name);
	const kept = new Set(left.map(keyOf));
	const gone = found.filter((x) => !kept.has(keyOf(x)));
	if (gone.length) ctx.log(phrase('{name}: removed {value}', { name: f.name, value: named(gone) }));
	else if (!left.length) ctx.log(phrase('{name}: no hidden metadata found — saved a tidy copy anyway', { name: f.name }));
	if (gone.some(({ label }) => label === SIGNATURE)) ctx.log(SIGNED_COPY, true);
	const out = makeFile(f.name, f.type, u8Part(clean));
	if (!left.length) return [out];
	const note = phrase('{name}: still contains {value}', { name: f.name, value: named(left) });
	ctx.log(note);
	return [{ ...out, note }];
};
