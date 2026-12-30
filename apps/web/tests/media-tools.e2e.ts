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
import { CLIP_SECONDS, clipFor, copiedFrom, media, MIME, probe, turnedClip } from './clips';
import { downloaded, expect, jpegSize, readZip, stubWorkers, test } from './fixtures';
import { imagePixels } from './formats';
import { crossings, makeWav, wavSamples } from './wav';

const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (a: Float32Array) =>
	Math.sqrt(a.reduce((m, v) => m + v * v, 0) / Math.max(1, a.length));

/**
 * A video's frame at `at`: its share of yellowish pixels, and the mean colour of its upper half. The app itself
 * decodes it: Extract frames takes the still (WebCodecs in a worker), so this works where a page can't copy
 * `<video>` frames to a canvas (WebKitGTK). Loose on yellow: some encoders (GStreamer VP9) blur thin yellow text
 * well below pure yellow.
 */
async function still(
	page: Page,
	name: string,
	mime: string,
	data: Buffer,
	at: string
): Promise<{ yellow: number; above: number[] }> {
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
		const above = [0, 0, 0];
		for (let i = 0; i < px.length; i += 4) {
			const [r, gr, b] = [px[i]!, px[i + 1]!, px[i + 2]!];
			if (r > 130 && gr > 130 && b < Math.min(r, gr) - 50) n++;
			if (i < px.length / 2) for (const k of [0, 1, 2]) above[k]! += px[i + k]! / (px.length / 8);
		}
		return { yellow: n / (c.width * c.height), above };
	}, jpg.toString('base64'));
}

type Told = { width: number; height: number; yellow: number } | 'progress' | 'done';
type FromWorker = { type: 'progress' | 'done' } | { type: 'show'; look: { picture: ImageBitmap } };

