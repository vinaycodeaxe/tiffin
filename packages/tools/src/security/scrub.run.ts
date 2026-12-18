import { phrase, type RunFn } from '@tiffin/core';
import { inspectBytes, scrubBytes } from '../lib/scrub';
import { bool, bytesOf, makeFile, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const found = await inspectBytes(bytes, f.type, f.name);
	const clean = await scrubBytes(bytes, f.type, f.name, bool(params.keepColor));
	const left = await inspectBytes(clean, f.type, f.name);
	ctx.log(
		found.length
			? phrase('{name}: removed {value}', { name: f.name, value: found.map((x) => x.label.toLowerCase()).join(', ') })
			: phrase('{name}: no hidden metadata found — saved a tidy copy anyway', { name: f.name })
	);
	if (left.length) ctx.log(
		phrase('{name}: still contains {value}', {
			name: f.name,
			value: left.map((x) => x.label.toLowerCase()).join(', ')
		})
	);
	return [makeFile(f.name, f.type, u8Part(clean))];
};
