import { describe, expect, it } from 'vitest';
import {
	autoShortSide,
	budgetBitrate,
	CONTAINERS,
	envelope,
	explainDiscard,
	formatTime,
	frameTimes,
	MAX_FRAMES,
	normalizeGain,
	isContainer,
	nextSizeAttempt,
	overshot,
	parseTime,
	scaleToShortSide,
	splitBudget
} from '../src/lib/media';
import { TARGET_MB } from '../src/media/compress.run';

describe('media times', () => {
	it('parses seconds, minutes and hours', () => {
		expect(parseTime('90')).toBe(90);
		expect(parseTime('1:30')).toBe(90);
		expect(parseTime('01:02:03.5')).toBe(3723.5);
		expect(parseTime(' 12.25s ')).toBe(12.25);
		expect(parseTime('')).toBeNull();
		expect(() => parseTime('ten')).toThrow(/isn't a time/);
		expect(() => parseTime('1:2:3:4')).toThrow();
	});

	it('formats for people', () => {
		expect(formatTime(0)).toBe('0:00');
		expect(formatTime(5.04)).toBe('0:05');
		expect(formatTime(65.5)).toBe('1:05.5');
		expect(formatTime(3723)).toBe('1:02:03');
		expect(parseTime(formatTime(754.3))).toBeCloseTo(754.3, 6);
	});
});

describe('size budgets', () => {
	it('spreads the target size over the duration, leaving room for the container', () => {
		// 16 MB over 60 s ≈ 2.05 Mbit/s.
		expect(budgetBitrate(16_000_000, 60)).toBe(Math.floor((16_000_000 * 8 * 0.96) / 60));
		expect(budgetBitrate(1_000_000, 0)).toBeGreaterThan(0);
	});

	it('gives audio a smaller share as budgets shrink', () => {
		expect(splitBudget(3_000_000, true)).toEqual({ video: 2_872_000, audio: 128_000 });
		expect(splitBudget(1_000_000, true).audio).toBe(96_000);
		expect(splitBudget(400_000, true).audio).toBe(64_000);
		expect(splitBudget(400_000, false)).toEqual({ video: 400_000, audio: 0 });
	});

	it('knows the common upload limits', () => {
		expect(TARGET_MB).toMatchObject({ whatsapp: 16, email: 20, discord: 10 });
	});
});

describe('resolution', () => {
	it('picks the sharpest resolution a bitrate carries, never above the source', () => {
		expect(autoShortSide(8_000_000, 1080)).toBe(1080);
		expect(autoShortSide(2_500_000, 1080)).toBe(720);
		expect(autoShortSide(900_000, 1080)).toBe(480);
		expect(autoShortSide(150_000, 1080)).toBe(240);
		expect(autoShortSide(8_000_000, 480)).toBe(480);
		expect(autoShortSide(10_000, 200)).toBe(200);
	});

	it('scales by the short side to even dimensions without upscaling', () => {
		expect(scaleToShortSide(1920, 1080, 720)).toEqual({ width: 1280, height: 720 });
		expect(scaleToShortSide(1080, 1920, 480)).toEqual({ width: 480, height: 854 });
		expect(scaleToShortSide(640, 360, 720)).toEqual({ width: 640, height: 360 });
		expect(scaleToShortSide(1001, 563, 563)).toEqual({ width: 1002, height: 564 });
	});
});

describe('fitting a size limit', () => {
	const first = { video: 300_000, audio: 64_000, short: 240, fps: 30 };

	it('asks an encoder that keeps to the bitrate for proportionally less', () => {
		// 25% over, with the video at the bitrate asked for: same frame, lower bitrates.
		const next = nextSizeAttempt(first, 75_000, 60_000, 290_000)!;
		expect(next.short).toBe(240);
		expect(next.fps).toBe(30);
		expect(next.video).toBe(Math.floor(300_000 * 0.8 * 0.93));
		expect(next.audio).toBeLessThan(64_000);
		expect(nextSizeAttempt(first, 75_000, 60_000, null)!.short).toBe(240);
	});

	it('shrinks the frame when the encoder ignores the bitrate', () => {
		// Linux WebKit made 0.2 MB of a 0.06 MB request: pixels are the lever left.
		expect(overshot(300_000, 1_200_000)).toBe(true);
		expect(overshot(300_000, 350_000)).toBe(false);
		const next = nextSizeAttempt(first, 200_000, 60_000, 1_200_000)!;
		expect(next.short).toBeLessThan(240);
		expect(next.short % 2).toBe(0);
		// Frame area shrinks about as much as the file has to.
		expect((next.short / 240) ** 2 * (next.fps / 30)).toBeLessThanOrEqual(0.3 * 0.93 + 0.02);
	});

	it('lowers the frame rate once the frame is as small as it goes, then gives up', () => {
		const small = { ...first, short: 144 };
		const next = nextSizeAttempt(small, 120_000, 60_000, 1_000_000)!;
		expect(next.short).toBe(144);
		expect(next.fps).toBe(Math.floor(30 * 0.5 * 0.93));
		const floor = { ...first, short: 144, fps: 12 };
		expect(nextSizeAttempt(floor, 120_000, 60_000, 1_000_000)).toBeNull();
	});
});

describe('stills from a video', () => {
	it('takes one every few seconds, within the video', () => {
		expect(frameTimes('interval', 10, { every: 4 })).toEqual([0, 4, 8]);
		expect(frameTimes('interval', 3600, { every: 1 })).toHaveLength(MAX_FRAMES);
	});

	it('takes chosen moments in order, once each, ignoring ones after the end', () => {
		expect(frameTimes('times', 90, { times: '1:05, 3; 3.0 0:10 2:00 0' })).toEqual([0, 3, 10, 65]);
		expect(() => frameTimes('times', 90, { times: '3, soon' })).toThrow(/“soon” isn't a time/);
	});

	it('spreads a contact sheet evenly, away from the very start and end', () => {
		expect(frameTimes('sheet', 12, { count: 4 })).toEqual([1.5, 4.5, 7.5, 10.5]);
	});
});

describe('volume', () => {
	it('fades in and out around an overall gain', () => {
		expect(envelope(0, 10, 2, 2)).toBe(0);
		expect(envelope(1, 10, 2, 2)).toBe(0.5);
		expect(envelope(5, 10, 2, 2, 0.8)).toBe(0.8);
		expect(envelope(9.5, 10, 2, 2)).toBe(0.25);
		expect(envelope(5, 10, 0, 0)).toBe(1);
	});

	it('brings the peak to -1 dBFS without blowing up near-silence', () => {
		expect(normalizeGain(0.5)).toBeCloseTo(1.782, 3);
		expect(normalizeGain(0.01)).toBe(10);
		expect(normalizeGain(0)).toBe(1);
	});
});

describe('formats', () => {
	it('describes every output container', () => {
		for (const c of Object.keys(CONTAINERS)) expect(isContainer(c)).toBe(true);
		expect(isContainer('avi')).toBe(false);
		expect(CONTAINERS.m4a).toMatchObject({ ext: 'm4a', mime: 'audio/mp4', video: false });
	});

	it('explains why a track could not be converted', () => {
		expect(explainDiscard([{ reason: 'undecodable_source_codec', type: 'video', codec: 'hevc' }], 'mp4')).toBe(
			"This browser can't read the video in this file (HEVC)."
		);
		expect(explainDiscard([{ reason: 'no_encodable_target_codec', type: 'audio', codec: 'aac' }], 'webm')).toBe(
			"This browser can't make WebM audio."
		);
		expect(explainDiscard([], 'mp4')).toMatch(/nothing/);
	});
});