/** Notes what the worker tells the page: each picture to look at, with its share of yellowish pixels, and how far it is. */
const watchWorker = (page: Page) =>
	page.addInitScript(() => {
		const told: Told[] = [];
		Object.assign(window, { told });
		window.Worker = class extends Worker {
			constructor(url: string | URL, options?: WorkerOptions) {
				super(url, options);
				this.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
					if (data.type === 'progress' || data.type === 'done') told.push(data.type);
					if (data.type !== 'show') return;
					const { width, height } = data.look.picture;
					const g = new OffscreenCanvas(width, height).getContext('2d')!;
					g.drawImage(data.look.picture, 0, 0);
					const px = g.getImageData(0, 0, width, height).data;
					let n = 0;
					for (let i = 0; i < px.length; i += 4)
						if (Math.min(px[i]!, px[i + 1]!) > Math.max(130, px[i + 2]! + 50)) n++;
					told.push({ width, height, yellow: n / (width * height) });
				});
			}
		};
	});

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
		await page.getByLabel('Start point', { exact: true }).fill('0.25');
		await page.getByLabel('End point', { exact: true }).fill('1');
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
		await page.getByLabel('End point', { exact: true }).fill('1');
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

	test('the converter normalises the selected channel before manual gain', async ({ page }) => {
		const tone = (hz: number, amp: number) =>
			Float32Array.from(
				{ length: 48000 },
				(_, i) => amp * Math.sin((2 * Math.PI * hz * i) / 48000)
			);
		await page.goto('tools/audio-converter-ringtone-maker');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles({
				name: 'uneven.wav',
				mimeType: 'audio/wav',
				buffer: makeWav(tone(750, 0.75), 48000, tone(3000, 0.2))
			});
		await page.getByLabel('Save as').selectOption('wav');
		await page.getByLabel('Channels', { exact: true }).selectOption('right');
		await page.getByLabel(/^Gain/).fill('-6');
		const normalise = page.getByRole('switch', { name: /Even out the volume/ });
		await page.locator('label').filter({ has: normalise }).click();
		await expect(normalise).toBeChecked();
		const out = await run(page, 'Audio converter & ringtone maker');
		const { channels, data, rate } = wavSamples(out.data);
		expect([channels, rate, data.length]).toEqual([1, 48000, 48000]);
		expect(Math.abs(crossings(data) - 3000)).toBeLessThanOrEqual(1);
		expect(peak(data)).toBeCloseTo(0.4466, 2);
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

	for (const turned of [false, true])
		test(`burns subtitles into a video${turned ? ' that a phone has marked as turned' : ''}`, async ({
			page,
			browserName
		}) => {
			await watchWorker(page);
			await page.goto('tools/burn-subtitles-into-video');
			const clip = await clipFor(page);
			test.skip(!clip, 'This browser has no decoder for the fixtures');
			const [ext, video] = turned
				? (['mp4', await turnedClip(clip!)] as const)
				: ([clip!, media(`clip.${clip}`)] as const);
			const mime = MIME[ext]!;
			await page
				.locator('input[type=file]')
				.first()
				.setInputFiles([
					{ name: `clip.${ext}`, mimeType: mime, buffer: video },
					{
						name: 'clip.srt',
						mimeType: 'application/x-subrip',
						buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHELLO WORLD\n')
					}
				]);
			await page.getByLabel('Text colour').fill('#ffff00');
			await page.getByRole('radio', { name: 'Large' }).check();
			const out = await run(page, 'Burn subtitles into video');
			expect(out.name).toBe(`clip-subtitled.${ext}`);
			const [width, height] = turned ? [240, 320] : [320, 240];
			// Before anything else, the screen shows how it will look.
			const told = await page.evaluate(() => (window as unknown as { told: Told[] }).told);
			expect(told[0]).toMatchObject({ width, height });
			expect((told[0] as { yellow: number }).yellow).toBeGreaterThan(0.002);
			expect(told.at(-1)).toBe('done');
			const p = await probe(out.data);
			expect(p.video).toMatchObject({ width, height });
			expect(p.audio).not.toBeNull();
			expect(p.duration).toBeCloseTo(CLIP_SECONDS, 0);
			// The yellow comes from the captions: the clip itself has none. Its colours change with every picture, and the
			// result starts a few milliseconds later, so this is a time within a picture.
			const burned = await still(page, out.name, mime, out.data, '0:00.52');
			const plain = await still(page, `clip.${ext}`, mime, video, '0:00.52');
			expect(burned.yellow).toBeGreaterThan(0.002);
			expect(plain.yellow).toBeLessThan(0.0005);
			// The rest of the picture keeps its colours. WebKit on Linux has encoders of its own (GStreamer).
			if (browserName === 'chromium' || process.platform === 'darwin')
				for (const [i, value] of plain.above.entries())
					expect(Math.abs(burned.above[i]! - value)).toBeLessThan(4);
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

test('a transcript shows its words, and its subtitles go on with the video', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
	test.setTimeout(240_000);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('tools/transcribe-audio-video');
	const talk = await speakingVideo();
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	const results = page.getByRole('region', { name: 'Results' });
	const words = results.getByRole('region', { name: 'talk.txt' });

	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([{ name: 'talk.mkv', mimeType: 'video/x-matroska', buffer: talk.data }]);
	await button('Transcribe audio & video').click();
	await expect(words).toContainText(/hello,? world/i, { timeout: 200_000 });
	await expect(words).toBeInViewport({ ratio: 1 });
	await expect(results.locator('.next-chip')).toHaveText([
		/^\s*Subtitle editor\s*$/,
		/^\s*Burn subtitles into video\s*$/,
		/^\s*Create ZIP\s*$/
	]);
	await results.getByRole('button', { name: 'Subtitle editor' }).click();
	await expect(page.getByRole('listbox', { name: 'Subtitle lines' })).toContainText(
		/hello,? world/i
	);
	await expect(page.getByText('talk.mkv', { exact: true })).toBeVisible();

	await page.goBack();
	await page.getByText('Use files from your shelf (1)').click();
	await page.getByRole('button', { name: /talk\.mkv/ }).click();
	await button('Transcribe audio & video').click();
	await expect(words).toContainText(/hello,? world/i, { timeout: 200_000 });
	await results.getByRole('button', { name: 'Burn subtitles into video' }).click();
	const files = page.getByRole('list', { name: 'Selected files' }).getByRole('listitem');
	await expect(files).toContainText(['talk.mkv', 'talk.srt']);
	await expect(button('Burn subtitles into video')).toBeEnabled();
	// The video is there once, next to the text and the subtitles of both times.
	await page.getByRole('link', { name: /Open the Privacy center/ }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(5,');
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
		const { yellow } = await still(page, out.name, MIME[clip]!, out.data, '0:00.5');
		expect(yellow).toBeGreaterThan(0.002);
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
