import { phrase, ToolError, type UiMessage } from '@tiffin/core';

export interface Rational {
	n: bigint;
	d: bigint;
}

export function gcd(a: bigint, b: bigint): bigint {
	while (b) [a, b] = [b, a % b];
	return a < 0n ? -a : a;
}

export function fraction(n: bigint, d = 1n): Rational {
	if (!d) throw new ToolError('A denominator cannot be zero.');
	const divisor = gcd(n, d) * (d < 0n ? -1n : 1n);
	return { n: n / divisor, d: d / divisor };
}

export const add = (a: Rational, b: Rational) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
export const multiply = (a: Rational, b: Rational) => fraction(a.n * b.n, a.d * b.d);
export function divide(a: Rational, b: Rational) {
	if (!b.n) throw new ToolError('Cannot divide by zero.');
	return fraction(a.n * b.d, a.d * b.n);
}

export const exact = ({ n, d }: Rational) => d === 1n ? String(n) : `${n}/${d}`;

/** Round once, half away from zero. Callers use this for currency and cumulative split boundaries. */
export function rounded({ n, d }: Rational): bigint {
	return n < 0n ? -((-n + d / 2n) / d) : (n + d / 2n) / d;
}

export function decimal(value: Rational, places: number, fixed = false): string {
	const scale = 10n ** BigInt(places);
	const units = rounded({ n: value.n * scale, d: value.d });
	const abs = units < 0n ? -units : units;
	let tail = places ? String(abs % scale).padStart(places, '0') : '';
	if (!fixed) tail = tail.replace(/0+$/, '');
	return `${units < 0n ? '-' : ''}${abs / scale}${tail ? '.' + tail : ''}`;
}

/** Strict decimal input in the requested smallest unit, without rounding extra places. */
export function scaled(text: string, places: number, label: UiMessage): bigint {
	if (text.length > 32) throw new ToolError(phrase('{label}: limit this number to 32 characters.', { label: phrase(label) }));
	const s = text.trim();
	const match = /^([+-]?)(\d{0,9})(?:\.(\d+))?$/.exec(s);
	const tail = match?.[3] ?? '';
	if (!match || (!match[2] && !tail) || tail.length > places)
		throw new ToolError(
			phrase('{label}: use up to 9 whole digits{value}.', {
				label: phrase(label),
				value: places ? phrase(' and up to {places} decimal places', { places }) : phrase(', no decimals')
			})
		);
	return BigInt(`${match[1]}${match[2] || '0'}${tail.padEnd(places, '0')}`);
}

function operand(text: string): Rational {
	const s = text.trim();
	if (text.length <= 130) {
		const pair = /^([+-]?\d{1,60})\s*\/\s*([+-]?\d{1,60})$/.exec(s);
		if (pair) return fraction(BigInt(pair[1]!), BigInt(pair[2]!));
		const number = /^([+-]?)(\d{0,60})(?:\.(\d{1,60}))?$/.exec(s);
		if (number && (number[2] || number[3])) {
			const tail = number[3] ?? '';
			return fraction(BigInt(`${number[1]}${number[2]}${tail}`), 10n ** BigInt(tail.length));
		}
	}
	throw new ToolError('Use a fraction like -2/3, a whole number or a decimal. Limit each part to 60 digits.');
}

export type FractionOperation = 'simplify' | 'add' | 'subtract' | 'multiply' | 'divide';

export function calculateFraction(op: FractionOperation, left: string, right = ''): Rational {
	const a = operand(left);
	if (op === 'simplify') return a;
	const b = operand(right);
	switch (op) {
		case 'add': return add(a, b);
		case 'subtract': return add(a, { n: -b.n, d: b.d });
		case 'multiply': return multiply(a, b);
		case 'divide': return divide(a, b);
	}
}

/** A : B = C : D means A × D = B × C, but neither B nor D may be zero. */
export function proportion(terms: string[]) {
	const unknown = terms.findIndex((s) => !s.trim());
	if (terms.length !== 4 || terms.filter((s) => !s.trim()).length !== 1)
		throw new ToolError('Leave exactly one of the four terms blank.');
	const values = terms.map((s) => s.trim() ? operand(s) : null);
	if (values[1]?.n === 0n || values[3]?.n === 0n)
		throw new ToolError('B and D are denominators and cannot be zero.');
	const factor = values[3 - unknown]!;
	const denominator = unknown === 1 || unknown === 3;
	const other = unknown === 0 || unknown === 3 ? multiply(values[1]!, values[2]!) : multiply(values[0]!, values[3]!);
	if (!factor.n) {
		if (!other.n) throw new ToolError(denominator ? 'Many solutions: any non-zero value works.' : 'Many solutions: any value works.');
		throw new ToolError('No solution: zero times the missing term cannot equal a non-zero value.');
	}
	if (denominator && !other.n) throw new ToolError('No solution: the missing denominator would have to be zero.');
	return { name: 'ABCD'[unknown]!, value: divide(other, factor) };
}
