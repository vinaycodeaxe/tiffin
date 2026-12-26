import { expect, it } from 'vitest';
import { detectDevice } from '@tiffin/core';
import { gifPlan, selectionError, type StillFrame } from '../src/lib/still-gif';

const frame: StillFrame = {
	width: 2000, height: 1000, delay: 200,
	file: { name: 'test.png', type: 'image/png', blob: new Blob() }
};
const desktop = detectDevice({});
const phone = detectDevice({ userAgent: 'iPhone' });

it('bases the GIF on the first still, without enlarging it or rounding frame times', () => {
	const small = { ...frame, width: 128, height: 96, delay: 350 };
	expect(gifPlan([small, frame], 640, desktop)).toEqual({ width: 128, height: 96, duration: 550 });
	expect(gifPlan([frame, small], 640, desktop)).toEqual({ width: 640, height: 320, duration: 550 });
	for (const delay of [NaN, 10, 21, 10010])
		expect(gifPlan([frame, { ...small, delay }], 640, desktop)).toMatchObject({ error: expect.stringMatching(/Frame 2/) });
});

it('rejects complete over-budget sequences instead of dropping trailing frames', () => {
	const frames = Array.from({ length: 32 }, () => frame);
	expect(gifPlan(frames, 1024, desktop)).toMatchObject({ duration: 6400 });
	expect(gifPlan(frames, 1024, phone)).toMatchObject({ error: expect.stringMatching(/megapixels/) });
	expect(gifPlan(frames, 320, phone)).toMatchObject({ duration: 6400 });
	expect(gifPlan([...frames, frame], 320, desktop)).toMatchObject({ error: expect.stringMatching(/32 frames/) });
	expect(selectionError(2, 500_000_001)).toMatch(/500 MB/);
});
