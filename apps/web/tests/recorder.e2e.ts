import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { activeDownloads, downloaded, expect, test } from './fixtures';
import { imagePixels } from './formats';

// WebKit's own phone-style video controls can't load their icons in Playwright's build and log it.
test.beforeEach(({ guard }) => guard.allow(/Button failed to load, iconName = [\w-]+-placard/));

test.beforeEach(async ({ page }) => {
	// A synthetic camera and microphone (an animated canvas and a tone), so the test needs no devices
	// or OS permissions; everything after capture — MediaRecorder, repackaging, hand-off — is real.
	await page.addInitScript(() => {
		const fake = (c: MediaStreamConstraints): Promise<MediaStream> => {
			const log = document.documentElement.dataset;
			log.cameraCalls = String(Number(log.cameraCalls ?? 0) + 1);
			log.askedForAudio = String(!!c.audio);
			const tracks: MediaStreamTrack[] = [];
			if (c.video) {
				const canvas = document.createElement('canvas');
				canvas.width = 320;
				canvas.height = 240;
				const g = canvas.getContext('2d')!;
				let n = 0;
				const video = canvas.captureStream(30).getVideoTracks()[0]!;
				const timer = setInterval(() => {
					if (video.readyState === 'ended') {
						clearInterval(timer);
						log.stopped = String(Number(log.stopped ?? 0) + 1);
						return;
					}
					g.fillStyle = c.audio ? `hsl(${(n++ * 7) % 360} 70% 50%)` : '#e02030';
					g.fillRect(0, 0, 320, 240);
					g.fillStyle = '#fff';
					g.fillText(String(n), 20, 40);
				}, 1000 / 30);
				tracks.push(video);
			}
			if (c.audio) {
				const ac = new AudioContext();
				const osc = ac.createOscillator();
				const dest = ac.createMediaStreamDestination();
				osc.connect(dest);
				osc.start();
				void ac.resume();
				tracks.push(...dest.stream.getAudioTracks());
			}
			const result = new MediaStream(tracks);
			if (log.deferCamera)
				return new Promise((resolve) =>
					window.addEventListener('grant-camera', () => resolve(result), { once: true })
				);
			return Promise.resolve(result);
		};
		// On the prototype: WebKit creates navigator.mediaDevices after init scripts run.
		if (typeof MediaDevices !== 'undefined')
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: fake });
	});
	await page.goto('tools/screen-camera-recorder');
});

test('records the camera and hands the recording to another tool @smoke', async ({ page }) => {
	const canRecord = await page.evaluate(
		() => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
	);
	if (!canRecord) {
		// Some builds (Playwright's Linux WebKit) have no MediaRecorder: the studio says so up front.
		await expect(page.getByRole('alert')).toContainText('This browser can’t record');
		test
			.info()
			.annotations.push({ type: 'no MediaRecorder', description: 'checked the message instead' });
		return;
	}
	await page.getByRole('radio', { name: 'Camera' }).click();
	// Touch screens get a finger-sized microphone option.
	if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
		const mic = await page.getByText('Include my microphone').boundingBox();
		expect(mic!.height).toBeGreaterThanOrEqual(44);
	}
	await page.getByRole('button', { name: 'Start recording', exact: true }).click();
	await expect(page.getByRole('timer', { name: 'Recording time' })).toBeVisible();
	await page.waitForTimeout(2000);
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	const done = page.getByRole('region', { name: 'Your recording' });
	await expect(done).toBeVisible({ timeout: 20_000 });
	// The player has the recording's shape before the video loads (WebKit loads it after showing it), so
	// nothing below it moves under a finger about to tap.
	const trim = done.getByRole('button', { name: /Trim video & audio/ });
	const before = await trim.boundingBox();
	await expect
		.poll(() => done.locator('video').evaluate((v: HTMLVideoElement) => v.readyState))
		.toBeGreaterThan(0);
	expect((await trim.boundingBox())!.y).toBeCloseTo(before!.y, 0);

	const [download] = await Promise.all([
		page.waitForEvent('download'),
		done.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect(download.suggestedFilename()).toMatch(/^recording-[\d-]+\.(webm|mp4)$/);
	const input = new Input({
		source: new BufferSource(await downloaded(download)),
		formats: ALL_FORMATS
	});
	expect(await input.getPrimaryVideoTrack()).not.toBeNull();
	// Browsers write WebM without a duration until it is repackaged; this one knows how long it is.
	expect(await input.computeDuration()).toBeGreaterThan(1.2);

	await done.getByRole('button', { name: /Trim video & audio/ }).click();
	await expect(page).toHaveURL(/\/tools\/trim-video-audio$/);
	await expect(page.getByText(/^recording-.*\.(webm|mp4)$/).first()).toBeVisible();
	// The recorder promises that a recording is saved nowhere until it's downloaded.
	await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy center' }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(0,');
});

