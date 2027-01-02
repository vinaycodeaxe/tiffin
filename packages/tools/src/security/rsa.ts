import { phrase, ToolError } from '@tiffin/core';
import { toAscii } from '../lib/phone-numbers';
import { gcd } from '../lib/rational';

/** RSA with the numbers of a textbook, and every step of it. Real programs add random padding, which this doesn't. */

/** From n alone, p and q are searched for only up to here: the size of a lesson. */
export const MOST_DIGITS_TO_SPLIT = 20;
/** Of each prime: two of them make a key of 2048 bits. */
export const MOST_DIGITS = 617;

export interface Power {
	bit: string;
	/** What's squared, and whether it's multiplied by the base then. */
	from: bigint;
	times: boolean;
	to: bigint;
}
/** Square and multiply, from the first binary digit of the exponent to the last. */
export function power(base: bigint, exponent: bigint, modulus: bigint, rows?: Power[]): bigint {
	let value = 1n % modulus;
	for (const bit of exponent.toString(2)) {
		const from = value;
		value = (value * value) % modulus;
		if (bit === '1') value = (value * base) % modulus;
		rows?.push({ bit, from, times: bit === '1', to: value });
	}
	return value;
}

const SMALL = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n, 53n, 59n, 61n, 67n, 71n, 73n, 79n, 83n, 89n, 97n];
/** Miller–Rabin. Exact up to 3.3 × 10^24 (Sorenson and Webster, 2015), and above it wrong only for numbers that were made to fool it. */
export function isPrime(n: bigint): boolean {
	if (n < 2n) return false;
	for (const small of SMALL) if (n % small === 0n) return n === small;
	let odd = n - 1n;
	let twos = 0;
	while (!(odd & 1n)) [odd, twos] = [odd >> 1n, twos + 1];
	return SMALL.every((base) => {
		let x = power(base, odd, n);
		if (x === 1n || x === n - 1n) return true;
		for (let i = 1; i < twos; i++) {
			x = (x * x) % n;
			if (x === n - 1n) return true;
		}
		return false;
	});
}

/** A factor of an odd number that isn't prime, by Pollard's rho method. It takes about as many steps as the root of the smaller prime. */
function rho(n: bigint, count: { steps: number }): bigint {
	for (let c = 1n; ; c++) {
		const next = (x: bigint) => (x * x + c) % n;
		let [slow, fast, product, divisor] = [2n, 2n, 1n, 1n];
		while (divisor === 1n) {
			const [fromSlow, fromFast] = [slow, fast];
			for (let i = 0; i < 64; i++) {
				slow = next(slow);
				fast = next(next(fast));
				product = (product * (slow > fast ? slow - fast : fast - slow)) % n;
				count.steps++;
			}
			divisor = gcd(product, n);
			if (divisor !== n) continue;
			// Both primes came within these steps, so one at a time.
			[slow, fast, divisor] = [fromSlow, fromFast, 1n];
			while (divisor === 1n) {
				slow = next(slow);
				fast = next(next(fast));
				divisor = gcd(slow > fast ? slow - fast : fast - slow, n);
			}
		}
		if (divisor !== n) return divisor;
	}
}
/** The prime factors, the smallest first, and how many steps it took to find them. */
export function factors(n: bigint): { primes: bigint[]; steps: number } {
	const count = { steps: 0 };
	const primes: bigint[] = [];
	const split = (rest: bigint) => {
		for (const small of SMALL) {
			if (small * small > rest) break;
			count.steps++;
			while (rest % small === 0n) {
				primes.push(small);
				rest /= small;
			}
		}
		if (rest === 1n) return;
		if (isPrime(rest)) return void primes.push(rest);
		const one = rho(rest, count);
		split(one);
		split(rest / one);
	};
	if (n > 1n) split(n);
	return { primes: primes.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), steps: count.steps };
}

export interface Division {
	/** a = times × b + rest */
	a: bigint;
	b: bigint;
	times: bigint;
	rest: bigint;
	/** The rest is this many times e, apart from multiples of φ(n). */
	multiple: bigint;
}
/** The extended Euclidean algorithm for e × d ≡ 1 (mod phi). Undefined when they have a common factor. */
export function inverse(e: bigint, phi: bigint): { rows: Division[]; d: bigint } | undefined {
	const rows: Division[] = [];
	let [a, b, before, multiple] = [phi, e, 0n, 1n];
	while (b > 1n) {
		const [times, rest] = [a / b, a % b];
		[before, multiple] = [multiple, before - times * multiple];
		// An e that's larger than φ(n) is divided in the next round.
		if (rest && times) rows.push({ a, b, times, rest, multiple });
		[a, b] = [b, rest];
	}
	return b === 1n ? { rows, d: ((multiple % phi) + phi) % phi } : undefined;
}

export interface Key {
	p: bigint;
	q: bigint;
	n: bigint;
	/** φ(n), and λ(n), which some books use in its place. */
	phi: bigint;
	lambda: bigint;
	e: bigint;
	d: bigint;
	/** The private exponent by λ(n). It does the same. */
	shorter: bigint;
	rows: Division[];
}

const digits = (n: bigint) => String(n).length;
/** The last two primes. Long ones take a moment to check, and somebody types e meanwhile. */
let checked: bigint[] = [];
function checkPrime(name: string, value: bigint) {
	if (checked.includes(value)) return;
	if (isPrime(value)) {
		checked = [...checked.slice(-1), value];
		return;
	}
	if (value > 3n && digits(value) <= MOST_DIGITS_TO_SPLIT) throw new ToolError(phrase('{name} must be a prime number, but {value} = {factors}.', { name, value: String(value), factors: factors(value).primes.join(' × ') }));
	throw new ToolError(phrase('{name} must be a prime number.', { name }));
}
/** What's the product of both primes, and φ(n). */
export function modulus(p: bigint, q: bigint) {
	checkPrime('p', p);
	checkPrime('q', q);
	if (p === q) throw new ToolError('p and q must be two different prime numbers.');
	return { n: p * q, phi: (p - 1n) * (q - 1n) };
}
/** The smallest primes that fit as e. */
export const fitting = (phi: bigint, count = 5): bigint[] => SMALL.filter((e) => e > 2n && e < phi && gcd(e, phi) === 1n).slice(0, count);

