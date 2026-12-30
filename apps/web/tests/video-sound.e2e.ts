import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { clipFor, copiedFrom, media, MIME, probe } from './clips';
import { downloaded, expect, inspectImage, pngFile, readZip, stubWorkers, test } from './fixtures';
import { expectAccessible, pixelPng } from './formats';
import { accessibleStudio, keepShelf } from './publishing';
import { crossings, makeWav, wavSamples } from './wav';

const music = 'tools/add-music-to-video';
const slideshow = 'tools/photo-slideshow';
const split = 'tools/split-video-into-parts';
const subtitles = 'tools/subtitle-editor';
const tuner = 'tools/instrument-tuner';
const tone = 'tools/tone-generator';
const prompter = 'tools/teleprompter';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function save(page: Page, name: string) {
	const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: download.suggestedFilename(), data: await downloaded(download) };
}

/** Starts the export and saves the finished video. Encoders are slow on busy machines. */
async function makeVideo(page: Page) {
	await button(page, 'Make video').click();
	const ready = page.getByRole('heading', { name: 'Your video is ready' });
	await expect(ready.or(page.getByRole('alert')).first()).toBeVisible({ timeout: 90_000 });
	await expect(ready).toBeFocused();
	return save(page, 'Download video');
}

const sine = (hz: number, seconds: number, rate = 44_100) =>
	makeWav(
		Float32Array.from({ length: seconds * rate }, (_, i) =>
			Math.sin((2 * Math.PI * hz * i) / rate)
		).map((v) => v * 0.5),
		rate
	);

/** How much of one pitch a sound holds, as an amplitude. */
function strength({ data, rate }: { data: Float32Array; rate: number }, hz: number) {
	let [re, im] = [0, 0];
	for (const [i, v] of data.entries()) {
		re += v * Math.cos((2 * Math.PI * hz * i) / rate);
		im += v * Math.sin((2 * Math.PI * hz * i) / rate);
	}
	return (2 * Math.hypot(re, im)) / data.length;
}

/** A video's sound as samples, decoded by another of the app's tools. */
async function soundOf(page: Page, file: { name: string; data: Buffer }) {
	await page.goto('tools/extract-audio-from-video');
	const ext = file.name.split('.').pop()!;
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles({ name: file.name, mimeType: MIME[ext]!, buffer: file.data });
	await page.getByRole('radio', { name: 'WAV', exact: true }).click();
	await button(page, 'Extract audio from video').click();
	await expect(button(page, 'Download')).toBeVisible({ timeout: 60_000 });
	return wavSamples((await save(page, 'Download')).data);
}

// WebKit's own phone-style video controls can't load their icons in Playwright's build and log it.
test.beforeEach(({ guard }) => guard.allow(/Button failed to load, iconName = [\w-]+-placard/));

