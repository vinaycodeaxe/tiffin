import { deflateRawSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, pngFile, test } from './fixtures';
import { expectAccessible, pixelPng } from './formats';
import { narrow } from './publishing';

test.beforeEach(narrow);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const files = (page: Page) => page.getByRole('main').locator('input[type=file]').first();

/** A link to a recipe, as the app's own share button writes it. */
const recipe = (...steps: [tool: string, version: number, params: Record<string, unknown>][]) =>
	`recipes/run#r1.${deflateRawSync(JSON.stringify({ n: 'Test', s: steps })).toString('base64url')}`;

test.describe('image to SVG', () => {
	const disc = (x: number, y: number) => Math.hypot(x - 47.5, y - 47.5) < 30;
	const logo = pngFile(
		'logo.png',
		pixelPng(96, 96, (x, y) => (disc(x, y) ? [224, 32, 48, 255] : [0, 0, 0, 0]))
	);
	async function save(page: Page) {
		const [file] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Download').click()
		]);
		expect(file.suggestedFilename()).toMatch(/\.svg$/);
		return (await downloaded(file)).toString('utf8');
	}
	/** What a browser draws, not what the file says about itself. */
	const drawn = (page: Page, svg: string, points: [number, number][]) =>
		page.evaluate(
			async ([svg, points]) => {
				const image = new Image();
				image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
				await image.decode();
				const g = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
				g.drawImage(image, 0, 0);
				return {
					size: [image.width, image.height],
					pixels: points.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data])
				};
			},
			[svg, points] as const
		);

	test('traces a sample beside the original, then a see-through logo into one real shape @smoke', async ({
		page
	}) => {
		await page.goto('tools/image-to-svg');
		await button(page, 'Try a sample').click();
		const preview = page.getByRole('region', { name: 'Tracing preview' });
		await expect(preview.getByRole('status')).toContainText('shapes: 6, colours: 6');
		await expect(preview.getByRole('img')).toHaveCount(2);
		await expectAccessible(page);

		await button(page, 'Clear sample').click();
		await files(page).setInputFiles(logo);
		await expect(preview.getByRole('status')).toContainText('shapes: 1, colours: 1');
		await button(page, 'Image to SVG').click();
		const svg = await save(page);
		expect(svg.match(/<path/g)).toHaveLength(1);
		expect(svg).not.toMatch(/<image|data:/);
		const { size, pixels } = await drawn(page, svg, [
			[48, 48],
			[2, 2]
		]);
		expect(size).toEqual([96, 96]);
		expect(pixels[0]).toEqual([224, 32, 48, 255]);
		expect(pixels[1]![3]).toBe(0);
	});

	test('says when a photo traces poorly and offers the photo setting', async ({ page }) => {
		let seed = 9;
		const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 50;
		const photo = pixelPng(160, 120, (x, y) => [
			x + noise(),
			90 + 60 * Math.sin(y / 11) + noise(),
			y + 60 + noise(),
			255
		]);
		await page.goto('tools/image-to-svg');
		await files(page).setInputFiles(pngFile('beach.png', photo));
		await expect(page.getByText('This looks like a photo.')).toBeVisible();
		await button(page, 'Use the photo setting').click();
		await expect(page.getByRole('radio', { name: 'Photo', exact: true })).toBeChecked();
		await expect(button(page, 'Use the photo setting')).toHaveCount(0);
	});

	test('runs as a step in a shared recipe', async ({ page }) => {
		await page.goto(
			recipe(
				['image.resize', 2, { preset: 'percent', percent: 200 }],
				['image.to-svg', 1, { style: 'lines', ink: '#1d3fbf' }]
			)
		);
		await files(page).setInputFiles(logo);
		await page.getByRole('button', { name: /^Run/ }).click();
		const svg = await save(page);
		expect((await drawn(page, svg, [[96, 96]])).pixels[0]).toEqual([29, 63, 191, 255]);
		expect(svg).toContain('width="192"');
	});
});

