import { phrase, renameFile, ToolError, uiLabel, type RunFn } from '@tiffin/core';
import { PDF_MIME } from '../lib/pdf';
import type { PrintMode } from '../lib/pdf-colours';
import { printColours } from '../lib/pdf-print-colours';
import { SIGNED_COPY } from '../lib/pdf-review';
import { bool, bytesOf, explained, makeFile, str, u8Part } from '../lib/util';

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
	const { bytes, report } = await explained(
		async () => printColours(await bytesOf(file), file.name, printOptions(params), ctx),
		uiLabel('Couldn’t change the colours of this PDF.'),
		uiLabel('It may be damaged, or too large for this device. Try Repair PDF first, or fewer pages.')
	);
	if (!report.changed.length) {
		if (report.kept.length) throw new ToolError('These pages can’t be read well enough to change their colours.', 'Try Repair PDF first, then come back with the repaired copy.');
		ctx.log('None of the chosen pages is mostly dark, so nothing changed. Turn off “Only dark pages” to swap them anyway.');
		return [file];
	}
	ctx.log(phrase('Changed {count} page(s)', { count: report.changed.length }));
	if (report.light.length) ctx.log(phrase('{count} page(s) were already light and stay as they were', { count: report.light.length }));
	if (report.kept.length) ctx.log(phrase('{count} page(s) couldn’t be read well enough to change and stay as they were', { count: report.kept.length }));
	if (report.photos) ctx.log(phrase('{count} photo(s) kept as they were', { count: report.photos }));
	if (report.unchanged) ctx.log(phrase('{count} picture(s) or effect(s) couldn’t be changed and keep their colours', { count: report.unchanged }));
	if (report.signed) ctx.log(SIGNED_COPY, true);
	return [makeFile(renameFile(file.name, { suffix: 'print' }), PDF_MIME, u8Part(bytes))];
};
