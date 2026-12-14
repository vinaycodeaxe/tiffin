import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { downloaded, expect, test } from './fixtures';

// WebKit's own phone-style video controls can't load their icons in Playwright's build and log it.
test.beforeEach(({ guard }) => guard.allow(/Button failed to load, iconName = [\w-]+-placard/));

test('records the camera and hands the recording to another tool @smoke', async ({ page }) => {
	// A synthetic camera and microphone (an animated canvas and a tone), so the test needs no devices
	// or OS permissions; everything after capture — MediaRecorder, repackaging, hand-off — is real.
	await page.addInitScript(() => {
		const fake = (c: MediaStreamConstraints): Promise<MediaStream> => {
			const tracks: MediaStreamTrack[] = [];
			if (c.video) {
				const canvas = document.createElement('canvas');
				canvas.width = 320;
				canvas.height = 240;
				const g = canvas.getContext('2d')!;
				let n = 0;
				setInterval(() => {
					g.fillStyle = `hsl(${(n++ * 7) % 360} 70% 50%)`;
					g.fillRect(0, 0, 320, 240);
					g.fillStyle = '#fff';
					g.fillText(String(n), 20, 40);
				}, 1000 / 30);
				tracks.push(...canvas.captureStream(30).getVideoTracks());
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
			return Promise.resolve(new MediaStream(tracks));
		};
		// On the prototype: WebKit creates navigator.mediaDevices after init scripts run.
		if (typeof MediaDevices !== 'undefined')
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: fake });
	});
	await page.goto('tools/screen-camera-recorder');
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
	await page.getByRole('button', { name: 'Record', exact: true }).click();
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
});
