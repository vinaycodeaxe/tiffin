import { columnOrder, FACTORS, inverse, railOrder } from './classic';
import { textBits } from './cost';
import { letterBits, RANDOM, type Model } from './language';

/** Finds keys. Texts are letters as numbers from 0 to 25, and a reading is better when a language needs fewer bits for it. */
export interface Solved<Key> {
	key: Key;
	/** Bits for the letters, and for writing down the key. */
	bits: number;
	letters: Uint8Array;
}

/** Repeatable, so that the same text always gets the same answer. */
export function dice(seed = 1): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

const better = <Key>(a: Solved<Key> | undefined, b: Solved<Key>) => (!a || b.bits < a.bits ? b : a);

/** The best few keys. Judged by its letters alone, a key that's nearly right can come before the right one. */
function shortlist<Key>(size: number) {
	const list: Solved<Key>[] = [];
	return {
		list,
		/** Whether these bits would get a key onto the list. */
		wants: (bits: number) => list.length < size || bits < list.at(-1)!.bits,
		add(solved: Solved<Key>) {
			if (list.some(({ bits }) => Math.abs(bits - solved.bits) < 1e-3)) return;
			list.push(solved);
			list.sort((a, b) => a.bits - b.bits);
			if (list.length > size) list.pop();
		}
	};
}

/** All 26 moves, the best first. */
export function caesars(letters: Uint8Array, model: Model): Solved<number>[] {
	return Array.from({ length: 26 }, (_, places) => {
		const plain = letters.map((letter) => (letter + 26 - places) % 26);
		// 13 is by far the most common one.
		return { key: places, letters: plain, bits: letterBits(model, plain) + (places === 13 ? 1.5 : places ? 5 : 0) };
	}).sort((a, b) => a.bits - b.bits);
}

export function affine(letters: Uint8Array, model: Model): Solved<{ a: number; b: number }> {
	let best: Solved<{ a: number; b: number }> | undefined;
	for (const a of FACTORS)
		for (let b = 0; b < 26; b++) {
			const back = inverse(a);
			const plain = letters.map((letter) => ((letter + 26 - b) * back) % 26);
			best = better(best, { key: { a, b }, letters: plain, bits: letterBits(model, plain) + Math.log2(312) });
		}
	return best!;
}

/** Bits for the key of a simple substitution: one of 26! orders. */
const ORDERS = Array.from({ length: 26 }, (_, i) => Math.log2(i + 1)).reduce((a, b) => a + b);

/**
 * Simple substitution by simulated annealing: swap two letters of the key again and again, and accept a worse reading now
 * and then, less often as it cools down. It starts anew for at most `rounds` times, until three of them end at the same
 * best reading. The best of each round are returned.
 */
