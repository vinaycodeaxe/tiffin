/** Where text ends: how wide it is, going by the widths that PDFs store with their fonts. */
import { isStandardFont, PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, StandardFontEmbedder, type PDFObject } from '@cantoo/pdf-lib';
import { skipNested, type ContentOp } from './pdf-content';
import type { Box, Pen } from './pdf-drawing';
import { numbersIn } from './pdf-functions';

const n = PDFName.of;
const latin = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

export interface Letters {
	/** How many bytes stand for a letter. */
	step: 1 | 2;
	/** The width of each, in units of the text size. */
	width: (code: number) => number;
	/** They run from top to bottom. */
	down?: boolean;
}

function number(dict: PDFObject | undefined, key: string): number | undefined {
	const value = dict instanceof PDFDict ? dict.lookup(n(key)) : undefined;
	return value instanceof PDFNumber ? value.asNumber() : undefined;
}

export function lettersOf(font: PDFObject | undefined): Letters {
	if (!(font instanceof PDFDict)) return { step: 1, width: () => 0.5 };
	if (font.lookup(n('Subtype')) === n('Type0')) {
		const fonts = font.lookup(n('DescendantFonts'));
		const inner = fonts instanceof PDFArray ? fonts.lookup(0) : undefined;
		const usual = number(inner, 'DW') ?? 1000;
		const widths = new Map<number, number>();
		// Either a first code and a list, or a first and a last code and their width.
		const list = inner instanceof PDFDict ? inner.lookup(n('W')) : undefined;
		const items = list instanceof PDFArray ? list.asArray().map((_, i) => list.lookup(i)) : [];
		const value = (i: number) => (items[i] instanceof PDFNumber ? (items[i] as PDFNumber).asNumber() : 0);
		for (let i = 0, room = 100_000; i + 1 < items.length && room > 0; ) {
			const own = numbersIn(items[i + 1]);
			const count = own ? own.length : Math.min(room, Math.max(0, value(i + 1) - value(i) + 1));
			for (let k = 0; k < count; k++) widths.set(value(i) + k, own ? own[k]! : value(i + 2));
			room -= count;
			i += own ? 2 : 3;
		}
		return { step: 2, width: (code) => (widths.get(code) ?? usual) / 1000, down: /-V$/.test(String(font.lookup(n('Encoding')))) };
	}
	const widths = numbersIn(font.lookup(n('Widths')));
	if (widths) {
		const first = number(font, 'FirstChar') ?? 0;
		const missing = number(font.lookup(n('FontDescriptor')), 'MissingWidth') ?? 0;
		const unit = font.lookup(n('Subtype')) === n('Type3') ? Math.abs(numbersIn(font.lookup(n('FontMatrix')))?.[0] ?? 0.001) : 0.001;
		return { step: 1, width: (code) => (widths[code - first] ?? missing) * unit };
	}
	// Only the fonts that every reader has come without widths.
	const name = font.lookup(n('BaseFont'));
	const standard = StandardFontEmbedder.for([name instanceof PDFName ? name.decodeText() : '', 'Helvetica'].find(isStandardFont)!);
	const known = Array.from({ length: 256 }, (_, code) => {
		try {
			return standard.widthOfTextAtSize(String.fromCharCode(code), 1);
		} catch {
			return 0.5;
		}
	});
	return { step: 1, width: (code) => known[code]! };
}

/** The box around what a text operator shows, without the blanks at its ends. Undefined when there is nothing else. Moves the pen on. */
export function writeText(pen: Pen, bytes: Uint8Array, op: ContentOp, { step, width, down }: Letters): Box | undefined {
	const { size, spacing, words, stretch } = pen.text;
	let x = 0;
	let from: number | undefined;
	let to = 0;
	let listed = false;
	for (let i = op.start; i < op.end; ) {
		const c = bytes[i]!;
		if (c === 0x28 || c === 0x3c) {
			const end = skipNested(bytes, i, op.end);
			if (end < 0) break;
			const codes = (c === 0x28 ? PDFString : PDFHexString).of(latin(bytes.subarray(i + 1, end - 1))).asBytes();
			for (let k = 0; k + step <= codes.length; k += step) {
				const code = step === 1 ? codes[k]! : codes[k]! * 256 + codes[k + 1]!;
				const start = x;
				x += (down ? 1 : width(code)) * size + spacing + (step === 1 && code === 32 ? words : 0);
				// In fonts numbered by glyph, 3 is the usual space.
				if (code === 32 || (step === 2 && code === 3)) continue;
				from ??= start;
				to = x;
			}
			i = end;
		} else if (listed && ((c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x2e || c === 0x2b)) {
			let end = i + 1;
			while (end < op.end && ((bytes[end]! >= 0x30 && bytes[end]! <= 0x39) || bytes[end] === 0x2e)) end++;
			x -= ((Number(latin(bytes.subarray(i, end))) || 0) / 1000) * size;
			i = end;
		} else {
			listed ||= c === 0x5b;
			i++;
		}
	}
	const box = pen.write((from ?? 0) * stretch, to * stretch, x * stretch, down);
	return from === undefined ? undefined : box;
}
