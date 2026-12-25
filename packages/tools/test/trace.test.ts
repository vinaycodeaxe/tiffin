import { convertPixels } from '@visioncortex/vtracer';
import { describe, expect, it } from 'vitest';
import { enlargement, finishSvg, isEmpty, looksLikePhoto, prepareTrace, svgShapes, tracePixels, type Pixels, type TraceSettings } from '../src/lib/trace';
import { device } from './helpers';

type Paint = [number, number, number, number?];

/** Draw with smooth edges: every pixel averages 4 × 4 points, as an image editor's does. */
function draw(width: number, height: number, at: (x: number, y: number) => Paint): Pixels {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const sum = [0, 0, 0, 0];
			for (let v = 0; v < 4; v++)
				for (let u = 0; u < 4; u++) {
					const [r, g, b, a = 255] = at(x + (u + 0.5) / 4, y + (v + 0.5) / 4);
					[r, g, b].forEach((c, i) => (sum[i]! += c * a));
					sum[3]! += a;
				}
			data.set([...sum.slice(0, 3).map((c) => c / (sum[3] || 1)), sum[3]! / 16], (y * width + x) * 4);
		}
	return { data, width, height };
}

function trace(image: Pixels, settings: Partial<TraceSettings> = {}) {
	const job = prepareTrace(image, { style: 'logo', colours: 0, detail: 50, clear: false, ink: '#000000', ...settings }, 4_000_000);
	const { data, width, height } = job.pixels;
	const svg = isEmpty(job.pixels) ? '' : finishSvg(convertPixels(new Uint8Array(data.buffer), width, height, job.options), job, image.width, image.height);
	return { job, svg, ...svgShapes(svg), fills: [...new Set(svg.match(/#[0-9a-f]{6}/gi)?.map((c) => c.toLowerCase()))].sort() };
}

const RED: Paint = [224, 32, 48];
const WHITE: Paint = [255, 255, 255];
const NOTHING: Paint = [0, 0, 0, 0];
const disc = (x: number, y: number, r: number, cx = 40, cy = 40) => Math.hypot(x - cx, y - cy) < r;

describe('image to SVG', () => {
	it('draws flat artwork as a few shapes in its exact colours, with no slivers along the edges', () => {
		const logo = draw(80, 80, (x, y) => (disc(x, y, 24) ? RED : x > 60 && y > 60 ? [32, 64, 192] : WHITE));
		const { svg, shapes, fills } = trace(logo);
		expect(fills).toEqual(['#2040c0', '#e02030', '#ffffff']);
		expect(shapes).toBe(3);
		expect(svg).toMatch(/^<svg [^>]*width="80" height="80" viewBox="0 1 \d+ \d+">/);
		expect(svg).not.toMatch(/<image|data:/);
	});

	it('keeps hairlines, and leaves see-through areas empty rather than black', () => {
		const icon = draw(48, 48, (x, y) => (Math.abs(x - y) < 0.8 || disc(x, y, 6, 34, 12) ? RED : NOTHING));
		const { fills, svg } = trace(icon);
		expect(fills).toEqual(['#e02030']);
		// The line and the dot.
		expect(svg.match(/[Mm](?=-?[\d.])/g)).toHaveLength(2);
	});

	it('leaves out the background around a logo but not the same colour inside it', () => {
		const ring = draw(80, 80, (x, y) => (disc(x, y, 30) && !disc(x, y, 16) ? RED : WHITE));
		expect(trace(ring, { clear: true })).toMatchObject({ job: { cleared: true }, shapes: 2, fills: ['#e02030', '#ffffff'] });
		// Four colours meet the outline: none of them is the background.
		const quarters = draw(80, 80, (x, y) => (x < 40 ? (y < 40 ? RED : WHITE) : y < 40 ? [0, 120, 80] : [250, 200, 0]));
		expect(trace(quarters, { clear: true })).toMatchObject({ job: { cleared: false }, shapes: 4 });
	});

	it('traces lines through shadows, in one colour, whichever way round they are', () => {
		const line = (x: number, y: number) => Math.abs(y - 40 - 12 * Math.sin(x / 8)) < 2 && x > 8 && x < 72;
		const paper = (x: number) => 240 - x * 1.6;
		const shaded = trace(draw(80, 80, (x, y) => (line(x, y) ? [40, 40, 60] : [paper(x), paper(x), paper(x) - 12])), { style: 'lines', ink: '#1d3fbf' });
		expect(shaded).toMatchObject({ fills: ['#1d3fbf'], shapes: 1, job: { inverted: false } });
		const chalk = trace(draw(80, 80, (x, y) => (line(x, y) ? [235, 235, 230] : [30, 60, 50])), { style: 'lines' });
		expect(chalk).toMatchObject({ shapes: 1, job: { inverted: true } });
	});

	it('copes with single pixels, slim strips and blank pictures', () => {
		expect(trace(draw(1, 1, () => RED))).toMatchObject({ shapes: 1, fills: ['#e02030'] });
		expect(trace(draw(120, 2, (x) => (x < 60 ? RED : WHITE))).fills).toEqual(['#e02030', '#ffffff']);
		expect(trace(draw(20, 20, () => NOTHING)).shapes).toBe(0);
		expect(trace(draw(20, 20, () => WHITE), { style: 'lines' }).shapes).toBe(0);
	});

	it('tells photos from artwork, gradients included', () => {
		let seed = 7;
		const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 34;
		const photo = draw(160, 120, (x, y) => [90 + 60 * Math.sin(x / 25) + y / 2, 120 + 50 * Math.cos(y / 18), 80 + x / 2 + 30 * Math.sin((x + y) / 9)]);
		for (let i = 0; i < photo.data.length; i++) if (i % 4 < 3) photo.data[i]! += noise();
		expect(looksLikePhoto(photo)).toBe(true);
		expect(looksLikePhoto(draw(160, 120, (x) => [40 + x, 90, 200 - x]))).toBe(false);
		expect(looksLikePhoto(draw(160, 120, (x, y) => (disc(x, y, 30) ? RED : WHITE)))).toBe(false);
	});

	it('traces a photo in no more colours than asked for', () => {
		const photo = draw(60, 60, (x, y) => [4 * x, 4 * y, 120]);
		expect(trace(photo, { style: 'photo', colours: 5 }).fills.length).toBeLessThanOrEqual(5);
	});

	it('enlarges small artwork only, and gives phones half the work', () => {
		expect([enlargement(64, 64, 4e6), enlargement(800, 800, 4e6), enlargement(1900, 1900, 4e6)]).toEqual([6, 2, 1]);
		expect(tracePixels('logo', { ...device, platform: 'android' })).toBe(tracePixels('logo', device) / 2);
	});
});