export function keyFrom(p: bigint, q: bigint, e: bigint): Key {
	const { n, phi } = modulus(p, q);
	if (e < 2n) throw new ToolError('e must be greater than 1.');
	const found = inverse(e, phi);
	if (!found) throw new ToolError(phrase('There’s no d for this e: {common} divides both e and φ(n) = {phi}.', { common: String(gcd(e, phi)), phi: String(phi) }));
	const lambda = phi / gcd(p - 1n, q - 1n);
	return { p, q, n, phi, lambda, e, ...found, shorter: found.d % lambda };
}
/** The two primes of a small n. */
export function split(n: bigint): { p: bigint; q: bigint; steps: number } {
	if (digits(n) > MOST_DIGITS_TO_SPLIT)
		throw new ToolError(phrase('This n has {digits} digits. This page splits up to {most}, as in lessons.', { digits: digits(n), most: MOST_DIGITS_TO_SPLIT }));
	const { primes, steps } = factors(n);
	const [p, q] = primes;
	if (primes.length !== 2 || p === q)
		throw new ToolError(
			primes.length === 1
				? phrase('n must be the product of two primes, but {n} is a prime number itself.', { n: String(n) })
				: phrase('n must be the product of two different primes, but {n} = {factors}.', { n: String(n), factors: primes.join(' × ') || String(n) })
		);
	return { p: p!, q: q!, steps };
}
/** Whether e and d undo each other for this n. */
export const belong = (n: bigint, e: bigint, d: bigint): boolean => [2n, 3n, 5n, 7n].every((m) => power(power(m, e, n), d, n) === m % n);

/** A whole number as somebody writes it: also in hexadecimal with 0x, with spaces or commas between the digits, or in the digits of another script. */
export function wholeNumber(name: string, text: string): bigint | undefined {
	const plain = westernDigits(text).replace(/[\s,_'’]/g, '');
	if (!plain) return;
	if (!/^(\d+|0x[\da-f]+)$/i.test(plain)) throw new ToolError(phrase('{name} must be a whole number.', { name }));
	if (plain.length > MOST_DIGITS) throw new ToolError(phrase('{name} is too long. This page takes up to {most} digits.', { name, most: MOST_DIGITS }));
	return BigInt(plain);
}
const westernDigits = (text: string) => toAscii(text).replace(/\ufe0f/g, '');

/** A list of numbers, or nothing when it's a text. */
export function numbersIn(text: string): bigint[] | undefined {
	const parts = westernDigits(text).trim().split(/[\s,;]+/).filter(Boolean);
	return parts.length && parts.every((part) => /^(\d+|0x[\da-f]+)$/i.test(part)) ? parts.map(BigInt) : undefined;
}
const bytesOf = (text: string) => new TextEncoder().encode(text);
/** A text as numbers: one for each byte, or a single one for all of them. */
export const numbersOf = (text: string, single = false): bigint[] =>
	single ? [bytesOf(text).reduce((sum, byte) => sum * 256n + BigInt(byte), 0n)] : Array.from(bytesOf(text), BigInt);

const READABLE = /^[^\p{Cc}\p{Cn}\p{Co}\p{Cs}\ufffd]+$/u;
/** Numbers as a text, where they're the codes of one. */
export function textOf(numbers: bigint[]): string | undefined {
	let bytes: number[] = [];
	if (numbers.length === 1) for (let rest = numbers[0]!; rest; rest >>= 8n) bytes.unshift(Number(rest & 255n));
	else if (numbers.every((value) => value < 256n)) bytes = numbers.map(Number);
	else if (numbers.every((value) => value < 0x110000n)) return readable(String.fromCodePoint(...numbers.map(Number)));
	try {
		return readable(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)));
	} catch {
		return numbers.length > 1 ? readable(String.fromCodePoint(...bytes)) : undefined;
	}
}
const readable = (text: string) => (READABLE.test(text.replace(/[\n\t]/g, ' ')) ? text : undefined);

const bits = (n: bigint) => n.toString(2).length;
/** More than this takes longer than a moment: how many numbers, times the binary digits of the exponent, times those of n. */
const MOST_WORK = 20_000_000;
/** Encrypts or decrypts each number. Only numbers smaller than n come back. */
export function crypt(numbers: bigint[], exponent: bigint, n: bigint): bigint[] {
	if (numbers.length * bits(exponent) * bits(n) > MOST_WORK) throw new ToolError('That’s too much for such a long key. Use a shorter message.');
	const large = numbers.find((value) => value >= n);
	if (large !== undefined) throw new ToolError(phrase('{value} isn’t smaller than n = {n}, so it can’t come back. Choose larger primes, or a smaller number.', { value: String(large), n: String(n) }));
	return numbers.map((value) => power(value, exponent, n));
}

/** Two primes and an e for an exercise that somebody can still do by hand. */
export function example(random: () => number = Math.random): { p: bigint; q: bigint; e: bigint } {
	const primes = SMALL.filter((prime) => prime > 16n);
	const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;
	const p = pick(primes);
	const q = pick(primes.filter((prime) => prime !== p));
	return { p, q, e: pick(fitting((p - 1n) * (q - 1n), 4)) };
}
