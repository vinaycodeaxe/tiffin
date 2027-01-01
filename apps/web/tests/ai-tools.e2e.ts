import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packsUrl } from '../site.config.js';
import { downloaded, expect, makePng, pngFile, test } from './fixtures';
import { external } from './hosting';

/** The build's separate model host (PACKS_URL on another site), if it has one. */
const packsOrigin = /^https:\/\//.test(packsUrl) ? new URL(packsUrl).origin : null;

/**
 * Whether the site under test can serve a model: a deployed site (E2E_BASE_URL) has its own, and a local
 * build has whatever `pnpm --filter web models` put in static/models.
 */
const hasModel = (path: string) =>
	!!external || existsSync(fileURLToPath(new URL(`../static${path}`, import.meta.url)));

/** A 16-bit mono 24 kHz WAV's length in seconds and its loudest sample. */
function wavStats(wav: Buffer) {
	expect(wav.subarray(0, 4).toString()).toBe('RIFF');
	let peak = 0;
	for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
	return { seconds: (wav.length - 44) / 2 / 24_000, peak };
}

/** Transcribe a WAV with Whisper on this device. */
async function transcribe(page: Page, wav: Buffer) {
	await page.goto('tools/transcribe-audio-video');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([{ name: 'speech.wav', mimeType: 'audio/wav', buffer: wav }]);
	await page.getByRole('radio', { name: 'Text (.txt)' }).click();
	await page.getByRole('button', { name: 'Transcribe audio & video', exact: true }).click();
	return page.getByRole('region', { name: 'Results' });
}

test.describe("Chrome's built-in AI", () => {
	test('translate and summarize explain that they need Chrome where it has no AI @smoke', async ({
		page
	}) => {
		await page.addInitScript(() => {
			for (const name of ['Translator', 'LanguageDetector', 'Summarizer'])
				delete (window as unknown as Record<string, unknown>)[name];
		});
		await page.goto('tools/translate-text');
		await expect(page.getByRole('note')).toContainText('Translation needs Google Chrome.');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles({
				name: 'clip.srt',
				mimeType: 'application/x-subrip',
				buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,500\nनमस्ते दुनिया\n')
			});
		await expect(page.getByLabel('Text to translate')).toHaveValue(/नमस्ते दुनिया/);
		await expect(page.getByText('From clip.srt')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Translate', exact: true })).toBeDisabled();

		await page.goto('tools/summarize-text');
		await expect(page.getByRole('note')).toContainText(
			'Summaries need Google Chrome on a computer.'
		);
		await page.getByLabel('Text to summarize').fill('Some long article text.');
		await expect(page.getByRole('button', { name: 'Summarize', exact: true })).toBeDisabled();
	});

	test("translate and summarize through Chrome's APIs (simulated)", async ({ page }) => {
		await page.addInitScript(() => {
			const w = window as unknown as Record<string, unknown>;
			const ok = <T>(value: T) => Promise.resolve(value);
			w.LanguageDetector = {
				availability: () => ok('available'),
				create: () =>
					ok({ detect: () => ok([{ detectedLanguage: 'hi', confidence: 0.97 }]), destroy() {} })
			};
			w.Translator = {
				availability: () => ok('downloadable'),
				create: (o: { targetLanguage: string; monitor?: (m: unknown) => void }) => {
					o.monitor?.({
						addEventListener: (_: string, l: (e: { loaded: number }) => void) => l({ loaded: 1 })
					});
					return ok({ translate: (t: string) => ok(`${o.targetLanguage}: ${t}`), destroy() {} });
				}
			};
			// Like a summarizer that knows only English: any other language makes it unavailable.
			const english = (o?: { expectedInputLanguages?: string[]; outputLanguage?: string }) =>
				[...(o?.expectedInputLanguages ?? []), o?.outputLanguage ?? 'en'].every((l) => l === 'en');
			w.Summarizer = {
				availability: (o?: { expectedInputLanguages?: string[]; outputLanguage?: string }) =>
					ok(english(o) ? 'available' : 'unavailable'),
				create: (o: { type: string }) =>
					ok({
						inputQuota: 100_000,
						measureInputUsage: (t: string) => ok(t.length),
						summarize: (t: string) => ok(`${o.type} of ${t.split(/\s+/).length} words`),
						destroy() {}
					})
			};
		});
		await page.goto('tools/translate-text');
		await expect(page.getByRole('note')).toHaveCount(0);
		await page.getByLabel('Text to translate').fill('नमस्ते दुनिया');
		await page.getByRole('button', { name: 'Translate', exact: true }).click();
		await expect(page.getByTestId('translation')).toHaveValue('en: नमस्ते दुनिया');
		await expect(page.getByRole('option', { name: 'Detected: Hindi' })).toBeAttached();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		expect(download.suggestedFilename()).toBe('translation.en.txt');
		expect((await downloaded(download)).toString()).toBe('en: नमस्ते दुनिया');
		// The translation keeps its language when "To" changes afterwards, and Swap carries it across.
		await page.getByRole('combobox', { name: /^To\b/ }).selectOption('fr');
		await expect(page.getByTestId('translation')).toHaveAttribute('lang', 'en');
		const [later] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		expect(later.suggestedFilename()).toBe('translation.en.txt');
		await page.getByRole('button', { name: 'Swap languages' }).click();
		await expect(page.getByLabel('Text to translate')).toHaveValue('en: नमस्ते दुनिया');
		await expect(page.getByRole('combobox', { name: /^From\b/ })).toHaveValue('en');
		await expect(page.getByRole('combobox', { name: /^To\b/ })).toHaveValue('hi');
		await expect(page.getByTestId('translation')).toHaveValue('');

		await page.goto('tools/summarize-text');
		await page.getByLabel('Text to summarize').fill('One two three four five.');
		await page.getByRole('radio', { name: 'TL;DR' }).click();
		await page.getByRole('button', { name: 'Summarize', exact: true }).click();
		await expect(page.getByTestId('summary')).toHaveText('tldr of 5 words');
	});
});

test.describe('a model that doesn’t arrive', () => {
	// A service worker would download it where these tests can't see it.
	test.use({ serviceWorkers: 'block' });

	const upscale = async (page: Page) => {
		await page.goto('tools/upscale-image');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('small.png', makePng(40, 30))]);
		await page.getByRole('button', { name: 'Upscale image', exact: true }).click();
	};

	test('is asked for again after a connection that broke, and explained when it’s missing', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
		test.skip(
			!process.env.CI && !hasModel('/models/realesr-general-x4v3.onnx'),
			'Needs the upscaler model locally: pnpm --filter web models'
		);
		let broken = 2;
		let missing = false;
		await page.context().route(/realesr/, (route) => {
			if (missing) return route.fulfill({ status: 404 });
			if (broken-- > 0) return route.abort('connectionreset');
			return route.continue();
		});
		await upscale(page);
		await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible({
			timeout: 100_000
		});
		expect(broken).toBeLessThan(0);

		missing = true;
		// Opening the same address again is like a refresh: it would bring this task back.
		await page.goto('tools');
		await upscale(page);
		const alert = page.getByRole('alert').filter({ hasText: "That didn't work" });
		await expect(alert).toContainText('This tool couldn’t download what it needs.');
		await expect(alert).toContainText('Please try again later.');
	});
});

