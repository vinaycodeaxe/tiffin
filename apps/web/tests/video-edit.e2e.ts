import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	ALL_FORMATS,
	BufferSource,
	BufferTarget,
	EncodedAudioPacketSource,
	EncodedPacketSink,
	EncodedVideoPacketSource,
	Input,
	Mp4OutputFormat,
	Output,
	WebMOutputFormat,
	type InputTrack
} from 'mediabunny';
import { activeDownloads, downloaded, expect, inReach, stubWorkers, test } from './fixtures';
import { expectAccessible } from './formats';
import { keepShelf, narrow } from './publishing';

const redactor = 'tools/screen-recording-redactor';
const clip = (ext = 'webm') => readFileSync(new URL(`./media/clip.${ext}`, import.meta.url));
const file = (buffer: Buffer, ext = 'webm') => ({
	name: `private-orchid.${ext}`,
	mimeType: `video/${ext}`,
	buffer
});
const pick = (page: Page) => page.locator('main input[type=file]').first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const alert = (page: Page) => page.getByRole('main').getByRole('alert');
const number = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true });
const guide = (page: Page) => page.getByRole('checkbox', { name: /GitHub bug report/ });
const confirmReview = (page: Page) => page.getByRole('checkbox', { name: /I reviewed/ });
const exported = (page: Page) => page.getByLabel('Exported video', { exact: true });

test.beforeEach(({ guard }) => guard.allow(/Button failed to load, iconName = [\w-]+-placard/));

/** Re-time the synthetic numbered frames and 440 Hz tone. Frame 10 spans 0.45–0.95 s. */
async function recording(
	options: { delayed?: boolean; extra?: boolean; rotated?: boolean; silent?: boolean } = {}
) {
	const input = new Input({
		source: new BufferSource(clip(options.rotated ? 'mp4' : 'webm')),
		formats: ALL_FORMATS
	});
	const v = (await input.getPrimaryVideoTrack())!;
	const a = (await input.getPrimaryAudioTrack())!;
	const output = new Output({
		format: options.rotated ? new Mp4OutputFormat() : new WebMOutputFormat(),
		target: new BufferTarget()
	});
	const video = new EncodedVideoPacketSource(v.codec!);
	const audio = new EncodedAudioPacketSource(a.codec!);
	const extra = options.extra ? new EncodedAudioPacketSource(a.codec!) : null;
	output.addVideoTrack(video, { rotation: options.rotated ? 90 : 0 });
	if (!options.silent) output.addAudioTrack(audio);
	if (extra) output.addAudioTrack(extra);
	output.setMetadataTags({ title: 'PrivateOrchid', comment: 'Do not copy these tags' });
	await output.start();
	let i = 0;
	// The silent case also reproduces WebKit WebM capture's duplicate zero-length startup packets.
	const at = (n: number) =>
		options.silent && n <= 2 ? 0.006 : n <= 10 ? n * 0.045 : 0.95 + (n - 11) * 0.015;
	for await (const p of new EncodedPacketSink(v).packets()) {
		const end = i === 29 ? 1.25 : at(i + 1);
		await video.add(
			options.rotated ? p : p.clone({ timestamp: at(i), duration: end - at(i) }),
			i === 0 ? { decoderConfig: (await v.getDecoderConfig())! } : undefined
		);
		i++;
	}
	i = 0;
	for await (const p of new EncodedPacketSink(a).packets()) {
		if (options.silent || (options.delayed && p.timestamp >= 0.85)) break;
		const meta = i++ === 0 ? { decoderConfig: (await a.getDecoderConfig())! } : undefined;
		await audio.add(options.delayed ? p.clone({ timestamp: p.timestamp + 0.4 }) : p, meta);
		if (extra) await extra.add(p, meta);
	}
	await output.finalize();
	input.dispose();
	return Buffer.from(output.target.buffer!);
}

async function chunks(track: InputTrack) {
	const list = [];
	for await (const p of new EncodedPacketSink(track).packets()) {
		expect(p.sideData.alpha).toBeUndefined();
		list.push({
			type: p.type,
			timestamp: p.microsecondTimestamp,
			duration: p.microsecondDuration,
			data: Buffer.from(p.data).toString('base64')
		});
	}
	return list;
}

function description(data?: AllowSharedBufferSource) {
	if (!data) return undefined;
	const bytes = ArrayBuffer.isView(data)
		? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
		: new Uint8Array(data);
	return Buffer.from(bytes).toString('base64');
}

