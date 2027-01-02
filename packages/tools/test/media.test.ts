import { readFileSync } from 'node:fs';
import * as M from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { detectDevice, type Params } from '@tiffin/core';
import { audioOverlap, checkEdit, checkFrame, coversFrame, fitsBugReport, frameAt, outputSize, padded, scaleCover, silence, type ClipInfo } from '../src/lib/video-edit';
import { Resampler } from '../src/lib/merge';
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
	openMedia,
	overshot,
	parseTime,
	scaleToShortSide,
	splitBudget,
	transcode
} from '../src/lib/media';
import { TARGET_MB } from '../src/media/compress.run';
import { run as convert } from '../src/media/convert.run';
import { openRecording } from '../src/media/recording';
import { ctx, device, file } from './helpers';

describe('video edits', () => {
	const clip: ClipInfo = { width: 320, height: 240, type: 'video/webm', audio: true, duration: 1.25, times: [0, 0.45, 0.95, 1] };
	const box = { left: 8, top: 2, width: 100, height: 50 };
	const span = { start: 0.55, end: 0.70 };
	const edit = { mode: 'redact', covers: [{ ...span, box }], mutes: [span] };

	it('requires a non-empty bug report strictly below the decimal byte limit', () => {
		expect(fitsBugReport(9_999_999)).toBe(true);
		for (const size of [0, -1, NaN, 10_000_000, 10_000_001, 10 * 1024 * 1024])
			expect(fitsBugReport(size)).toBe(false);
	});

	it('rounds covers outwards when a reviewed copy shrinks, including a single corner pixel', () => {
		const size = { width: 142, height: 106 };
		expect(scaleCover(box, clip, size)).toEqual({ left: 3, top: 0, width: 45, height: 23 });
		expect(scaleCover({ left: 319, top: 239, width: 1, height: 1 }, clip, size))
			.toEqual({ left: 141, top: 105, width: 1, height: 1 });
	});

	it('covers the whole held frame, even when neither endpoint falls on a frame boundary', () => {
		expect(frameAt(clip.times, 0.6)).toBe(1);
		expect(clip.times.map((_, i) => coversFrame(span, clip, i))).toEqual([false, true, false, false]);
		expect(clip.times.map((_, i) => coversFrame({ start: 0.95, end: 1 }, clip, i))).toEqual([false, false, true, false]);
		const rounded = { ...clip, times: [0, 0.4496, 0.9504] };
		expect(coversFrame({ start: 0.4497, end: 0.6 }, rounded, 0)).toBe(true);
		expect(coversFrame({ start: 0.6, end: 0.9501 }, rounded, 2)).toBe(true);
		expect(padded(box, clip)).toEqual({ left: 0, top: 0, width: 116, height: 60 });
	});

	it('mutes partial buffers on both channels with a guard band, not whole neighbouring chunks', () => {
		const planes = () => [new Float32Array(12_000).fill(1), new Float32Array(12_000).fill(-1)];
		const a = planes();
		const b = planes();
		silence(a, 12_000, [span]);
		silence(b, 24_000, [span]);
		expect(a.map((p) => [p[11_400], p.at(-1)])).toEqual([[1, 0], [-1, 0]]);
		for (const channel of b) expect(channel.every((x) => x === 0)).toBe(true);
		const c = planes();
		silence(c, 36_000, [span]);
		expect(c.map((p) => [p[0], p[1000]])).toEqual([[0, 1], [0, -1]]);
		expect(audioOverlap({ start: 0.50001, end: 0.50002 }, 24_000, 1024)).toEqual([0, 1]);
	});

	it('rejects a single bad edit rather than skipping it, and checks device and playback limits', () => {
		expect(() => checkEdit(edit, clip, device)).not.toThrow();
		for (const invalid of [
			{ ...edit, covers: [] },
			{ ...edit, covers: [...edit.covers, { ...span, box: { ...box, top: 191 } }] },
			{ ...edit, covers: [{ ...span, box: { ...box, width: 0.5 } }] },
			{ ...edit, mutes: [span, { start: 1, end: 1 }] },
			{ ...edit, mutes: [{ start: -1, end: Infinity }] },
			{ mode: 'reframe', crop: box, width: 299 },
			{ mode: 'speed', rate: NaN },
			{ mode: 'speed', rate: 0 }
		]) expect(() => checkEdit(invalid, clip, device)).toThrow();
		expect(() => checkEdit(edit, { ...clip, audio: false }, device)).toThrow(/no sound/);
		const small = detectDevice({ userAgent: 'Android', deviceMemory: 1 });
		expect(() => checkFrame({ width: 1920, height: 1080 }, small)).toThrow(/limits/);
		expect(() => checkEdit({ mode: 'speed', rate: 0.5 }, { ...clip, duration: 45 }, small)).toThrow(/too long/);
		expect(outputSize(clip, { mode: 'reframe', crop: box, width: 78 })).toEqual({ width: 78, height: 40 });
	});

	it('keeps sound on the retimed video clock over irregular blocks at 44.1 kHz', () => {
		const resampler = new Resampler(44_100 * 1.5, 48_000);
		let frames = 0;
		for (let start = 0; start < 44_100; start += 997)
			frames += resampler.push([new Float32Array(Math.min(997, 44_100 - start))])[0]!.length;
		expect(frames + resampler.flush()[0]!.length).toBe(32_000);
	});
});

