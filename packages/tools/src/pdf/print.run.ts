import { degrees, PageSizes, PDFDocument, PDFName, type PDFPage } from '@cantoo/pdf-lib';
import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { MM } from '../lib/pdf-crop';
import { displaySize, pageGeometry } from '../lib/pdf-edit';
import { bytesOf, makeFile, str, throwIfAborted, tick, u8Part } from '../lib/util';

function visiblePage(page: PDFPage, index: number) {
	const crop = pageGeometry(page);
	const media = page.getMediaBox();
	const left = Math.max(crop.x, media.x);
	const bottom = Math.max(crop.y, media.y);
	const right = Math.min(crop.x + crop.width, media.x + media.width);
	const top = Math.min(crop.y + crop.height, media.y + media.height);
	const { rotation } = crop;
	if (![left, bottom, right, top].every(Number.isFinite) || right <= left || top <= bottom || rotation % 90 !== 0) {
		throw new ToolError(`Page ${index + 1} has an invalid printable area or rotation.`, 'Try re-saving this PDF.');
	}
	const size = displaySize({ x: left, y: bottom, width: right - left, height: top - bottom, rotation });
	return { box: { left, bottom, right, top }, rotation, ...size };
}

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
		if (src.catalog.has(PDFName.of('AcroForm'))) {
			src.getForm().flatten();
			await src.flush();
		}
		const views = pages.map(visiblePage);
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
		const out = await PDFDocument.create({ updateMetadata: false });
		for (const page of pages) {
			page.node.delete(PDFName.Annots);
			// A valid blank page may omit Contents. pdf-lib needs a stream array even for an empty form.
			if (!page.node.Contents()) page.node.set(PDFName.Contents, src.context.obj([]));
		}
		// Embed together so the copier shares fonts and images across all the sheets.
		const embedded = await out.embedPages(pages, views.map((v) => v.box));
		const padded = isBooklet ? Math.ceil(pages.length / 4) * 4 : pages.length;
		const sides = Math.ceil(padded / up);
		for (let side = 0; side < sides; side++) {
			if (side % 20 === 0) await tick();
			throwIfAborted(ctx.signal);
			ctx.progress(side / sides, `Laying out side ${side + 1} of ${sides}`);
			const sheet = out.addPage([width, height]);
			for (let slot = 0; slot < up; slot++) {
				// Outside in, alternating the low page between right (front) and left (back).
				const index = isBooklet ? (slot === side % 2 ? padded - 1 - side : side) : side * up + slot;
				const view = views[index];
				if (!view) continue;
				const scale = Math.min((cellW - 2 * inset) / view.width, (cellH - 2 * inset) / view.height);
				const w = view.width * scale;
				const h = view.height * scale;
				const x = (slot % columns) * cellW + (cellW - w) / 2;
				const y = height - (Math.floor(slot / columns) + 1) * cellH + (cellH - h) / 2;
				// /Rotate is clockwise. drawPage turns counter-clockwise about the unrotated bottom left.
				const r = view.rotation;
				sheet.drawPage(embedded[index]!, {
					x: x + (r === 180 || r === 270 ? w : 0),
					y: y + (r === 90 || r === 180 ? h : 0),
					xScale: scale,
					yScale: scale,
					rotate: degrees(-r)
				});
			}
		}
		ctx.log(isBooklet
			? `${sides / 2} sheet(s), ${padded - pages.length} blank page(s) added. Print double-sided, flip on the short edge, then fold.`
			: `${pages.length} page(s) on ${sides} side(s). Print one PDF page per side.`);
		const name = renameFile(file.name, { suffix: isBooklet ? 'booklet' : `${up}-up`, ext: 'pdf' });
		return [makeFile(name, PDF_MIME, u8Part(await savePdf(out)))];
	};
}

export const pagesPerSheet = print(false);
export const booklet = print(true);