type Box = [number, number, number, number];
/** Demux the actual download in Node, then use raw WebCodecs independently of the editor and its player. */
async function decode(page: Page, bytes: Buffer, boxes: Box[], windows: [number, number][] = []) {
	const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
	try {
		const video = (await input.getPrimaryVideoTrack())!;
		const audio = (await input.getPrimaryAudioTrack())!;
		expect(await input.getTracks()).toHaveLength(2);
		expect(video.rotation).toBe(0);
		expect(await video.getFlip()).toBe(false);
		const vc = (await video.getDecoderConfig())!;
		const ac = (await audio.getDecoderConfig())!;
		const ap = await chunks(audio);
		const output = await page.evaluate(
			async ({ vp, ap, v, a, boxes, windows }) => {
				const data = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
				const frames: { at: number; pixels: { max: number; rgb: number[]; opaque: boolean }[] }[] =
					[];
				const canvas = new OffscreenCanvas(v.codedWidth!, v.codedHeight!);
				const g = canvas.getContext('2d', { willReadFrequently: true })!;
				const vd = new VideoDecoder({
					error(e) {
						throw e;
					},
					output(frame) {
						g.clearRect(0, 0, canvas.width, canvas.height);
						g.drawImage(frame, 0, 0);
						const pixels = boxes.map(([x, y, w, h]) => {
							const rgba = g.getImageData(x, y, w, h).data;
							const rgb = [0, 0, 0];
							let max = 0;
							let opaque = true;
							for (let i = 0; i < rgba.length; i += 4) {
								opaque &&= rgba[i + 3] === 255;
								for (let c = 0; c < 3; c++) {
									max = Math.max(max, rgba[i + c]!);
									rgb[c] = rgb[c]! + rgba[i + c]! / (w * h);
								}
							}
							return { max, rgb, opaque };
						});
						frames.push({ at: frame.timestamp / 1e6, pixels });
						frame.close();
					}
				});
				vd.configure({ ...v, description: v.description ? data(v.description) : undefined });
				for (const p of vp) vd.decode(new EncodedVideoChunk({ ...p, data: data(p.data) }));
				await vd.flush();
				vd.close();
				const sound = windows.map(() => ({ peak: 0, count: 0, transitions: 0, last: 0 }));
				let onset = Infinity;
				let audioEnd = 0;
				const ad = new AudioDecoder({
					error(e) {
						throw e;
					},
					output(sample) {
						const start = sample.timestamp / 1e6;
						audioEnd = start + sample.numberOfFrames / sample.sampleRate;
						for (let c = 0; c < sample.numberOfChannels; c++) {
							const plane = new Float32Array(sample.numberOfFrames);
							sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
							for (let i = 0; i < plane.length; i++) {
								const at = start + i / sample.sampleRate;
								const x = plane[i]!;
								if (Math.abs(x) > 0.1) onset = Math.min(onset, at);
								for (const [j, [from, to]] of windows.entries()) {
									if (at < from || at >= to) continue;
									const part = sound[j]!;
									part.peak = Math.max(part.peak, Math.abs(x));
									if (c === 0) {
										if (x > 0 && part.last <= 0) part.transitions++;
										part.last = x;
										part.count++;
									}
								}
							}
						}
						sample.close();
					}
				});
				ad.configure({ ...a, description: a.description ? data(a.description) : undefined });
				for (const p of ap) ad.decode(new EncodedAudioChunk({ ...p, data: data(p.data) }));
				await ad.flush();
				ad.close();
				return {
					frames,
					sound: sound.map((w) => ({
						peak: w.peak,
						hz: (w.transitions * a.sampleRate) / w.count,
						count: w.count
					})),
					onset,
					audioEnd
				};
			},
			{
				vp: await chunks(video),
				ap,
				v: { ...vc, description: description(vc.description) },
				a: { ...ac, description: description(ac.description) },
				boxes,
				windows
			}
		);
		return {
			...output,
			// A decoder may play through duplicate packet timestamps as if they were contiguous.
			audioClockAdvances: ap.every((p, i) => !i || p.timestamp > ap[i - 1]!.timestamp),
			width: video.displayWidth,
			height: video.displayHeight,
			duration: await video.computeDuration()
		};
	} finally {
		input.dispose();
	}
}

async function ready(page: Page) {
	const play = button(page, 'Play');
	await expect(play.or(alert(page))).toBeVisible();
	if (await alert(page).isVisible()) throw new Error(await alert(page).innerText());
	await expect(play).toBeEnabled();
}

async function save(page: Page, redaction = false) {
	await button(page, 'Export video').click();
	const review = page.getByRole('region', { name: 'Review output' });
	await expect(review.or(alert(page))).toBeVisible({ timeout: 60_000 });
	if (await alert(page).isVisible()) throw new Error(await alert(page).innerText());
	await expect(page.locator('video')).toHaveCount(1);
	await expect(review.locator('video')).toHaveAttribute('src', /^blob:/);
	const save = button(page, 'Download video');
	if (redaction) {
		await expect(save).toBeDisabled();
		await page.getByRole('checkbox', { name: /I reviewed/ }).check();
	}
	const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
	return downloaded(download);
}

async function watch(page: Page) {
	const check = confirmReview(page);
	await expect(check).toBeDisabled();
	await expect(check).not.toBeChecked();
	const player = exported(page);
	await inReach(player);
	await player.evaluate(async (v: HTMLVideoElement) => {
		v.muted = false;
		// Native play restarts an ended clip. A separate paused seek can stall at EOS in WebKitGTK.
		await v.play();
	});
	await expect(player).toHaveJSProperty('seeking', false);
	await expect(player).toHaveJSProperty('ended', true);
	await expect(check).toBeEnabled();
	await check.check();
}

async function expectTemporary(page: Page) {
	expect(
		await page.evaluate(() =>
			JSON.stringify([localStorage, sessionStorage, history.state, location.href])
		)
	).not.toMatch(
		/shelf-write|private-orchid|demo-recording|redacted-recording|redacted-bug-report|blob:|tiffin:stats|media\.redact/
	);
}