test('the voice recorder records only sound', async ({ page }) => {
	await page.goto('tools/voice-recorder');
	const canRecord = await page.evaluate(() => typeof MediaRecorder !== 'undefined');
	test.skip(!canRecord, 'Some builds (Playwright’s Linux WebKit) have no MediaRecorder');
	await expect(page.getByRole('radio')).toHaveCount(0);
	await page.getByRole('button', { name: 'Start voice recording' }).click();
	await expect(page.getByRole('timer')).toContainText('0:01');
	await page.getByRole('button', { name: 'Stop' }).click();
	const recording = page.getByRole('region', { name: 'Result' });
	await expect(recording.locator('audio')).toBeVisible();
	await expect(recording.locator('video')).toHaveCount(0);
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect(file.suggestedFilename()).toMatch(/\.(?:m4a|webm)$/);
	expect((await downloaded(file)).length).toBeGreaterThan(1000);
});

test('opens the camera and captures one PNG only on separate requests, then releases it', async ({
	page
}) => {
	test.skip(!(await page.evaluate(() => !!navigator.mediaDevices?.getUserMedia)), 'No camera API');
	const active = await activeDownloads(page);
	const root = page.locator('html');
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	if (await page.evaluate(() => typeof MediaRecorder !== 'undefined'))
		await page.getByRole('radio', { name: 'Photo' }).click();
	await expect(button('Open camera')).toBeVisible();
	await expect(root).not.toHaveAttribute('data-camera-calls');
	await button('Open camera').click();
	await expect(button('Take photo')).toBeEnabled();
	await expect(root).toHaveAttribute('data-camera-calls', '1');
	await expect(root).toHaveAttribute('data-asked-for-audio', 'false');
	await expect(button('Download photo')).toHaveCount(0);
	await button('Take photo').click();
	await expect(root).toHaveAttribute('data-stopped', '1');
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button('Download photo').click()
	]);
	expect(download.suggestedFilename()).toBe('camera-photo.png');
	const still = await imagePixels(page, await downloaded(download), [[120, 130]]);
	expect(still).toMatchObject({ width: 320, height: 240 });
	expect(still.pixels[0]![0]).toBeGreaterThan(150);
	expect(still.pixels[0]![1]).toBeLessThan(90);
	await button('Clear photo').click();
	await expect.poll(active).toBe(0);
	await expect(page.getByAltText('Captured still')).toHaveCount(0);

	// Late permission after cancelling must not leave a live camera attached.
	await page.evaluate(() => (document.documentElement.dataset.deferCamera = 'yes'));
	await button('Open camera').click();
	await button('Stop camera').click();
	await page.evaluate(() => {
		delete document.documentElement.dataset.deferCamera;
		window.dispatchEvent(new Event('grant-camera'));
	});
	await expect(root).toHaveAttribute('data-stopped', '2');
	await button('Open camera').click();
	await expect(button('Take photo')).toBeEnabled();
	await page
		.getByRole('region', { name: 'Related tools' })
		.getByRole('link', { name: /Screen recording redactor/ })
		.click();
	await expect(button('Choose video')).toBeVisible();
	await expect(root).toHaveAttribute('data-stopped', '3');
	expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
});

test('hands a new camera recording to the redactor without shelving the original', async ({
	page
}) => {
	test.skip(
		!(await page.evaluate(
			() => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
		)),
		'No recorder'
	);
	await page.getByRole('radio', { name: 'Camera' }).click();
	await page.getByRole('button', { name: 'Start recording', exact: true }).click();
	await expect(page.getByRole('timer')).toContainText('0:01');
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await page
		.getByRole('region', { name: 'Your recording' })
		.getByRole('button', { name: /Screen recording redactor/ })
		.click();
	await expect(page).toHaveURL(/\/tools\/screen-recording-redactor$/);
	const add = page.getByRole('button', { name: 'Add cover' });
	const error = page.getByRole('main').getByRole('alert');
	await expect(add.or(error)).toBeVisible();
	if (await error.isVisible()) throw new Error(await error.innerText());
	await add.click();
	await page.getByRole('button', { name: 'Export video' }).click();
	await expect(page.getByRole('region', { name: 'Review output' }).or(error)).toBeVisible();
	if (await error.isVisible()) throw new Error(await error.innerText());
	await expect(page.getByRole('checkbox', { name: /I reviewed/ })).toBeEnabled();
	await page
		.getByRole('navigation', { name: 'Footer' })
		.getByRole('link', { name: 'Privacy center' })
		.click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Shelf' })).toContainText('(0,');
});
