import { describe, expect, it } from 'vitest';
import { readOffset, showOffset } from './offsets';

const at = (text: string, decimal = false) => {
	const found = readOffset(text, { decimal, cursor: 0x100, size: 0x1000 });
	return found && [found.at, found.length];
};

describe('places that people type', () => {
	it('reads hex and decimal numbers, whichever is shown', () => {
		for (const text of ['1f0', '0x1F0', '$1F0', '1F0h', ' 1F0 '])
			expect(at(text), text).toEqual([0x1f0, 1]);
		expect(at('496', true)).toEqual([496, 1]);
		expect(at('0x1F0', true)).toEqual([496, 1]);
		expect(at('1,024', true)).toEqual([1024, 1]);
		expect(showOffset(496, false)).toBe('1F0');
		expect(showOffset(496, true)).toBe('496');
	});

	it('goes on from the cursor, and chooses parts', () => {
		expect(at('+10')).toEqual([0x110, 1]);
		expect(at('-0x10')).toEqual([0xf0, 1]);
		expect(at('10-1F')).toEqual([0x10, 0x10]);
		expect(at('10+20')).toEqual([0x10, 0x20]);
		expect(at('16..31', true)).toEqual([16, 16]);
		expect(at('FF0-FFFF')).toEqual([0xff0, 0x10]);
	});

	it('refuses what isn’t a place in the file', () => {
		for (const text of ['', 'xyz', '-200', '1001', '20-10', '10-', '1F0 2F0'])
			expect(at(text), text).toBeNull();
		expect(at('1000')).toEqual([0x1000, 1]);
	});
});
