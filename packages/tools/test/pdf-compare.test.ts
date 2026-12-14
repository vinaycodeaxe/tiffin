import { describe, expect, it } from 'vitest';
import { ADDED, pixelDiff, REMOVED, textChanges } from '../src/lib/pdf-compare';
import { winAnsi } from '../src/lib/winansi';

const px = (...rgb: number[][]) => new Uint8ClampedArray(rgb.flatMap((c) => [...c, 255]));

describe('pdf compare', () => {
	it('colours removed and added ink and fades the rest', () => {
		const a = px([0, 0, 0], [255, 255, 255], [100, 100, 100]);
		const b = px([255, 255, 255], [0, 0, 0], [110, 100, 100]);
		const { data, changed } = pixelDiff(a, b, 3, 1);
		expect(changed).toBe(2);
		expect([...data.slice(0, 3)]).toEqual([...REMOVED]);
		expect([...data.slice(4, 7)]).toEqual([...ADDED]);
		expect(data[8]).toBeGreaterThan(200);
		expect(data[11]).toBe(255);
	});

	it('lists text changes under their pages', () => {
		const res = textChanges('a.pdf', 'b.pdf', [['Total 100', 'Same'], ['Page two']], [['Total 120', 'Same'], ['Page two', 'New line']]);
		expect(res).toMatchObject({ added: 2, removed: 1 });
		expect(res.text).toContain('@@ Page 1 @@\n- Total 100\n+ Total 120');
		expect(res.text).toContain('@@ Page 2 @@\n+ New line');
		expect(textChanges('a', 'b', [['x']], [['x']]).text).toContain('No differences');
	});

	it('keeps report text drawable with standard fonts', () => {
		const latin = new Set([...'Rs. 100 -> ok cafe?é'].map((c) => c.codePointAt(0)!));
		expect(winAnsi('₹100 → ok', latin)).toEqual({ text: 'Rs.100 -> ok', replaced: 0 });
		expect(winAnsi('café ő नमस्ते', latin).text).toBe('café o ??????');
		expect(winAnsi('नमस्ते', latin).replaced).toBe(6);
	});
});
