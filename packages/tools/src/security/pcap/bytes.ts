/** Small readers and formatters for packet bytes. Reading past the end gives 0, so a broken packet can't stop anything. */

export const u16 = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
export const u24 = (b: Uint8Array, at: number): number => (b[at]! << 16) | (b[at + 1]! << 8) | b[at + 2]!;
export const u32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
/** Least significant byte first. */
export const le16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
export const le32 = (b: Uint8Array, at: number): number => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
export const hex = (b: Uint8Array, at = 0, end = b.length, separator = ''): string => {
	let text = '';
	for (let i = at; i < Math.min(end, b.length); i++) text += (i > at ? separator : '') + HEX[b[i]!];
	return text;
};
export const hex16 = (value: number): string => `0x${value.toString(16).padStart(4, '0')}`;
export const hex32 = (value: number): string => `0x${value.toString(16).padStart(8, '0')}`;

export const macText = (b: Uint8Array, at: number): string => hex(b, at, at + 6, ':');
export const ipv4Text = (b: Uint8Array, at: number): string => `${b[at] ?? 0}.${b[at + 1] ?? 0}.${b[at + 2] ?? 0}.${b[at + 3] ?? 0}`;

/** In the usual short form (RFC 5952): the longest run of zeros becomes "::". */
export function ipv6Text(b: Uint8Array, at: number): string {
	// ::ffff:10.0.0.1
	if (!u32(b, at) && !u32(b, at + 4) && u32(b, at + 8) === 0xffff) return `::ffff:${ipv4Text(b, at + 12)}`;
	let best = -1;
	let length = 1;
	for (let i = 0; i < 8; ) {
		let n = 0;
		while (i + n < 8 && !u16(b, at + 2 * (i + n))) n++;
		if (n > length) [best, length] = [i, n];
		i += n || 1;
	}
	let text = '';
	for (let i = 0; i < 8; i++) {
		if (i === best) {
			text += '::';
			i += length - 1;
		} else text += (text && !text.endsWith(':') ? ':' : '') + u16(b, at + 2 * i).toString(16);
	}
	return text;
}

/** Text as it is in the bytes. What a screen can't show becomes a dot. */
export function plain(b: Uint8Array, at: number, end: number): string {
	let text = '';
	for (let i = at; i < Math.min(end, b.length); i++) text += b[i]! > 31 && b[i]! < 127 ? String.fromCharCode(b[i]!) : '.';
	return text;
}

const utf8 = new TextDecoder('utf-8');
/** Names and lines that somebody else wrote, without what could change how the text around them looks. */
export function words(b: Uint8Array, at: number, end: number): string {
	const stop = Math.min(end, b.length);
	let simple = stop - at < 1024;
	for (let i = at; simple && i < stop; i++) simple = b[i]! > 31 && b[i]! < 127;
	// Nearly always plain letters, and a capture can have millions of such lines.
	return simple ? String.fromCharCode(...b.subarray(at, Math.max(at, stop))) : clean(utf8.decode(b.subarray(at, Math.max(at, stop))));
}
export const clean = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]/gu, '·');

/** Without what can't be shown at its end, such as the end of a line. */
export function bare(text: string): string {
	let end = text.length;
	while (text[end - 1] === '·') end--;
	return text.slice(0, end);
}

export const startsWith = (b: Uint8Array, at: number, text: string): boolean => {
	for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false;
	return true;
};

const BITS = 16;
const SIZE = 1 << BITS;
const MASK = SIZE - 1;
type Numbers = Float64Array | Uint32Array | Int32Array | Uint16Array | Uint8Array;

/** A long list of numbers that grows in blocks, so adding to it never copies what's there. */
export class Column<T extends Numbers> {
	private blocks: T[] = [];
	length = 0;
	constructor(private readonly make: new (length: number) => T) {}
	push(value: number): number {
		const i = this.length++;
		if (!(i & MASK)) this.blocks.push(new this.make(SIZE));
		this.blocks[i >>> BITS]![i & MASK] = value;
		return i;
	}
	get(i: number): number {
		return this.blocks[i >>> BITS]![i & MASK]!;
	}
	set(i: number, value: number): void {
		this.blocks[i >>> BITS]![i & MASK] = value;
	}
	add(i: number, value: number): void {
		this.blocks[i >>> BITS]![i & MASK]! += value;
	}
}
