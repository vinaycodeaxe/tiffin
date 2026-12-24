import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { PDF_MIME } from '../lib/pdf';
import type { PrintMode } from '../lib/pdf-colours';
import { printColours } from '../lib/pdf-print-colours';
import { bool, bytesOf, makeFile, str, u8Part } from '../lib/util';

export function printOptions(params: Record<string, unknown>) {
	const mode = str(params.mode, 'invert') as PrintMode;
	return {
		mode,
		pages: str(params.pages, 'all'),
		darkOnly: bool(params.darkOnly),
		lighten: bool(params.lighten),
		keepPhotos: bool(mode === 'invert' ? params.keepPhotos : params.colourPhotos),
		password: str(params.password) || undefined
	};
}

export const run: RunFn = async (files, params, ctx) => {
	const file = files[0]!;
	const { bytes, report } = await printColours(await bytesOf(file), file.name, printOptions(params), ctx);
	if (!report.changed.length) {
		ctx.log('None of the chosen pages is mostly dark, so nothing changed. Turn off “Only dark pages” to swap them anyway.');
		return [file];
	}
	ctx.log(phrase('Changed {count} page(s)', { count: report.changed.length }));
	if (report.light.length) ctx.log(phrase('{count} page(s) were already light and stay as they were', { count: report.light.length }));
	if (report.photos) ctx.log(phrase('{count} photo(s) kept as they were', { count: report.photos }));
	if (report.unchanged) ctx.log(phrase('{count} picture(s) or effect(s) couldn’t be changed and keep their colours', { count: report.unchanged }));
	return [makeFile(renameFile(file.name, { suffix: 'print' }), PDF_MIME, u8Part(bytes))];
};
