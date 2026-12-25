import { describe, expect, it } from 'vitest';
import { detectDevice } from '@tiffin/core';
import { drawScene, placePhoto, sceneAt, soften, SHOW_DEFAULTS, showLimits, showPlan, showSize, type ShowSettings, type Slide } from '../src/lib/slideshow';
import { device } from './helpers';

const show = (seconds: number[], settings: Partial<ShowSettings> = {}, on = device) =>
	showPlan(seconds.map((s): Slide => ({ seconds: s, caption: '' })), { ...SHOW_DEFAULTS, ...settings }, on);

describe('slideshow timing', () => {
	it('shows each photo for exactly its own time, transitions included', () => {
		const plan = show([3, 2, 4]);
		expect(plan).toMatchObject({ duration: 9, frames: 270, width: 1280, height: 720 });
		expect(plan.slides.map((s) => s.start)).toEqual([0, 3, 5]);
		expect(sceneAt(plan, 0)).toEqual({ slide: 0, mix: 1 });
		expect(sceneAt(plan, 2.99)).toEqual({ slide: 0, mix: 1 });
		expect(sceneAt(plan, 3)).toEqual({ slide: 1, mix: 0 });
		expect(sceneAt(plan, 3.3).mix).toBeCloseTo(0.5);
		expect(sceneAt(plan, 3.6)).toEqual({ slide: 1, mix: 1 });
		expect(sceneAt(plan, 60)).toEqual({ slide: 2, mix: 1 });
	});

	it('shortens a transition beside a very short photo, and drops it for plain cuts', () => {
		expect(show([3, 0.6, 3], { blend: 2 }).slides.map((s) => s.blend)).toEqual([0, 0.3, 0.3]);
		const cut = show([1, 1], { transition: 'cut' });
		expect(sceneAt(cut, 1)).toEqual({ slide: 1, mix: 1 });
	});

	it('lands frame times on the right photo despite rounding', () => {
		const plan = show([0.7, 0.7, 0.7], { transition: 'cut' });
		const seen = Array.from({ length: plan.frames }, (_, k) => sceneAt(plan, k / 30).slide);
		expect([0, 1, 2].map((n) => seen.filter((s) => s === n).length)).toEqual([21, 21, 21]);
	});

	it('explains what is out of range, with lower limits on phones', () => {
		const phone = detectDevice({ userAgent: 'Android', deviceMemory: 4 });
		expect(showLimits(phone).photos).toBeLessThan(showLimits(device).photos);
		expect(() => show([])).toThrow(/at least one/);
		expect(() => show([1, 0.2])).toThrow(/Photo 2/);
		expect(() => show([1, NaN])).toThrow(/Photo 2/);
		expect(() => show(Array<number>(41).fill(1), {}, phone)).toThrow(/up to 40/);
		expect(() => show(Array<number>(11).fill(60))).toThrow(/under 10 minutes/);
		expect(() => show([1], { side: 4000 })).toThrow(/size/);
		expect(() => show([1], { blend: 9 })).toThrow(/transition/);
		expect(() => showPlan([{ seconds: 1, caption: 'x'.repeat(201) }], SHOW_DEFAULTS, device)).toThrow(/200 characters/);
	});
});

describe('slideshow layout', () => {
	it('makes even sizes for every shape', () => {
		expect(showSize({ shape: 'landscape', side: 1080 })).toEqual({ width: 1920, height: 1080 });
		expect(showSize({ shape: 'portrait', side: 720 })).toEqual({ width: 720, height: 1280 });
		expect(showSize({ shape: 'square', side: 720 })).toEqual({ width: 720, height: 720 });
	});

	it('keeps a whole photo in view or fills the frame, always centred and in proportion', () => {
		expect(placePhoto({ width: 300, height: 400 }, 1280, 720, 'contain')).toEqual({ x: 370, y: 0, w: 540, h: 720 });
		const cover = placePhoto({ width: 300, height: 400 }, 1200, 720, 'cover');
		expect(cover).toEqual({ x: 0, y: -440, w: 1200, h: 1600 });
	});

	it('draws one photo between transitions and both during them', () => {
		const draw = (transition: ShowSettings['transition'], mix: number) => {
			const calls: string[] = [];
			const g = {
				globalAlpha: 1,
				fillStyle: '',
				fillRect: () => calls.push('fill'),
				drawImage(name: string, x: number) {
					calls.push(`${name}@${x} ${Math.round(this.globalAlpha * 100)}%`);
				}
			};
			drawScene(g as unknown as CanvasRenderingContext2D, { slide: 1, mix }, transition, (i) => `photo${i}` as unknown as CanvasImageSource, 100, 50);
			expect(g.globalAlpha).toBe(1);
			return calls;
		};
		expect(draw('fade', 1)).toEqual(['photo1@0 100%']);
		expect(draw('fade', 0.5)).toEqual(['photo0@0 100%', 'photo1@0 50%']);
		expect(draw('slide', 0.5)).toEqual(['photo0@-50 100%', 'photo1@50 100%']);
		expect(draw('black', 0)).toEqual(['fill', 'photo0@0 100%']);
		expect(draw('black', 0.5)).toEqual(['fill', 'photo1@0 0%']);
		expect(draw('cut', 0)).toEqual(['photo1@0 100%']);
	});

	it('blurs evenly in every direction without shifting colours or touching transparency', () => {
		const [width, height] = [21, 15];
		const data = new Uint8ClampedArray(width * height * 4).fill(40);
		const middle = 4 * (7 * width + 10);
		data.set([240, 140, 40, 40], middle);
		soften({ data, width, height } as ImageData, 2);
		const red = (x: number, y: number) => data[4 * (y * width + x)]!;
		expect(red(10, 7)).toBeLessThan(70);
		expect(red(7, 7)).toBe(red(13, 7));
		expect(Math.abs(red(7, 7) - red(10, 4))).toBeLessThanOrEqual(1);
		expect(red(7, 7)).toBeGreaterThan(40);
		expect(red(0, 0)).toBe(40);
		expect(data[middle + 2]).toBe(40);
		expect(data[middle + 3]).toBe(40);
	});
});
