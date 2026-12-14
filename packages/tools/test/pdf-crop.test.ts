import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { areaMargins, autoMargins, contentBounds, cropBox, displaySize, MM, parseArea, pdfSides } from '../src/lib/pdf-crop';

const box = { x: 0, y: 0, width: 600, height: 800 };
const m = { top: 10, right: 20, bottom: 30, left: 40 };

describe('crop geometry', () => {
	it('maps displayed edges to PDF sides for every rotation', () => {
		expect(cropBox(box, 0, m)).toEqual({ x: 40, y: 30, width: 540, height: 760 });
		expect(pdfSides(m, 90)).toEqual({ xMin: 10, yMax: 20, xMax: 30, yMin: 40 });
		expect(cropBox(box, 90, m)).toEqual({ x: 10, y: 40, width: 560, height: 740 });
		expect(cropBox(box, 180, m)).toEqual({ x: 20, y: 10, width: 540, height: 760 });
		expect(cropBox(box, 270, m)).toEqual({ x: 30, y: 20, width: 560, height: 740 });
		expect(cropBox({ x: 5, y: 7, width: 100, height: 100 }, 0, { top: 0, right: 0, bottom: 0, left: 0 })).toEqual({ x: 5, y: 7, width: 100, height: 100 });
		expect(displaySize(box, 90)).toEqual({ width: 800, height: 600 });
		expect(MM * 25.4).toBeCloseTo(72);
	});

	it('turns a drawn area into margins and parses it safely', () => {
		expect(areaMargins({ x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, { width: 600, height: 800 })).toEqual({ top: 160, left: 60, right: 240, bottom: expect.closeTo(240) });
		expect(areaMargins({ x: 0.9, y: 0, w: 0.5, h: 2 }, { width: 100, height: 100 }).right).toBeCloseTo(0);
		expect(parseArea('{"x":0.1,"y":0.2,"w":0.3,"h":0.4}')).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
		expect(parseArea('{"x":0.1,"y":0.2,"w":0,"h":0.4}')).toBeNull();
		expect(parseArea('nope')).toBeNull();
	});

	it('finds content and trims around it with padding', () => {
		const w = 10;
		const h = 8;
		const px = new Uint8ClampedArray(w * h * 4).fill(255);
		for (const [x, y] of [
			[3, 2],
			[6, 5]
		]) px.set([0, 0, 0, 255], (y! * w + x!) * 4);
		const b = contentBounds(px, w, h)!;
		expect(b).toEqual({ x: 3, y: 2, w: 4, h: 4 });
		expect(contentBounds(new Uint8ClampedArray(16).fill(255), 2, 2)).toBeNull();
		expect(autoMargins(b, w, h, { width: 100, height: 80 }, 5)).toEqual({ top: 15, left: 25, right: 25, bottom: 15 });
	});

	it('sets a crop box pdf-lib reads back', async () => {
		const doc = await PDFDocument.create();
		const page = doc.addPage([600, 800]);
		const next = cropBox({ x: 0, y: 0, width: 600, height: 800 }, 0, m);
		page.setCropBox(next.x, next.y, next.width, next.height);
		const back = (await PDFDocument.load(await doc.save())).getPage(0).getCropBox();
		expect(back).toEqual({ x: 40, y: 30, width: 540, height: 760 });
	});
});
