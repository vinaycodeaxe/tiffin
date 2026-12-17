import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { activeDownloads, downloaded, expect, test } from './fixtures';
import { imagePixels } from './formats';
import { accessibleStudio, narrow, saveImage } from './publishing';
import { crossings, makeWav, wavSamples } from './wav';

const rate = 48000;
// Different notes and levels on each side, separated by 600 ms with 200 ms at either end.
function channel(first: number, second: number, amplitude: number) {
	return Float32Array.from({ length: 2.6 * rate }, (_, i) => {
		const t = i / rate;
		const hz = t >= 0.2 && t < 1 ? first : t >= 1.6 && t < 2.4 ? second : 0;
		return amplitude * Math.sin(2 * Math.PI * hz * t);
	});
}
const recording = {
	name: 'private-sound.wav',
	mimeType: 'audio/wav',
	buffer: makeWav(channel(750, 1500, 0.5), rate, channel(12000, 3000, 0.25))
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const input = (page: Page) => page.locator('main input[type=file]').first();
const visualiser = 'tools/audio-visualiser';
const editor = 'tools/audio-editor';
const trimmer = 'tools/silence-trimmer';
const info = 'tools/media-information-report';
const metronome = 'tools/metronome';

test.beforeEach(narrow);
test.beforeEach(({ browserName, isMobile, guard }) => {
	// As in the recorder suite, Playwright WebKit lacks the native phone media control icons.
	if (browserName === 'webkit' && isMobile)
		guard.allow(
			/^Button failed to load, iconName = (invalid|airplay|pip)-placard, layoutTraits = /
		);
});

/** Observe the real Web Audio buffer passed to start, without replacing the audio engine. */
async function playback(page: Page) {
	return page.evaluateHandle(() => {
		let clock: BaseAudioContext | undefined;
		let played:
			{ rate: number; channels: number; frames: number; first: number; loop: boolean } | undefined;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- invoked on the actual source below
		const start = AudioBufferSourceNode.prototype.start;
		AudioBufferSourceNode.prototype.start = function (...args) {
			const buffer = this.buffer!;
			clock = this.context;
			played = {
				rate: buffer.sampleRate,
				channels: buffer.numberOfChannels,
				frames: buffer.length,
				first: buffer.getChannelData(0)[0]!,
				loop: this.loop
			};
			start.apply(this, args);
		};
		return () => ({ played, state: clock?.state });
	});
}

test(
	'zooms at the source rate, solos either side and loops actual reversed samples @smoke',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto(visualiser);
		const monitor = await playback(page);
		const audio = () => monitor.evaluate((read) => read());
		await input(page).setInputFiles(recording);
		await expect(
			page.getByRole('img', { name: /Stereo waveform.*0\.000 to 2\.600.*24000 Hz/ })
		).toBeVisible();
		await expect(page.getByText(/48,000 Hz source/)).toBeVisible();
		await page.getByLabel('Start (s)').fill('0.2');
		await page.getByLabel('End (s)').fill('1');
		await button(page, 'Apply range').press('Enter');
		await expect(page.getByRole('img', { name: /0\.200 to 1\.000/ })).toBeVisible();
		const side = page.getByLabel('Plot and listen to');
		await side.selectOption('left');
		await expect(page.getByText(/Loudest bin: 750\.0 Hz/)).toBeVisible();
		await side.selectOption('right');
		await expect(page.getByText(/Loudest bin: 12000\.0 Hz/)).toBeVisible();
		await page.getByLabel('Loop', { exact: true }).check();
		await page.getByLabel('Reverse playback').check();
		expect((await audio()).played).toBeUndefined();
		await button(page, 'Play range').press('Enter');
		await expect.poll(async () => (await audio()).state).toBe('running');
		const { played } = await audio();
		expect(played).toMatchObject({ rate, channels: 1, frames: 38400, loop: true });
		expect(played!.first).toBeCloseTo(-0.25, 3);
		await button(page, 'Stop playback').click();
		await expect.poll(async () => (await audio()).state).toBe('closed');
		await page.getByLabel('Marker frequency').press('Home');
		await page.getByLabel('Marker frequency').press('ArrowRight');
		await expect(page.getByLabel('Marker frequency')).toHaveAttribute(
			'aria-valuetext',
			/23\.4 hertz/
		);
		await page.getByLabel('PNG annotation').fill('Right channel only');
		const active = await activeDownloads(page);
		const png = await saveImage(page);
		// The exported axis spans 0–24 kHz, bottom to top. Look for 12 kHz and no 750 Hz.
		const note = Array.from({ length: 200 }, (_, i): [number, number] => [70 + i, 724]);
		const { pixels } = await imagePixels(page, png, [[314, 410], [314, 607], ...note]);
		expect(pixels[0]![1]).toBeGreaterThan(200);
		expect(pixels[1]![1]).toBeLessThan(50);
		expect(pixels.slice(2).some((p) => p[1]! > 200)).toBe(true);
		await accessibleStudio(page);
		await button(page, 'Full clip').click();
		await expect(page.getByRole('img', { name: /Right waveform.*0\.000 to 2\.600/ })).toBeVisible();
		expect(await active()).toBe(0);
		await page.getByLabel('Start (s)').fill('3');
		await button(page, 'Apply range').click();
		await expect(page.getByRole('alert')).toContainText('later end');
		await expect(button(page, 'Download PNG')).toHaveCount(0);
	}
);

