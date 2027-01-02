/** Places in a file, as somebody sees and types them: in hex, or as decimal numbers. */
export const showOffset = (at: number, decimal: boolean): string =>
	decimal ? String(at) : at.toString(16).toUpperCase();

function readNumber(text: string, decimal: boolean): number | null {
	const hex = /^(?:0x|\$)([\da-f]+)$|^([\da-f]+)h$/i.exec(text);
	if (hex) return parseInt(hex[1] ?? hex[2]!, 16);
	if (decimal && /^\d+$/.test(text)) return Number(text);
	return /^[\da-f]+$/i.test(text) ? parseInt(text, 16) : null;
}

/**
 * Where to go: 1F0, 0x1F0 or 496, +10 and -10 from the cursor, or a part as 1F0-2FF and, with its length, 1F0+10. Nothing when
 * it isn't a place in the file.
 */
export function readOffset(
	text: string,
	{ decimal, cursor, size }: { decimal: boolean; cursor: number; size: number }
): { at: number; length: number } | null {
	const [, sign, first, join, second] =
		/^([+-]?)\s*([$\da-fxh]+)(?:\s*(-|–|\.\.|:|\+)\s*([$\da-fxh]+))?$/i.exec(
			text.trim().replaceAll(',', '')
		) ?? [];
	if (!first) return null;
	let at = readNumber(first, decimal);
	if (at === null) return null;
	if (sign) at = cursor + (sign === '+' ? at : -at);
	const other = second === undefined ? at : readNumber(second, decimal);
	if (other === null) return null;
	const length = second === undefined ? 1 : join === '+' ? other : other - at + 1;
	return at >= 0 && at <= size && length > 0
		? { at, length: Math.min(length, Math.max(1, size - at)) }
		: null;
}