test('the on-demand demo uses the real covers, audio ranges and guided download @smoke', async ({
	page,
	isMobile
}) => {
	await narrow({ page, isMobile });
	await keepShelf(page);
	const requests: string[] = [];
	page.on('request', (r) => {
		if (r.method() !== 'GET' || /\.(?:mp4|webm|mov)($|\?)/i.test(r.url())) requests.push(r.url());
	});
	await page.goto(redactor);
	const active = await activeDownloads(page);
	const original = await page.evaluateHandle(() => {
		const create = URL.createObjectURL.bind(URL);
		let clip: Blob | undefined;
		URL.createObjectURL = (blob) => {
			if (blob instanceof Blob && blob.type.startsWith('video/')) clip ??= blob;
			return create(blob);
		};
		return () => clip;
	});
	await expect(page.locator('video')).toHaveCount(0);
	await button(page, 'Try a demo recording').click();
	await ready(page);
	await expect(guide(page)).not.toBeChecked();
	await guide(page).check();
	await expect(page.getByText(/Fictional demo/)).toBeVisible();
	await expect(page.locator('video')).toHaveJSProperty('paused', true);
	await expect(button(page, 'Export video')).toBeDisabled();
	const bytes = await original.evaluate(async (get) =>
		Array.from(new Uint8Array(await get()!.arrayBuffer()))
	);
	const boxes: Box[] = [[340, 60, 255, 60]];
	const windows: [number, number][] = [
		[1, 2],
		[3, 3.3]
	];
	const before = await decode(page, Buffer.from(bytes), boxes, windows);
	expect(before.frames[0]!.pixels[0]!.max).toBeGreaterThan(180);
	expect(before.sound[0]!.peak).toBeGreaterThan(0.05);
	await button(page, 'Cover notification').press('Enter');
	await button(page, 'Mute chime').click();
	await expect(number(page, 'Cover end (s)')).toHaveValue('2.5');
	await expect(number(page, 'Mute 1 start (s)')).toHaveValue('1');
	await button(page, 'Export video').click();
	await expect(page.getByText(/Under 10 MB for GitHub Free/)).toBeVisible();
	await expect(page.locator('video')).toHaveCount(1);
	await expect(button(page, 'Compress reviewed copy')).toHaveCount(0);
	const download = button(page, 'Download video');
	await expect(download).toBeDisabled();
	await watch(page);
	expect(await active()).toBe(0);
	const [saved] = await Promise.all([page.waitForEvent('download'), download.click()]);
	expect(saved.suggestedFilename()).toMatch(/-demo\.(mp4|webm)$/);
	const data = await downloaded(saved);
	expect(data.length).toBeLessThan(10_000_000);
	await expect(page.getByText(/New file:/)).toContainText(
		`${data.length.toLocaleString('en')} bytes`
	);
	const after = await decode(page, data, boxes, windows);
	expect(after.duration).toBeCloseTo(4, 2);
	for (const frame of after.frames) {
		if (frame.at < 2.5) expect(frame.pixels[0]!.max).toBeLessThanOrEqual(32);
		else expect(frame.pixels[0]!.max).toBeGreaterThan(40);
	}
	expect(after.sound[0]!.peak).toBeLessThan(0.005);
	expect(after.sound[1]!.peak).toBeGreaterThan(0.05);

	// Even a user file with the same name is not a demo and inherits no ranges or approval.
	await pick(page).setInputFiles({ ...file(clip()), name: 'demo-recording.webm' });
	await ready(page);
	await expect.poll(active).toBe(0);
	await expect(page.getByText(/Fictional demo/)).toHaveCount(0);
	await expect(button(page, 'Cover notification')).toHaveCount(0);
	await expect(button(page, 'Export video')).toBeDisabled();
	await expect(download).toHaveCount(0);
	await button(page, 'Clear video').click();
	await expect(guide(page)).toHaveCount(0);
	await expectTemporary(page);
	expect(requests).toEqual([]);
});

