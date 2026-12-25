import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as M from 'mediabunny';
import type { Params, TFile } from '@tiffin/core';
import { MUSIC_DEFAULTS, type MediaFacts } from '../src/lib/music-settings';
import { pcmWav } from '../src/lib/wav';
import { run } from '../src/media/add-music.run';
import { ctx, file } from './helpers';

/** Node has no encoders. This one stores a 20 ms packet for every 960 frames, holding the loudest sample as a byte. */
class PeakEncoder extends M.CustomAudioEncoder {
	static override supports(codec: M.AudioCodec) {
		return codec === 'opus';
	}
	init() {}
	encode(sample: M.AudioSample) {
		const plane = new Float32Array(sample.numberOfFrames);
		sample.copyTo(plane, { planeIndex: 0, format: 'f32-planar' });
		const peak = plane.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
		this.onPacket(new M.EncodedPacket(Uint8Array.of(Math.round(peak * 100)), 'key', sample.timestamp, sample.duration), {
			decoderConfig: { codec: 'opus', numberOfChannels: 2, sampleRate: 48_000 }
		});
	}
	flush() {}
	close() {}
}

/** Stand-ins for the picture: a decoder that gives blank frames, and an encoder slow enough for the sound to finish first. */
class BlankDecoder extends M.CustomVideoDecoder {
	static override supports(codec: M.VideoCodec) {
		return codec === 'avc';
	}
	init() {}
	decode({ timestamp, duration }: M.EncodedPacket) {
		this.onSample(new M.VideoSample(new Uint8Array(4 * 320 * 240), { format: 'RGBA', codedWidth: 320, codedHeight: 240, timestamp, duration }));
	}
	flush() {}
	close() {}
}
class SlowEncoder extends M.CustomVideoEncoder {
	static begins = () => {};
	static override supports(codec: M.VideoCodec) {
		return codec === 'vp9';
	}
	init() {}
	async encode({ timestamp, duration }: M.VideoSample) {
		SlowEncoder.begins();
		await new Promise((done) => setTimeout(done, 5));
		this.onPacket(new M.EncodedPacket(Uint8Array.of(1), 'key', timestamp, duration), {
			decoderConfig: { codec: 'vp09.00.10.08', codedWidth: 320, codedHeight: 240 }
		});
	}
	flush() {}
	close() {}
}

beforeAll(() => {
	M.registerEncoder(PeakEncoder);
	M.registerEncoder(SlowEncoder);
	M.registerDecoder(BlankDecoder);
});

const clip = (ext: string) => readFileSync(new URL(`../../../apps/web/tests/media/clip.${ext}`, import.meta.url));
const music = (seconds: number, value = 0.5) => file('song.wav', 'audio/wav', pcmWav([new Float32Array(seconds * 48_000).fill(value)], 48_000));
const settings = (change = {}): Params => ({ settings: { ...MUSIC_DEFAULTS, mode: 'replace', music: 100, fadeIn: 0, fadeOut: 0, ...change } });

async function read(source: TFile) {
	const input = new M.Input({ source: new M.BlobSource(source.blob), formats: M.ALL_FORMATS });
	const video = (await input.getPrimaryVideoTrack())!;
	const audio = await input.getPrimaryAudioTrack();
	const list = async (track: M.InputTrack | null) => {
		const packets: { at: number; data: Uint8Array }[] = [];
		if (track) for await (const p of new M.EncodedPacketSink(track).packets()) packets.push({ at: p.timestamp, data: p.data });
		return packets;
	};
	return { video: await list(video), audio: await list(audio), codec: audio?.codec, rotation: video.rotation, tags: await input.getMetadataTags() };
}

/** The clip repackaged: silent, or with its picture starting after its sound; optionally turned. Always tagged. */
async function silentClip(o: { late?: number; rotation?: M.Rotation } = {}) {
	const input = new M.Input({ source: new M.BufferSource(clip('webm')), formats: M.ALL_FORMATS });
	const track = (await input.getPrimaryVideoTrack())!;
	const sound = (await input.getPrimaryAudioTrack())!;
	const output = new M.Output({ format: o.rotation ? new M.Mp4OutputFormat() : new M.WebMOutputFormat(), target: new M.BufferTarget() });
	const source = new M.EncodedVideoPacketSource('vp9');
	const audio = o.late ? new M.EncodedAudioPacketSource('opus') : null;
	output.addVideoTrack(source, { rotation: o.rotation });
	if (audio) output.addAudioTrack(audio);
	output.setMetadataTags({ title: 'PrivatePlace' });
	await output.start();
	const decoderConfig = (await track.getDecoderConfig())!;
	for await (const p of new M.EncodedPacketSink(track).packets()) await source.add(p.clone({ timestamp: p.timestamp + (o.late ?? 0) }), { decoderConfig });
	const soundConfig = (await sound.getDecoderConfig())!;
	if (audio)
		for await (const p of new M.EncodedPacketSink(sound).packets()) if (p.timestamp >= 0) await audio.add(p, { decoderConfig: soundConfig });
	await output.finalize();
	return file(`silent.${o.rotation ? 'mp4' : 'webm'}`, o.rotation ? 'video/mp4' : 'video/webm', output.target.buffer!);
}

