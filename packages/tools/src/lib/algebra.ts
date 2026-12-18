import { phrase, ToolError } from '@tiffin/core';
import { gcd } from './rational';

export const INTEGER_LIMIT = 1_000_000_000_000;

function properties(text: string) {
	if (text.length > 24 || !/^[+-]?\d+$/.test(text.trim()))
		throw new ToolError('Enter a signed or unsigned whole number without spaces or grouping marks.');
	const value = Number(text);
	if (Math.abs(value) > INTEGER_LIMIT)
		throw new ToolError(
			phrase('Use whole numbers from -{INTEGER_LIMIT} to {INTEGER_LIMIT2}.', { INTEGER_LIMIT, INTEGER_LIMIT2: INTEGER_LIMIT })
		);
	let n = Math.abs(value);
	const factors: number[] = [];
	// At most 500,000 trial divisors, even for a prime at the limit. Never loop on zero.
	for (let p = 2; p * p <= n; p += p === 2 ? 1 : 2) {
		while (n % p === 0) {
			factors.push(p);
			n /= p;
		}
	}
	if (n > 1) factors.push(n);
	return { value, factors, prime: value > 1 && factors.length === 1 };
}

export function integerProperties(first: string, second = '') {
	const a = properties(first);
	if (!second.trim()) return { items: [a], common: null };
	const b = properties(second);
	const x = BigInt(Math.abs(a.value));
	const y = BigInt(Math.abs(b.value));
	const divisor = gcd(x, y);
	return { items: [a, b], common: { gcd: divisor, lcm: divisor ? (x / divisor) * y : 0n } };
}

function coefficient(text: string) {
	if (text.length > 32) throw new ToolError('Limit each coefficient to 32 characters.');
	const m = /^([+-]?)(\d{0,15})(?:\.(\d{1,15}))?(?:e([+-]?\d{1,3}))?$/i.exec(text.trim());
	const v = Number(text);
	const digits = m && `${m[2]}${m[3] ?? ''}`;
	if (!m || !digits || digits.length > 15 || Math.abs(v) > 1e100 ||
		(/[1-9]/.test(digits) && Math.abs(v) < 1e-100))
		throw new ToolError('Use up to 15 digits per coefficient. Non-zero magnitudes must be between 1e-100 and 1e100.');
	const integer = BigInt(m[1] + digits);
	return { v, integer, power: integer ? Number(m[4] ?? 0) - (m[3]?.length ?? 0) : 0 };
}

export type Solution =
	| { kind: 'all' | 'none' }
	| { kind: 'linear' | 'repeated'; root: number }
	| { kind: 'real'; roots: [number, number] }
	| { kind: 'complex'; real: number; imaginary: number };

export function solveQuadratic(aText: string, bText: string, cText: string): Solution {
	const A = coefficient(aText);
	const B = coefficient(bText);
	const C = coefficient(cText);
	const { v: a } = A;
	const { v: b } = B;
	const { v: c } = C;
	if (!a) return b ? { kind: 'linear', root: -c / b } : { kind: c ? 'none' : 'all' };

	// Work out the sign and exact zero on a shared decimal scale, even near a repeated root.
	const scale = Math.min(A.power, B.power, C.power);
	const scaled = (x: typeof A) => x.integer * 10n ** BigInt(x.power - scale);
	const discriminant = scaled(B) ** 2n - 4n * scaled(A) * scaled(C);
	const middle = -b / (2 * a);
	if (!discriminant) return { kind: 'repeated', root: middle };
	const delta = Math.sqrt(Math.abs(Number(`${discriminant}e${2 * scale}`)));
	if (discriminant < 0n) return { kind: 'complex', real: middle, imaginary: delta / (2 * Math.abs(a)) };
	// Avoid cancellation in the smaller root by using the product of the roots.
	const q = -0.5 * (b < 0 ? b - delta : b + delta);
	const x = q / a;
	const y = c / q;
	return { kind: 'real', roots: [Math.min(x, y), Math.max(x, y)] };
}