test.describe('videos', () => {
	test.setTimeout(180_000);

	test('puts looping music on a video and leaves its picture alone @smoke', async ({ page }) => {
		await page.goto(music);
		const clip = await clipFor(page);
		test.skip(!clip, 'This browser can’t decode video.');
		const source = media(`clip.${clip}`);
		const slot = (name: string) => page.getByRole('region', { name, exact: true });
		await slot('Add a video')
			.locator('input[type=file]')
			.setInputFiles({ name: `clip.${clip}`, mimeType: MIME[clip!]!, buffer: source });
		// Straight away, while the video is still being checked. Much shorter than it, so it has to repeat.
		await slot('Music or voice')
			.locator('input[type=file]')
			.setInputFiles({ name: 'tune.wav', mimeType: 'audio/wav', buffer: sine(880, 0.4) });
		await expect(slot('Video')).toContainText('With sound');

		// Times count while they are typed. Waiting until the field is left could move the button being clicked.
		await page.getByLabel('Bring it in at').fill('0.6');
		await expect(page.getByText(/^Music plays from 0:00\.6 to/)).toBeVisible();
		await page.getByLabel('Bring it in at').fill('0');
		await page.getByRole('radio', { name: 'Music only' }).click();
		await expect(page.getByLabel(/^Music volume: 100%/)).toBeVisible();
		await page.getByLabel('Fade in (seconds)').fill('0');
		await page.getByLabel('Fade out (seconds)').fill('0');
		const replaced = await makeVideo(page);
		expect(replaced.name).toBe(`clip-music.${clip}`);
		const before = await probe(source);
		const after = await probe(replaced.data);
		expect(after.video).toEqual(before.video);
		expect(after.duration).toBeCloseTo(before.duration, 1);
		expect((await copiedFrom(replaced.data, source)).video).toBe(true);
		await expect(page.getByText('The picture was not re-encoded.')).toBeVisible();

		await button(page, 'Change settings').click();
		await expect(button(page, 'Make video')).toBeFocused();
		await page.getByRole('radio', { name: 'Keep the video’s sound' }).click();
		await expect(page.getByLabel(/^Music volume: 30%/)).toBeVisible();
		const mixed = await makeVideo(page);

		// The clip's own sound is 440 Hz and the music 880 Hz.
		const alone = await soundOf(page, replaced);
		const own = await soundOf(page, { name: `clip.${clip}`, data: source });
		const both = await soundOf(page, mixed);
		expect(strength(alone, 880)).toBeGreaterThan(0.4);
		expect(strength(alone, 440)).toBeLessThan(0.02);
		expect(strength(both, 880)).toBeGreaterThan(0.1);
		expect(strength(both, 880)).toBeLessThan(0.2);
		expect(strength(both, 440)).toBeCloseTo(strength(own, 440), 1);
	});

	test('turns photos, a caption and music into a video @smoke', async ({ page, browserName }) => {
		await page.goto(slideshow);
		test.skip(!(await clipFor(page)), 'This browser can’t decode video.');
		type Colour = [number, number, number, number];
		const red: Colour = [220, 30, 30, 255];
		const blue: Colour = [30, 60, 220, 255];
		const plain = (name: string, colour: Colour) =>
			pngFile(
				name,
				pixelPng(160, 90, () => colour)
			);
		await page
			.getByRole('region', { name: 'Add your photos' })
			.locator('input[type=file]')
			.setInputFiles([plain('red.png', red), plain('blue.png', blue)]);
		await expect(page.getByRole('heading', { name: 'Photos (2)' })).toBeVisible();
		// Some systems give HEIC photos no type. Files that can't be used are named.
		await page.getByRole('region', { name: 'Add more photos' }).evaluate(
			(zone, heic) => {
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File([Uint8Array.from(heic)], 'IMG_0001.HEIC'));
				dataTransfer.items.add(new File(['milk'], 'list.txt'));
				zone.dispatchEvent(
					new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
				);
			},
			[...readFileSync(new URL('./assets/quadrants.heic', import.meta.url))]
		);
		await expect(page.getByText("Photo slideshow can't use list.txt.")).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Photos (3)' })).toBeVisible();
		await button(page, 'Remove photo 3').click();
		await expect(page.getByRole('heading', { name: 'Photos (2)' })).toBeFocused();
		await page.getByRole('radio', { name: 'Square (1:1)' }).click();
		await page.getByLabel('Seconds for each photo').fill('1');
		await page.getByRole('combobox', { name: 'Transition', exact: true }).selectOption('cut');
		await page.getByLabel('Space around photos').selectOption('black');
		await button(page, 'Move photo 2 earlier').click();
		await expect(button(page, 'Move photo 1 later')).toBeFocused();
		await page.getByLabel('Caption for photo 1').fill('Blue comes first');
		await page
			.getByRole('region', { name: 'Music (optional)' })
			.locator('input[type=file]')
			.setInputFiles({ name: 'tune.wav', mimeType: 'audio/wav', buffer: sine(660, 0.5) });
		await expect(page.getByLabel(/^Music volume/)).toBeVisible();
		// Loading the song again would stop the preview, so another volume must not do that.
		const song = page.locator('audio:not([controls])');
		const loaded = await song.getAttribute('src');
		await page.getByLabel(/^Music volume/).fill('60');
		await expect(page.getByLabel('Music volume: 60%')).toBeVisible();
		expect(await song.getAttribute('src')).toBe(loaded);

		// The preview draws with the same code as the export.
		const seen = (at: number) =>
			page.locator('.publishing canvas').evaluate((canvas: HTMLCanvasElement, share) => {
				const g = canvas.getContext('2d')!;
				return [...g.getImageData(canvas.width / 2, canvas.height * share, 1, 1).data];
			}, at);
		await expect.poll(async () => (await seen(0.5))[2]).toBeGreaterThan(200);
		await page.getByLabel('Position in the slideshow').fill('1.5');
		await expect.poll(async () => (await seen(0.5))[0]).toBeGreaterThan(200);

		const show = await makeVideo(page);
		expect(show.name).toMatch(/^photo-slideshow\.(mp4|webm)$/);
		const facts = await probe(show.data);
		expect(facts.video).toMatchObject({ width: 720, height: 720 });
		expect(facts.audio?.channels).toBe(2);
		expect(facts.duration).toBeCloseTo(2, 1);

		await page.goto('tools/extract-frames-from-video');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles({
				name: show.name,
				mimeType: MIME[show.name.split('.').pop()!]!,
				buffer: show.data
			});
		await page.getByRole('radio', { name: 'At chosen times' }).click();
		await page.getByLabel('Times').fill('0.5, 1.5');
		await button(page, 'Extract frames from video').click();
		await expect(button(page, 'Download all (.zip)')).toBeVisible({ timeout: 60_000 });
		const stills = Object.values(readZip((await save(page, 'Download all (.zip)')).data));
		const colours = await Promise.all(
			stills.map((still) => inspectImage(page, still, 'image/jpeg', [[360, 300]]))
		);
		// WebKit on Linux has encoders of its own (GStreamer), which are less exact.
		const exact = browserName === 'chromium' || process.platform === 'darwin';
		for (const [i, colour] of [blue, red].entries())
			for (const [k, value] of colour.slice(0, 3).entries())
				expect(Math.abs(colours[i]!.pixels[0]![k]! - value)).toBeLessThan(exact ? 10 : 50);
	});

	test('splits a video into numbered parts, quickly and exactly @smoke', async ({ page }) => {
		await keepShelf(page);
		await page.goto(split);
		test.skip(!(await clipFor(page)), 'This browser can’t decode video.');
		await button(page, 'Try a sample').click();
		const plan = page.getByRole('region', { name: 'Where it will be cut' });
		await expect(plan).toContainText('split into 3 parts', { timeout: 60_000 });
		await expect(plan.getByRole('button', { name: /^Play part/ })).toHaveCount(3);

		async function parts() {
			await button(page, 'Split video into parts').click();
			await expect(button(page, 'Download all (.zip)')).toBeVisible({ timeout: 120_000 });
			const files = readZip((await save(page, 'Download all (.zip)')).data);
			return Promise.all(
				Object.entries(files).map(async ([name, data]) => ({ name, ...(await probe(data)) }))
			);
		}
		const quick = await parts();
		expect(quick.map((p) => p.name)).toEqual([
			expect.stringMatching(/^sample-video-part-01\.(mp4|webm)$/),
			expect.stringContaining('part-02'),
			expect.stringContaining('part-03')
		]);
		expect(quick.reduce((n, p) => n + p.duration, 0)).toBeCloseTo(12, 0);
		for (const part of quick) {
			expect(part.video).toMatchObject({ width: 640, height: 360 });
			expect(part.audio).not.toBeNull();
		}

		await page.getByLabel('Length of each part').selectOption('custom');
		await expect(plan).toContainText('stays in one part');
		// The options hold still while the plan beside them changes. Otherwise the next click misses.
		const exactly = page.getByRole('radio', { name: 'Exact' });
		await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
		await exactly.scrollIntoViewIfNeeded();
		const before = await exactly.boundingBox();
		await page.getByLabel('Seconds in each part').fill('5');
		await expect(plan).toContainText('split into 3 parts');
		expect((await exactly.boundingBox())!.y).toBeCloseTo(before!.y, 0);
		await exactly.click();
		await expect(exactly).toBeChecked();
		await expect(plan.getByRole('button', { name: 'Play part 3 0:10–0:12' })).toBeVisible();
		const exact = await parts();
		expect(exact).toHaveLength(3);
		// Encoders round the sound up to whole packets.
		for (const [i, seconds] of [5, 5, 2].entries())
			expect(Math.abs(exact[i]!.duration - seconds)).toBeLessThan(0.1);

		// A sample stays one in the next tool: off the shelf, and out of the stats.
		await page
			.getByRole('region', { name: 'Results' })
			.getByRole('button', { name: 'Join videos & audio' })
			.click();
		await expect(page).toHaveURL(/\/tools\/join-videos-audio$/);
		await expect(page.getByRole('region', { name: 'Input files' })).toContainText('Sample');
		await button(page, 'Join videos & audio').click();
		await expect(button(page, 'Download')).toBeVisible({ timeout: 120_000 });
		const kept = await page.evaluate(() => {
			const stats = JSON.parse(localStorage.getItem('tiffin:stats') ?? '{}') as { runs?: number };
			return [sessionStorage.getItem('test:shelf-write'), stats.runs ?? 0];
		});
		expect(kept).toEqual([null, 0]);
	});

	test('opens an untidy subtitle file, fixes it beside a video and saves it @smoke', async ({
		page
	}) => {
		await page.goto(subtitles);
		// Windows line ends, a missing blank line, an overlap, and é in an old encoding.
		const untidy = [
			'1',
			'00:00:00,200 --> 00:00:00,900',
			'Caf\xe9 at dawn',
			'2',
			'0:0:0,700 --> 0:0:1,400',
			'It opens & closes early',
			''
		].join('\r\n');
		await page
			.getByRole('region', { name: 'Open a subtitle file' })
			.locator('input[type=file]')
			.setInputFiles({
				name: 'cafe.srt',
				mimeType: 'application/x-subrip',
				buffer: Buffer.from(untidy, 'latin1')
			});
		const lines = page.getByRole('listbox', { name: 'Subtitle lines' });
		await expect(lines.getByRole('option')).toHaveCount(2);
		await expect(page.getByLabel('Alphabet')).toHaveValue('windows-1252');
		await expect(lines).toContainText('Café at dawn');
		await expect(lines.getByRole('option').first()).toContainText('Overlaps the next line');

		const clip = await clipFor(page);
		if (clip) {
			await page
				.getByRole('region', { name: 'Video (optional)' })
				.locator('input[type=file]')
				.setInputFiles({
					name: `clip.${clip}`,
					mimeType: MIME[clip]!,
					buffer: media(`clip.${clip}`)
				});
			await expect
				.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState))
				.toBeGreaterThan(0);
			await lines.focus();
			await page.keyboard.press('End');
			await expect(page.locator('.overlay')).toHaveText(/Café at dawn\s*It opens & closes early/);
			await page.keyboard.press('Home');
		}

		await button(page, 'Fix overlaps (1)').click();
		await expect(page.getByLabel('Ends', { exact: true })).toHaveValue('00:00:00,700');
		await page.getByLabel('Text', { exact: true }).fill('The café at dawn');
		await expect(lines).toContainText('The café at dawn');
		await button(page, 'Undo').click();
		await expect(page.getByLabel('Text', { exact: true })).toHaveValue('Café at dawn');
		await button(page, 'Redo').click();
		await page.getByLabel('Starts', { exact: true }).fill('nonsense');
		await page.keyboard.press('Tab');
		await expect(page.getByText(/^Enter a time such as/)).toBeVisible();
		await page.getByLabel('Starts', { exact: true }).fill('0.1');
		await page.keyboard.press('Tab');
		await page.getByLabel('Seconds to move (− for earlier)').fill('1.5');
		await button(page, 'Move lines').click();
		await expect(page.getByText('Moved later by 1.5 s.')).toBeVisible();

		const srt = await save(page, 'Download SRT');
		expect(srt.name).toBe('cafe.srt');
		expect(srt.data.toString('utf8')).toBe(
			'1\n00:00:01,600 --> 00:00:02,200\nThe café at dawn\n\n' +
				'2\n00:00:02,200 --> 00:00:02,900\nIt opens & closes early\n'
		);
		await page.getByRole('radio', { name: 'WebVTT' }).click();
		const vtt = await save(page, 'Download WebVTT');
		expect(vtt.data.toString('utf8')).toContain(
			'WEBVTT\n\n00:00:01.600 --> 00:00:02.200\nThe café at dawn\n'
		);
		expect(vtt.data.toString('utf8')).toContain('It opens &amp; closes early');

		// Saved again, a WebVTT file reads the same. The browser knows the rarer character codes.
		await button(page, 'Close subtitles').click();
		const styled =
			'WEBVTT\n\nSTYLE\n::cue(#intro) { color: red }\n\nintro\n' +
			'00:00:01.000 --> 00:00:03.000\nThe &lt;b&gt; tag at the caf&eacute;\n';
		await page
			.getByRole('region', { name: 'Open a subtitle file' })
			.locator('input[type=file]')
			.setInputFiles({ name: 'tags.vtt', mimeType: 'text/vtt', buffer: Buffer.from(styled) });
		await expect(lines).toContainText('The <b> tag at the café');
		const again = await save(page, 'Download WebVTT');
		expect(again.data.toString('utf8')).toBe(styled.replace('&eacute;', 'é'));
	});
});

