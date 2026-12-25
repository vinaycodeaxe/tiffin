import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as M from 'mediabunny';
import type { Params } from '@tiffin/core';
import { exactCuts, partsOf, quickCuts, splitChoice } from '../src/lib/split-plan';
import { run } from '../src/media/split.run';
import { ctx, file } from './helpers';

const keysAt = (...times: number[]) => ({
	before: (t: number) => Promise.resolve(times.findLast((k) => k <= t) ?? null),
	after: (t: number) => Promise.resolve(times.find((k) => k > t) ?? null)
});
const every = (step: number, end: number) => Array.from({ length: Math.ceil(end / step) }, (_, i) => i * step);

describe('split plans', () => {
	it('cuts by length, folding a sliver of a leftover into the last part', () => {
		expect(exactCuts(200, { seconds: 60 })).toEqual([60, 120, 180]);
		expect(exactCuts(60.02, { seconds: 30 })).toEqual([30]);
		expect(exactCuts(61, { seconds: 30 })).toEqual([30, 60]);
		expect(exactCuts(24, { seconds: 30 })).toEqual([]);
		expect(partsOf(24, [])).toEqual([{ start: 0, end: 24 }]);
	});

	it('cuts into equal parts and refuses impossible requests', () => {
		expect(exactCuts(9, { parts: 3 })).toEqual([3, 6]);
		expect(() => exactCuts(0.5, { parts: 10 })).toThrow(/too short/);
		expect(() => exactCuts(3601, { seconds: 1 })).toThrow(/more than 100/);
	});

	it('moves quick cuts back to key frames without going over the length, repeating or losing anything', async () => {
		const cuts = await quickCuts(100, { seconds: 30 }, keysAt(...every(4, 100)));
		// Each part is measured from where the last one really ended: 28 + 30 → 56, 56 + 30 → 84.
		expect(cuts).toEqual([28, 56, 84]);
		const parts = partsOf(100, cuts);
		expect(parts.every((p) => p.end - p.start <= 30)).toBe(true);
		expect(parts.slice(1).every((p, i) => p.start === parts[i]!.end)).toBe(true);
	});

	it('waits for the next key frame when none is close enough, and stops when there are no more', async () => {
		expect(await quickCuts(100, { seconds: 10 }, keysAt(0, 45, 90))).toEqual([45, 90]);
		expect(await quickCuts(100, { seconds: 10 }, keysAt(0))).toEqual([]);
	});

	it('never cuts at the first key frame, which would leave a part with only sound', async () => {
		expect(await quickCuts(20, { seconds: 5 }, keysAt(0.04, 10.04))).toEqual([10.04]);
		expect(await quickCuts(20, { parts: 4 }, keysAt(0.04, 10.04))).toEqual([10.04]);
		expect(await quickCuts(65, { seconds: 30 }, keysAt(0.08))).toEqual([]);
		// A video trimmed on a phone can have its first key frame before the start.
		expect(await quickCuts(20, { seconds: 5 }, keysAt(-2, 3, 8, 13))).toEqual([3, 8, 13]);
	});

	it('keeps equal parts in order even when several cuts share a key frame', async () => {
		expect(await quickCuts(12, { parts: 4 }, keysAt(0, 1, 2, 7, 8, 9))).toEqual([2, 7, 9]);
		expect(await quickCuts(12, { parts: 4 }, keysAt(0, 6))).toEqual([6]);
	});

	it('reads the form and rejects lengths outside its limits', () => {
		expect(splitChoice({ by: '90' })).toEqual({ seconds: 90 });
		expect(splitChoice({ by: 'custom', seconds: 7.5 })).toEqual({ seconds: 7.5 });
		expect(splitChoice({ by: 'parts', parts: 4 })).toEqual({ parts: 4 });
		const invalid: Params[] = [{ by: 'custom', seconds: 0 }, { by: 'custom', seconds: 4000 }, { by: 'parts', parts: 1 }, { by: 'parts', parts: 2.5 }];
		for (const bad of invalid) expect(() => splitChoice(bad)).toThrow();
	});
});

/** Every encoded packet of a file's tracks, with the time it plays at. */
async function packets(blob: Blob) {
	const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
	const read = async (track: M.InputTrack | null) => {
		const list: { at: number; key: boolean; data: string }[] = [];
		if (track)
			for await (const p of new M.EncodedPacketSink(track).packets())
				list.push({ at: p.timestamp, key: p.type === 'key', data: Buffer.from(p.data).toString('base64') });
		return list;
	};
	const video = await read(await input.getPrimaryVideoTrack());
	const audio = await read(await input.getPrimaryAudioTrack());
	return { video, audio, duration: await input.computeDuration(), tags: await input.getMetadataTags() };
}

