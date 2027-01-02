import type { Locator, Page } from '@playwright/test';
import { downloaded, expect, overflow, test } from './fixtures';
import { expectAccessible } from './formats';
import { makeWav, wavSamples } from './wav';

const translator = 'tools/morse-code-translator';
const text = (page: Page) => page.getByRole('textbox', { name: 'Text', exact: true });
const code = (page: Page) => page.getByRole('textbox', { name: 'Morse code', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('translates both ways while you type', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto(translator);
	await text(page).pressSequentially('Tea at 5? 茶');
	await expect(code(page)).toHaveValue('- . .- / .- - / ..... ..--.. / [茶]');
	await expect(page.getByText('This tool has no signal for: 茶')).toBeVisible();

	await code(page).press('ControlOrMeta+a');
	await code(page).pressSequentially('.... .. / - .... . .-. . ........-');
	await expect(text(page)).toHaveValue('HI THERE[........-]');
	await expect(page.getByText('No letter has this signal: ........-')).toBeVisible();

	// The alphabet follows the text, and the same signals are other letters in each.
	const alphabet = page.getByLabel('Alphabet');
	await text(page).press('ControlOrMeta+a');
	await text(page).pressSequentially('вода');
	await expect(alphabet).toHaveValue('cyrillic');
	await expect(code(page)).toHaveValue('.-- --- -.. .-');
	await alphabet.selectOption('latin');
	await expect(text(page)).toHaveValue('WODA');

	await page.getByText('All signals').click();
	await expect(page.locator('dl').first()).toContainText('•−');
	expect(await overflow(page)).toBeLessThanOrEqual(0);
	await expectAccessible(page);
});

test('plays a message, saves it, and reads it from the file', async ({ page }) => {
	await page.goto(translator);
	await text(page).pressSequentially('SOS! Tea at 5');
	await button(page, 'Play').click();
	await expect(page.locator('.screen')).toContainText('S');
	await button(page, 'Stop').click();
	await expect(button(page, 'Play')).toBeVisible();

	const pitch = page.getByRole('slider', { name: /^Pitch/ });
	await pitch.focus();
	for (let i = 0; i < 5; i++) await pitch.press('ArrowRight');
	await expect(page.getByText('Pitch of the tone: 650 Hz')).toBeVisible();
	// The light is slow enough not to harm, and the speeds show it.
	const light = page.getByRole('checkbox', { name: 'Light signal' });
	await page.getByText('Light signal', { exact: true }).click();
	await expect(light).toBeChecked();
	await expect(page.getByText('Speed of the letters: 7 words a minute')).toBeVisible();
	await page.getByText('Light signal', { exact: true }).click();
	await expect(page.getByText('Speed of the letters: 15 words a minute')).toBeVisible();
	await expectAccessible(page);

	const [download] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Download WAV').click()
	]);
	expect(download.suggestedFilename()).toBe('morse-code.wav');
	const buffer = await downloaded(download);
	await page.getByText('From a sound', { exact: true }).click();
	// On the right side only, as some recordings have it.
	const { data, rate } = wavSamples(buffer);
	await page.locator('input[type=file]').setInputFiles({
		name: 'recording.wav',
		mimeType: 'audio/wav',
		buffer: makeWav(new Float32Array(data.length), rate, data)
	});
	await expect(page.getByText('SOS! TEA AT 5', { exact: true })).toBeVisible();
	await expect(page.getByText('About 15 words a minute, 650 Hz')).toBeVisible();
	await button(page, 'Try a sample').click();
	await expect(page.getByText('CQ CQ DE TEA HOUSE = KETTLE IS ON K')).toBeVisible();
	await expectAccessible(page);
});

test('listens to the microphone until you stop', async ({ page }) => {
	await page.addInitScript(() => {
		const open = async () => {
			const context = new AudioContext();
			await context.resume();
			const source = context.createOscillator();
			const volume = context.createGain();
			const out = context.createMediaStreamDestination();
			source.frequency.value = 700;
			volume.gain.value = 0;
			source.connect(volume).connect(out);
			source.start();
			let at = context.currentTime + 1;
			for (const mark of '- . .- / .. ... / .-. . .- -.. -.--') {
				const long = mark === '-' ? 0.18 : 0.06;
				if (mark === '.' || mark === '-') {
					volume.gain.setValueAtTime(0.5, at);
					volume.gain.setValueAtTime(0, at + long);
				}
				at += mark === ' ' ? 0.12 : mark === '/' ? 0.16 : long + 0.06;
			}
			(window as unknown as { track: MediaStreamTrack }).track = out.stream.getTracks()[0]!;
			return out.stream;
		};
		// On the prototype: WebKit creates navigator.mediaDevices after init scripts run.
		if (typeof MediaDevices !== 'undefined')
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: open });
	});
	await page.goto(translator);
	test.skip(
		!(await page.evaluate(() => !!navigator.mediaDevices?.getUserMedia)),
		'No microphone API in this build'
	);
	await page.getByText('From a sound', { exact: true }).click();
	// The sample's answer may still be on its way. It's not what the microphone hears.
	await button(page, 'Try a sample').click();
	await button(page, 'Use the microphone').click();
	await expect(page.getByText('Listening.')).toBeVisible();
	await page.waitForTimeout(700);
	await expect(page.getByText('CQ CQ')).toBeHidden();
	await expect(page.getByText('TEA IS READY', { exact: true })).toBeVisible({ timeout: 30_000 });
	await button(page, 'Stop').click();
	expect(
		await page.evaluate(() => (window as unknown as { track: MediaStreamTrack }).track.readyState)
	).toBe('ended');
	await expect(page.getByText('TEA IS READY', { exact: true })).toBeVisible();
});

/** Taps with exact times, however busy the computer is. */
const tap = (key: Locator, signals: string) =>
	key.evaluate((button, signals) => {
		let time = performance.now();
		const send = (type: string) => {
			const event = new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true });
			Object.defineProperty(event, 'timeStamp', { value: time });
			button.dispatchEvent(event);
		};
		for (const mark of signals) {
			if (mark !== ' ') {
				send('keydown');
				time += mark === '-' ? 300 : 100;
				send('keyup');
				time += 100;
			} else time += 200;
		}
	}, signals);

test('reads what you tap, by key and by finger', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto(translator);
	await expect(page.getByRole('checkbox', { name: 'Light signal' })).toBeDisabled();
	await page.getByText('Practise', { exact: true }).click();
	const key = button(page, 'Morse key');
	await tap(key, '- . .');
	await expect(page.getByText('Correct TEE')).toBeVisible();
	await button(page, 'Another word').click();
	await expect(page.getByText('Try this word: MAMA')).toBeVisible();
	await tap(key, '-- .- -- .-');
	await expect(page.getByText('Correct MAMA')).toBeVisible();
	await button(page, 'Clear').click();
	await expect(page.getByText('Try this word: MAMA')).toBeVisible();

	// A real press is short or long, as the computer is busy or not.
	const letter = page.getByRole('paragraph').filter({ hasText: /^[ET]$/ });
	await key.press('Space');
	await expect(letter).toBeVisible();
	await button(page, 'Clear').click();
	await key.click();
	await expect(letter).toBeVisible();
	await expectAccessible(page);
});