/** A microphone that hears one steady pitch (`data-hz` on the page), and counts how often it is turned off. */
async function fakeMicrophone(page: Page, hz: number) {
	await page.addInitScript((first) => {
		const fake = async (asked: MediaStreamConstraints) => {
			const log = document.documentElement.dataset;
			log.asked = JSON.stringify(asked);
			if (log.blocked) throw new DOMException('Blocked', 'NotAllowedError');
			const context = new AudioContext();
			const note = context.createOscillator();
			const out = context.createMediaStreamDestination();
			note.frequency.value = Number(log.hz ?? first);
			addEventListener('retune', () => (note.frequency.value = Number(log.hz)));
			note.connect(out);
			note.start();
			void context.resume();
			const track = out.stream.getAudioTracks()[0]!;
			const stop = track.stop.bind(track);
			track.stop = () => {
				log.off = String(Number(log.off ?? 0) + 1);
				stop();
				void context.close();
			};
			if (log.later) await new Promise((r) => addEventListener('grant', r, { once: true }));
			return out.stream;
		};
		// On the prototype: WebKit creates navigator.mediaDevices after init scripts run.
		if (typeof MediaDevices !== 'undefined')
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: fake });
	}, hz);
}

const setLog = (page: Page, values: Record<string, string>, event?: string) =>
	page.evaluate(
		([values, event]) => {
			Object.assign(document.documentElement.dataset, values);
			if (event) dispatchEvent(new Event(event));
		},
		[values, event] as const
	);

