import { describe, expect, it } from 'vitest';
import {
	colorName,
	contrastRatio,
	formatAll,
	formatRatio,
	parseColor,
	suggestPassing,
	toHex,
	toOklchString,
	toRgbString,
	wcagResults
} from '../src/lib/color';
import { extractPalette, paletteAse, paletteCss, paletteGpl, paletteJson, readAse } from '../src/lib/palette';
import { encodeIco, faviconHtml, iconPath, placeArtwork, readIco, webManifest } from '../src/lib/favicon';
import { aspectRatio, centeredBox, cropHandles, cropRect, dragBox, fitAspect, frameSize, parseBox, straightenScale } from '../src/lib/crop';
import { areasParam, blockSize, parseAreas } from '../src/lib/areas';
import { gradientLine, screenshotSize } from '../src/lib/creator';
import { locateDetails, pixelBox, validBox } from '../src/lib/screenshot';
import { percentageSize } from '../src/lib/image';
import { device } from './helpers';

const hex = (s: string) => toHex(parseColor(s)!);
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe('creator geometry', () => {
	it('rounds both sides independently with at least one pixel and applies device caps', () => {
		expect(percentageSize(101, 67, 50, device)).toEqual({ w: 51, h: 34 });
		expect(percentageSize(1, 100, 1, device)).toEqual({ w: 1, h: 1 });
		expect(() => percentageSize(4000, 4000, 400, device)).toThrow(/limits/);
	});
	it('rounds private selections out to whole source pixels and rejects empty or overflowing covers', () => {
		const size = { width: 120, height: 80 };
		const box = pixelBox(size, 120.3, 35.01, 23.99, -0.1);
		expect(box).toEqual({ left: 23, top: 0, width: 97, height: 36 });
		expect(validBox(box, size)).toBe(true);
		for (const change of [{ width: 98 }, { left: 3.5 }, { height: 0 }, { top: -1 }, { left: NaN }])
			expect(validBox({ ...box, ...change }, size)).toBe(false);
	});

	it('returns bounded suggestions, not transcripts, and joins split email words without hiding the adjacent label', () => {
		const word = (text: string, x0: number, x1: number, y0: number) => ({ text, bbox: { x0, y0, x1, y1: y0 + 12 } });
		const guesses = locateDetails([
			{ words: [word('Name:', 2, 30, 0), word('Ira', 40, 60, 0), word('River', 66, 110, 0)] },
			{ words: [word('Mail:', 2, 30, 25), word('ira', 40, 60, 25), word('@', 62, 70, 25), word('example.test', 71, 182, 25)] },
			{ words: [word('1234567890', 0, 100, 48)] },
			{ words: [word('2026-12-17', 0, 110, 60)] }
		], { width: 182, height: 60 });
		expect(guesses).toEqual([
			{ kind: 'name', box: { left: 36, top: 0, width: 78, height: 16 } },
			{ kind: 'email', box: { left: 36, top: 21, width: 146, height: 20 } },
			{ kind: 'phone', box: { left: 0, top: 44, width: 104, height: 16 } }
		]);
	});

	it('uses CSS angles and the projected diagonal, not corner-to-corner on non-square canvases', () => {
		close(gradientLine(1200, 630, 0), [600, 630, 600, 0]);
		close(gradientLine(1200, 630, 90), [0, 315, 1200, 315]);
		close(gradientLine(1200, 630, 135), [142.5, -142.5, 1057.5, 772.5]);
	});

	it('keeps native screenshot pixels when possible and scales the entire frame for large inputs', () => {
		const frame = { style: 'none', padding: 10, radius: 0, shadow: 0 } as const;
		expect(screenshotSize({ width: 1200, height: 600 }, frame)).toMatchObject({ width: 1320, height: 720 });
		for (const [width, height] of [[5000, 5000], [1000, 25000], [32000, 1600]] as const) {
			const box = screenshotSize({ width, height }, { ...frame, style: 'dark' });
			expect(Math.max(box.width, box.height)).toBeLessThanOrEqual(4096);
			expect(box.width * box.height).toBeLessThanOrEqual(8_000_000);
			expect(box.width / box.height).toBeCloseTo(box.w / box.h, 1);
		}
	});
});