test(
	'covers a held frame, silences partial audio buffers and reopens only the export @smoke',
	{ tag: '@base' },
	async ({ page }) => {
		const source = await recording();
		expect(source.includes('PrivateOrchid')).toBe(true);
		await page.goto(redactor);
		const active = await activeDownloads(page);
		await pick(page).setInputFiles(file(source));
		await ready(page);
		await expect(button(page, 'Export video')).toBeDisabled();
		await button(page, 'Next frame').press('Enter');
		await expect(page.getByRole('slider')).not.toHaveValue('0');
		await button(page, 'Add cover').press('Enter');
		await number(page, 'Left (px)').fill('9');
		await number(page, 'Left (px)').press('ArrowUp');
		await expect(number(page, 'Left (px)')).toHaveValue('10');
		await number(page, 'Top (px)').fill('25');
		await number(page, 'Width (px)').fill('80');
		await number(page, 'Height (px)').fill('60');
		await number(page, 'Cover start (s)').fill('0.55');
		await number(page, 'Cover end (s)').fill('0.70');
		await button(page, 'Add cover').click();
		await number(page, 'Width (px)').fill('60');
		await number(page, 'Height (px)').fill('40');
		await number(page, 'Left (px)').fill('220');
		await number(page, 'Top (px)').fill('150');
		await number(page, 'Cover end (s)').fill('0.2');
		await button(page, 'Add mute range').click();
		await number(page, 'Mute 1 start (s)').fill('0.553');
		await number(page, 'Mute 1 end (s)').fill('0.707');
		await page.getByRole('slider').evaluate((el: HTMLInputElement) => {
			el.value = '0.62';
			el.dispatchEvent(new Event('input', { bubbles: true }));
		});
		await expect(page.locator('video')).toHaveJSProperty('muted', true);
		await page.getByLabel('Show original').check();
		await expect(page.locator('video')).toHaveJSProperty('muted', false);
		await page.getByLabel('Show original').uncheck();
		await expectAccessible(page);
		const data = await save(page, true);
		await expect(page.getByRole('main').getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(
			0
		);
		expect(data.includes('PrivateOrchid')).toBe(false);
		expect(data.includes('Do not copy these tags')).toBe(false);
		const input = new Input({ source: new BufferSource(source), formats: ALL_FORMATS });
		for await (const p of new EncodedPacketSink((await input.getPrimaryVideoTrack())!).packets())
			expect(data.includes(p.data)).toBe(false);
		input.dispose();
		const boxes: Box[] = [
			[10, 25, 80, 60],
			[220, 150, 60, 40],
			[125, 50, 54, 30]
		];
		const before = await decode(page, source, boxes);
		const after = await decode(page, data, boxes, [
			[0.15, 0.4],
			[0.553, 0.707],
			[0.85, 1.13]
		]);
		expect(after.frames).toHaveLength(30);
		const middle = after.frames.findLast((f) => f.at <= 0.62)!;
		expect(middle.at).toBeCloseTo(0.45, 3);
		expect(before.frames[10]!.pixels[0]!.max).toBeGreaterThan(100);
		expect(middle.pixels[0]!.max).toBeLessThan(32);
		expect(middle.pixels[0]!.opaque).toBe(true);
		for (const [i, f] of after.frames.entries()) {
			if (i !== 10) expect(f.pixels[0]!.max).toBeGreaterThan(80);
			if (f.at < 0.2) expect(f.pixels[1]!.max).toBeLessThan(32);
			else expect(f.pixels[1]!.max).toBeGreaterThan(80);
			for (const [c, value] of f.pixels[2]!.rgb.entries())
				expect(Math.abs(value - before.frames[i]!.pixels[2]!.rgb[c]!)).toBeLessThan(18);
		}
		expect(after.audioClockAdvances).toBe(true);
		expect(after.sound[0]!.peak).toBeGreaterThan(0.2);
		expect(after.sound[1]!.count).toBeGreaterThan(7000);
		expect(after.sound[1]!.peak).toBeLessThan(0.005);
		expect(after.sound[2]!.peak).toBeGreaterThan(0.2);
		expect(Math.abs(after.audioEnd - after.duration)).toBeLessThan(0.05);
		await button(page, 'Edit again').click();
		await expect.poll(active).toBe(0);
		await expect(button(page, 'Download video')).toHaveCount(0);
		await number(page, 'Cover end (s)').fill('0');
		await expect(alert(page)).toContainText('start before');
		await expect(button(page, 'Export video')).toBeDisabled();
	}
);

test('exports a silent recording without adding a soundtrack or leaking the input after clear', async ({
	page
}) => {
	await page.goto(redactor);
	const urls = await page.evaluateHandle(() => {
		const active = new Set<string>();
		const create = URL.createObjectURL.bind(URL);
		const revoke = URL.revokeObjectURL.bind(URL);
		URL.createObjectURL = (blob) => {
			const url = create(blob);
			if (blob instanceof Blob && blob.type.startsWith('video/')) active.add(url);
			return url;
		};
		URL.revokeObjectURL = (url) => {
			active.delete(url);
			revoke(url);
		};
		return () => active.size;
	});
	await pick(page).setInputFiles(file(await recording({ silent: true })));
	await ready(page);
	await expect(button(page, 'Add mute range')).toHaveCount(0);
	await button(page, 'Add cover').click();
	const input = new Input({
		source: new BufferSource(await save(page, true)),
		formats: ALL_FORMATS
	});
	const video = (await input.getPrimaryVideoTrack())!;
	expect(await chunks(video)).toHaveLength(28);
	expect(await input.getAudioTracks()).toHaveLength(0);
	input.dispose();
	const count = () => urls.evaluate((size) => size());
	expect(await count()).toBeGreaterThan(0);
	await button(page, 'Clear video').click();
	await expect.poll(count).toBe(0);
	await expect(page.getByText(/private-orchid/)).toHaveCount(0);
});

test('crops the selected pixels at the chosen aspect and export size', async ({ page }) => {
	await page.goto('tools/video-reframer');
	await pick(page).setInputFiles(file(clip()));
	await ready(page);
	await page.getByLabel('Aspect ratio').selectOption('1:1');
	await number(page, 'Left (px)').fill('0');
	await number(page, 'Top (px)').fill('20');
	await number(page, 'Width (px)').fill('160');
	await expect(number(page, 'Height (px)')).toHaveValue('160');
	await number(page, 'Output width (px)').fill('80');
	const result = await decode(
		page,
		await save(page),
		[
			[4, 4, 12, 12],
			[64, 60, 12, 12]
		],
		[[0.2, 1]]
	);
	expect(result).toMatchObject({ width: 80, height: 80 });
	expect(result.duration).toBeCloseTo(1.25, 2);
	expect(result.sound[0]!.peak).toBeGreaterThan(0.2);
	// Drawing a sub-rectangle straight from a VideoFrame can silently resize the whole picture
	// on WebKit. Compare opposite corners to both interpretations over the whole clip.
	const original = await decode(page, clip(), [
		[8, 28, 24, 24],
		[128, 140, 24, 24],
		[16, 12, 48, 36],
		[256, 180, 48, 36]
	]);
	function difference(offset: number) {
		const errors = result.frames.flatMap((f, i) =>
			f.pixels.flatMap((pixel, p) =>
				pixel.rgb.map((value, c) =>
					Math.abs(value - original.frames[i]!.pixels[p + offset]!.rgb[c]!)
				)
			)
		);
		return errors.reduce((a, b) => a + b, 0) / errors.length;
	}
	expect(difference(0)).toBeLessThan(15);
	expect(difference(0)).toBeLessThan(difference(2) / 2);
});

test('retimes the frames and a delayed soundtrack together instead of only changing the player', async ({
	page
}) => {
	await page.goto('tools/video-speed-editor');
	await pick(page).setInputFiles(file(await recording({ delayed: true })));
	await ready(page);
	await number(page, 'Playback rate (×)').fill('2');
	await expect(page.locator('video')).toHaveJSProperty('playbackRate', 2);
	const after = await decode(page, await save(page), [[5, 5, 24, 24]], [[0.27, 0.58]]);
	expect(after.frames).toHaveLength(30);
	expect(after.frames[10]!.at).toBeCloseTo(0.225, 3);
	expect(after.frames[11]!.at).toBeCloseTo(0.475, 3);
	expect(after.duration).toBeCloseTo(0.625, 2);
	expect(after.audioClockAdvances).toBe(true);
	expect(Math.abs(after.onset - 0.2)).toBeLessThan(0.03);
	expect(Math.abs(after.audioEnd - after.duration)).toBeLessThan(0.05);
	expect(Math.abs(after.sound[0]!.hz - 880)).toBeLessThan(12);
	await button(page, 'Edit again').click();
	await ready(page);
	await number(page, 'Playback rate (×)').fill('0.5');
	const slow = await decode(page, await save(page), [], [[1, 2.2]]);
	expect(slow.duration).toBeCloseTo(2.5, 2);
	expect(slow.frames[10]!.at).toBeCloseTo(0.9, 3);
	expect(slow.audioClockAdvances).toBe(true);
	expect(Math.abs(slow.onset - 0.8)).toBeLessThan(0.03);
	expect(Math.abs(slow.audioEnd - slow.duration)).toBeLessThan(0.05);
	expect(Math.abs(slow.sound[0]!.hz - 220)).toBeLessThan(6);
});

test('rotates then mirrors a clip, and joins different shapes with a shorter side and crop-to-fill', async ({
	page
}) => {
	async function transform(title: string) {
		await button(page, title).click();
		const save = button(page, 'Download');
		const failure = alert(page).filter({ hasText: "That didn't work" });
		await expect(save.or(failure)).toBeVisible();
		if (await failure.isVisible()) throw new Error(await failure.innerText());
		const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
		return downloaded(download);
	}
	await page.goto('tools/trim-video-audio');
	await pick(page).setInputFiles(file(clip()));
	await page.getByRole('radio', { name: '90° right' }).click();
	await page.getByRole('button', { name: /More options/ }).click();
	await page.getByRole('radio', { name: 'Horizontal' }).click();
	const portrait = await transform('Trim video & audio');
	const turned = await decode(page, portrait, [[190, 15, 32, 32]]);
	expect(turned).toMatchObject({ width: 240, height: 320 });
	const before = await decode(page, clip(), [[15, 190, 32, 32]]);
	for (const [c, value] of turned.frames[0]!.pixels[0]!.rgb.entries())
		expect(Math.abs(value - before.frames[0]!.pixels[0]!.rgb[c]!)).toBeLessThan(22);
	await page.goto('tools/join-videos-audio');
	await pick(page).setInputFiles([file(clip()), { ...file(portrait), name: 'portrait.webm' }]);
	await page.getByLabel('Save as').selectOption('webm');
	await page.getByRole('button', { name: /More options/ }).click();
	await page.getByLabel(/^Video short side/).fill('120');
	await page.getByRole('radio', { name: 'Crop to fill' }).click();
	const joined = await decode(page, await transform('Join videos & audio'), [[4, 16, 12, 20]]);
	expect(joined).toMatchObject({ width: 160, height: 120 });
	expect(Math.abs(joined.duration - 2.5)).toBeLessThan(0.1);
	expect(joined.frames.find((f) => f.at > 1.5)!.pixels[0]!.max).toBeGreaterThan(80);
});

test('the keyboard waits while a video opens, then is on its button', async ({ page }) => {
	await page.goto('tools/video-speed-editor');
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		button(page, 'Choose video').press('Enter')
	]);
	await chooser.setFiles(file(clip()));
	await expect(button(page, 'Replace video').or(alert(page))).toBeVisible();
	await expect(button(page, 'Replace video')).toBeFocused();
});