export function substitution(letters: Uint8Array, model: Model, rounds: number, random: () => number): Solved<Uint8Array>[] {
	const { four } = model;
	const n = letters.length;
	const frequency = new Float64Array(26);
	for (const letter of letters) frequency[letter]!++;
	const present = Array.from(frequency.keys()).filter((letter) => frequency[letter]);
	const common = Array.from(model.one.keys()).sort((a, b) => model.one[a]! - model.one[b]!);
	const byCount = Array.from(frequency.keys()).sort((a, b) => frequency[b]! - frequency[a]!);
	/** Groups of four that contain each letter. */
	const groups = Array.from({ length: 26 }, () => [] as number[]);
	for (let i = 3; i < n; i++) for (const letter of new Set(letters.subarray(i - 3, i + 1))) groups[letter]!.push(i);
	const mark = new Int32Array(n).fill(-1);
	let stamp = 0;

	const key = new Uint8Array(26);
	const now = new Float32Array(n);
	const next = new Float32Array(n);
	const touched = new Int32Array(2 * n);
	const cost = (i: number) => four[((key[letters[i - 3]!]! * 26 + key[letters[i - 2]!]!) * 26 + key[letters[i - 1]!]!) * 26 + key[letters[i]!]!]!;
	const best = shortlist<Uint8Array>(6);
	let end = new Uint8Array(26);
	let least = Infinity;
	let again = 0;
	const steps = 9000;
	for (let round = 0; round < rounds && again < 3; round++) {
		byCount.forEach((letter, i) => (key[letter] = common[i]!));
		for (let i = 0; round && i < 6; i++) {
			const [a, b] = [(random() * 26) | 0, (random() * 26) | 0];
			[key[a], key[b]] = [key[b]!, key[a]!];
		}
		let total = 0;
		for (let i = 3; i < n; i++) total += now[i] = cost(i);
		let lowest = Infinity;
		let heat = 8 + n / 20;
		const cool = (0.6 / heat) ** (1 / steps);
		for (let step = 0; step < steps; step++, heat *= cool) {
			const a = present[(random() * present.length) | 0]!;
			const b = (random() * 26) | 0;
			if (a === b) continue;
			[key[a], key[b]] = [key[b]!, key[a]!];
			let change = 0;
			let count = 0;
			stamp++;
			for (const list of [groups[a]!, groups[b]!])
				for (const i of list) {
					if (mark[i] === stamp) continue;
					mark[i] = stamp;
					touched[count++] = i;
					change += (next[i] = cost(i)) - now[i]!;
				}
			if (change <= 0 || random() < Math.exp(-change / heat)) {
				total += change;
				for (let j = 0; j < count; j++) now[touched[j]!] = next[touched[j]!]!;
				if (total < lowest - 0.01) {
					lowest = total;
					end = key.slice();
				}
			} else [key[a], key[b]] = [key[b]!, key[a]!];
		}
		if (lowest > least + 0.01) continue;
		again = lowest < least - 0.01 ? 1 : again + 1;
		least = Math.min(least, lowest);
		const plain = letters.map((letter) => end[letter]!);
		best.add({ key: end, letters: plain, bits: letterBits(model, plain) + ORDERS });
	}
	return best.list;
}
/** How the key's letter and the text's make the plain one, in the ciphers that go through a key word again and again. */
export type Periodic = 'vigenere' | 'beaufort' | 'autokey';

/** Finds the key word of each length up to `most`, letter by letter, and keeps the one that explains the text best. */
export function periodic(letters: Uint8Array, model: Model, kind: Periodic, most: number, random: () => number): Solved<number[]> {
	const n = letters.length;
	const { one, four } = model;
	let best: Solved<number[]> | undefined;
	const plain = new Uint8Array(n);
	/** Only every `length`-th letter depends on this letter of the key. */
	const write = (place: number, length: number, letter: number) => {
		let last = letter;
		for (let i = place; i < n; i += length) {
			const cipher = letters[i]!;
			plain[i] = kind === 'beaufort' ? (letter + 26 - cipher) % 26 : (cipher + 26 - last) % 26;
			if (kind === 'autokey') last = plain[i]!;
		}
	};
	for (let length = 2; length <= Math.min(most, n >> 1); length++) {
		const key = new Array<number>(length).fill(0);
		/** The likeliest letters for each place of the key, judged by how common its plain letters are. */
		const likely = key.map((_, place) => {
			const bits = Array.from({ length: 26 }, (_, letter) => {
				write(place, length, letter);
				let sum = 0;
				for (let i = place; i < n; i += length) sum += one[plain[i]!]!;
				return sum;
			});
			return [...bits.keys()].sort((a, b) => bits[a]! - bits[b]!);
		});
		/** Bits of every group of four with a letter from this place, each counted once. */
		const around = (place: number) => {
			let sum = 0;
			for (let i = place; i < n; i += length)
				for (let end = Math.max(3, i); end < Math.min(n, i + 4, i + length); end++)
					sum += four[((plain[end - 3]! * 26 + plain[end - 2]!) * 26 + plain[end - 1]!) * 26 + plain[end]!]!;
			return sum;
		};
		// With few letters for each place, the most common ones mislead, so it starts from several keys.
		const starts = Math.min(24, 2 + Math.ceil((length * 40) / n) * 4);
		for (let start = 0; start < starts; start++) {
			key.forEach((_, place) => {
				key[place] = likely[place]![start && random() < 0.4 ? (random() * 6) | 0 : 0]!;
				write(place, length, key[place]!);
			});
			for (let moved = true; moved; ) {
				moved = false;
				for (let place = 0; place < length; place++) {
					let least = Infinity;
					let choice = 0;
					for (let letter = 0; letter < 26; letter++) {
						write(place, length, letter);
						const sum = around(place);
						if (sum < least - 1e-6) [least, choice] = [sum, letter];
					}
					write(place, length, choice);
					if (choice !== key[place]) moved = true;
					key[place] = choice;
				}
			}
			best = better(best, { key: [...key], letters: plain.slice(), bits: letterBits(model, plain) + length * RANDOM + Math.log2(most) });
		}
	}
	return best!;
}

