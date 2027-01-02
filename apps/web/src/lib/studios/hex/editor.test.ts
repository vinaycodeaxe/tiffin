import { describe, expect, it } from 'vitest';
import { HexEditor } from './editor.svelte.js';

async function open(...bytes: number[]) {
	const editor = new HexEditor('x.bin', new Blob([Uint8Array.from(bytes)]));
	// A digit waits for the byte it changes.
	await editor.doc.load(0, bytes.length);
	return editor;
}
const bytesOf = (editor: HexEditor) => [...editor.doc.peek(0, editor.size)!];

describe('changes in the hex editor', () => {
	it('takes back the first digit of a byte, and not the byte in front of it', async () => {
		for (const inserting of [false, true]) {
			const editor = await open(0x11, 0x22, 0x33);
			editor.inserting = inserting;
			editor.move(1);
			editor.digit(4);
			expect(bytesOf(editor)).toEqual(inserting ? [0x11, 0x40, 0x22, 0x33] : [0x11, 0x42, 0x33]);
			editor.remove(true);
			expect([bytesOf(editor), editor.cursor, editor.half]).toEqual([[0x11, 0x22, 0x33], 1, false]);
			editor.remove(true);
			expect([bytesOf(editor), editor.cursor]).toEqual([[0x22, 0x33], 0]);
		}
		const editor = await open(0x11);
		editor.move(1);
		editor.digit(4);
		editor.remove(true);
		expect([bytesOf(editor), editor.cursor]).toEqual([[0x11], 1]);
	});

	it('fills a gigabyte without having it in memory', () => {
		const size = 2 ** 30;
		const editor = new HexEditor('x.img', { size } as Blob);
		editor.all();
		editor.fill(Uint8Array.of(1, 2, 3));
		expect([...editor.doc.peek(size - 4, 4)!]).toEqual([1, 2, 3, 1]);
		expect([editor.size, editor.start, editor.count, editor.canUndo]).toEqual([
			size,
			0,
			size,
			true
		]);
	});
});