test('colour picker: exact pixels by pointer, keys or position, small averages and the screen @smoke', async ({
	page
}) => {
	// Every pixel states its own position.
	const grid = pngFile(
		'grid.png',
		pixelPng(100, 60, (x, y) => [2 * x, 4 * y, 200, 255])
	);
	await page.addInitScript(() => {
		Object.defineProperty(window, 'EyeDropper', {
			value: class {
				open = () => Promise.resolve({ sRGBHex: '#336699' });
			}
		});
	});
	await page.goto('tools/colour-picker');
	await button(page, 'Try a sample picture').click();
	const picture = page.getByRole('application');
	await expect(picture).toBeVisible();
	await files(page).setInputFiles(grid);
	const colour = page.getByRole('region', { name: 'Colour', exact: true });
	const [x, y] = [page.getByLabel('X', { exact: true }), page.getByLabel('Y', { exact: true })];
	await expect(x).toHaveValue('50');
	const picked = async () => {
		const [red, green, blue] = /rgb\((\d+), (\d+), (\d+)\)/
			.exec(await colour.innerText())!
			.slice(1)
			.map(Number);
		expect(blue).toBe(200);
		return [red! / 2, green! / 4];
	};

	await picture.click({ position: { x: 90, y: 130 } });
	expect(await picked()).toEqual([Number(await x.inputValue()), Number(await y.inputValue())]);
	await x.fill('20');
	await y.fill('30');
	await y.press('Tab');
	expect(await picked()).toEqual([20, 30]);
	await expect(colour).toContainText('#2878c8');
	await expect(colour).toContainText('hsl(210, 66.7%, 47.1%)');
	await expect(colour).toContainText('oklch(56.57% 0.1451 252.09)');

	await picture.focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Shift+ArrowUp');
	expect(await picked()).toEqual([21, 20]);
	// Zooming in keeps the picked pixel in view: a click in it changes nothing.
	for (let i = 0; i < 4; i++) await page.keyboard.press('+');
	await expect(button(page, 'Fit')).toBeEnabled();
	expect(await picked()).toEqual([21, 20]);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('region', { name: 'Kept colours' })).toContainText('#2a50c8');
	await expect(colour.getByRole('status')).toHaveText('#2a50c8 at 21, 20');

	await page.keyboard.press('ArrowRight');
	await page.getByRole('radio', { name: '3 × 3' }).click();
	expect(await picked()).toEqual([22, 20]);
	await expectAccessible(page);
	const clipboard = await captureClipboard(page);
	await button(page, 'Copy HEX').click();
	expect(await clipboard()).toBe('#2c50c8');
	await button(page, 'Pick from the screen').click();
	await expect(colour).toContainText('rgb(51, 102, 153)');
});