describe('colour parsing and formats', () => {
	it('round-trips HSV, sRGB and linear channels including alpha and black', () => {
		for (const source of ['#de8a4c80', '#000000', '#efefef', '#030104']) {
			const f = formatAll(parseColor(source)!);
			for (const color of [f.hsv, f.srgb, f.linear]) expect(hex(color)).toBe(source);
		}
		expect(hex('hsb(0.5turn, 100, 50)')).toBe('#008080');
		expect(hex('color(srgb-linear 0.5 0 1)')).toBe('#bc00ff');
		expect(parseColor('color(srgb 1 0)')).toBeNull();
	});
	it('reads every CSS colour syntax', () => {
		expect(hex('#ff8800')).toBe('#ff8800');
		expect(hex('f80')).toBe('#ff8800');
		expect(hex('rgb(255, 136, 0)')).toBe('#ff8800');
		expect(hex('255 136 0')).toBe('#ff8800');
		expect(toHex(parseColor('rgb(255 136 0 / 50%)')!)).toBe('#ff880080');
		expect(toHex(parseColor('rgba(255, 136, 0, 0.5)')!)).toBe('#ff880080');
		expect(hex('hsl(120, 100%, 25%)')).toBe('#008000');
		expect(hex('hsl(0.5turn 100% 50%)')).toBe('#00ffff');
		expect(hex('hwb(0 0% 0%)')).toBe('#ff0000');
		expect(hex('oklch(62.8% 0.2577 29.23)')).toBe('#ff0000');
		expect(hex('cmyk(0, 47, 100, 0)')).toBe('#ff8700');
		expect(hex('RebeccaPurple')).toBe('#663399');
		expect(parseColor('transparent')?.alpha).toBe(0);
		expect(parseColor('constructor')).toBeNull();
		expect(parseColor('nope')).toBeNull();
		expect(parseColor('rgb(1, 2)')).toBeNull();
	});

	it('formats a colour in every notation', () => {
		const f = formatAll(parseColor('#008000')!);
		expect(f).toMatchObject({ hex: '#008000', rgb: 'rgb(0, 128, 0)', name: 'green' });
		expect(f.hsl).toBe('hsl(120, 100%, 25.1%)');
		expect(f.cmyk).toBe('cmyk(100%, 0%, 100%, 50%)');
		expect(toOklchString(parseColor('red')!)).toBe('oklch(62.8% 0.2577 29.23)');
		expect(toRgbString(parseColor('#00000080')!)).toBe('rgba(0, 0, 0, 0.502)');
		expect(colorName(parseColor('#123456')!)).toBeNull();
		// What the converter shows for a CSS name.
		expect(formatAll(parseColor('rebeccapurple')!)).toMatchObject({
			hex: '#663399',
			rgb: 'rgb(102, 51, 153)',
			hsl: 'hsl(270, 50%, 40%)',
			hwb: 'hwb(270 20% 40%)',
			oklch: 'oklch(44.03% 0.1603 303.37)',
			cmyk: 'cmyk(33%, 67%, 0%, 40%)'
		});
		expect(parseColor('not a colour')).toBeNull();
	});
});

