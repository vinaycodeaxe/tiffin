import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	ALL_FORMATS,
	AudioSample,
	AudioSampleSource,
	BufferSource,
	BufferTarget,
	EncodedPacketSink,
	EncodedVideoPacketSource,
	Input,
	MkvOutputFormat,
	Output
} from 'mediabunny';
import { downloaded, expect, jpegSize, readZip, stubWorkers, test } from './fixtures';
import { imagePixels } from './formats';

const media = (name: string) => readFileSync(new URL(`./media/${name}`, import.meta.url));
const MIME: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', wav: 'audio/wav' };
const CLIP_SECONDS = 1.25;

/** Container, duration and tracks of a produced file, read in Node. */
async function probe(data: Buffer) {
	const input = new Input({ source: new BufferSource(data), formats: ALL_FORMATS });
	const video = await input.getPrimaryVideoTrack();
	const audio = await input.getPrimaryAudioTrack();
	return {
		mime: (await input.getMimeType()).split(';')[0],
		duration: await input.computeDuration(),
		video: video
			? { codec: video.codec, width: video.displayWidth, height: video.displayHeight }
			: null,
		audio: audio ? { codec: audio.codec, channels: audio.numberOfChannels } : null
	};
}

/** The first encoded packets of each track, as base64. */
async function firstPackets(data: Buffer, count: number): Promise<Record<string, string[]>> {
	const input = new Input({ source: new BufferSource(data), formats: ALL_FORMATS });
	const out: Record<string, string[]> = {};
	for (const track of [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()]) {
		if (!track) continue;
		const list: string[] = [];
		for await (const packet of new EncodedPacketSink(track).packets()) {
			list.push(Buffer.from(packet.data).toString('base64'));
			if (list.length === count) break;
		}
		out[track.type] = list;
	}
	return out;
}

/** Whether each track of `out` starts with packets byte-identical to a run of `source`'s: copied, not re-encoded. */
async function copiedFrom(out: Buffer, source: Buffer): Promise<Record<string, boolean>> {
	const ours = await firstPackets(out, 4);
	// A copy may start a packet or two later (e.g. without AAC's priming packets), never earlier.
	const theirs = await firstPackets(source, 12);
	return Object.fromEntries(
		Object.entries(ours).map(([type, list]) => {
			const from = theirs[type]?.indexOf(list[0]!) ?? -1;
			return [type, from >= 0 && list.every((p, i) => theirs[type]![from + i] === p)];
		})
	);
}

/** The first channel of a 16-bit PCM WAV as -1…1 floats, with its rate and channel count. */
function wavSamples(wav: Buffer): { rate: number; channels: number; data: Float32Array } {
	let rate = 0;
	let channels = 1;
	for (let at = 12; at + 8 <= wav.length;) {
		const id = wav.toString('ascii', at, at + 4);
		const size = wav.readUInt32LE(at + 4);
		if (id === 'fmt ') {
			channels = wav.readUInt16LE(at + 10);
			rate = wav.readUInt32LE(at + 12);
		} else if (id === 'data') {
			const frames = Math.floor(Math.min(size, wav.length - at - 8) / (2 * channels));
			const data = Float32Array.from(
				{ length: frames },
				(_, i) => wav.readInt16LE(at + 8 + i * 2 * channels) / 32768
			);
			return { rate, channels, data };
		}
		at += 8 + size + (size & 1);
	}
	throw new Error('No WAV data');
}