test('burns a pointer-drawn cover in upright coordinates on a rotated MP4', async ({ page }) => {
	await page.goto(redactor);
	const supported = await page.evaluate(
		async () =>
			typeof VideoDecoder !== 'undefined' &&
			typeof AudioDecoder !== 'undefined' &&
			(
				await VideoDecoder.isConfigSupported({
					codec: 'avc1.42001f',
					codedWidth: 320,
					codedHeight: 240
				})
			).supported &&
			(
				await AudioDecoder.isConfigSupported({
					codec: 'mp4a.40.2',
					sampleRate: 48000,
					numberOfChannels: 2
				})
			).supported
	);
	test.skip(!supported, 'The platform has no H.264 / AAC decoder');
	await pick(page).setInputFiles(file(await recording({ rotated: true }), 'mp4'));
	await ready(page);
	const stage = page.locator('video');
	await stage.scrollIntoViewIfNeeded();
	const r = (await stage.boundingBox())!;
	await page.mouse.move(r.x + r.width * 0.1, r.y + r.height * 0.1);
	await page.mouse.down();
	await page.mouse.move(r.x + r.width * 0.45, r.y + r.height * 0.34, { steps: 3 });
	await page.mouse.up();
	await expect(number(page, 'Left (px)')).toBeVisible();
	await button(page, 'Add mute range').click();
	await number(page, 'Mute 1 start (s)').fill('0.4');
	await number(page, 'Mute 1 end (s)').fill('0.8');
	const result = await decode(
		page,
		await save(page, true),
		[
			[40, 50, 45, 30],
			[160, 180, 30, 40]
		],
		[
			[0.4, 0.8],
			[0.96, 1.13]
		]
	);
	expect(result).toMatchObject({ width: 240, height: 320 });
	const upright = await decode(page, clip('mp4'), [[180, 50, 40, 30]]);
	for (const [i, frame] of result.frames.entries()) {
		expect(frame.pixels[0]!.max).toBeLessThan(32);
		expect(frame.pixels[1]!.max).toBeGreaterThan(70);
		for (const [c, value] of frame.pixels[1]!.rgb.entries())
			expect(Math.abs(value - upright.frames[i]!.pixels[0]!.rgb[c]!)).toBeLessThan(23);
	}
	expect(result.audioClockAdvances).toBe(true);
	expect(result.sound[0]!.peak).toBeLessThan(0.005);
	expect(result.sound[1]!.peak).toBeGreaterThan(0.15);
});