describe('WCAG contrast', () => {
	const white = parseColor('#fff')!;
	it('computes ratios and levels', () => {
		expect(contrastRatio(parseColor('#000')!, white)).toBeCloseTo(21, 6);
		expect(formatRatio(contrastRatio(parseColor('#777')!, white))).toBe('4.47:1');
		expect(formatRatio(contrastRatio(parseColor('#767676')!, white))).toBe('4.54:1');
		// The checker's default text colour.
		expect(formatRatio(contrastRatio(parseColor('#5b6472')!, white))).toBe('5.98:1');
		expect(formatRatio(contrastRatio(parseColor('#999999')!, white))).toBe('2.84:1');
		expect(wcagResults(contrastRatio(parseColor('#999999')!, white)).aa).toBe(false);
		expect(wcagResults(contrastRatio(parseColor('#777')!, white))).toEqual({ aa: false, 'aa-large': true, aaa: false, 'aaa-large': false, ui: true });
		// Translucent text is blended onto its background first.
		expect(contrastRatio(parseColor('rgb(0 0 0 / 0)')!, white)).toBeCloseTo(1, 6);
	});

	it('suggests the nearest colours that pass, as real 8-bit colours', () => {
		const out = suggestPassing(parseColor('#777')!, white, 4.5);
		expect(out).toHaveLength(1);
		expect(out[0]!.direction).toBe('darker');
		expect(contrastRatio(parseColor(out[0]!.hex)!, white)).toBeGreaterThanOrEqual(4.5);
		expect(['#767676', '#757575']).toContain(out[0]!.hex);
		expect(suggestPassing(parseColor('#999999')!, white, 4.5).map((s) => s.hex)).toEqual(['#767676']);
		const brand = suggestPassing(parseColor('#c6f432')!, white, 4.5);
		for (const s of brand) expect(contrastRatio(parseColor(s.hex)!, white)).toBeGreaterThanOrEqual(4.5);
		// On mid-grey both directions can work; nearest first.
		const both = suggestPassing(parseColor('#888')!, parseColor('#777')!, 3);
		expect(both.map((s) => s.direction).sort()).toEqual(['darker', 'lighter']);
		expect(both[0]!.delta).toBeLessThanOrEqual(both[1]!.delta);
	});
});

describe('palette', () => {
	function pixels(): Uint8ClampedArray {
		const px: number[] = [];
		const add = (n: number, rgba: number[]) => {
			for (let i = 0; i < n; i++) px.push(...rgba);
		};
		add(60, [255, 0, 0, 255]);
		add(30, [0, 0, 255, 255]);
		add(10, [255, 255, 255, 255]);
		add(20, [0, 255, 0, 0]); // transparent: ignored
		return new Uint8ClampedArray(px);
	}

	it('finds dominant colours with their share, deterministically', () => {
		const p = extractPalette(pixels(), 3);
		expect(p.map((s) => [s.hex, s.share])).toEqual([
			['#ff0000', 0.6],
			['#0000ff', 0.3],
			['#ffffff', 0.1]
		]);
		expect(extractPalette(pixels(), 8)).toHaveLength(3);
		expect(extractPalette(pixels(), 3)).toEqual(p);
		expect(extractPalette(new Uint8ClampedArray([1, 2, 3, 0]), 4)).toEqual([]);
	});

	/** Opaque pixels: each colour `n` times, every channel shifted by up to ±`noise` (seeded). */
	function painted(colours: [number[], number][], noise = 0): Uint8ClampedArray {
		let seed = 7;
		const rand = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
		const px: number[] = [];
		for (const [rgb, n] of colours)
			for (let i = 0; i < n; i++) px.push(...rgb.map((v) => Math.round(v + (rand() * 2 - 1) * noise)), 255);
		return new Uint8ClampedArray(px);
	}

	it('ignores noise and the colours that edges invent', () => {
		const stripes = [
			[29, 78, 216],
			[245, 158, 11],
			[16, 185, 129]
		];
		const data = painted(
			[
				[stripes[0]!, 500],
				[stripes[1]!, 300],
				[stripes[2]!, 200],
				// What a resampler makes of the edges: blends of neighbouring stripes, and colours pushed
				// past a stripe's own (#ffa201 was the 4th swatch WebKit on Linux reported).
				[[137, 118, 114], 6],
				[[131, 172, 70], 4],
				[[255, 162, 1], 6],
				[[18, 74, 226], 4]
			],
			3
		);
		const p = extractPalette(data, 6);
		expect(p).toHaveLength(3);
		p.forEach((sw, i) => sw.rgb.forEach((v, j) => expect(Math.abs(v - stripes[i]![j]!)).toBeLessThanOrEqual(2)));
		p.forEach((sw, i) => expect(Math.abs(sw.share - [0.5, 0.3, 0.2][i]!)).toBeLessThan(0.02));
		expect(p.reduce((n, sw) => n + sw.share, 0)).toBeCloseTo(1, 10);
	});

	it('keeps distinct shades and real accent colours', () => {
		// Tailwind's blue-700 and blue-600 are 0.058 apart in OKLab; a 2 % red is a real accent.
		const shades = painted([
			[[29, 78, 216], 49],
			[[37, 99, 235], 49],
			[[220, 38, 38], 2]
		]);
		expect(extractPalette(shades, 6).map((sw) => [sw.hex, sw.share])).toEqual([
			['#1d4ed8', 0.49],
			['#2563eb', 0.49],
			['#dc2626', 0.02]
		]);
	});

	it('exports CSS, JSON, GPL and ASE', () => {
		const p = extractPalette(pixels(), 3);
		expect(paletteCss(p)).toContain('--palette-1: #ff0000;');
		expect(JSON.parse(paletteJson(p, 'logo.png')).colors[0]).toMatchObject({ hex: '#ff0000', rgb: [255, 0, 0], hsl: [0, 100, 50] });
		const gpl = paletteGpl(p, 'Logo');
		expect(gpl.split('\n').slice(0, 4)).toEqual(['GIMP Palette', 'Name: Logo', 'Columns: 3', '#']);
		expect(gpl).toContain('255   0   0\t#ff0000');
		const ase = paletteAse(p);
		expect(String.fromCharCode(...ase.subarray(0, 4))).toBe('ASEF');
		expect(readAse(ase)).toEqual(['#ff0000', '#0000ff', '#ffffff']);
	});
});