/** Characters as numbers: letters from 0 to 25, and everything else as 255. */
export const coded = (text: string): Uint8Array =>
	Uint8Array.from(Array.from(text), (sign) => (/^[a-z]$/i.test(sign) ? (sign.charCodeAt(0) | 32) - 97 : 255));
/** The letters in their old order, when the character at i was at `order[i]` before. */
function sorted(codes: Uint8Array, order: ArrayLike<number>, into: Uint8Array): Uint8Array {
	for (let i = 0; i < codes.length; i++) into[order[i]!] = codes[i]!;
	let end = 0;
	for (let i = 0; i < codes.length; i++) if (into[i] !== 255) into[end++] = into[i]!;
	return into.subarray(0, end);
}

export function rails(codes: Uint8Array, model: Model): Solved<{ rails: number; start: number }>[] {
	const best = shortlist<{ rails: number; start: number }>(12);
	const into = new Uint8Array(codes.length);
	for (let rails = 2; rails <= Math.min(30, codes.length - 1); rails++)
		for (let start = 0; start < 2 * (rails - 1); start++) {
			const letters = sorted(codes, railOrder(codes.length, rails, start), into);
			const bits = letterBits(model, letters) + 2 * Math.log2(rails) + (start ? 2 + Math.log2(rails) : 1);
			if (best.wants(bits)) best.add({ key: { rails, start }, letters: letters.slice(), bits });
		}
	return best.list;
}

/** Every order of up to seven columns, then annealing for wider ones. The key is the place of each column. */
export function columns(codes: Uint8Array, model: Model, least: number, most: number, random: () => number): Solved<number[]>[] {
	const best = shortlist<number[]>(12);
	const into = new Uint8Array(codes.length);
	const judge = (places: number[]) => letterBits(model, sorted(codes, columnOrder(codes.length, places), into));
	for (let width = least; width <= Math.min(most, codes.length >> 1); width++) {
		const cost = ORDERS_OF(width) + 2;
		const keep = (places: number[], bits: number) => {
			if (best.wants(bits + cost)) best.add({ key: [...places], bits: bits + cost, letters: sorted(codes, columnOrder(codes.length, places), into).slice() });
		};
		const places = Array.from({ length: width }, (_, i) => i);
		if (width < 8) {
			const all = (from: number) => {
				if (from === width - 1) return keep(places, judge(places));
				for (let i = from; i < width; i++) {
					[places[from], places[i]] = [places[i]!, places[from]!];
					all(from + 1);
					[places[from], places[i]] = [places[i]!, places[from]!];
				}
			};
			all(0);
			continue;
		}
		for (let round = 0; round < 4; round++) {
			for (let i = width - 1; i; i--) {
				const j = (random() * (i + 1)) | 0;
				[places[i], places[j]] = [places[j]!, places[i]!];
			}
			let now = judge(places);
			keep(places, now);
			const steps = 250 * width;
			let heat = 40;
			const cool = (1.5 / heat) ** (1 / steps);
			for (let step = 0; step < steps; step++, heat *= cool) {
				const old = [...places];
				const [a, b] = [(random() * width) | 0, (random() * width) | 0];
				if (a === b) continue;
				if (random() < 0.5) [places[a], places[b]] = [places[b]!, places[a]!];
				else places.splice(b, 0, ...places.splice(a, 1 + ((random() * 3) | 0)));
				const then = judge(places);
				if (then <= now || random() < Math.exp((now - then) / heat)) {
					now = then;
					keep(places, now);
				} else places.splice(0, width, ...old);
			}
		}
	}
	return best.list;
}
const ORDERS_OF = (n: number) => Array.from({ length: n }, (_, i) => Math.log2(i + 1)).reduce((a, b) => a + b);

