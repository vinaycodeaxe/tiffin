import { drawObject, PDFDocument, popGraphicsState, pushGraphicsState, concatTransformationMatrix, rgb } from '@cantoo/pdf-lib';
import { inkOn, MARGIN_COLOUR, RULE_COLOUR, type Sheet } from './handwriting';

/** Draws a page for inkMask(): white for full ink, darker for less, on a transparent canvas. */
export const MASK_INK = inkOn('#ffffff', '#000000');

/** How much ink covers each pixel, in 16 steps (two pixels to a byte): plenty for smooth edges, and small. */
export interface InkMask {
	width: number;
	height: number;
	bytes: Uint8Array;
	/** Whether `bytes` are zlib-compressed. */
	packed: boolean;
}

/** Ink strength from pixels drawn with MASK_INK, in the PDF's 4-bit rows (each row starts on a new byte). */
export function inkSteps(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array<ArrayBuffer> {
	const stride = Math.ceil(width / 2);
	const out = new Uint8Array(stride * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			const step = Math.round((rgba[i]! * rgba[i + 3]!) / (255 * 17));
			out[y * stride + (x >> 1)]! |= x % 2 ? step : step << 4;
		}
	}
	return out;
}

/** Compressed off the main thread where the browser can (a page is a few megabytes before compression). */
export async function inkMask(rgba: Uint8ClampedArray, width: number, height: number): Promise<InkMask> {
	const steps = inkSteps(rgba, width, height);
	if (typeof CompressionStream === 'undefined') return { width, height, bytes: steps, packed: false };
	const stream = new Blob([steps]).stream().pipeThrough(new CompressionStream('deflate'));
	return { width, height, bytes: new Uint8Array(await new Response(stream).arrayBuffer()), packed: true };
}

const MM = 72 / 25.4;
const colour = (hex: string) => {
	const n = parseInt(hex.slice(1), 16);
	return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/** One page per mask: the paper is drawn with sharp lines and the ink as a picture over it. */
export async function handwritingPdf(sheet: Sheet, tint: string, ink: string, masks: InkMask[]): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle('Handwriting-style pages');
	doc.setProducer('Tiffin (on-device)');
	const { context } = doc;
	const width = sheet.width * MM;
	const height = sheet.height * MM;
	const n = parseInt(ink.slice(1), 16);
	for (const mask of masks) {
		const page = doc.addPage([width, height]);
		if (tint !== '#ffffff') page.drawRectangle({ x: 0, y: 0, width, height, color: colour(tint) });
		for (const r of sheet.rules)
			page.drawLine({
				start: { x: r.x1 * MM, y: height - r.y1 * MM }, end: { x: r.x2 * MM, y: height - r.y2 * MM },
				thickness: 0.18 * MM, color: colour(r.margin ? MARGIN_COLOUR : RULE_COLOUR)
			});
		for (const d of sheet.dots)
			page.drawCircle({ x: d.x * MM, y: height - d.y * MM, size: 0.28 * MM, color: colour(RULE_COLOUR) });

		// A single pixel of ink, seen through the mask. PDF stretches both over the same page area.
		const dict = { Type: 'XObject', Subtype: 'Image', Width: mask.width, Height: mask.height, ColorSpace: 'DeviceGray', BitsPerComponent: 4 };
		const soft = context.register(
			mask.packed ? context.stream(mask.bytes, { ...dict, Filter: 'FlateDecode' }) : context.flateStream(mask.bytes, dict)
		);
		const image = context.register(
			context.stream(new Uint8Array([n >> 16, (n >> 8) & 255, n & 255]), {
				Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, SMask: soft
			})
		);
		page.pushOperators(
			pushGraphicsState(),
			concatTransformationMatrix(width, 0, 0, height, 0, 0),
			drawObject(page.node.newXObject('Ink', image)),
			popGraphicsState()
		);
	}
	return doc.save();
}