test('rejects ambiguous soundtracks, invalid clips and low-memory inputs without a stale result', async ({
	page
}) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'userAgent', { value: 'Android' });
		Object.defineProperty(navigator, 'deviceMemory', { value: 1 });
	});
	await page.goto(redactor);
	await pick(page).setInputFiles(file(clip()));
	await ready(page);
	await button(page, 'Add cover').click();
	const result = await decode(page, await save(page, true), [[80, 80, 160, 80]]);
	expect(result.audioClockAdvances).toBe(true);
	expect(result.frames).toHaveLength(30);
	for (const { pixels } of result.frames) {
		expect(pixels[0]!.opaque).toBe(true);
		expect(pixels[0]!.max).toBeLessThanOrEqual(32);
	}
	await pick(page).setInputFiles(file(await recording({ extra: true })));
	await expect(alert(page)).toContainText('at most one audio');
	await expect(page.locator('video')).toHaveCount(0);
	await pick(page).setInputFiles(file(Buffer.from('#EXTM3U\nnot a movie')));
	await expect(alert(page)).toContainText('matching file type');
	await page.evaluate(() => {
		const transfer = new DataTransfer();
		transfer.items.add(
			new File([new ArrayBuffer(34_000_000)], 'large.webm', { type: 'video/webm' })
		);
		document
			.querySelector('[aria-label="Add a video"]')!
			.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true }));
	});
	await expect(alert(page)).toContainText('up to 33 MB');
	await expect(button(page, 'Download video')).toHaveCount(0);
});

test(
	'Magic Drop is temporary and a cached editor can export again offline',
	{ tag: '@base' },
	async ({ page, browserName, context }) => {
		await keepShelf(page);
		const sent: string[] = [];
		page.on('request', (r) => {
			if (r.method() !== 'GET' || r.url().includes('private-orchid')) sent.push(r.url());
		});
		await page.goto('./');
		const offline = browserName === 'chromium' && !process.env.E2E_CODECS;
		if (offline) await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		await pick(page).setInputFiles(file(clip()));
		const action = page.locator('main button').filter({ hasText: 'Screen recording redactor' });
		await expect(action).toHaveCount(1);
		if (!(await action.isVisible())) await page.getByText('More tools for these files').click();
		await action.click();
		await expect(page).toHaveURL(/\/tools\/screen-recording-redactor$/);
		await ready(page);
		await button(page, 'Add cover').click();
		await save(page, true);
		await button(page, 'Clear video').click();
		await expect(page.locator('video')).toHaveCount(0);
		if (offline) {
			const session = await context.newCDPSession(page);
			await session.send('Network.clearBrowserCache');
			await session.detach();
			await context.setOffline(true);
			await page.reload();
			await expect(page.locator('video')).toHaveCount(0);
			await pick(page).setInputFiles(file(clip()));
			await ready(page);
			await button(page, 'Add cover').click();
			const after = await decode(page, await save(page, true), [[105, 105, 40, 30]]);
			expect(after.frames.every((f) => f.pixels[0]!.max < 32)).toBe(true);
			await button(page, 'Clear video').click();
			await button(page, 'Try a demo recording').click();
			await ready(page);
			await expect(button(page, 'Mute chime')).toBeEnabled();
			await context.setOffline(false);
		}
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /^Video reframer/ })
			.click();
		await expect(page).toHaveURL(/\/tools\/video-reframer$/);
		await expect(button(page, 'Choose video')).toBeVisible();
		await expectTemporary(page);
		expect(sent).toEqual([]);
	}
);

/** Pad a real muxed clip with a WebM Void or MP4 free box, not a fake size getter. Both
 * the worker and the player must still reopen it. No 10 MB fixture or long playback. */