describe('favicon helpers', () => {
	const fakePng = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(n).fill(7)]);

	it('writes a valid ICO directory', () => {
		const ico = encodeIco([16, 32, 48, 256].map((s) => ({ width: s, height: s, png: fakePng(s) })));
		const entries = readIco(ico);
		expect(entries.map((e) => [e.width, e.height, e.bitCount, e.png])).toEqual([
			[16, 16, 32, true],
			[32, 32, 32, true],
			[48, 48, 32, true],
			[256, 256, 32, true]
		]);
		expect(entries[0]!.offset).toBe(6 + 4 * 16);
		expect(entries[1]!.offset).toBe(entries[0]!.offset + entries[0]!.size);
		expect(() => readIco(new Uint8Array([0, 0, 2, 0, 0, 0]))).toThrow(/ICO/);
	});

	it('writes the manifest and HTML snippet', () => {
		expect(iconPath('icons')).toBe('/icons/');
		expect(iconPath('')).toBe('/');
		expect(iconPath('https://cdn.example.com/i')).toBe('https://cdn.example.com/i/');
		const m = JSON.parse(webManifest({ name: 'Chai Point Café', themeColor: '#123456', backgroundColor: '#ffffff', path: '/icons' }));
		expect(m).toMatchObject({ name: 'Chai Point Café', short_name: 'Chai', theme_color: '#123456', display: 'standalone' });
		expect(m.icons.map((i: { src: string; purpose?: string }) => [i.src, i.purpose ?? 'any'])).toEqual([
			['/icons/icon-192.png', 'any'],
			['/icons/icon-512.png', 'any'],
			['/icons/icon-maskable-512.png', 'maskable']
		]);
		const html = faviconHtml({ path: '/', svg: true, themeColor: '#fff' });
		expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">');
		expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
		expect(html).toContain('<link rel="manifest" href="/site.webmanifest">');
		expect(faviconHtml({ path: '/"x', svg: false, themeColor: '#fff' })).toContain('href="/&quot;x/favicon.ico"');
	});

	it('centres artwork with padding', () => {
		expect(placeArtwork(200, 100, 100, 0)).toEqual({ x: 0, y: 25, w: 100, h: 50 });
		expect(placeArtwork(100, 100, 100, 0.1)).toEqual({ x: 10, y: 10, w: 80, h: 80 });
	});
});

