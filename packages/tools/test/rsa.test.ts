import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { belong, crypt, example, factors, fitting, inverse, isPrime, keyFrom, modulus, numbersIn, numbersOf, power, split, textOf, wholeNumber, type Power } from '../src/security/rsa';
import { dice } from '../src/security/cipher/solve';

/** p, q, e, d, d by λ(n), a message and its secret, made with Python's pow(). */
const vectors = (JSON.parse(readFileSync(new URL('./fixtures/rsa-vectors.json', import.meta.url), 'utf8')) as string[][]).map((row) => row.map(BigInt));
// RSA-896 and its factors, as Stephen A. Weis published them on 19 September 2026.
const P = 636606729769440499166579950236036751749912014371509557713570027508971809534551913252252094954941974952859310861988904737359709200557919n;
const N = 412023436986659543855531365332575948179811699844327982845455626433876445565248426198098870423161841879261420247188869492560931776375033421130982397485150944909106910269861031862704114880866970564902903653658867433731720813104105190864254793282601391257624033946373269391n;

describe('RSA', () => {
	it('matches the example of Rivest, Shamir and Adleman from 1978', () => {
		const key = keyFrom(47n, 59n, 17n);
		expect(key).toMatchObject({ n: 2773n, phi: 2668n, d: 157n });
		const message = [920n, 1900n, 112n, 1200n, 718n, 505n, 1100n, 2015n, 13n, 500n];
		const secret = [948n, 2342n, 1084n, 1444n, 2663n, 2390n, 778n, 774n, 219n, 1655n];
		expect(crypt(message, key.e, key.n)).toEqual(secret);
		expect(crypt(secret, key.d, key.n)).toEqual(message);
	});

	it('matches Python, from five bits up to a key of 1024', () => {
		for (const [p, q, e, d, shorter, message, secret] of vectors as [bigint, bigint, bigint, bigint, bigint, bigint, bigint][]) {
			const key = keyFrom(p, q, e);
			expect([key.d, key.shorter], `${p}`).toEqual([d, shorter]);
			expect(crypt([message], e, key.n)).toEqual([secret]);
			expect(crypt([secret], d, key.n)).toEqual([message]);
			expect(crypt([secret], shorter, key.n), 'by λ(n), too').toEqual([message]);
			expect(belong(key.n, e, d)).toBe(true);
			expect(belong(key.n, e, d + 2n)).toBe(false);
		}
	});

	it('writes each step so that it can be checked by hand', () => {
		const { rows, d, phi, e, n } = keyFrom(61n, 53n, 17n);
		expect([n, phi, d]).toEqual([3233n, 3120n, 2753n]);
		expect(rows.map(({ a, b, times, rest, multiple }) => [a, b, times, rest, multiple])).toEqual([
			[3120n, 17n, 183n, 9n, -183n],
			[17n, 9n, 1n, 8n, 184n],
			[9n, 8n, 1n, 1n, -367n]
		]);
		for (const row of rows) {
			expect(row.times * row.b + row.rest).toBe(row.a);
			expect((((row.multiple * e - row.rest) % phi) + phi) % phi).toBe(0n);
		}
		const steps: Power[] = [];
		expect(power(65n, 17n, 3233n, steps)).toBe(2790n);
		expect(steps.map(({ bit, from, times, to }) => [bit, from, times, to])).toEqual([
			['1', 1n, true, 65n],
			['0', 65n, false, 992n],
			['0', 992n, false, 1232n],
			['0', 1232n, false, 1547n],
			['1', 1547n, true, 2790n]
		]);
		expect(power(5n, 0n, 7n)).toBe(1n);
	});

	it('refuses work that would stop the page for long', () => {
		const n = 2n ** 2047n + 9n;
		expect(() => crypt(Array.from({ length: 40 }, () => 65n), n - 2n, n)).toThrow('That’s too much for such a long key. Use a shorter message.');
		expect(crypt([65n], n - 2n, n)).toHaveLength(1);
		// A lesson's numbers stay quick for any message.
		expect(crypt(Array.from({ length: 5000 }, () => 65n), 2753n, 3233n)).toHaveLength(5000);
	});

	it('takes an e that’s larger than φ(n), or 1 more than a multiple of it', () => {
		expect(keyFrom(61n, 53n, 65537n).d).toBe(keyFrom(61n, 53n, 17n).d);
		expect(inverse(3121n, 3120n)).toEqual({ rows: [{ a: 3121n, b: 3120n, times: 1n, rest: 1n, multiple: 1n }], d: 1n });
	});

	it('says what’s wrong with the numbers', () => {
		const said = (run: () => unknown) => {
			try {
				run();
			} catch (e) {
				return String((e as Error).message);
			}
			return 'nothing';
		};
		expect(said(() => keyFrom(51n, 53n, 17n))).toBe('p must be a prime number, but 51 = 3 × 17.');
		expect(said(() => keyFrom(53n, 1n, 17n))).toBe('q must be a prime number.');
		expect(said(() => keyFrom(N, 53n, 17n))).toBe('p must be a prime number.');
		expect(said(() => modulus(53n, 53n))).toBe('p and q must be two different prime numbers.');
		expect(said(() => keyFrom(61n, 53n, 15n))).toBe('There’s no d for this e: 15 divides both e and φ(n) = 3120.');
		expect(said(() => keyFrom(61n, 53n, 1n))).toBe('e must be greater than 1.');
		expect(said(() => crypt([1n, 3233n], 17n, 3233n))).toMatch(/^3233 isn’t smaller than n = 3233/);
		expect(said(() => wholeNumber('p', '3.5'))).toBe('p must be a whole number.');
		expect(said(() => wholeNumber('p', '-7'))).toBe('p must be a whole number.');
		expect(said(() => wholeNumber('n', '9'.repeat(700)))).toMatch(/^n is too long/);
		expect(fitting(3120n)).toEqual([7n, 11n, 17n, 19n, 23n]);
		expect(fitting(2n), 'for 2 and 3').toEqual([]);
	});
});