describe('quick splitting', () => {
	const clip = (ext: string) => file(`trip.day.${ext}`, `video/${ext}`, readFileSync(new URL(`../../../apps/web/tests/media/clip.${ext}`, import.meta.url)));

	it.each(['mp4', 'webm'])('copies every %s frame into exactly one part, each starting on a key frame', async (ext) => {
		const logs: string[] = [];
		const source = clip(ext);
		const parts = await run([source], { by: 'parts', parts: 3, method: 'quick' }, ctx(logs));
		expect(parts.map((p) => p.name)).toEqual([1, 2, 3].map((n) => `trip.day-part-0${n}.${ext}`));
		const original = await packets(source.blob);
		const pieces = await Promise.all(parts.map((p) => packets(p.blob)));
		// Key frames every half second: 1.25 s in three gives cuts at 0, 0.5 and 1.
		expect(pieces.flatMap((p) => p.video.map((v) => v.data))).toEqual(original.video.map((v) => v.data));
		// The sound too, apart from encoder priming before the video starts.
		expect(pieces.flatMap((p) => p.audio.map((a) => a.data))).toEqual(original.audio.filter((a) => a.at >= 0).map((a) => a.data));
		for (const piece of pieces) {
			expect(piece.video[0]!.key).toBe(true);
			expect(piece.video[0]!.at).toBeCloseTo(0, 3);
			expect(piece.audio[0]!.at).toBeLessThan(0.022);
			expect(piece.audio.length).toBeGreaterThan(0);
			// Sound and picture leave together.
			expect(Math.abs(piece.audio.at(-1)!.at - piece.video.at(-1)!.at)).toBeLessThan(0.06);
		}
		expect(pieces.reduce((n, p) => n + p.duration, 0)).toBeCloseTo(original.duration, 0);
		expect(logs[0]).toBe(`trip.day.${ext}: 3 parts, no re-encoding`);
		expect(logs[1]).toMatch(/slightly early/);
	});

	/** The clip's picture at each of these times in turn, and its sound from the start if wanted. */
	async function remake(starts: number[], ext = 'mp4', sound = false) {
		const input = new M.Input({ source: new M.BlobSource(clip(ext).blob), formats: M.ALL_FORMATS });
		const video = (await input.getPrimaryVideoTrack())!;
		const audio = sound ? await input.getPrimaryAudioTrack() : null;
		const output = new M.Output({ format: ext === 'mp4' ? new M.Mp4OutputFormat() : new M.WebMOutputFormat(), target: new M.BufferTarget() });
		const pictures = new M.EncodedVideoPacketSource((await video.getCodec())!);
		const sounds = audio && new M.EncodedAudioPacketSource((await audio.getCodec())!);
		output.addVideoTrack(pictures);
		if (sounds) output.addAudioTrack(sounds);
		await output.start();
		const decoderConfig = (await video.getDecoderConfig()) ?? undefined;
		for (const start of starts)
			for await (const packet of new M.EncodedPacketSink(video).packets()) await pictures.add(packet.clone({ timestamp: packet.timestamp + start }), { decoderConfig });
		if (audio && sounds) {
			const decoderConfig = (await audio.getDecoderConfig()) ?? undefined;
			for await (const packet of new M.EncodedPacketSink(audio).packets()) if (packet.timestamp >= 0) await sounds.add(packet, { decoderConfig });
		}
		await output.finalize();
		return file(`late.${ext}`, `video/${ext}`, output.target.buffer!);
	}

	it.each([
		['quick', 0.092, 0],
		['exact', 0, 0.0003],
		['exact', 0.092, 0]
	])('shows every picture once when a cut lands beside its key frame (%s, starting at %f s)', async (method, start, gap) => {
		// Twice over with a gap between, so that the key frames miss round times by a hair.
		const source = await remake([start, start + 1.25 + gap]);
		const parts = await run([source], { by: 'parts', parts: 2, method }, ctx());
		expect(parts).toHaveLength(2);
		const pieces = await Promise.all(parts.map((p) => packets(p.blob)));
		expect(pieces.map((p) => p.video.length)).toEqual([30, 30]);
		expect(pieces.flatMap((p) => p.video.map((v) => v.data))).toEqual((await packets(source.blob)).video.map((v) => v.data));
	});

	it.each(['mp4', 'webm'])('gives every %s part a picture when the sound starts first', async (ext) => {
		const source = await remake([0.04], ext, true);
		const parts = await run([source], { by: 'parts', parts: 4, method: 'quick' }, ctx());
		const pieces = await Promise.all(parts.map((p) => packets(p.blob)));
		expect(pieces.map((p) => p.video[0]?.key)).toEqual([true, true, true]);
		const original = await packets(source.blob);
		expect(pieces.flatMap((p) => p.video.map((v) => v.data))).toEqual(original.video.map((v) => v.data));
		expect(pieces.flatMap((p) => p.audio.map((a) => a.data))).toEqual(original.audio.map((a) => a.data));
	});

	it('leaves a short video in one part and says so', async () => {
		const logs: string[] = [];
		const parts = await run([clip('mp4')], { by: '30' }, ctx(logs));
		expect(parts.map((p) => p.name)).toEqual(['trip.day-part-01.mp4']);
		expect(logs).toEqual(['trip.day.mp4: 0:01.3 long, so it stays in one part.']);
	});

	it('refuses a file with no picture', async () => {
		const tone = readFileSync(new URL('../../../apps/web/tests/media/tone.wav', import.meta.url));
		await expect(run([file('tone.wav', 'audio/wav', tone)], { by: '30' }, ctx())).rejects.toThrow(/no video/);
	});
});