/** What some screen recorders save: H.264, which WebM doesn't allow, in a file that says it is WebM. */
async function odd() {
	const input = new M.Input({ source: new M.BufferSource(clip('mp4')), formats: M.ALL_FORMATS });
	const output = new M.Output({ format: new M.MkvOutputFormat(), target: new M.BufferTarget() });
	await (await M.Conversion.init({ input, output, audio: { discard: true }, showWarnings: false })).execute();
	const data = Buffer.from(output.target.buffer!);
	data.write('webm\0\0\0\0', data.indexOf('matroska'));
	return file('recording.webm', 'video/webm', data);
}

describe('adding music to a video', () => {
	it('replaces the sound and keeps every picture packet and its time exactly', async () => {
		const video = file('holiday.webm', 'video/webm', clip('webm'));
		const [out, report] = await run([video, music(0.5)], settings(), ctx());
		expect(JSON.parse(await report!.blob.text())).toEqual({ seconds: expect.any(Number), copied: true });
		expect(out).toMatchObject({ name: 'holiday-music.webm', type: 'video/webm' });
		const [before, after] = [await read(video), await read(out!)];
		expect(after.video).toEqual(before.video);
		expect(after.codec).toBe('opus');
		// The new sound covers the picture from the start, in even steps, and loops the half-second track.
		expect(after.audio[0]!.at).toBe(0);
		expect(after.audio.at(-1)!.at).toBeGreaterThan(1.2);
		expect(after.audio.every((p, i) => !i || p.at > after.audio[i - 1]!.at)).toBe(true);
		expect(after.audio.map((p) => p.data[0])).toEqual(after.audio.map(() => 50));
	});

	it('re-encodes a picture its file type can’t hold, and keeps reporting progress until the last one', async () => {
		const told: number[] = [];
		const seen: (number | undefined)[] = [];
		SlowEncoder.begins = () => seen.push(told.at(-1));
		const [out, report] = await run([await odd(), music(2)], settings(), { ...ctx(), progress: (value) => void told.push(value) });
		expect(JSON.parse(await report!.blob.text())).toMatchObject({ copied: false });
		expect(out).toMatchObject({ name: 'recording-music.webm', type: 'video/webm' });
		const { video, codec } = await read(out!);
		expect(codec).toBe('opus');
		expect(video.map((p) => p.at)).toEqual((await read(await odd())).video.map((p) => p.at));
		// The page gives up on work that goes quiet, so the sound being ready mustn't end the reports.
		const [half, last] = [seen.at(-15)!, seen.at(-1)!];
		expect(half).toBeLessThan(0.6);
		expect(last).toBeGreaterThan(half + 0.3);
		expect(told).toEqual(told.toSorted((a, b) => a - b));
	});

	it('works on a silent video, whether replacing or mixing', async () => {
		for (const mode of ['replace', 'mix']) {
			const [out] = await run([await silentClip(), music(3)], settings({ mode, at: 0.5, loop: false }), ctx());
			const { audio } = await read(out!);
			const at = (t: number) => audio.findLast((p) => p.at <= t + 0.001)!.data[0];
			expect([at(0.2), at(0.8), at(1.1)], mode).toEqual([0, 50, 50]);
		}
	});

	it('keeps a picture that starts after the sound just as late, so nothing slides out of sync', async () => {
		const [out] = await run([await silentClip({ late: 0.25 }), music(3)], settings({ at: 0.25 }), ctx());
		const { video, audio } = await read(out!);
		expect(video[0]!.at).toBeCloseTo(0.25 - 0.013, 2);
		// The music was asked to come in with the picture.
		expect(audio.find((p) => p.data[0]! > 25)!.at).toBeCloseTo(0.24, 1);
		expect(audio.at(-1)!.at).toBeCloseTo(video.at(-1)!.at, 1);
	});

	it('carries over rotation but not titles or places', async () => {
		const [out] = await run([await silentClip({ rotation: 90 }), music(2)], settings(), ctx());
		expect(out!.name).toBe('silent-music.mp4');
		const result = await read(out!);
		expect(result.rotation).toBe(90);
		expect(JSON.stringify(result.tags)).not.toContain('PrivatePlace');
	});

	it('reports what each file holds before anything is made', async () => {
		const inspect = async (f: TFile) => JSON.parse(await (await run([f], { action: 'inspect' }, ctx()))[0]!.blob.text()) as MediaFacts;
		expect(await inspect(file('a.mp4', 'video/mp4', clip('mp4')))).toMatchObject({ sound: true, playable: false, picture: { width: 320, height: 240, codec: 'avc' } });
		expect(await inspect(music(2))).toMatchObject({ seconds: 2, sound: true, playable: true, picture: null });
		expect(await inspect(await silentClip())).toMatchObject({ sound: false, playable: false });
	});

	it('explains files it cannot use', async () => {
		const video = await silentClip();
		await expect(run([music(1), music(1)], settings(), ctx())).rejects.toThrow(/no video/);
		await expect(run([video, video], settings(), ctx())).rejects.toThrow(/no sound/);
		await expect(run([video], settings(), ctx())).rejects.toThrow(/one video and one music/);
		await expect(run([video, music(1)], settings({ from: 5 }), ctx())).rejects.toThrow(/before it ends/);
		await expect(run([video, file('x.mp3', 'audio/mpeg', 'not music')], settings(), ctx())).rejects.toThrow(/read “x.mp3”/);
	});
});
