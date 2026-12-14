import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from 'mediabunny';
import { downloaded, expect, test } from './fixtures';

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
	const save = page.getByRole('button', { name: 'Download', exact: true });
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

	test('repackages MP4 as MKV without re-encoding', async ({ page }) => {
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

	test('turns a WAV recording into an MP3', async ({ page }) => {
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
