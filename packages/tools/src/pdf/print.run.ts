import { PageSizes, PDFDocument } from '@cantoo/pdf-lib';
import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { MM } from '../lib/pdf-crop';
import { drawFit, printPages } from '../lib/pdf-print';
import { bytesOf, makeFile, str, throwIfAborted, tick, u8Part } from '../lib/util';

function print(isBooklet: boolean): RunFn {
	return async ([file], params, ctx) => {
		if (!file) throw new ToolError('Choose a PDF to print.');
		const up = isBooklet ? 2 : Number(params.perSheet ?? 2);
		const paper = params.paper ?? 'a4';
		const orientation = isBooklet ? 'landscape' : str(params.orientation, 'auto');
		const margin = params.margin ?? 5;
		if (![2, 4, 6, 9].includes(up)) throw new ToolError('Choose 2, 4, 6 or 9 pages per sheet.');
		if (paper !== 'a4' && paper !== 'letter') throw new ToolError('Choose A4 or US Letter paper.');
		if (!['portrait', 'landscape', 'auto'].includes(orientation)) throw new ToolError('Choose a sheet orientation.');
		if (typeof margin !== 'number' || !Number.isFinite(margin) || margin < 0 || margin > 25) {
			throw new ToolError('Choose a margin between 0 and 25 mm.');
		}

		throwIfAborted(ctx.signal);
		const src = await loadPdf(await bytesOf(file), file.name, str(params.password));
		const pages = src.getPages();
		if (!pages.length) throw new ToolError('This PDF has no pages to print.');
		if (pages.length > 5000) throw new ToolError('This PDF has more than 5,000 pages.', 'Split it with Organize pages first.');
		const out = await PDFDocument.create({ updateMetadata: false });
		const { views, embedded } = await printPages(src, out);
		const first = views[0]!;
		// A rectangular grid turns the sheet sideways relative to its pages (e.g. two portrait pages across).
		const rectangular = up === 2 || up === 6;
		const landscape = orientation === 'auto' ? (first.width > first.height) !== rectangular : orientation === 'landscape';
		const columns = landscape ? Math.ceil(Math.sqrt(up)) : Math.floor(Math.sqrt(up));
		const rows = up / columns;
		const [short, long] = paper === 'a4' ? PageSizes.A4 : PageSizes.Letter;
		const width = landscape ? long : short;
		const height = landscape ? short : long;
		const cellW = width / columns;
		const cellH = height / rows;
		const inset = margin * MM;
		const padded = isBooklet ? Math.ceil(pages.length / 4) * 4 : pages.length;
		const sides = Math.ceil(padded / up);
		for (let side = 0; side < sides; side++) {
			if (side % 20 === 0) await tick();
			throwIfAborted(ctx.signal);
			ctx.progress(side / sides, phrase('Laying out side {value} of {sides}', { value: side + 1, sides }));
			const sheet = out.addPage([width, height]);
			for (let slot = 0; slot < up; slot++) {
				// Outside in, alternating the low page between right (front) and left (back).
				const index = isBooklet ? (slot === side % 2 ? padded - 1 - side : side) : side * up + slot;
				const view = views[index];
				if (!view) continue;
				drawFit(sheet, embedded[index]!, view, {
					x: (slot % columns) * cellW + inset,
					y: height - (Math.floor(slot / columns) + 1) * cellH + inset,
					width: cellW - 2 * inset,
					height: cellH - 2 * inset
				});
			}
		}
		ctx.log(
			isBooklet
				? phrase('{value} sheet(s), {value2} blank page(s) added. Print double-sided, flip on the short edge, then fold.', {
						value: sides / 2,
						value2: padded - pages.length
					})
				: phrase('{count} page(s) on {sides} side(s). Print one PDF page per side.', { count: pages.length, sides })
		);
		const name = renameFile(file.name, { suffix: isBooklet ? 'booklet' : `${up}-up`, ext: 'pdf' });
		return [makeFile(name, PDF_MIME, u8Part(await savePdf(out)))];
	};
}

export const pagesPerSheet = print(false);
export const booklet = print(true);