/** A mono 16-bit WAV. */
function makeWav(data: Float32Array, rate: number): Buffer {
	const pcm = Buffer.alloc(data.length * 2);
	data.forEach((v, i) => pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
	const h = Buffer.alloc(44);
	h.write('RIFF', 0);
	h.writeUInt32LE(36 + pcm.length, 4);
	h.write('WAVEfmt ', 8);
	h.writeUInt32LE(16, 16);
	h.writeUInt16LE(1, 20);
	h.writeUInt16LE(1, 22);
	h.writeUInt32LE(rate, 24);
	h.writeUInt32LE(rate * 2, 28);
	h.writeUInt16LE(2, 32);
	h.writeUInt16LE(16, 34);
	h.write('data', 36);
	h.writeUInt32LE(pcm.length, 40);
	return Buffer.concat([h, pcm]);
}

const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (a: Float32Array) =>
	Math.sqrt(a.reduce((m, v) => m + v * v, 0) / Math.max(1, a.length));

/**
 * Share of yellowish pixels in a video's frame at `at`, decoded by the app itself: Extract frames takes the
 * still (WebCodecs in a worker), so this works where a page can't copy `<video>` frames to a canvas (WebKitGTK).
 * Loose on colour: some encoders (GStreamer VP9) blur thin yellow text well below pure yellow.
 */
async function yellowShare(
	page: Page,
	name: string,
	mime: string,
	data: Buffer,
	at: string
): Promise<number> {
	await page.goto('tools/extract-frames-from-video');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([{ name, mimeType: mime, buffer: data }]);
	await page.getByRole('radio', { name: 'At chosen times' }).click();
	await page.getByLabel('Times').fill(at);
	const jpg = (await run(page, 'Extract frames from video')).data;
	return page.evaluate(async (b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
		const c = new OffscreenCanvas(bmp.width, bmp.height);
		const g = c.getContext('2d')!;
		g.drawImage(bmp, 0, 0);
		const px = g.getImageData(0, 0, c.width, c.height).data;
		let n = 0;
		for (let i = 0; i < px.length; i += 4) {
			const [r, gr, b] = [px[i]!, px[i + 1]!, px[i + 2]!];
			if (r > 130 && gr > 130 && b < Math.min(r, gr) - 50) n++;
		}
		return n / (c.width * c.height);
	}, jpg.toString('base64'));
}

/** Whether this browser can encode AAC (no platform codecs on Linux). */
const canEncodeAac = (page: Page) =>
	page.evaluate(async () =>
		typeof AudioEncoder === 'undefined'
			? false
			: (
					await AudioEncoder.isConfigSupported({
						codec: 'mp4a.40.2',
						sampleRate: 48000,
						numberOfChannels: 2
					})
				).supported === true
	);

/**
 * A video of someone speaking, made without any encoder: the VP9 clip, looped, under “Hello world. This is a
 * test.” (tests/assets/hello-world.wav) as plain PCM, in MKV.
 */
async function speakingVideo(): Promise<{ data: Buffer; seconds: number }> {
	const clip = new Input({ source: new BufferSource(media('clip.webm')), formats: ALL_FORMATS });
	const track = (await clip.getPrimaryVideoTrack())!;
	const config = (await track.getDecoderConfig())!;
	const length = await clip.computeDuration();
	const speech = wavSamples(readFileSync(new URL('./assets/hello-world.wav', import.meta.url)));
	const output = new Output({ format: new MkvOutputFormat(), target: new BufferTarget() });
	const video = new EncodedVideoPacketSource('vp9');
	const audio = new AudioSampleSource({ codec: 'pcm-s16' });
	output.addVideoTrack(video);
	output.addAudioTrack(audio);
	await output.start();
	const packets = [];
	for await (const packet of new EncodedPacketSink(track).packets()) packets.push(packet);
	const loops = Math.ceil(speech.data.length / speech.rate / length);
	for (let l = 0; l < loops; l++)
		for (const [i, packet] of packets.entries())
			await video.add(
				packet.clone({ timestamp: packet.timestamp + l * length }),
				l || i ? undefined : { decoderConfig: config }
			);
	const sample = new AudioSample({
		data: speech.data,
		format: 'f32',
		numberOfChannels: 1,
		sampleRate: speech.rate,
		timestamp: 0
	});
	await audio.add(sample);
	sample.close();
	await output.finalize();
	return { data: Buffer.from(output.target.buffer!), seconds: loops * length };
}

/** Walk a GIF's blocks: how many frames, and whether it loops (NETSCAPE2.0 extension). */
function gifFrames(gif: Buffer): { frames: number; loops: boolean } {
	const skipBlocks = (at: number) => {
		while (gif[at]) at += gif[at]! + 1;
		return at + 1;
	};
	let at = 13;
	if (gif[10]! & 0x80) at += 3 * 2 ** ((gif[10]! & 7) + 1);
	let frames = 0;
	let loops = false;
	while (at < gif.length && gif[at] !== 0x3b) {
		if (gif[at] === 0x21) {
			if (gif[at + 1] === 0xff && gif.subarray(at + 3, at + 14).toString() === 'NETSCAPE2.0')
				loops = true;
			at = skipBlocks(at + 2);
		} else if (gif[at] === 0x2c) {
			frames++;
			const packed = gif[at + 9]!;
			at += 10;
			if (packed & 0x80) at += 3 * 2 ** ((packed & 7) + 1);
			at = skipBlocks(at + 1);
		} else throw new Error(`Unexpected GIF block 0x${gif[at]!.toString(16)} at ${at}`);
	}
	return { frames, loops };
}

/** A fixture clip this browser can decode (open codecs first), or null when it has no usable decoder. */
async function clipFor(page: Page): Promise<'webm' | 'mp4' | null> {
	return page.evaluate(async () => {
		if (typeof VideoDecoder === 'undefined' || typeof AudioDecoder === 'undefined') return null;
		const can = async (video: string, audio: string, rate: number) =>
			(await VideoDecoder.isConfigSupported({ codec: video, codedWidth: 320, codedHeight: 240 }))
				.supported &&
			(
				await AudioDecoder.isConfigSupported({
					codec: audio,
					sampleRate: rate,
					numberOfChannels: 2
				})
			).supported;
		if (await can('vp09.00.10.08', 'opus', 48000)) return 'webm';
		if (await can('avc1.42001f', 'mp4a.40.2', 48000)) return 'mp4';
		return null;
	});
}

/** Open a tool page and add a fixture; `'clip'` picks whichever clip this browser can decode. */
async function open(page: Page, slug: string, file: string): Promise<'webm' | 'mp4' | null> {
	await page.goto(`tools/${slug}`);
	const clip = file === 'clip' ? await clipFor(page) : null;
	if (file === 'clip') file = `clip.${clip ?? 'webm'}`;
	const ext = file.split('.').pop()!;
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([{ name: file, mimeType: MIME[ext]!, buffer: media(file) }]);
	return clip;
}

type Outcome = { name: string; data: Buffer } | { error: string };

/** Run the tool: its saved result, or — as soon as it reports one — its error message. */
async function attempt(page: Page, title: string): Promise<Outcome> {
	await page.getByRole('button', { name: title, exact: true }).click();
	// One result is saved with Download, several as a ZIP.
	const save = page.getByRole('button', { name: /^Download( all \(\.zip\))?$/ });
	const failed = page.getByRole('alert').filter({ hasText: "That didn't work" });
	await expect(save.or(failed).first()).toBeVisible({ timeout: 90_000 });
	if (await failed.isVisible()) return { error: (await failed.innerText()).replace(/\s+/g, ' ') };
	const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
	return { name: download.suggestedFilename(), data: await downloaded(download) };
}

async function run(page: Page, title: string): Promise<{ name: string; data: Buffer }> {
	const out = await attempt(page, title);
	if ('error' in out) throw new Error(`${title} failed: ${out.error}`);
	return out;
}

// WebKit's own phone-style video controls can't load their icons in Playwright's build and log it.
test.beforeEach(({ guard }) => guard.allow(/Button failed to load, iconName = [\w-]+-placard/));

test.describe('video & audio', () => {
	test.setTimeout(150_000);

	test('compresses a video to fit a size', async ({ page }) => {
		const clip = await open(page, 'compress-video', 'clip');
		await page.getByLabel('Make it fit').selectOption('custom');
		await page.getByLabel(/^Size\b/).fill('0.06');
		if (!clip) {
			await page.getByRole('button', { name: 'Compress video', exact: true }).click();
			await expect(page.getByRole('alert')).toContainText(/can.t (read|make)/);
			return;
		}
		const out = await attempt(page, 'Compress video');
		if ('error' in out) {
			// Some encoders (WebKitGTK, many Android phones) don't keep to a low bitrate. The tool shrinks the
			// frame and frame rate instead, and if even that can't fit, says why — quickly, without spinning.
			expect(out.error).toMatch(/video encoder doesn.t keep to the size/);
			test.info().annotations.push({ type: 'encoder ignores bitrates', description: out.error });
			return;
		}
		expect(out.name).toBe(`clip-compressed.mp4`);
		expect(out.data.length).toBeLessThanOrEqual(60_000);
		const p = await probe(out.data);
		expect(p.mime).toBe('video/mp4');
		expect(p.video).not.toBeNull();
		expect(p.audio).not.toBeNull();
		expect(p.duration).toBeGreaterThan(CLIP_SECONDS - 0.2);
		expect(p.duration).toBeLessThan(CLIP_SECONDS + 0.2);
	});

	test('repackages MP4 as MKV without re-encoding @smoke', async ({ page }) => {
		await open(page, 'convert-video-audio', 'clip.mp4');
		await page.getByLabel('Convert to').selectOption('mkv');
		const out = await run(page, 'Convert video & audio');
		expect(out.name).toBe('clip.mkv');
		const p = await probe(out.data);
		expect(p.mime).toBe('video/x-matroska');
		expect(p.video?.codec).toBe('avc');
		expect(p.audio?.codec).toBe('aac');
		expect(p.duration).toBeCloseTo(CLIP_SECONDS, 0);
		// Copied, not re-encoded: no codec is needed, so this works in every browser.
		expect(await copiedFrom(out.data, media('clip.mp4'))).toEqual({ video: true, audio: true });
	});

	test('turns a WAV recording into an MP3 @smoke', async ({ page }) => {
		await open(page, 'convert-video-audio', 'tone.wav');
		await page.getByLabel('Convert to').selectOption('mp3');
		const out = await run(page, 'Convert video & audio');
		expect(out.name).toBe('tone.mp3');
		const p = await probe(out.data);
		expect(p.mime).toBe('audio/mpeg');
		expect(p.audio?.codec).toBe('mp3');
		expect(p.duration).toBeGreaterThan(0.9);
		expect(p.duration).toBeLessThan(1.2);
	});

	test('extracts the sound of a video as MP3', async ({ page }) => {
		const clip = await open(page, 'extract-audio-from-video', 'clip');
		test.skip(!clip, 'This browser has no audio decoder for the fixtures');
		const out = await run(page, 'Extract audio from video');
		expect(out.name).toBe('clip.mp3');
		const p = await probe(out.data);
		expect(p.video).toBeNull();
		expect(p.audio?.codec).toBe('mp3');
		expect(p.duration).toBeGreaterThan(CLIP_SECONDS - 0.2);
	});

	test('trims a clip to the chosen part', async ({ page }) => {
		const clip = await open(page, 'trim-video-audio', 'clip');
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		await page.getByLabel('Start', { exact: true }).fill('0.25');
		await page.getByLabel('End', { exact: true }).fill('1');
		await expect(page.getByRole('region', { name: 'Choose the part to keep' })).toContainText(
			/Keeping 0:00\.\d – 0:01/
		);
		const out = await run(page, 'Trim video & audio');
		expect(out.name).toBe(`clip-trimmed.${clip}`);
		const p = await probe(out.data);
		expect(p.video).not.toBeNull();
		expect(p.duration).toBeGreaterThan(0.6);
		expect(p.duration).toBeLessThan(0.9);
	});

	test('makes a looping GIF', async ({ page }) => {
		const clip = await open(page, 'video-to-gif', 'clip');
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		await page.getByLabel(/^Width\b/).fill('160');
		await page.getByLabel('End', { exact: true }).fill('1');
		const out = await run(page, 'Video to GIF');
		expect(out.name).toBe('clip.gif');
		expect(out.data.subarray(0, 6).toString()).toBe('GIF89a');
		expect(out.data.readUInt16LE(6)).toBe(160);
		expect(out.data.readUInt16LE(8)).toBe(120);
		// 1 s at the default 12 fps, looping forever.
		expect(gifFrames(out.data)).toEqual({ frames: 12, loops: true });
	});
});

test.describe('more video & audio', () => {
	test.setTimeout(150_000);

	test('the audio converter fades in and evens out the volume', async ({ page }) => {
		await open(page, 'audio-converter-ringtone-maker', 'tone.wav');
		await page.getByLabel('Save as').selectOption('wav');
		await page.getByLabel(/^Fade in/).fill('0.5');
		// The switch's input sits under its drawn knob: click the switch itself, as a person does, once it
		// has stopped moving (focusing a field scrolls the page smoothly).
		const evenOut = page.getByRole('switch', { name: /Even out the volume/ });
		await page.locator('label').filter({ has: evenOut }).click();
		await expect(evenOut).toBeChecked();
		const out = await run(page, 'Audio converter & ringtone maker');
		expect(out.name).toBe('tone-edited.wav');
		const { rate, data } = wavSamples(out.data);
		expect(data.length / rate).toBeCloseTo(1, 1);
		// The 0.27 peak is brought up to -1 dBFS (0.89), and the first 50 ms is still fading in.
		expect(peak(data)).toBeGreaterThan(0.85);
		expect(peak(data)).toBeLessThan(0.9);
		expect(peak(data.subarray(0, rate * 0.05))).toBeLessThan(0.1);
	});

	test('makes an iPhone ringtone', async ({ page }) => {
		await open(page, 'audio-converter-ringtone-maker', 'tone.wav');
		await page.getByLabel('Save as').selectOption('m4r');
		const out = await attempt(page, 'Audio converter & ringtone maker');
		if ('error' in out) {
			// Without an AAC encoder (Linux) there's no .m4r, and the tool says why.
			expect(out.error).toMatch(/can.t make/);
			expect(await canEncodeAac(page)).toBe(false);
			return;
		}
		expect(out.name).toBe('tone.m4r');
		const p = await probe(out.data);
		expect(p.audio?.codec).toBe('aac');
		expect(p.duration).toBeGreaterThan(0.9);
	});

	test('takes stills at moments picked on the player', async ({ page }) => {
		const clip = await open(page, 'extract-frames-from-video', 'clip');
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		const player = page.getByRole('region', { name: 'Pick moments' });
		const video = player.locator('video');
		const add = player.getByRole('button', { name: 'Add this moment' });
		await expect(add.or(player.getByText(/can’t preview/))).toBeVisible();
		test.skip(!(await add.isVisible()), "This browser can't play the clip in a page");
		for (const t of [0.5, 1]) {
			await video.evaluate(
				(v: HTMLVideoElement, at) =>
					new Promise((done) => {
						v.addEventListener('timeupdate', done, { once: true });
						v.currentTime = at;
					}),
				t
			);
			await add.click();
		}
		await expect(page.getByRole('radio', { name: 'At chosen times' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(page.getByLabel('Times')).toHaveValue('0:00.5, 0:01');
		const out = await run(page, 'Extract frames from video');
		const stills = readZip(out.data);
		expect(Object.keys(stills).sort()).toEqual([
			'clip-frame-001-0.5s.jpg',
			'clip-frame-002-1.0s.jpg'
		]);
		for (const jpg of Object.values(stills))
			expect(jpegSize(jpg)).toEqual({ width: 320, height: 240 });
	});

	test('makes a contact sheet', async ({ page }) => {
		const clip = await open(page, 'extract-frames-from-video', 'clip');
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		await page.getByRole('radio', { name: 'Contact sheet' }).check();
		await page.getByLabel(/^Frames\b/).fill('4');
		await page.getByLabel(/^Columns\b/).fill('2');
		const out = await run(page, 'Extract frames from video');
		expect(out.name).toBe('clip-contact-sheet.jpg');
		// Two 320 × 240 thumbnails a row, two rows, 8 px apart.
		expect(jpegSize(out.data)).toEqual({ width: 664, height: 504 });
	});

	test('exports a WebP sheet with custom spacing and colour, without timestamps', async ({
		page
	}) => {
		const clip = await open(page, 'extract-frames-from-video', 'clip');
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		await page.getByRole('radio', { name: 'Contact sheet' }).click();
		await page.getByLabel(/^Frames\b/).fill('2');
		await page.getByLabel(/^Columns\b/).fill('2');
		await page.getByRole('radio', { name: 'WebP' }).click();
		await page.getByRole('button', { name: /More options/ }).click();
		await page.getByLabel(/^Width\b/).fill('160');
		await page.getByLabel(/^Space between frames/).fill('16');
		await page.getByLabel('Sheet background').fill('#ff0000');
		const labels = page.getByRole('switch', { name: 'Show timestamps' });
		await page.locator('label').filter({ has: labels }).click();
		await expect(labels).not.toBeChecked();
		const out = await run(page, 'Extract frames from video');
		expect(out.name).toBe('clip-contact-sheet.webp');
		expect(out.data.toString('ascii', 8, 12)).toBe('WEBP');
		const image = await imagePixels(page, out.data, [
			[184, 40],
			[19, 130]
		]);
		expect(image).toMatchObject({ width: 368, height: 152 });
		expect(image.pixels[0]![0]).toBeGreaterThan(220);
		expect(image.pixels[0]![1]).toBeLessThan(35);
		expect(Math.max(...image.pixels[1]!.slice(0, 3))).toBeGreaterThan(95);
	});

	test('removes steady background noise', async ({ page }) => {
		let seed = 7;
		const hiss = Float32Array.from(
			{ length: 96_000 },
			() => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.3
		);
		const input = makeWav(hiss, 48_000);
		await page.goto('tools/remove-background-noise');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'hiss.wav', mimeType: 'audio/wav', buffer: input }]);
		const out = await run(page, 'Remove background noise');
		expect(out.name).toBe('hiss-clean.wav');
		const after = wavSamples(out.data);
		expect(after.data.length / after.rate).toBeCloseTo(2, 1);
		// After the model settles, the hiss is mostly gone.
		expect(rms(after.data.subarray(after.rate))).toBeLessThan(rms(hiss.subarray(48_000)) * 0.5);
	});

	test('burns subtitles into a video', async ({ page }) => {
		await page.goto('tools/burn-subtitles-into-video');
		const clip = await clipFor(page);
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				{ name: `clip.${clip}`, mimeType: MIME[clip!]!, buffer: media(`clip.${clip}`) },
				{
					name: 'clip.srt',
					mimeType: 'application/x-subrip',
					buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHELLO WORLD\n')
				}
			]);
		await page.getByLabel('Text colour').fill('#ffff00');
		await page.getByRole('radio', { name: 'Large' }).check();
		const out = await run(page, 'Burn subtitles into video');
		expect(out.name).toBe(`clip-subtitled.${clip}`);
		const p = await probe(out.data);
		expect(p.video).toMatchObject({ width: 320, height: 240 });
		expect(p.audio).not.toBeNull();
		expect(p.duration).toBeCloseTo(CLIP_SECONDS, 0);
		const mime = MIME[clip!]!;
		// The yellow comes from the captions: the clip itself has none.
		expect(await yellowShare(page, out.name, mime, out.data, '0:00.5')).toBeGreaterThan(0.002);
		expect(
			await yellowShare(page, `clip.${clip}`, mime, media(`clip.${clip}`), '0:00.5')
		).toBeLessThan(0.0005);
	});

	test('joins two clips into one video', async ({ page }) => {
		await page.goto('tools/join-videos-audio');
		const clip = await clipFor(page);
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		const file = (name: string) => ({
			name,
			mimeType: MIME[clip!]!,
			buffer: media(`clip.${clip}`)
		});
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([file(`one.${clip}`), file(`two.${clip}`)]);
		const out = await run(page, 'Join videos & audio');
		expect(out.name).toBe('one-joined.mp4');
		const p = await probe(out.data);
		expect(p.video).toMatchObject({ width: 320, height: 240 });
		expect(p.audio).not.toBeNull();
		expect(p.duration).toBeGreaterThan(2 * CLIP_SECONDS - 0.15);
		expect(p.duration).toBeLessThan(2 * CLIP_SECONDS + 0.15);
	});

	test('joins recordings into one WAV', async ({ page }) => {
		await page.goto('tools/join-videos-audio');
		const tone = media('tone.wav');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				{ name: 'part1.wav', mimeType: 'audio/wav', buffer: tone },
				{ name: 'part2.wav', mimeType: 'audio/wav', buffer: tone }
			]);
		await page.getByLabel('Save as').selectOption('wav');
		const out = await run(page, 'Join videos & audio');
		expect(out.name).toBe('part1-joined.wav');
		const { rate, channels, data } = wavSamples(out.data);
		expect({ rate, channels }).toEqual({ rate: 48_000, channels: 2 });
		expect(data.length / rate).toBeCloseTo(2, 1);
		// Both halves carry the 22.05 kHz tone, resampled without losing level.
		for (const half of [data.subarray(0, rate), data.subarray(rate)])
			expect(peak(half)).toBeCloseTo(9000 / 32768, 1);
	});
});