test('tunes a string by microphone, and turns the microphone off every way out @smoke', async ({
	page
}) => {
	// The A string of a guitar, 20 cents flat.
	await fakeMicrophone(page, 110 * 2 ** (-20 / 1200));
	await page.goto(tuner);
	const root = page.locator('html');
	await expect(root).not.toHaveAttribute('data-asked');
	const hears = await page.evaluate(() => !!navigator.mediaDevices?.getUserMedia);
	if (!hears) {
		await button(page, 'Start tuning').click();
		await expect(page.getByRole('alert')).toContainText('doesn’t let pages use the microphone');
		return;
	}
	const meter = page.getByRole('meter', { name: 'How far off the note is, in cents' });
	const dial = page.getByRole('region', { name: 'Tuner', exact: true });
	const sounds = await page.evaluate(async () => {
		const context = new AudioContext();
		const note = context.createOscillator();
		const out = context.createMediaStreamDestination();
		const analyser = context.createAnalyser();
		note.connect(out);
		context.createMediaStreamSource(out.stream).connect(analyser);
		note.start();
		await context.resume();
		const samples = new Float32Array(analyser.fftSize);
		for (let i = 0; i < 20 && !samples.some((v) => v !== 0); i++) {
			await new Promise((resolve) => setTimeout(resolve, 50));
			analyser.getFloatTimeDomainData(samples);
		}
		await context.close();
		return samples.some((v) => v !== 0);
	});
	await button(page, 'Start tuning').click();
	await expect(dial).toContainText('Microphone on');
	expect(JSON.parse((await root.getAttribute('data-asked'))!)).toEqual({
		audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
	});
	if (sounds) {
		await expect(meter).toHaveAttribute('aria-valuetext', /^(19|20|21) cents flat$/);
		await expect(dial).toContainText('A2');
		await expect(dial).toContainText('Too low');
		await expect(dial).toContainText('Tighten the string');
		await setLog(page, { hz: '110' }, 'retune');
		await expect(dial).toContainText('In tune');
		await expect(meter).toHaveAttribute('aria-valuetext', /^([01] cents?|[1-5] cents) /);
		// The same sound is flat for an orchestra that tunes to 446 Hz.
		await page.getByLabel('Reference pitch for A (Hz)').fill('446');
		await expect(meter).toHaveAttribute('aria-valuetext', /^2[34] cents flat$/);
	} else
		test.info().annotations.push({
			type: 'no stream sound',
			description: 'This build passes no sound between streams. Checked only the microphone.'
		});
	await expect(root).not.toHaveAttribute('data-off');
	await button(page, 'Stop').click();
	await expect(root).toHaveAttribute('data-off', '1');
	await expect(dial).toContainText('The microphone is off');

	// Permission given after stopping.
	await setLog(page, { later: 'yes' });
	await button(page, 'Start tuning').click();
	await expect(dial).toContainText('Waiting for permission…');
	await button(page, 'Stop').click();
	await setLog(page, { later: '' }, 'grant');
	await expect(root).toHaveAttribute('data-off', '2');

	await setLog(page, { blocked: 'yes' });
	await button(page, 'Start tuning').click();
	await expect(page.getByRole('alert')).toContainText('The microphone is blocked');
	await setLog(page, { blocked: '' });

	// Something going wrong after permission was given.
	await page.evaluate(() => {
		// eslint-disable-next-line @typescript-eslint/unbound-method -- put back untouched below
		const real = AudioContext.prototype.createMediaStreamSource;
		AudioContext.prototype.createMediaStreamSource = () => {
			AudioContext.prototype.createMediaStreamSource = real;
			throw new Error('No sound');
		};
	});
	await button(page, 'Start tuning').click();
	await expect(page.getByRole('alert')).toContainText('Could not open the microphone');
	await expect(root).toHaveAttribute('data-off', '3');

	await button(page, 'Start tuning').click();
	await expect(dial).toContainText('Microphone on');
	await page.evaluate(() => {
		Object.defineProperty(document, 'hidden', { value: true, configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
		Reflect.deleteProperty(document, 'hidden');
	});
	await expect(dial).toContainText('The microphone turned off when you left this tab.');
	await expect(root).toHaveAttribute('data-off', '4');

	await button(page, 'Start tuning').click();
	await expect(dial).toContainText('Microphone on');
	await page.getByRole('link', { name: 'Tools', exact: true }).first().click();
	await expect(page).toHaveURL(/\/tools$/);
	await expect(root).toHaveAttribute('data-off', '5');
});

test('plays a quiet tone that fades in, and saves the same sound as a WAV @smoke', async ({
	page
}) => {
	await page.goto(tone);
	const monitor = await page.evaluateHandle(() => {
		const played: { type: string; hz: number }[] = [];
		let level: GainNode | undefined;
		let note: OscillatorNode | undefined;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- invoked on the real AudioContext
		const gain = AudioContext.prototype.createGain;
		AudioContext.prototype.createGain = function () {
			return (level = gain.call(this));
		};
		// eslint-disable-next-line @typescript-eslint/unbound-method -- invoked on the real AudioContext
		const oscillator = AudioContext.prototype.createOscillator;
		AudioContext.prototype.createOscillator = function () {
			return (note = oscillator.call(this));
		};
		// eslint-disable-next-line @typescript-eslint/unbound-method -- observe rather than stub playback
		const start = OscillatorNode.prototype.start;
		OscillatorNode.prototype.start = function (time = 0) {
			played.push({ type: this.type, hz: this.frequency.value });
			start.call(this, time);
		};
		return () => ({
			played,
			state: level?.context.state,
			level: level?.gain.value,
			hz: note?.frequency.value,
			wave: note?.type
		});
	});
	const now = () => monitor.evaluate((read) => read());
	await page.getByLabel('Frequency (Hz)', { exact: true }).fill('1000');
	expect((await now()).played).toEqual([]);
	await button(page, 'Play').click();
	await expect(page.getByRole('timer')).toHaveText(/^0:0\d/);
	// 20% on the slider is a fiftieth of full scale.
	await expect.poll(async () => (await now()).level).toBeCloseTo(0.02, 3);
	expect((await now()).played).toEqual([{ type: 'sine', hz: 1000 }]);
	// What changes while it plays is heard at once, in the same sound.
	await button(page, '250 Hz').click();
	await expect.poll(async () => (await now()).hz).toBeCloseTo(250, 0);
	await page.getByLabel('Wave shape').selectOption('square');
	await expect.poll(async () => (await now()).wave).toBe('square');
	await page.getByLabel('Wave shape').selectOption('sine');
	await page.getByLabel('Frequency (Hz)', { exact: true }).fill('1000');
	await expect.poll(async () => (await now()).hz).toBeCloseTo(1000, 0);
	expect((await now()).played).toHaveLength(1);
	await expect(page.getByText(/can be very loud/)).toHaveCount(0);
	await page.getByLabel(/^Level:/).fill('80');
	await expect(page.getByText(/can be very loud/)).toBeVisible();
	await expect.poll(async () => (await now()).level).toBeCloseTo(0.32, 2);
	await button(page, 'Stop').click();
	await expect.poll(async () => (await now()).state).toBe('closed');
	await expect(button(page, 'Play')).toBeVisible();

	await page.getByLabel('Length (seconds)').fill('2');
	const wav = await save(page, 'Save WAV');
	expect(wav.name).toBe('tone-1000hz-sine.wav');
	const { data, rate, channels } = wavSamples(wav.data);
	expect([rate, channels, data.length]).toEqual([48_000, 1, 96_000]);
	expect(crossings(data)).toBeGreaterThanOrEqual(1995);
	expect(crossings(data)).toBeLessThanOrEqual(2000);
	expect(data.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeCloseTo(0.32, 2);
	expect(Math.abs(data[0]!)).toBe(0);

	await page.getByLabel('Frequency (Hz)', { exact: true }).fill('5');
	await expect(page.getByRole('alert')).toHaveText('Enter frequencies from 20 to 20,000 Hz.');
	await expect(button(page, 'Play')).toBeDisabled();
	await expect(button(page, 'Save WAV')).toBeDisabled();
});

test('scrolls a private script by keyboard or remote and keeps the screen awake @smoke', async ({
	page
}) => {
	await page.addInitScript(() => {
		const log = () => document.documentElement.dataset;
		Object.defineProperty(Navigator.prototype, 'wakeLock', {
			configurable: true,
			get: () => ({
				request: () => {
					log().awake = 'yes';
					const lock = { released: false, release: () => Promise.resolve() };
					lock.release = () => {
						lock.released = true;
						log().awake = 'no';
						return Promise.resolve();
					};
					return Promise.resolve(lock);
				}
			})
		});
		// Changing to full screen can delay the first report of the text's size. A key pressed before it counts too.
		window.ResizeObserver = class extends ResizeObserver {
			constructor(report: ResizeObserverCallback) {
				super((...seen) => setTimeout(() => report(...seen), 500));
			}
		};
	});
	await page.goto(prompter);
	const root = page.locator('html');
	const paragraph = 'Private words nobody else should ever see on this machine. ';
	await page
		.getByLabel('Script to read')
		.fill([1, 2, 3].map(() => paragraph.repeat(6)).join('\n\n'));
	await expect(page.getByText(/^Words: 180 · about 1:23$/)).toBeVisible();
	await button(page, 'Open prompter').click();
	const dialog = page.getByRole('dialog', { name: 'Teleprompter' });
	const text = dialog.locator('.text');
	const moved = () =>
		text.evaluate((el) => Math.abs(new DOMMatrix(getComputedStyle(el).transform).m42));
	await expect(dialog.getByRole('region', { name: 'Script' })).toBeFocused();
	await expect(root).toHaveAttribute('data-awake', 'yes');
	expect(await moved()).toBe(0);

	// What the “next” button on a presentation remote sends.
	await page.keyboard.press('PageDown');
	await expect.poll(moved).toBeGreaterThan(30);
	await page.keyboard.press('PageDown');
	const stopped = await moved();
	await page.waitForTimeout(300);
	expect(await moved()).toBe(stopped);
	await page.keyboard.press('ArrowUp');
	await expect(dialog).toContainText('140 words/min');
	await page.keyboard.press('m');
	await expect(dialog.getByRole('button', { name: 'Mirror' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.keyboard.press('PageUp');
	await expect.poll(moved).toBe(0);
	// “Start slideshow” on a remote is F5, which would reload the page and lose the script.
	await page.keyboard.press('F5');
	await expect.poll(moved).toBeGreaterThan(5);
	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(root).toHaveAttribute('data-awake', 'no');
	await expect(button(page, 'Open prompter')).toBeFocused();
	await expect(page.getByLabel('Script to read')).toHaveValue(/^Private words/);

	const stored = await page.evaluate(async () => {
		const databases = (await indexedDB.databases?.()) ?? [];
		return JSON.stringify({ ...localStorage, ...sessionStorage, databases });
	});
	expect(stored).not.toContain('Private words');
	await page.reload();
	await expect(page.getByLabel('Script to read')).toHaveValue('');
});

test.describe('in browsers without a sound encoder, such as Safari 18', () => {
	// A service worker would serve the workers' scripts past the stub.
	test.use({ serviceWorkers: 'block' });

	test('says what needs one, and still offers silent samples', async ({ page }) => {
		const stub = 'delete self.AudioEncoder; delete self.AudioDecoder;';
		await page.addInitScript(stub);
		await stubWorkers(page, stub);
		await page.goto(music);
		test.skip(await page.evaluate(() => typeof VideoEncoder === 'undefined'), 'No WebCodecs');
		await expect(page.getByRole('note')).toContainText('can’t make sound for videos');
		await page.goto(split);
		await button(page, 'Try a sample').click();
		await expect(page.getByText('split into 3 parts')).toBeVisible({ timeout: 60_000 });
		await button(page, 'Split video into parts').click();
		await expect(button(page, 'Download all (.zip)')).toBeVisible({ timeout: 60_000 });
		const parts = readZip((await save(page, 'Download all (.zip)')).data);
		const first = await probe(Object.values(parts)[0]!);
		expect(first.audio).toBeNull();
		expect(first.duration).toBeCloseTo(4, 0);
	});
});

/** Each tool in use, reached without files of one's own. */
const samples: [string, (page: Page) => Promise<Locator>][] = [
	[
		music,
		async (page) => {
			await button(page, 'Try a sample').click();
			return button(page, 'Make video');
		}
	],
	[
		slideshow,
		async (page) => {
			await button(page, 'Try sample photos').click();
			return page.getByRole('heading', { name: 'Photos (4)' });
		}
	],
	[
		split,
		async (page) => {
			await button(page, 'Try a sample').click();
			return page.getByText('split into 3 parts');
		}
	],
	[
		subtitles,
		async (page) => {
			await button(page, 'Try a sample').click();
			return page.locator('video');
		}
	],
	[
		tuner,
		async (page) => {
			await button(page, 'Try a sample note').click();
			return page.getByText('That was a sample note');
		}
	],
	[
		tone,
		async (page) => {
			await page.getByRole('radio', { name: 'Sweep' }).click();
			await page.getByLabel(/^Level:/).fill('60');
			return page.getByText(/can be very loud/);
		}
	],
	[
		prompter,
		async (page) => {
			await button(page, 'Try a sample').click();
			return button(page, 'Clear');
		}
	]
];

for (const [path, use] of samples)
	for (const theme of ['dark', 'light'])
		test(`${path} (${theme}) has no detectable accessibility violations`, async ({
			page,
			isMobile
		}) => {
			await page.addInitScript(
				(theme) => localStorage.setItem('tiffin:prefs', JSON.stringify({ theme })),
				theme
			);
			if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
			await page.goto(path);
			if ([music, slideshow, split, subtitles].includes(path))
				test.skip(!(await clipFor(page)), 'This browser can’t make the sample video.');
			await expect(await use(page)).toBeVisible({ timeout: 60_000 });
			if (path === split) await expectAccessible(page);
			else await accessibleStudio(page);
			if (path !== prompter) return;
			await button(page, 'Open prompter').click();
			await expect(page.getByRole('dialog', { name: 'Teleprompter' })).toBeVisible();
			await expectAccessible(page);
		});

test('all seven tools reopen offline after first use', async ({ page, context, browserName }) => {
	test.setTimeout(240_000);
	await page.goto('./');
	test.skip(
		!(await page.evaluate(() => !!navigator.serviceWorker)),
		'No service worker in this browser.'
	);
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	const video = await clipFor(page);
	async function useAll() {
		for (const [path, use] of samples) {
			if (!video && [music, slideshow, split, subtitles].includes(path)) continue;
			await page.goto(path);
			await expect(await use(page)).toBeVisible({ timeout: 60_000 });
			// A short one: this is about working offline, and CI encodes without a graphics card.
			if (path === slideshow) await page.getByLabel('Seconds for each photo').fill('0.5');
			if (path === music || path === slideshow) await makeVideo(page);
		}
	}
	await useAll();
	if (browserName === 'chromium') {
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
	}
	await context.setOffline(true);
	await useAll();
	await context.setOffline(false);
});