describe('crop geometry', () => {
	it('keeps the handles and the box itself full-size touch targets', () => {
		// Roomy: finger-size handles on every corner and edge.
		expect(cropHandles(300, 200, 44)).toEqual({ size: 44, ns: true, ew: true });
		// Smaller: handles shrink (never under 24 px) so 26 px stay clear to drag the box by…
		expect(cropHandles(60, 300, 44)).toEqual({ size: 34, ns: false, ew: true });
		expect(cropHandles(50, 50, 44)).toEqual({ size: 24, ns: true, ew: true });
		// …and edge handles show only with room between the corners.
		expect(cropHandles(49, 49, 24)).toEqual({ size: 24, ns: false, ew: false });
		expect(cropHandles(10, 10, 44).size).toBe(24);
	});

	it('straightens without empty corners', () => {
		expect(straightenScale(100, 100, 0)).toBe(1);
		expect(straightenScale(100, 100, 45)).toBeCloseTo(Math.SQRT1_2, 6);
		expect(frameSize(400, 300, 90, 0)).toEqual({ width: 300, height: 400 });
		expect(aspectRatio('original', 400, 300)).toBeCloseTo(4 / 3, 9);
		expect(aspectRatio('passport', 1, 1)).toBeCloseTo(35 / 45, 9);
		expect(aspectRatio('free', 1, 1)).toBeNull();
	});

	it('centres, fits and drags boxes', () => {
		expect(centeredBox(400, 300, 1)).toEqual([0.125, 0, 0.75, 1]);
		expect(centeredBox(400, 300, null)).toEqual([0, 0, 1, 1]);
		close(fitAspect([0, 0, 1, 1], 400, 300, 1), [0.125, 0, 0.75, 1]);
		close(dragBox([0.1, 0.1, 0.5, 0.5], 'se', 0.1, 0.2, 100, 100, null), [0.1, 0.1, 0.6, 0.7]);
		close(dragBox([0.2, 0.2, 0.4, 0.4], 'se', 0.1, 0.05, 100, 100, 1), [0.2, 0.2, 0.5, 0.5]);
		// A fixed ratio never pushes the box out of the frame.
		close(dragBox([0.2, 0.2, 0.4, 0.4], 'se', 0.9, 0, 100, 100, 1), [0.2, 0.2, 0.8, 0.8]);
		close(dragBox([0.5, 0.5, 0.3, 0.3], 'move', 0.5, 0.5, 100, 100, null), [0.7, 0.7, 0.3, 0.3]);
		close(dragBox([0.2, 0.2, 0.4, 0.4], 'nw', 0.5, 0.5, 100, 100, null), [0.58, 0.58, 0.02, 0.02]);
	});

	it('reads the box param and computes the pixel crop', () => {
		expect(parseBox('[0.1,0.2,0.3,0.4]')).toEqual([0.1, 0.2, 0.3, 0.4]);
		expect(parseBox('nope')).toBeNull();
		expect(parseBox('[1,2]')).toBeNull();
		expect(cropRect(400, 300, '1:1', '')).toEqual({ x: 50, y: 0, w: 300, h: 300 });
		expect(cropRect(400, 300, 'free', '[0.25,0.5,0.5,0.5]')).toEqual({ x: 100, y: 150, w: 200, h: 150 });
	});
});

describe('areas to hide', () => {
	it('validates and clamps the areas param', () => {
		expect(parseAreas('')).toEqual({ rects: [], strokes: [] });
		expect(parseAreas('{not json')).toEqual({ rects: [], strokes: [] });
		const a = parseAreas('{"r":[[0.1,0.1,0.2,0.2],[0.5,0.5,-0.1,0.2],"bad",[0,0,0,0]],"s":[{"w":0.05,"p":[[0.1,0.1],[2,0.5]]},{"w":0.1,"p":[]}]}');
		expect(a.rects).toHaveLength(2);
		close(a.rects[1]!, [0.4, 0.5, 0.1, 0.2]);
		expect(a.strokes).toEqual([{ w: 0.05, p: [[0.1, 0.1], [1, 0.5]] }]);
		expect(parseAreas(areasParam(a))).toEqual(parseAreas(areasParam(parseAreas(areasParam(a)))));
		expect(areasParam({ rects: [], strokes: [] })).toBe('');
	});

	it('sizes pixel blocks from the strength', () => {
		expect(blockSize(1000, 800, 50)).toBe(37);
		expect(blockSize(10, 10, 1)).toBe(4);
	});
});