test(
	'the home handoff and local flag puzzle leave no media or answers behind',
	{ tag: '@base' },
	async ({ page, context, baseURL }) => {
		await page.addInitScript(() => {
			localStorage.setItem('tiffin:prefs', JSON.stringify({ keepShelf: true, calm: true }));
			// eslint-disable-next-line @typescript-eslint/unbound-method -- rebound to the original store
			const put = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
				if (this.name === 'shelf') sessionStorage.setItem('test:shelf-write', 'yes');
				return key === undefined ? put.call(this, value) : put.call(this, value, key);
			};
		});
		const requests: string[] = [];
		// On first use the service worker probes every optional script with only-if-cached.
		// Observe actual worker launches rather than counting that cache lookup as transcription.
		page.on('worker', (worker) => {
			if (worker.url().includes('asr.worker')) requests.push(worker.url());
		});
		context.on('request', (request) => {
			if (
				request.method() !== 'GET' ||
				/private-sound|RoomOnly|echo|\/models\/|\/vendor\/ort-/i.test(request.url())
			)
				requests.push(request.url());
		});
		await page.goto('./');
		await input(page).setInputFiles(recording);
		const suggestion = page
			.getByRole('main')
			.locator('button')
			.filter({ hasText: 'Audio visualiser' });
		await expect(suggestion).toHaveCount(1);
		if (!(await suggestion.isVisible())) await page.getByText('More tools for these files').click();
		await suggestion.click();
		await expect(page.getByRole('img', { name: /Stereo waveform/ })).toBeVisible();
		await button(page, 'Try a puzzle').press('Enter');
		await expect(page.getByRole('img', { name: /Mono waveform.*4\.200.*6000 Hz/ })).toBeVisible();
		await page.getByLabel('Marker time').press('Home');
		await page.getByLabel('Marker frequency').press('Home');
		const active = await activeDownloads(page);
		const png = await saveImage(page);
		// Independently read pixels from the downloaded time/frequency plot, not the source score or DOM.
		const points = Array.from({ length: 7 * 28 }, (_, i): [number, number] => [
			Math.round(70 + (((i % 28) + 0.5) * 1188) / 28),
			Math.round(620 - ((4800 - Math.floor(i / 28) * 585) * 420) / 6000)
		]);
		const { pixels } = await imagePixels(page, png, points);
		const strokes = pixels
			.map((p) => (p[1]! > 100 ? '#' : ' '))
			.join('')
			.match(/.{28}/g)!;
		expect(strokes[0].trim()).toEqual('#####   ####  #   #   ###');
		expect(strokes[1]!.trim()).toEqual('#      #      #   #  #   #');
		expect(strokes[3]!.trim()).toEqual('####   #      #####  #   #');
		expect(strokes[6]).toEqual(strokes[0]);
		const puzzle = page.getByRole('region', { name: 'Sound puzzle' });
		await puzzle.getByText('Hint', { exact: true }).click();
		await puzzle.getByText(/Alternative clue without/).click();
		await expect(puzzle).toContainText('canyon');
		const flag = puzzle.getByLabel('Puzzle flag');
		await flag.fill('RoomOnly');
		await flag.press('Enter');
		await expect(puzzle.getByRole('status')).toContainText('Not quite');
		await button(page, 'Try again').click();
		await expect(flag).toBeFocused();
		await flag.fill(' eChO ');
		await button(page, 'Check flag').click();
		await expect(puzzle.getByRole('status')).toContainText('Correct!');
		expect(page.url()).toBe(`${baseURL}${visualiser}`);
		await accessibleStudio(page);
		await button(page, 'Reset puzzle').click();
		await expect(flag).toHaveValue('');
		await expect(page.getByRole('img', { name: /Mono waveform/ })).toBeVisible();
		expect(await active()).toBe(0);
		await button(page, 'Clear').press('Enter');
		await expect(flag).toHaveCount(0);
		await expect(page.locator('main canvas')).toHaveCount(0);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /^Media information report/ })
			.click();
		await expect(button(page, 'Choose media')).toBeVisible();
		await expect(page.getByRole('region', { name: 'Media details' })).toHaveCount(0);
		expect(
			await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state]))
		).not.toMatch(/RoomOnly|echo|private-sound|blob:|test:shelf-write|tiffin:stats/i);
		expect(requests).toEqual([]);
	}
);

