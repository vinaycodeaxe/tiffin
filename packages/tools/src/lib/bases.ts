import { english, uiLabel, type Translator } from '@tiffin/core';

/** Integer base conversion with BigInt: any base 2–36, prefixes, two's complement and bit views. */

export type ParseResult = { ok: true; value: bigint; base: number } | { ok: false; error: string };

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const PREFIX: Record<string, number> = { '0x': 16, '0o': 8, '0b': 2 };

export const BASE_NAMES: Record<number, string> = { 2: uiLabel('binary'), 8: uiLabel('octal'), 10: uiLabel('decimal'), 16: uiLabel('hexadecimal'), 36: uiLabel('base 36') };

/**
 * Parse an integer written in `base` (or detect 0x/0o/0b prefixes with `auto`, else decimal).
 * Spaces, underscores and (in decimal) thousands commas are ignored.
 */
export function parseInteger(input: string, base: number | 'auto' = 'auto', tr: Translator = english): ParseResult {
	let s = input.trim().replace(/[\s_]/g, '');
	if (!s) return { ok: false, error: 'Type a number.' };
	let negative = false;
	if (s[0] === '-' || s[0] === '+') {
		negative = s[0] === '-';
		s = s.slice(1);
	}
	let b = base === 'auto' ? 10 : base;
	const prefix = PREFIX[s.slice(0, 2).toLowerCase()];
	if (prefix && (base === 'auto' || base === prefix)) {
		b = prefix;
		s = s.slice(2);
	} else if (base === 'auto' && /[a-f]/i.test(s) && /^[0-9a-f]+$/i.test(s)) {
		return { ok: false, error: 'Letters need a base — add 0x for hex, or choose the base.' };
	}
	if (b === 10) s = s.replace(/,/g, '');
	if (!s) return { ok: false, error: 'Add digits after the prefix.' };
	if (b < 2 || b > 36) return { ok: false, error: 'Base must be between 2 and 36.' };
	const allowed = DIGITS.slice(0, b);
	let value = 0n;
	const B = BigInt(b);
	for (const ch of s.toLowerCase()) {
		const d = allowed.indexOf(ch);
		if (d < 0) return { ok: false, error: tr("“{ch}” isn't a {base} digit ({hint}).", {
			ch,
			base: tr(BASE_NAMES[b] ?? `base-${b}`),
			hint:
				b <= 10
					? tr('use 0–{max}', { max: b - 1 })
					: tr('use 0–9 and a–{max}', { max: DIGITS[b - 1] })
		}) };
		value = value * B + BigInt(d);
	}
	return { ok: true, value: negative ? -value : value, base: b };
}

export function toBase(value: bigint, base: number, upper = false): string {
	const neg = value < 0n;
	let s = (neg ? -value : value).toString(base);
	if (upper) s = s.toUpperCase();
	return neg ? `-${s}` : s;
}

/** Group digits from the right: ("11110000", 4) → "1111 0000". */
export function groupDigits(s: string, size: number, sep = ' '): string {
	if (size <= 0) return s;
	const neg = s.startsWith('-');
	const body = neg ? s.slice(1) : s;
	const out: string[] = [];
	for (let i = body.length; i > 0; i -= size) out.unshift(body.slice(Math.max(0, i - size), i));
	return (neg ? '-' : '') + out.join(sep);
}

export const mask = (bits: number) => (1n << BigInt(bits)) - 1n;

/** The bit pattern of `value` in `bits` bits (two's complement for negatives). */
export function toUnsigned(value: bigint, bits: number): bigint {
	return value & mask(bits);
}

/** Read a `bits`-wide pattern as a signed two's-complement number. */
export function toSigned(pattern: bigint, bits: number): bigint {
	const p = pattern & mask(bits);
	return p >> BigInt(bits - 1) ? p - (1n << BigInt(bits)) : p;
}

export function fits(value: bigint, bits: number, signed: boolean): boolean {
	if (signed) return value >= -(1n << BigInt(bits - 1)) && value < 1n << BigInt(bits - 1);
	return value >= 0n && value <= mask(bits);
}

/** Smallest standard width (8/16/32/64/128) that holds the value, if any. */
export function smallestWidth(value: bigint, signed: boolean): number | null {
	for (const w of [8, 16, 32, 64, 128]) if (fits(value, w, signed)) return w;
	return null;
}

export function bitLength(value: bigint): number {
	let v = value < 0n ? -value : value;
	let n = 0;
	while (v > 0n) {
		v >>= 1n;
		n++;
	}
	return n;
}

/** Bits from most to least significant. */
export function bitsOf(pattern: bigint, bits: number): number[] {
	const out: number[] = [];
	for (let i = bits - 1; i >= 0; i--) out.push(Number((pattern >> BigInt(i)) & 1n));
	return out;
}

export function flipBit(pattern: bigint, index: number): bigint {
	return pattern ^ (1n << BigInt(index));
}

/** Text of a number for each common base. */
export function allBases(value: bigint, upper = false): Record<'bin' | 'oct' | 'dec' | 'hex' | 'b36', string> {
	return { bin: toBase(value, 2), oct: toBase(value, 8), dec: value.toString(10), hex: toBase(value, 16, upper), b36: toBase(value, 36, upper) };
}