test.describe('On-device AI models', () => {
	test('upscale an image 2×', async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
		// CI always downloads the model, so there a missing one fails instead.
		test.skip(
			!process.env.CI && !hasModel('/models/realesr-general-x4v3.onnx'),
			'Needs the upscaler model locally: pnpm --filter web models'
		);
		test.setTimeout(120_000);
		await page.goto('tools/upscale-image');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('small.png', makePng(40, 30))]);
		await page.getByRole('button', { name: 'Upscale image', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download', { timeout: 100_000 }),
			page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 100_000 })
		]);
		const out = await downloaded(download);
		expect(out.subarray(1, 4).toString()).toBe('PNG');
		expect([out.readUInt32BE(16), out.readUInt32BE(20)]).toEqual([80, 60]);
	});

	test('speak English and Hindi with Kokoro, save WAVs and transcribe them back', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
		test.skip(
			!!process.env.CI,
			"CI never downloads the 93 MB Kokoro pack; it's tested locally and live"
		);
		test.skip(
			!hasModel('/models/kokoro-82m-v1.0/model_quantized.onnx') ||
				!hasModel('/models/kokoro-82m-v1.0-hindi/voices/hf_alpha.bin'),
			'Needs the Kokoro packs locally: pnpm --filter web models tts-kokoro tts-kokoro-hindi'
		);
		test.setTimeout(600_000);
		await page.goto('tools/text-to-speech');
		// Downloads go through the service worker (offline cache, Privacy center) once it controls the page.
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		await expect(page.getByText(/First use downloads the 88\.6 MB voice model/)).toBeVisible();
		await page.getByLabel('Text to read aloud').fill('Hello world. This is a test.');
		await page.getByRole('combobox', { name: /^Voice/ }).selectOption('am_michael');
		await page.getByRole('button', { name: 'Speak', exact: true }).click();
		await expect(page.getByTestId('speech-audio')).toBeVisible({ timeout: 360_000 });
		await expect(page.getByText(/Michael · 0:0\d · WAV/)).toBeVisible();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download WAV' }).click()
		]);
		expect(download.suggestedFilename()).toBe('speech.michael.wav');
		const wav = await downloaded(download);
		const { seconds, peak } = wavStats(wav);
		expect(seconds).toBeGreaterThan(1);
		expect(seconds).toBeLessThan(6);
		expect(peak).toBeGreaterThan(3000);

		// The result keeps naming the voice that spoke it when the choice changes (here by Hindi text).
		await page.getByLabel('Text to read aloud').fill('नमस्ते');
		await expect(page.getByRole('combobox', { name: /^Voice/ })).toHaveValue('hf_alpha');
		await expect(page.getByText(/Michael · 0:0\d · WAV/)).toBeVisible();
		const [again] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download WAV' }).click()
		]);
		expect(again.suggestedFilename()).toBe('speech.michael.wav');

		if (packsOrigin) {
			// The voice model came from the declared model host: listed as such, not as another site.
			// In-app navigation (the header's privacy meter, on every screen size) keeps this tab's ledger.
			await page.getByRole('link', { name: /Open the Privacy center/ }).click();
			const row = (label: string) =>
				page.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd');
			await expect(row("Models from Tiffin's model host")).toHaveText(
				/^\s*[1-9]\d*\s*· \d+(\.\d)? MB down/
			);
			await expect(row('Requests to other sites')).toHaveText('0');
		}

		// Whisper (also on this device) should hear the same words.
		await expect(await transcribe(page, wav)).toContainText(/hello,? world/i, { timeout: 200_000 });

		// Hindi: Devanagari text picks a Hindi voice (and English text gives the earlier one back); with the
		// model on the device, only the Hindi voices download.
		await page.goto('tools/text-to-speech');
		const text = page.getByLabel('Text to read aloud');
		const voice = page.getByRole('combobox', { name: /^Voice/ });
		const hindi = 'नमस्ते। आज मौसम बहुत अच्छा है।';
		await text.fill(hindi);
		await expect(voice).toHaveValue('hf_alpha');
		await expect(page.getByText('Hindi text, so a Hindi voice.')).toBeVisible();
		await expect(page.getByText(/This voice downloads once \(510 KB\)/)).toBeVisible();
		await text.fill('Hello again.');
		await expect(voice).toHaveValue('af_heart');
		await text.fill(hindi);
		await expect(voice).toHaveValue('hf_alpha');
		await page.getByRole('button', { name: 'Speak', exact: true }).click();
		await expect(page.getByTestId('speech-audio')).toBeVisible({ timeout: 120_000 });
		await expect(page.getByText(/Alpha · 0:0\d · WAV/)).toBeVisible();
		const [hindiDownload] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download WAV' }).click()
		]);
		const hindiWav = await downloaded(hindiDownload);
		const said = wavStats(hindiWav);
		expect(said.seconds).toBeGreaterThan(1.5);
		expect(said.seconds).toBeLessThan(10);
		expect(said.peak).toBeGreaterThan(3000);
		// Whisper hears that it's Hindi. Only its best model can write that down, and CI doesn't have it.
		await transcribe(page, hindiWav);
		const found = page.getByText('Spoken language: Hindi');
		const why = page.locator('summary', { hasText: 'What happened' });
		await expect(found.or(why).first()).toBeVisible({ timeout: 200_000 });
		if (!(await found.isVisible())) await why.click();
		await expect(found).toBeVisible();
	});
});