test('reports text tags, native audio and video streams without decoding a preview', async ({
	page
}) => {
	await page.goto(info);
	const title = Buffer.from('Private room\0\0');
	const list = Buffer.alloc(20);
	list.write('LIST');
	list.writeUInt32LE(12 + title.length, 4);
	list.write('INFOINAM', 8);
	list.writeUInt32LE(title.length, 16);
	const tagged = Buffer.concat([recording.buffer, list, title]);
	tagged.writeUInt32LE(tagged.length - 8, 4);
	await input(page).setInputFiles({ ...recording, buffer: tagged });
	const details = page.getByRole('region', { name: 'Media details' });
	await expect(details).toContainText('WAVE · 2.600 s');
	await expect(details).toContainText('48,000 Hz');
	await expect(details).toContainText('pcm-s16');
	await expect(page.getByRole('region', { name: 'Text tags' })).toContainText('Private room');
	await input(page).setInputFiles({
		name: 'movie.webm',
		mimeType: 'video/webm',
		buffer: readFileSync('tests/media/clip.webm')
	});
	await expect(details).toContainText('2 recognised streams');
	await expect(details).toContainText('320 × 240 px');
	await expect(details).toContainText('opus');
	await expect(details).toContainText('vp9');
	await expect(page.locator('main audio, main video')).toHaveCount(0);
	await accessibleStudio(page);
	await input(page).setInputFiles(recording);
	await expect(page.getByText('No recognised text tags found.')).toBeVisible();
	await button(page, 'Clear').click();
	await expect(details).toHaveCount(0);
});

/** Match the download to the actual audio preview and check both lifetimes. */
async function preview(page: Page, action: string) {
	const urls = await page.evaluateHandle(() => {
		const active = new Map<string, Blob>();
		const create = URL.createObjectURL.bind(URL);
		const revoke = URL.revokeObjectURL.bind(URL);
		URL.createObjectURL = (value) => {
			const url = create(value);
			if (value instanceof Blob && value.type === 'audio/wav') active.set(url, value);
			return url;
		};
		URL.revokeObjectURL = (url) => {
			active.delete(url);
			revoke(url);
		};
		return active;
	});
	await button(page, action).press('Enter');
	const audio = page.locator('main audio');
	await expect(audio).toBeVisible();
	expect(await audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
	await audio.evaluate((el: HTMLAudioElement) => el.play());
	await expect
		.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime))
		.toBeGreaterThan(0);
	await audio.evaluate((el: HTMLAudioElement) => el.pause());
	const digest = await urls.evaluate(async (active) => {
		const blob = active.get(document.querySelector('audio')!.src)!;
		return Array.from(
			new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
		);
	});
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Download WAV').click()
	]);
	const bytes = await downloaded(download);
	expect(Array.from(createHash('sha256').update(bytes).digest())).toEqual(digest);
	expect(await urls.evaluate((active) => active.size)).toBe(2);
	return { bytes, count: () => urls.evaluate((active) => active.size) };
}