describe('primes', () => {
	it('are told from numbers that look like them', () => {
		const sieve = Array.from({ length: 3000 }, (_, n) => n > 1 && !Array.from({ length: Math.floor(Math.sqrt(n)) - 1 }, (_, i) => i + 2).some((d) => n % d === 0));
		for (const [n, prime] of sieve.entries()) expect(isPrime(BigInt(n)), `${n}`).toBe(prime);
		// Carmichael numbers, a strong pseudoprime to the first 12 primes, and 2^127 − 1.
		for (const n of [561n, 1729n, 825265n, 318665857834031151167461n]) expect(isPrime(n), `${n}`).toBe(false);
		expect(isPrime(2n ** 127n - 1n)).toBe(true);
		expect([isPrime(P), isPrime(N / P), isPrime(N)]).toEqual([true, true, false]);
		expect((N / P) * P).toBe(N);
	});

	it('are found in a small n, and only there', () => {
		expect(factors(360n).primes).toEqual([2n, 2n, 2n, 3n, 3n, 5n]);
		expect(factors(1n).primes).toEqual([]);
		expect(split(3233n), '53 is the 16th prime').toEqual({ p: 53n, q: 61n, steps: 16 });
		// The two largest primes below 10^10, so 20 digits.
		const started = performance.now();
		expect(split(9_999_999_967n * 9_999_999_943n)).toMatchObject({ p: 9_999_999_943n, q: 9_999_999_967n });
		expect(performance.now() - started).toBeLessThan(15_000);
		expect(() => split(3229n)).toThrow('n must be the product of two primes, but 3229 is a prime number itself.');
		expect(() => split(49n)).toThrow('n must be the product of two different primes, but 49 = 7 × 7.');
		expect(() => split(30n)).toThrow('n must be the product of two different primes, but 30 = 2 × 3 × 5.');
		expect(() => split(1n)).toThrow();
		expect(() => split(N)).toThrow('This n has 270 digits. This page splits up to 20, as in lessons.');
		for (const [p, q] of vectors.slice(0, 12) as [bigint, bigint][]) expect(split(p * q)).toMatchObject(p < q ? { p, q } : { p: q, q: p });
	});

	it('make exercises that work', () => {
		const random = dice(4);
		for (let i = 0; i < 200; i++) {
			const { p, q, e } = example(random);
			const key = keyFrom(p, q, e);
			expect(key.n).toBeGreaterThan(255n);
			expect(crypt(crypt([65n], e, key.n), key.d, key.n)).toEqual([65n]);
		}
	});
});

describe('messages', () => {
	it('are numbers or a text, and come back as they were', () => {
		expect(numbersIn(' 65, 2790;\n0x41 ')).toEqual([65n, 2790n, 65n]);
		expect(numbersIn('६५')).toEqual([65n]);
		expect(numbersIn('65 apples')).toBeUndefined();
		expect(numbersIn('  ')).toBeUndefined();
		expect(wholeNumber('n', '0xCA1')).toBe(3233n);
		expect(wholeNumber('n', ' 3,233 ')).toBe(3233n);
		expect(wholeNumber('n', '٣٢٣٣')).toBe(3233n);
		expect(wholeNumber('n', ' ')).toBeUndefined();
		for (const text of ['TEA', 'Grüße', 'चाय', 'A'])
			for (const single of [true, false]) expect(textOf(numbersOf(text, single)), text).toBe(text);
		expect(numbersOf('TEA')).toEqual([84n, 69n, 65n]);
		expect(numbersOf('TEA', true)).toEqual([0x544541n]);
		// Codes of letters that aren't bytes of a text.
		expect(textOf([71n, 114n, 252n, 110n])).toBe('Grün');
		expect(textOf([2330n, 2366n])).toBe('चा');
		expect(textOf([5n, 7n])).toBeUndefined();
		expect(textOf([0n])).toBeUndefined();
		expect(textOf([P])).toBeUndefined();
	});
});
