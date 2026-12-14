import { describe, expect, it } from 'vitest';
import {
	autoShortSide,
	budgetBitrate,
	CONTAINERS,
	explainDiscard,
	formatTime,
	isContainer,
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