test('trims internal pauses from a paste and preserves margins on both channels', async ({
	page
}) => {
	await page.goto(trimmer);
	await button(page, 'Choose audio').waitFor();
	await page.evaluate((base64) => {
		const data = new DataTransfer();
		const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
		data.items.add(new File([bytes], 'pasted.wav', { type: 'audio/wav' }));
		const event = new Event('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: data });
		document.body.dispatchEvent(event);
	}, recording.buffer.toString('base64'));
	const action = 'Find pauses & preview';
	await page.getByLabel(/^Minimum pause/).fill('800');
	await button(page, action).click();
	await expect(page.getByRole('alert')).toContainText('No removable pauses');
	await page.getByLabel(/^Minimum pause/).fill('300');
	await page.getByLabel(/^Threshold/).fill('-50');
	const { bytes, count } = await preview(page, action);
	await page.getByText(/1 cut · 0.500 s removed/).click();
	await expect(page.getByText('1.050–1.550 s')).toBeVisible();
	for (const side of [0, 1]) {
		const { rate: sr, channels, data } = wavSamples(bytes, side);
		expect([sr, channels, data.length]).toEqual([rate, 2, 100800]);
		const resume = rate + rate / 10;
		expect(data.subarray(rate, resume).every((x) => !x)).toBe(true);
		expect(Math.abs(data[resume + 2]!)).toBeGreaterThan(0.1);
	}
	await accessibleStudio(page);
	await page.getByLabel(/^Margin beside/).fill('100');
	await expect(button(page, 'Download WAV')).toHaveCount(0);
	await expect.poll(count).toBe(0);
	await page.getByLabel(/^Minimum pause/).fill('100');
	await page.getByLabel('Also trim the start and end').check();
	await button(page, action).click();
	await expect(page.getByText(/3 cuts · 0.600 s removed/)).toBeVisible();
});

test('renders a reversed single channel with independent speed, tempo, pitch and gain', async ({
	page
}) => {
	await page.goto(editor);
	await input(page).setInputFiles(recording);
	await page.getByLabel(/^Speed/).selectOption('1.25');
	await page.getByLabel(/^Tempo/).selectOption('1.5');
	await page.getByLabel(/^Pitch/).selectOption('12');
	await page.getByRole('combobox', { name: 'Channels', exact: true }).selectOption('left');
	await page.getByLabel('Reverse audio').check();
	await page.getByLabel(/^Gain/).fill('-6');
	const { bytes, count } = await preview(page, 'Build preview');
	const { rate: sr, channels, data } = wavSamples(bytes);
	expect([sr, channels, data.length]).toEqual([rate, 1, 66560]);
	// 1.25x speed and +12 semitones give 2.5x pitch. Tempo changes duration only.
	const first = data.subarray(rate * 0.2, rate * 0.4);
	expect(Math.abs(crossings(first) / 0.2 - 3750)).toBeLessThan(10);
	expect(Math.abs(crossings(data.subarray(rate, rate * 1.2)) / 0.2 - 1875)).toBeLessThan(10);
	expect(Math.max(...first)).toBeCloseTo(0.25, 2);
	await accessibleStudio(page);
	await button(page, 'Clear').click();
	await expect.poll(count).toBe(0);
	await expect(page.locator('audio')).toHaveCount(0);
});

test('cancels a real render and rejects invalid or oversized replacements without stale exports', async ({
	page
}) => {
	await page.goto(editor);
	await input(page).setInputFiles(recording);
	await page.getByLabel(/^Tempo/).selectOption('0.5');
	// Cancel when the control appears, before even a fast desktop can return the render.
	await page.evaluate(() => {
		const observer = new MutationObserver(() => {
			const cancel = [...document.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === 'Cancel preview'
			);
			if (cancel) {
				observer.disconnect();
				cancel.click();
			}
		});
		observer.observe(document.body, { subtree: true, childList: true });
	});
	await button(page, 'Build preview').click();
	await expect(page.getByRole('alert')).toContainText('Cancelled');
	await button(page, 'Build preview').click();
	await expect(button(page, 'Download WAV')).toBeVisible();
	await input(page).setInputFiles({ ...recording, buffer: Buffer.from('not audio') });
	await expect(page.getByRole('alert')).toContainText(/read|process/);
	await expect(button(page, 'Download WAV')).toHaveCount(0);
	await page.getByRole('region', { name: 'Audio input' }).evaluate((target) => {
		const mb = new Blob([new Uint8Array(1_000_000)]);
		const data = new DataTransfer();
		data.items.add(new File(Array<Blob>(50).fill(mb), 'large.wav', { type: 'audio/wav' }));
		const drop = new Event('drop', { bubbles: true, cancelable: true });
		Object.defineProperty(drop, 'dataTransfer', { value: data });
		target.dispatchEvent(drop);
	});
	await expect(page.getByRole('alert')).toContainText(/up to (24|48) MB/);
	await expect(page.locator('main audio')).toHaveCount(0);
});

test('metronome schedules accented beats and rests on the audio clock and stops immediately', async ({
	page,
	baseURL
}) => {
	await page.goto('tools/audio-converter-ringtone-maker');
	await page
		.getByRole('region', { name: 'Related tools' })
		.getByRole('link', { name: /^Metronome/ })
		.click();
	await expect(page).toHaveURL(`${baseURL}${metronome}`);
	const monitor = await page.evaluateHandle(() => {
		const events: { time: number; hz: number }[] = [];
		let master: GainNode | undefined;
		// eslint-disable-next-line @typescript-eslint/unbound-method -- invoked on the real AudioContext
		const gain = AudioContext.prototype.createGain;
		AudioContext.prototype.createGain = function () {
			const node = gain.call(this);
			master ??= node;
			return node;
		};
		// eslint-disable-next-line @typescript-eslint/unbound-method -- observe rather than stub playback
		const start = OscillatorNode.prototype.start;
		OscillatorNode.prototype.start = function (time = 0) {
			events.push({ time, hz: this.frequency.value });
			start.call(this, time);
		};
		return () => ({ events, state: master?.context.state, level: master?.gain.value });
	});
	const clock = () => monitor.evaluate((read) => read());
	await page.getByLabel('Beats per minute').fill('240');
	await page.getByLabel('Beats per bar').selectOption('3');
	await page.getByRole('combobox', { name: 'Beat 2', exact: true }).selectOption('rest');
	expect((await clock()).events).toEqual([]);
	await button(page, 'Start').press('Enter');
	await expect(page.getByRole('timer')).toHaveText(/Bar \d+ · Beat \d of 3/);
	await page.getByLabel(/^Volume:/).fill('0');
	await expect.poll(async () => (await clock()).level).toBe(0);
	await expect.poll(async () => (await clock()).events.length).toBeGreaterThanOrEqual(3);
	await button(page, 'Stop').press('Space');
	await expect(page.getByRole('timer')).toHaveText('Stopped');
	await expect.poll(async () => (await clock()).state).toBe('closed');
	const { events } = await clock();
	expect(events.slice(0, 3).map((e) => e.hz)).toEqual([1200, 800, 1200]);
	expect(events[1]!.time - events[0]!.time).toBeCloseTo(0.5, 2);
	expect(events[2]!.time - events[1]!.time).toBeCloseTo(0.25, 2);
	await accessibleStudio(page);
	expect((await clock()).events).toEqual(events);
});

test(
	'all five sound studios reopen offline after first use',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		await page.goto('./');
		test.skip(
			!(await page.evaluate(() => !!navigator.serviceWorker)),
			'No service worker in this browser.'
		);
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		async function useAll() {
			await page.goto(visualiser);
			await button(page, 'Try a puzzle').click();
			await expect(button(page, 'Download PNG')).toBeEnabled();
			await page.goto(info);
			await input(page).setInputFiles(recording);
			await expect(page.getByRole('region', { name: 'Media details' })).toContainText('pcm-s16');
			for (const [path, action] of [
				[trimmer, 'Find pauses & preview'],
				[editor, 'Build preview']
			] as const) {
				await page.goto(path);
				await input(page).setInputFiles(recording);
				await button(page, action).click();
				await expect(button(page, 'Download WAV')).toBeVisible();
			}
			await page.goto(metronome);
			await button(page, 'Start').click();
			await expect(page.getByRole('timer')).toContainText('Beat');
			await button(page, 'Stop').click();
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
	}
);