describe('a file that can’t be read', () => {
	const clip = readFileSync(new URL('../../../apps/web/tests/media/clip.mp4', import.meta.url));

	it('says so when it was cut off before the list of its tracks', async () => {
		const cut = clip.subarray(0, 600);
		const damaged = { detail: { values: { name: 'clip.mp4' } }, advice: 'The format may not be supported, or the file is damaged.' };
		await expect(openMedia(file('clip.mp4', 'video/mp4', cut))).rejects.toMatchObject(damaged);
		await expect(openRecording(new File([cut], 'clip.mp4'), false, false)).rejects.toMatchObject(damaged);
	});

	it('isn’t called damaged when it was only moved, or when the page goes', async () => {
		class Gone extends Blob {
			slice(): Blob {
				const error = new DOMException('The requested file could not be read.', 'NotReadableError');
				return { arrayBuffer: () => Promise.reject(error), stream: () => new ReadableStream({ start: (stream) => stream.error(error) }) } as unknown as Blob;
			}
		}
		await expect(openMedia({ name: 'clip.mp4', type: 'video/mp4', blob: new Gone([clip]) })).rejects.toMatchObject({ name: 'NotReadableError' });
	});
});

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

it('leaves out where a video was recorded but keeps its title, unless somebody decides otherwise', async () => {
	const input = new M.Input({ source: new M.BufferSource(readFileSync(new URL('../../../apps/web/tests/media/clip.mp4', import.meta.url))), formats: M.ALL_FORMATS });
	const output = new M.Output({ format: new M.Mp4OutputFormat(), target: new M.BufferTarget() });
	const tags = { title: 'My trip', raw: { '©xyz': '+12.9716+077.5946/' } };
	await (await M.Conversion.init({ input, output, tags, showWarnings: false })).execute();
	const video = file('trip.mp4', 'video/mp4', output.target.buffer!);
	const inside = async (blob: Blob) => {
		const bytes = Buffer.from(await blob.arrayBuffer());
		return ['My trip', '+12.9716'].filter((text) => bytes.includes(text));
	};
	const converted = async (params: Params) => inside((await convert([video], { to: 'm4a', ...params }, ctx()))[0]!.blob);
	// Extract audio has no switch for it.
	expect(await converted({})).toEqual(['My trip']);
	expect(await converted({ strip: true })).toEqual(['My trip']);
	expect(await converted({ strip: false })).toEqual(['My trip', '+12.9716']);
	const sound = { container: 'm4a', video: { discard: true } } as const;
	expect(await inside((await transcode(video, sound, ctx())).blob)).toEqual(['My trip']);
	expect(await inside((await transcode(video, { ...sound, stripTags: true }, ctx())).blob)).toEqual([]);
});