/** Roughly how many bits a byte of readable text needs by itself. */
function byteBits({ one }: Model): Float64Array {
	return Float64Array.from({ length: 256 }, (_, byte) => {
		const sign = String.fromCharCode(byte);
		if (/[a-z]/.test(sign)) return one[byte - 97]! + 0.5;
		if (/[A-Z]/.test(sign)) return one[byte - 65]! + 4;
		if (sign === ' ') return 2.6;
		if (/[.,'"?!:;()\n-]/.test(sign)) return 7;
		if (/[\d{}_]/.test(sign)) return 8;
		return byte > 32 && byte < 127 ? 10 : byte > 127 ? 11 : 22;
	});
}
/** A key of one byte or a few, which is combined with the text again and again. */
export function xorKey(bytes: Uint8Array, model: Model, most: number, read: (key: Uint8Array) => string): { key: Uint8Array; bits: number } | undefined {
	const each = byteBits(model);
	const found: { key: Uint8Array; rough: number }[] = [];
	for (let length = 1; length <= Math.min(most, Math.ceil(bytes.length / 3)); length++) {
		const key = new Uint8Array(length);
		let rough = 8 * length;
		for (let place = 0; place < length; place++) {
			let least = Infinity;
			for (let candidate = 0; candidate < 256; candidate++) {
				let sum = 0;
				for (let i = place; i < bytes.length; i += length) sum += each[bytes[i]! ^ candidate]!;
				if (sum < least) [least, key[place]] = [sum, candidate];
			}
			rough += least;
		}
		if (key.some((byte) => byte)) found.push({ key, rough });
	}
	let best: { key: Uint8Array; bits: number } | undefined;
	for (const { key } of found.sort((a, b) => a.rough - b.rough).slice(0, 4)) {
		// Then letter by letter, judged by the whole text.
		let bits = textBits(read(key), model);
		for (let moved = true; moved && key.length < 9; ) {
			moved = false;
			for (let place = 0; place < key.length; place++)
				for (const flip of [32, 1, 2, 4, 8, 16, 64]) {
					key[place]! ^= flip;
					const then = textBits(read(key), model);
					if (then < bits - 0.01) [bits, moved] = [then, true];
					else key[place]! ^= flip;
				}
		}
		bits += 8 * key.length + 2;
		if (!best || bits < best.bits) best = { key: key.slice(), bits };
	}
	return best;
}

/** How common each letter is, from A to Z, in parts of 1. */
export const shares = (letters: Uint8Array): number[] => {
	const counts = new Array<number>(26).fill(0);
	for (const letter of letters) counts[letter]! += 1 / letters.length;
	return counts;
};
export const letterShares = <Key extends string>(models: Record<Key, Model>): Record<Key, number[]> =>
	Object.fromEntries(Object.entries<Model>(models).map(([language, { one }]) => [language, Array.from(one, (bits) => 2 ** -bits)])) as Record<Key, number[]>;
