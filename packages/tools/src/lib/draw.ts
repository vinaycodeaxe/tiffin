import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { scaled } from './rational';

export type Draw =
	| { mode: 'numbers'; min: string; max: string; places: number; padding: number }
	| { mode: 'list' | 'shuffle'; text: string }
	| { mode: 'dice'; sides: number }
	| { mode: 'coin' };

const RANGE = 2 ** 32;
export const DICE = [4, 6, 8, 10, 12, 20, 100];

/** An unbiased whole number from 0 up to, not including, `size`. */
export function randomIndex(size: number) {
	if (!globalThis.crypto?.getRandomValues) throw new ToolError('This browser cannot supply random draws.');
	// Reject the partial bucket at the top instead of biasing smaller indices.
	const limit = RANGE - RANGE % size;
	const word = new Uint32Array(1);
	for (let attempt = 0; attempt < 64; attempt++) {
		const n = crypto.getRandomValues(word)[0]!;
		if (n < limit) return n % size;
	}
	throw new ToolError('Could not draw a value. Try again.');
}

/** A shuffled copy, with every order equally likely. */
export function shuffled<T>(list: readonly T[], pick: (size: number) => number = randomIndex): T[] {
	const out = [...list];
	for (let i = out.length - 1; i > 0; i--) {
		const j = pick(i + 1);
		[out[i], out[j]] = [out[j]!, out[i]!];
	}
	return out;
}

function sample(size: number, count: number, unique: boolean) {
	if (unique && count > size)
		throw new ToolError(phrase('Only {size} distinct choices. Draw fewer or allow repeats.', { size }));
	// Sparse Fisher–Yates: store just the positions that changed, even for a billion choices.
	const swaps = new Map<number, number>();
	return Array.from({ length: count }, (_, i) => {
		if (!unique) return randomIndex(size);
		const last = size - 1 - i;
		const picked = randomIndex(last + 1);
		const value = swaps.get(picked) ?? picked;
		swaps.set(picked, swaps.get(last) ?? last);
		return value;
	});
}

export function draw(request: Draw, amount: string, unique: boolean): string[] {
	const count = request.mode === 'shuffle' ? 1 : Number(scaled(amount, 0, 'Count'));
	if (count < 1 || count > 1000) throw new ToolError('Draw between 1 and 1000 values.');
	switch (request.mode) {
		case 'coin':
			return sample(2, count, false).map((n) => n ? uiLabel('Heads') : uiLabel('Tails'));
		case 'dice':
			if (!DICE.includes(request.sides)) throw new ToolError('Choose a supported die.');
			return sample(request.sides, count, false).map((n) => String(n + 1));
		case 'list':
		case 'shuffle': {
			if (request.text.length > 50000) throw new ToolError('Limit the list to 50000 characters.');
			const lines = request.text.split(/[\r\n]/).map((line) => line.trim()).filter(Boolean);
			if (!lines.length || lines.length > 1000 || lines.some((line) => line.length > 200))
				throw new ToolError('Enter 1 to 1000 non-empty lines, up to 200 characters each.');
			const shuffle = request.mode === 'shuffle';
			const choices = !shuffle && unique ? [...new Set(lines)] : lines;
			return sample(choices.length, shuffle ? lines.length : count, shuffle || unique).map((n) => choices[n]!);
		}
		case 'numbers': {
			const { places, padding } = request;
			if (!Number.isInteger(places) || places < 0 || places > 4 || !Number.isInteger(padding) || padding < 1 || padding > 9)
				throw new ToolError('Choose 0 to 4 decimal places and 1 to 9 whole digits.');
			const min = Number(scaled(request.min, places, 'Minimum'));
			const max = Number(scaled(request.max, places, 'Maximum'));
			const size = max - min + 1;
			if (size < 1 || size > RANGE) throw new ToolError('Use a minimum no larger than the maximum, with at most 2³² possible values.');
			return sample(size, count, unique).map((offset) => {
				const n = min + offset;
				const digits = String(Math.abs(n)).padStart(padding + places, '0');
				return (n < 0 ? '-' : '') + (places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits);
			});
		}
	}
}