test('the Privacy center declares the model host the build uses', async ({ page }) => {
	test.skip(!packsOrigin, 'Only for builds whose models come from another site (PACKS_URL)');
	await page.goto('privacy');
	await expect(page.getByText("Models from Tiffin's model host")).toBeVisible();
	await expect(
		page.locator('code', { hasText: `connect-src 'self' ${packsOrigin}` })
	).toBeVisible();
	await expect(
		page.getByText(`AI models from ${new URL(packsOrigin!).host}, the Office engine too`)
	).toBeVisible();
});

test('text to speech gives Hindi text a Hindi voice, and English text the earlier voice back', async ({
	page
}) => {
	await page.goto('tools/text-to-speech');
	const text = page.getByLabel('Text to read aloud');
	const voice = page.getByRole('combobox', { name: /^Voice/ });
	await expect(voice.locator('optgroup[label="Hindi"] option')).toHaveText([
		'Alpha (female)',
		'Beta (female)',
		'Omega (male)',
		'Psi (male)'
	]);
	await voice.selectOption('bm_george');
	await text.fill('नमस्ते, आप कैसे हैं? मैं Google पर search करता हूँ।');
	await expect(voice).toHaveValue('hf_alpha');
	await expect(page.getByText('Hindi text, so a Hindi voice.')).toBeVisible();
	await expect(page.getByText(/First use downloads the 88\.6 MB voice model/)).toBeVisible();
	await text.fill('Back to English.');
	await expect(voice).toHaveValue('bm_george');

	// A voice picked by hand for Hindi text stays while the text is Hindi.
	await text.fill('नमस्ते');
	await voice.selectOption('am_michael');
	await text.fill('नमस्ते दुनिया');
	await expect(voice).toHaveValue('am_michael');
	await expect(page.getByText('Hindi text, so a Hindi voice.')).toHaveCount(0);
});

for (const path of [
	'tools/translate-text',
	'tools/summarize-text',
	'tools/text-to-speech',
	'tools/upscale-image'
]) {
	test(`/${path} has no detectable accessibility violations`, async ({ page }) => {
		await page.goto(path);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(
			results.violations.map(
				(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
			)
		).toEqual([]);
	});
}
