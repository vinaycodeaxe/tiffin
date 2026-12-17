import { describe, expect, it } from 'vitest';
import { ToolError } from '@tiffin/core';
import { integerProperties, solveQuadratic } from '../src/lib/algebra';
import { calculateFraction, decimal, exact, proportion } from '../src/lib/rational';
import { scientific } from '../src/lib/scientific';

describe('exact fractions and proportions', () => {
	it('normalises signs, decimals and values beyond the safe integer range', () => {
		expect(exact(calculateFraction('simplify', ' 18 / -42 '))).toBe('-3/7');
		expect(exact(calculateFraction('subtract', '2/3', '7/9'))).toBe('-1/9');
		expect(exact(calculateFraction('add', '9007199254740993/2', '.5'))).toBe('4503599627370497');
		expect(exact(calculateFraction('multiply', '-0.25', '-1/3'))).toBe('1/12');
		expect(decimal(calculateFraction('divide', '-1', '8'), 2)).toBe('-0.13');
		expect(exact(calculateFraction('simplify', '-0/-3'))).toBe('0');
		for (const bad of ['2 / 0', '1.2.3', '4//3', ' ', '1e3', '1'.repeat(61)])
			expect(() => calculateFraction('simplify', bad)).toThrow(ToolError);
		expect(() => calculateFraction('divide', '3', '0/7')).toThrow(/zero/);
	});

	it('solves each missing position and distinguishes impossible and ambiguous proportions', () => {
		const values = ['-1/2', '3', '2', '-12'];
		for (const [index, expected] of values.entries()) {
			const answer = proportion(values.with(index, ''));
			expect(answer.name).toBe('ABCD'[index]);
			expect(exact(answer.value)).toBe(expected);
		}
		expect(exact(proportion(['0', '1', '', '-7']).value)).toBe('0');
		expect(() => proportion(['0', '', '0', '1'])).toThrow(/Many solutions.*non-zero/);
		expect(() => proportion(['1', '2', '0', ''])).toThrow(/No solution.*denominator/);
		expect(() => proportion(['1', '', '0', '1'])).toThrow(/No solution/);
		expect(() => proportion(['1', '0', '1', ''])).toThrow(/denominators/);
		expect(() => proportion(['', '2', '', '1'])).toThrow(/exactly one/);
		expect(() => proportion(values)).toThrow(/exactly one/);
	});
});

describe('integer properties', () => {
	it('factors signed integers and preserves exact large common multiples', () => {
		const pair = integerProperties('-72', '42');
		expect(pair.items[0]).toEqual({ value: -72, factors: [2, 2, 2, 3, 3], prime: false });
		expect(pair.common).toEqual({ gcd: 6n, lcm: 504n });
		expect(integerProperties('1000000000000', '999999999999').common?.lcm).toBe(999999999999000000000000n);
		expect(integerProperties('2147483647').items[0]?.prime).toBe(true);
		expect(integerProperties('-7').items[0]?.prime).toBe(false);
	});

	it('has explicit zero and unit conventions and a hard bound before trial division', () => {
		const pair = integerProperties('0', '1');
		expect(pair.items.map((n) => [n.prime, n.factors])).toEqual([[false, []], [false, []]]);
		expect(pair.common).toEqual({ gcd: 1n, lcm: 0n });
		expect(integerProperties('0', '0').common).toEqual({ gcd: 0n, lcm: 0n });
		for (const bad of ['1.1', '3e4', '0xff', '--2', '', '1000000000001', '2'.repeat(10000)])
			expect(() => integerProperties(bad)).toThrow(ToolError);
	});
});

describe('quadratic solver', () => {
	it('keeps small roots, handles cancellations and classifies using decimal inputs', () => {
		const result = solveQuadratic('1', '1e12', '1');
		expect(result).toEqual({ kind: 'real', roots: [-1e12, -1e-12] });
		expect(solveQuadratic('0.1', '0.6', '0.9')).toMatchObject({ kind: 'repeated', root: expect.closeTo(-3, 12) });
		expect(solveQuadratic('-2', '4', '-10')).toEqual({ kind: 'complex', real: 1, imaginary: 2 });
		expect(solveQuadratic('1e-100', '0', '-1e100')).toEqual({ kind: 'real', roots: [-1e100, 1e100] });
		expect(solveQuadratic('1', '-2', '0.99999999999999').kind).toBe('real');
	});

	it('distinguishes non-quadratics from invalid or unsafe coefficients', () => {
		expect(solveQuadratic('0', '-2', '6')).toEqual({ kind: 'linear', root: 3 });
		expect(solveQuadratic('0', '0', '0').kind).toBe('all');
		expect(solveQuadratic('0', '0', '4').kind).toBe('none');
		for (const bad of ['', '1/3', '1e-500', '3e101', 'NaN', '1.234567890123456'])
			expect(() => solveQuadratic(bad, '1', '1')).toThrow(ToolError);
	});
});

describe('bounded expression grammar', () => {
	const calc = (s: string) => scientific(s, 'degrees', 12);
	it('applies standard precedence, right powers, factorials and non-negative modulo', () => {
		expect(calc('-2^2 + 2^-3')).toBe('-3.875');
		expect(calc('2^3^2')).toBe('512');
		expect(calc('3! + 4 × (5 − 2) ÷ 2 + 2^3!')).toBe('76');
		expect(calc('-7 mod 5 + 7 % 5')).toBe('5');
		expect(calc('0! + 1.2e-3')).toBe('1.0012');
	});

	it('evaluates roots, logs and angles before rounding significant digits', () => {
		expect(calc('sqrt(25) + cbrt(-8) + root(-32, 5)')).toBe('1');
		expect(calc('log(1000) + log(81, 3) + ln(e) + log2(8)')).toBe('11');
		expect(calc('sin(30) + cos(90) + tan(45)')).toBe('1.5');
		expect(calc('asin(1) + acos(0) + atan(1)')).toBe('225');
		expect(scientific('sin(π / 2) + cos(pi)', 'radians', 10)).toBe('0');
		expect(scientific('1/3', 'radians', 4)).toBe('0.3333');
	});

	it('rejects non-math syntax, invalid domains, excess work and extra input', () => {
		for (const s of [
			'1/0', '0^0', 'sqrt(-1)', 'ln(0)', 'log(64,1)', 'tan(90)', 'asin(2)', 'root(-1,2)', 'root(9,0)', '5 mod 0',
			'171!', '(-2)!', '1.5!', '4!!', 'exp(1000)', 'exp(-1000)', '1e-200^2', '1e-300 / 1e300',
			'1e999', '1e-999', '1..2', '2 3', '2pi', 'sin()', '3+',
			'2(3)', 'sin(3,2)', '(1+2', 'pi)', '1;2', 'foo(2)', 'Math.sqrt(4)', '1="2"', 'constructor(1)',
			'('.repeat(33) + '1' + ')'.repeat(33), '1+'.repeat(129) + '1', ' '.repeat(513)
		]) expect(() => calc(s), s).toThrow(ToolError);
		expect(() => scientific('1', 'degrees', 16)).toThrow(/digits/);
	});
});