async function largeReview(page: Page, limit: number, fault?: 'overshoot' | 'stall') {
	await keepShelf(page);
	await stubWorkers(
		page,
		`(() => {
			let pad = true;
			self.Blob = new Proxy(Blob, {
				construct(Blob, args) {
					const file = new Blob(...args);
					if (!pad || !file.type.startsWith('video/')) return file;
					pad = ${fault === 'overshoot'};
					const bytes = new Uint8Array(${limit});
					const padding = bytes.length - file.size;
					const media = new Uint8Array(args[0][0]);
					if (media.length !== file.size || padding < 8) throw new Error('Unexpected muxer output');
					bytes.set(media);
					const view = new DataView(bytes.buffer);
					if (file.type === 'video/webm') {
						// Keep the Void inside the Segment and Cues at EOF. Moving only Cues leaves
						// every cluster offset intact. Check the muxer's six-byte size and five-byte seek field.
						const segment = 5 + (bytes[4] & 0x7f);
						const start = segment + 10;
						const entry = bytes.indexOf(0x1c, start);
						if (!(bytes[4] & 0x80) || view.getUint32(segment) !== 0x18538067 ||
							view.getUint16(segment + 4) !== 0x0400 || view.getUint32(start - 4) !== media.length - start ||
							entry < 0 || view.getUint32(entry) !== 0x1c53bb6b || view.getUint32(entry + 4) !== 0x53ac8500)
							throw new Error('Unexpected WebM index');
						const cues = start + view.getUint32(entry + 8);
						if (view.getUint32(cues) !== 0x1c53bb6b) throw new Error('Missing WebM cues');
						bytes.copyWithin(cues + padding, cues, media.length);
						bytes.fill(0, cues, cues + padding);
						bytes[cues] = 0xec;
						view.setUint32(cues + 1, 0x10000000 + padding - 5);
						view.setUint32(start - 4, bytes.length - start);
						view.setUint32(entry + 8, cues + padding - start);
					} else {
						view.setUint32(media.length, padding);
						bytes.set([102, 114, 101, 101], media.length + 4);
					}
					return new Blob([bytes], {type:file.type});
				}
			});
			self.addEventListener('message', ({data}) => {
				if (data.params?.action !== 'compress') return;
				const [input] = data.files;
				if (data.files.length !== 1 || input.blob.size !== ${limit} || !input.name.startsWith('redacted-recording.'))
					throw new Error('Compression did not receive just the reviewed copy');
				if (${fault === 'stall'}) Blob.prototype.arrayBuffer = () => new Promise(() => {});
			});
		})();`
	);
	await page.goto(redactor);
	await pick(page).setInputFiles(file(await recording()));
	await ready(page);
	await guide(page).check();
	await button(page, 'Add cover').click();
	await button(page, 'Add mute range').click();
	await number(page, 'Mute 1 start (s)').fill('0.4');
	await number(page, 'Mute 1 end (s)').fill('0.7');
	await button(page, 'Export video').click();
	await expect(page.getByText(/10 MB or more/)).toBeVisible();
	await inReach(exported(page));
	await expect(page.getByText(/New file:/)).toContainText(`${limit.toLocaleString('en')} bytes`);
	await expect(page.getByText(/private-orchid/i)).toHaveCount(0);
	await expect(button(page, 'Download video')).toHaveCount(0);
	await expect(button(page, 'Compress reviewed copy')).toBeDisabled();
}