test('spin the wheel: a fair winner under the pointer, rounds without repeats, chances and a large view @smoke', async ({
	page
}) => {
	await page.goto('tools/spin-the-wheel');
	const entries = page.getByLabel('Entries (one per line)');
	const wheel = page.getByRole('region', { name: 'Wheel', exact: true });
	const winner = wheel.getByRole('status');
	const round = async () => {
		await wheel.getByRole('button', { name: /^Spin/ }).click();
		await expect(winner).toHaveText(/Round/);
		return (await winner.locator('.name').innerText()).trim();
	};

	// With motion: the wheel turns, and can be hurried to where it was always going to stop.
	await button(page, 'Spin').click();
	await expect(winner).toHaveText('Spinning…');
	await button(page, 'Show the result').click();
	await expect(winner).toContainText('Round 1');
	const underPointer = await wheel.locator('.pointer').evaluate((pointer) => {
		pointer.scrollIntoView({ block: 'center', behavior: 'instant' });
		const { left, width, bottom } = pointer.getBoundingClientRect();
		return document
			.elementsFromPoint(left + width / 2, bottom + 4)
			.some((el) => el.matches('path.won'));
	});
	expect(underPointer).toBe(true);
	await expectAccessible(page);

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await button(page, 'Reset').click();
	await entries.fill('Asha\nBen\nChitra');
	await page.getByLabel('Take each winner off the wheel').check();
	const winners = [await round(), await round(), await round()];
	expect([...winners].sort()).toEqual(['Asha', 'Ben', 'Chitra']);
	await expect(wheel.getByText('0 of 3 on the wheel')).toBeVisible();
	await expect(wheel.getByRole('button', { name: /^Spin/ })).toBeDisabled();
	await expect(wheel.getByRole('listitem')).toHaveText(winners);
	// Everyone can be picked again. The list of winners goes on.
	await button(page, 'Put everyone back').click();
	await expect(wheel.getByRole('listitem')).toHaveCount(3);
	await button(page, 'Clear winners').click();

	await page.getByLabel('Give some entries more chances').check();
	await page.getByLabel('Chances for Ben').fill('2');
	await expect(page.getByRole('row', { name: /Ben/ })).toContainText('50%');
	await page.getByLabel('Chances for Ben').fill('0');
	await expect(page.getByRole('main').getByRole('alert')).toContainText('from 1 to 1000');
	await page.getByLabel('Chances for Ben').fill('');

	await button(page, 'Large view').click();
	const large = page.getByRole('dialog', { name: 'Wheel, large view' });
	await expect(large.getByRole('button', { name: 'Spin' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(large.getByRole('status')).toContainText('Round 1');
	await large.getByRole('button', { name: 'Close large view' }).click();
	await expect(large).toBeHidden();
	await expect(winner).toContainText('Round 1');
	await expect(wheel.getByRole('link', { name: /open Random draw/ })).toBeVisible();
});

test.describe('mic and camera test', () => {
	test.beforeEach(async ({ page, guard }) => {
		// WebKit's own phone-style audio controls can't load their icons in Playwright's build and log it.
		guard.allow(/^Button failed to load, iconName = [\w-]+-placard/);
		// A synthetic tone and an animated canvas: no hardware or permission prompt, but real streams.
		await page.addInitScript(() => {
			const devices = [
				['audioinput', 'mic-1', 'Desk microphone'],
				['audioinput', 'mic-2', 'Headset'],
				['videoinput', 'cam-1', 'Webcam']
			].map(([kind, deviceId, label]) => ({ kind, deviceId, label }));
			const state = {
				tracks: [] as MediaStreamTrack[],
				asked: [] as unknown[],
				deny: '',
				/** Errors for single devices, by ID. */
				broken: {} as Record<string, string>
			};
			Object.assign(window, { media: state });
			const open = (wanted: MediaStreamConstraints) => {
				state.asked.push(wanted);
				const id = /"exact":"(.+?)"/.exec(JSON.stringify(wanted))?.[1];
				const problem = state.deny || (id && state.broken[id]);
				if (problem) return Promise.reject(new DOMException('No', problem));
				const stream = new MediaStream();
				if (wanted.audio) {
					const context = new AudioContext();
					const tone = context.createOscillator();
					const quieter = context.createGain();
					quieter.gain.value = 0.3;
					const output = context.createMediaStreamDestination();
					tone.connect(quieter).connect(output);
					tone.start();
					void context.resume();
					stream.addTrack(output.stream.getAudioTracks()[0]!);
				}
				if (wanted.video) {
					const canvas = document.createElement('canvas');
					[canvas.width, canvas.height] = [320, 180];
					const g = canvas.getContext('2d')!;
					const track = canvas.captureStream(30).getVideoTracks()[0]!;
					const timer = setInterval(() => {
						if (track.readyState === 'ended') return clearInterval(timer);
						g.fillStyle = `hsl(${(performance.now() / 20) % 360} 60% 60%)`;
						g.fillRect(0, 0, 320, 180);
					}, 33);
					stream.addTrack(track);
				}
				for (const track of stream.getTracks()) {
					const settings = track.getSettings();
					const deviceId = id ?? (track.kind === 'audio' ? 'mic-1' : 'cam-1');
					track.getSettings = () => ({ ...settings, deviceId });
					state.tracks.push(track);
				}
				return Promise.resolve(stream);
			};
			// On the prototype: WebKit creates navigator.mediaDevices after init scripts run.
			if (typeof MediaDevices === 'undefined') return;
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: open });
			Object.defineProperty(MediaDevices.prototype, 'enumerateDevices', {
				value: () => Promise.resolve(devices)
			});
		});
		await page.goto('tools/mic-and-camera-test');
		test.skip(
			!(await page.evaluate(() => !!navigator.mediaDevices?.getUserMedia)),
			'No camera API in this build'
		);
	});
	const live = (page: Page) =>
		page.evaluate(
			() =>
				(window as unknown as { media: { tracks: MediaStreamTrack[] } }).media.tracks.filter(
					(t) => t.readyState === 'live'
				).length
		);

	test('hears, records, sees and plays, then turns everything off on leaving @smoke', async ({
		page
	}) => {
		const mic = page.getByRole('region', { name: 'Microphone', exact: true });
		const camera = page.getByRole('region', { name: 'Camera', exact: true });
		expect(await live(page)).toBe(0);
		await button(page, 'Test microphone').click();
		await expect(mic.getByRole('status')).toHaveText('We can hear you.');
		await expect
			.poll(async () => Number(await mic.getByRole('meter').getAttribute('aria-valuenow')))
			.toBeGreaterThan(50);
		// Playwright's Linux WebKit has no recorder: the page says so and the meter still works.
		if (await page.evaluate(() => typeof MediaRecorder !== 'undefined')) {
			await mic.getByRole('button', { name: /^Record 5 seconds/ }).click();
			await expect(mic.getByRole('timer')).toHaveText('4 s left');
			await button(page, 'Stop and listen').click();
			const clip = mic.locator('audio');
			await expect
				.poll(() => clip.evaluate((el: HTMLAudioElement) => el.duration))
				.toBeGreaterThan(0.8);
		} else await expect(mic).toContainText('can’t record a test');

		await button(page, 'Test camera').click();
		await expect(camera).toContainText('320 × 180');
		await expect(camera.getByRole('status')).toHaveText('The camera works.');
		await button(page, 'Left').click();
		const playing = page.getByText('Playing on the left…');
		await expect(playing).toBeAttached();
		// The buttons fade back in when it ends, which isn't the moment to measure their contrast.
		await expect(playing).toHaveCount(0);
		await expectAccessible(page);

		await mic.getByRole('combobox', { name: 'Microphone' }).selectOption({ label: 'Headset' });
		await expect(mic.getByRole('status')).toHaveText('We can hear you.');
		expect(
			await page.evaluate(() =>
				(window as unknown as { media: { asked: unknown[] } }).media.asked.at(-1)
			)
		).toEqual({ audio: { deviceId: { exact: 'mic-2' } } });
		expect(await live(page)).toBe(2);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /^Screen & camera recorder/ })
			.click();
		await expect(page).toHaveURL(/screen-camera-recorder$/);
		await expect.poll(() => live(page)).toBe(0);
	});

	test('explains a blocked permission, and a camera unplugged while on', async ({ page }) => {
		const deny = (name: string) =>
			page.evaluate(
				(name) => ((window as unknown as { media: { deny: string } }).media.deny = name),
				name
			);
		await deny('NotAllowedError');
		await button(page, 'Test camera').click();
		const camera = page.getByRole('region', { name: 'Camera', exact: true });
		await expect(camera.getByRole('alert')).toContainText('Access to the camera was blocked');
		await expect(camera.getByText('How to allow access')).toBeVisible();
		await deny('');
		await button(page, 'Test camera').click();
		await expect(camera.getByRole('status')).toHaveText('The camera works.');
		await page.evaluate(() => {
			const { tracks } = (window as unknown as { media: { tracks: MediaStreamTrack[] } }).media;
			tracks[0]!.stop();
			tracks[0]!.dispatchEvent(new Event('ended'));
		});
		await expect(camera.getByRole('alert')).toContainText('unplugged or turned off');
		await expect(button(page, 'Test camera')).toBeVisible();
	});

	test('another microphone takes over from a broken or missing one, and both turn off out of sight', async ({
		page
	}) => {
		const breaks = (broken: Record<string, string>) =>
			page.evaluate(
				(broken) => Object.assign((window as unknown as { media: object }).media, { broken }),
				broken
			);
		const mic = page.getByRole('region', { name: 'Microphone', exact: true });
		const choice = mic.getByRole('combobox', { name: 'Microphone' });
		await button(page, 'Test microphone').click();
		await breaks({ 'mic-2': 'NotReadableError' });
		await choice.selectOption({ label: 'Headset' });
		await expect(mic.getByRole('alert')).toContainText('in use by another app');
		await choice.selectOption({ label: 'Desk microphone' });
		await button(page, 'Test microphone').click();
		await expect(mic.getByRole('status')).toHaveText('We can hear you.');

		await breaks({});
		await choice.selectOption({ label: 'Headset' });
		await expect(mic.getByRole('status')).toHaveText('We can hear you.');
		await breaks({ 'mic-2': 'OverconstrainedError' });
		await button(page, 'Turn off microphone').click();
		await button(page, 'Test microphone').click();
		await expect(mic.getByRole('status')).toHaveText('We can hear you.');
		await expect(choice).toHaveValue('mic-1');

		await button(page, 'Test camera').click();
		await expect.poll(() => live(page)).toBe(2);
		await page.evaluate(() => {
			Object.defineProperty(document, 'hidden', { configurable: true, value: true });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(page.getByRole('alert')).toHaveText([/turned off/, /turned off/]);
		expect(await live(page)).toBe(0);
	});
});