test('“Auto-caption a video” transcribes the speech and burns it in', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
	test.setTimeout(240_000);
	await page.goto('recipes/auto-caption-video');
	test.skip((await clipFor(page)) !== 'webm', 'This browser has no VP9 decoder');
	const talk = await speakingVideo();
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([{ name: 'talk.mkv', mimeType: 'video/x-matroska', buffer: talk.data }]);
	await page.getByRole('button', { name: 'Run recipe' }).click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 200_000 })
	]);
	// Transcription made talk.vtt alongside the video, and the next step burned it in.
	expect(download.suggestedFilename()).toBe('talk-subtitled.mkv');
	await expect(
		page.getByText(/talk\.mkv: \d+ subtitles? burned in from talk\.vtt/).first()
	).toBeAttached();
	const p = await probe(await downloaded(download));
	expect(p.video).toMatchObject({ width: 320, height: 240 });
	expect(p.audio?.codec).toBe('pcm-s16');
	expect(p.duration).toBeCloseTo(talk.seconds, 0);
});

test.describe("burning subtitles where text can't be drawn in the background", () => {
	// Service workers would serve the worker scripts past the stubs.
	test.use({ serviceWorkers: 'block' });
	test.setTimeout(150_000);

	async function burn(page: Page, stub: string) {
		await stubWorkers(page, stub);
		await page.goto('tools/burn-subtitles-into-video');
		const clip = await clipFor(page);
		test.skip(!clip, 'This browser has no decoder for the fixtures');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				{ name: `clip.${clip}`, mimeType: MIME[clip!]!, buffer: media(`clip.${clip}`) },
				{
					name: 'clip.srt',
					mimeType: 'application/x-subrip',
					buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHELLO WORLD\n')
				}
			]);
		await page.getByLabel('Text colour').fill('#ffff00');
		await page.getByRole('radio', { name: 'Large' }).check();
		return { clip: clip!, out: await attempt(page, 'Burn subtitles into video') };
	}

	test('uses its own font when the device’s fonts draw nothing in a worker', async ({ page }) => {
		// Only Tiffin's bundled caption font draws, as on a system with no fonts available to workers.
		const { clip, out } = await burn(
			page,
			`(() => {
				const C = self.OffscreenCanvasRenderingContext2D;
				if (!C) return;
				for (const name of ['fillText', 'strokeText']) {
					const real = C.prototype[name];
					C.prototype[name] = function (...args) {
						if (String(this.font).includes('Tiffin Captions')) return real.apply(this, args);
					};
				}
			})();
`
		);
		if ('error' in out) throw new Error(out.error);
		expect(out.name).toBe(`clip-subtitled.${clip}`);
		expect(await yellowShare(page, out.name, MIME[clip]!, out.data, '0:00.5')).toBeGreaterThan(
			0.002
		);
	});

	test('says so instead of returning a video without its subtitles', async ({ page }) => {
		const { out } = await burn(
			page,
			`(() => {
				const C = self.OffscreenCanvasRenderingContext2D;
				if (C) C.prototype.fillText = C.prototype.strokeText = function () {};
			})();
`
		);
		expect('error' in out ? out.error : 'a video came back').toMatch(
			/couldn’t draw the subtitle text, so nothing was burned in/
		);
	});
});