test.describe('fail closed', () => {
	test.use({ serviceWorkers: 'block' });
	test('guided review can wait for Play without timing out or approving the copy', async ({
		page
	}) => {
		await page.clock.install();
		await page.goto(redactor);
		await pick(page).setInputFiles(file(clip()));
		await ready(page);
		await guide(page).check();
		await button(page, 'Add cover').click();
		await button(page, 'Export video').click();
		const player = exported(page);
		await inReach(player);
		const url = await player.getAttribute('src');
		await expect(player).toHaveJSProperty('paused', true);
		// Advance only the idle deadline. Playback below runs on the native player.
		await page.clock.fastForward(31_000);
		await expect(player).toHaveAttribute('src', url!);
		await expect(player).toHaveJSProperty('paused', true);
		await expect(button(page, 'Download video')).toBeDisabled();
		await watch(page);
		await expect(button(page, 'Download video')).toBeEnabled();
	});

	test('exactly 10 MB needs compression and a fresh review of the final bytes with sound', async ({
		page
	}) => {
		await largeReview(page, 10_000_000);
		const first = await exported(page).getAttribute('src');
		await exported(page).evaluate(async (v: HTMLVideoElement) => {
			v.muted = true;
			await v.play();
		});
		await expect(exported(page)).toHaveJSProperty('ended', true);
		await expect(confirmReview(page)).toBeDisabled();
		await watch(page);
		await button(page, 'Compress reviewed copy').click();
		await expect(page.getByText('Review the compressed video again')).toBeVisible();
		await expect(page.getByText(/Under 10 MB for GitHub Free/)).toBeVisible();
		await expect(page.locator('video')).toHaveCount(1);
		expect(await exported(page).getAttribute('src')).not.toBe(first);
		const download = button(page, 'Download video');
		await expect(download).toBeDisabled();
		await exported(page).evaluate(async (v: HTMLVideoElement) => {
			await v.play();
			v.currentTime = v.duration - 0.1;
		});
		await expect(exported(page)).toHaveJSProperty('ended', true);
		await watch(page);
		const [saved] = await Promise.all([page.waitForEvent('download'), download.click()]);
		const data = await downloaded(saved);
		expect(data.length).toBeLessThan(10_000_000);
		await expect(page.getByText(/New file:/)).toContainText(
			`${data.length.toLocaleString('en')} bytes`
		);
		expect(data.includes('PrivateOrchid')).toBe(false);
		expect(data.includes('Do not copy these tags')).toBe(false);
		const result = await decode(
			page,
			data,
			[[80, 80, 160, 80]],
			[
				[0.4, 0.7],
				[0.9, 1.15]
			]
		);
		expect(result.frames).toHaveLength(30);
		expect(result.frames.every((f) => f.pixels[0]!.max <= 32 && f.pixels[0]!.opaque)).toBe(true);
		expect(result.sound[0]!.peak).toBeLessThan(0.005);
		expect(result.sound[1]!.peak).toBeGreaterThan(0.15);
		await expectTemporary(page);
	});

	test('an encoder that stays over the limit offers shortening advice, not a download', async ({
		page
	}) => {
		await largeReview(page, 10_000_001, 'overshoot');
		await watch(page);
		await button(page, 'Compress reviewed copy').click();
		await expect(alert(page)).toContainText('Trim the recording and try again.');
		await expect(exported(page)).toHaveCount(0);
		await expect(button(page, 'Download video')).toHaveCount(0);
		await expect(button(page, 'Export video')).toBeEnabled();
	});

	test('cancelling compression discards the review and never offers the oversized file', async ({
		page
	}) => {
		await largeReview(page, 10_000_001, 'stall');
		await watch(page);
		await button(page, 'Compress reviewed copy').click();
		await button(page, 'Cancel export').click();
		await expect(page.getByText('Cancelled. Nothing was saved.')).toBeVisible();
		await ready(page);
		await expect(exported(page)).toHaveCount(0);
		await expect(button(page, 'Download video')).toHaveCount(0);
		await button(page, 'Export video').click();
		await expect(confirmReview(page)).not.toBeChecked();
		await expect(button(page, 'Compress reviewed copy')).toBeDisabled();
		await button(page, 'Clear video').click();
		await expect(page.locator('video')).toHaveCount(0);
		await expectTemporary(page);
	});

	test('rejects sound reintroduced by the encoder inside a mute', async ({ page }) => {
		await stubWorkers(
			page,
			`(() => {
				const encode = AudioEncoder.prototype.encode;
				AudioEncoder.prototype.encode = function (sample) {
					const { timestamp, numberOfChannels, numberOfFrames, sampleRate } = sample;
					if (timestamp < 400000 || timestamp >= 600000) return encode.call(this, sample);
					const data = Float32Array.from({ length: numberOfFrames * numberOfChannels },
						(_, i) => 0.4 * Math.sin(2 * Math.PI * 440 * i / sampleRate));
					const audible = new AudioData({ timestamp, numberOfChannels, numberOfFrames, sampleRate,
						data, format: 'f32-planar' });
					try { encode.call(this, audible); } finally { audible.close(); }
				};
			})();`
		);
		await page.goto(redactor);
		await pick(page).setInputFiles(file(clip()));
		await ready(page);
		await button(page, 'Add cover').click();
		await button(page, 'Add mute range').click();
		await button(page, 'Export video').click();
		await expect(alert(page)).toContainText(/could not verify/i);
		await expect(button(page, 'Download video')).toHaveCount(0);
	});
	for (const [name, code, message] of [
		[
			'missing encoders',
			`if (self.VideoEncoder) VideoEncoder.isConfigSupported = async config => ({config, supported:false});`,
			/can’t encode/
		],
		[
			'a missing audio encoder',
			`if (self.AudioEncoder) AudioEncoder.isConfigSupported = async config => ({config, supported:false});`,
			/can’t encode/
		],
		[
			'an encoder drops a picture',
			`(() => {
				const real = VideoEncoder.prototype.encode;
				VideoEncoder.prototype.encode = function (frame, options) {
					if (frame.timestamp !== 500000) real.call(this, frame, options);
				};
			})();`,
			/could not verify/i
		],
		[
			'lost canvas covers',
			`(() => {
			const C = OffscreenCanvasRenderingContext2D.prototype;
			const fill = C.fillRect;
			C.fillRect = function (x,y,w,h) {
				if (w === this.canvas.width && h === this.canvas.height) fill.call(this,x,y,w,h);
			};
		})();`,
			/could not verify/i
		]
	] as const) {
		test(`does not offer a copy after ${name}`, async ({ page }) => {
			await stubWorkers(page, code);
			await page.goto(redactor);
			await pick(page).setInputFiles(file(clip()));
			await ready(page);
			await button(page, 'Add cover').click();
			await button(page, 'Export video').click();
			await expect(alert(page)).toContainText(message);
			await expect(button(page, 'Download video')).toHaveCount(0);
		});
	}
	test('a stuck tool that was left can be stopped, so it doesn’t hold up the next one', async ({
		page
	}) => {
		// Room for one of the two.
		await page.addInitScript(() =>
			Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 })
		);
		await stubWorkers(
			page,
			`if (self.VideoEncoder) VideoEncoder.isConfigSupported = () => new Promise(() => {});`
		);
		await page.goto('tools/compress-video');
		await pick(page).setInputFiles(file(clip()));
		// With a size limit, this small clip wouldn't be encoded.
		await page.getByLabel('Make it fit').selectOption('quality');
		await button(page, 'Compress video').click();
		await expect(button(page, 'Stop')).toBeVisible();
		await page.evaluate(() => {
			const link = document.body.appendChild(document.createElement('a'));
			link.href = location.pathname.replace('compress-video', 'screen-recording-redactor');
			link.click();
		});
		await expect(button(page, 'Choose video')).toBeVisible();
		await pick(page).setInputFiles(file(clip()));
		await expect(page.getByText('Waiting for another task to finish…')).toBeVisible();
		await page.getByRole('button', { name: /^Tasks\./ }).click();
		await page
			.getByRole('region', { name: 'Tasks', exact: true })
			.getByRole('button', { name: 'Stop' })
			.click();
		await ready(page);
	});

	test('cancel terminates a stalled encoder and clear removes the preview', async ({ page }) => {
		await stubWorkers(
			page,
			`if (self.VideoEncoder) VideoEncoder.isConfigSupported = () => new Promise(() => {});`
		);
		await page.goto(redactor);
		await button(page, 'Try a demo recording').click();
		await button(page, 'Cancel').click();
		await expect(page.locator('video')).toHaveCount(0);
		await pick(page).setInputFiles(file(clip()));
		await ready(page);
		await button(page, 'Add cover').click();
		await button(page, 'Export video').click();
		await button(page, 'Cancel export').click();
		await expect(page.getByText('Cancelled. Nothing was saved.')).toBeVisible();
		await ready(page);
		await button(page, 'Clear video').click();
		await expect(page.locator('video')).toHaveCount(0);
		await expect(button(page, 'Download video')).toHaveCount(0);
	});
});
