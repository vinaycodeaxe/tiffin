import { describe, expect, it } from 'vitest';
import { HexDocument } from '../src/lib/hex-document';

const bytes = (...values: number[]) => new Uint8Array(values);
const text = async (doc: HexDocument) => new TextDecoder('latin1').decode(await doc.blob().arrayBuffer());
const open = (content: string) => new HexDocument(new Blob([content]));
const chars = (content: string) => new TextEncoder().encode(content);

describe('a document over a file', () => {
	it('overwrites, inserts and removes, and takes every step back and forward', async () => {
		const doc = open('0123456789');
		doc.overwrite(2, chars('ab'));
		doc.insert(5, chars('XY'));
		doc.remove(0, 1);
		doc.overwrite(10, chars('end'));
		expect([await text(doc), doc.size]).toEqual(['1ab4XY5678end', 13]);
		const steps = ['1ab4XY56789', '01ab4XY56789', '01ab456789', '0123456789'];
		for (const step of steps) {
			doc.undo();
			expect(await text(doc)).toBe(step);
		}
		expect([doc.canUndo, doc.undo()]).toEqual([false, null]);
		expect(doc.redo()).toEqual({ at: 2, length: 2 });
		for (let i = 0; i < 3; i++) doc.redo();
		expect([await text(doc), doc.canRedo]).toEqual(['1ab4XY5678end', false]);
		// Something new ends the way forward.
		doc.undo();
		doc.insert(0, chars('!'));
		expect([await text(doc), doc.canRedo]).toEqual(['!1ab4XY56789', false]);
	});

	it('takes both digits of a byte back in one step', async () => {
		const doc = open('abc');
		doc.overwrite(1, bytes(0x42));
		doc.amend(bytes(0x4e));
		expect(await text(doc)).toBe('aNc');
		doc.undo();
		expect([await text(doc), doc.canUndo]).toEqual(['abc', false]);
	});

	it('fills any number of bytes, which take no room of their own', async () => {
		const doc = open('0123456789');
		doc.replace(2, 7, chars('ab'), 7);
		expect([await text(doc), doc.size]).toEqual(['01abababa9', 10]);
		const size = 3 * 2 ** 30;
		const file = { size, slice: () => new Blob() } as unknown as Blob;
		const large = new HexDocument(file);
		large.replace(1, size - 2, bytes(1, 2, 3), size - 2);
		for (const at of [1, 4 * 2 ** 20 - 2, 2 ** 31, size - 9]) expect([...large.peek(at, 8)!], `${at}`).toEqual(Array.from({ length: 8 }, (_, i) => ((at - 1 + i) % 3) + 1));
		expect([large.size, large.changes(0, size), large.cuts(size - 2, size)]).toEqual([size, [{ start: 1, end: size - 1 }], []]);
		expect(large.undo()).toEqual({ at: 1, length: size - 2 });
		expect(large.changes(0, size)).toEqual([]);
	});

	it('knows what is saved, also after steps back', () => {
		const doc = open('abc');
		expect(doc.unsaved).toBe(false);
		doc.insert(0, bytes(1));
		doc.insert(0, bytes(2));
		doc.markSaved();
		expect(doc.unsaved).toBe(false);
		doc.undo();
		expect(doc.unsaved).toBe(true);
		doc.redo();
		expect(doc.unsaved).toBe(false);
		doc.undo();
		doc.insert(0, bytes(3));
		expect(doc.unsaved).toBe(true);
	});

	it('marks what was changed and where bytes are missing', () => {
		const doc = open('0123456789');
		doc.overwrite(1, chars('a'));
		doc.overwrite(2, chars('b'));
		doc.insert(6, chars('cd'));
		expect(doc.changes(0, 12)).toEqual([{ start: 1, end: 3 }, { start: 6, end: 8 }]);
		expect(doc.changes(2, 7)).toEqual([{ start: 2, end: 3 }, { start: 6, end: 7 }]);
		expect(doc.cuts(0, 12)).toEqual([]);
		doc.remove(9, 2);
		doc.remove(0, 1);
		expect(doc.cuts(0, doc.size)).toEqual([2, 8]);
		doc.remove(doc.size - 1, 1);
		expect(doc.cuts(0, doc.size)).toEqual([2, 8]);
	});

	it('reads only the parts of a large file that are looked at', async () => {
		const asked: [number, number][] = [];
		const size = 5 * 2 ** 30;
		// Every byte is the lowest byte of its place.
		const part = (start: number, end: number): Blob =>
			({
				size: end - start,
				slice: (from = 0, to = end - start) => part(start + from, Math.min(end, start + to)),
				arrayBuffer: () => {
					asked.push([start, end]);
					return Promise.resolve(Uint8Array.from({ length: end - start }, (_, i) => (start + i) & 255).buffer);
				}
			}) as unknown as Blob;
		const doc = new HexDocument(part(0, size));
		const at = 3 * 2 ** 30 + 5;
		expect(doc.peek(at, 4)).toBeNull();
		await Promise.all([doc.load(at, 4), doc.load(at, 64)]);
		expect(doc.peek(at, 4)).toEqual(bytes(5, 6, 7, 8));
		doc.insert(at + 1, bytes(255));
		expect(doc.peek(at, 4)).toEqual(bytes(5, 255, 6, 7));
		expect(asked).toEqual([[3 * 2 ** 30, 3 * 2 ** 30 + 65536]]);
		// At the end there are fewer.
		await doc.load(size - 2, 64);
		expect(doc.peek(doc.size - 2, 64)).toEqual(bytes(254, 255));
	});

	it('does the same as an array, whatever comes in which order', async () => {
		let seed = 7;
		const random = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
		for (let round = 0; round < 60; round++) {
			const first = Array.from({ length: random(40) }, () => random(256));
			const doc = new HexDocument(new Blob([new Uint8Array(first)]));
			const past: number[][] = [];
			let now = first;
			for (let step = 0; step < 40; step++) {
				const at = random(now.length + 1);
				const count = random(9);
				const added = Array.from({ length: random(6) }, () => random(256));
				if (random(4) === 0 && past.length) {
					doc.undo();
					now = past.pop()!;
				} else if (count && at < now.length || added.length) {
					past.push(now);
					now = [...now.slice(0, at), ...added, ...now.slice(at + count)];
					doc.replace(at, count, new Uint8Array(added));
				}
				expect([...new Uint8Array(await doc.blob().arrayBuffer())]).toEqual(now);
				await doc.load(0, now.length);
				expect([...doc.peek(0, now.length)!]).toEqual(now);
				const [from, to] = [random(now.length + 1), now.length];
				expect([...doc.peek(from, 7)!]).toEqual(now.slice(from, from + 7));
				expect(doc.size).toBe(to);
			}
			while (doc.undo());
			expect([...new Uint8Array(await doc.blob().arrayBuffer())]).toEqual(first);
			expect([doc.changes(0, doc.size), doc.cuts(0, doc.size)]).toEqual([[], []]);
		}
	});
});
