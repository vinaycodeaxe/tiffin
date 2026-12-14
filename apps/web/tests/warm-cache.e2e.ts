import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	downloaded,
	expect,
	makeDocx,
	makePdf,
	pdfFile,
	pngFile,
	test,
	textImage
} from './fixtures';
import { fixture } from './formats';
import { external } from './hosting';

// Repeat visits: the browser revalidates what it cached, and the host's 304s must keep the page cross-origin
// isolated and every worker-based tool working. scripts/serve.mjs answers revalidations as Azure does (one
// ETag, bare 304s), so run these against a production build it serves: E2E_BASE_URL=http://localhost:4173/.
// They skip without E2E_BASE_URL; on every push, quality.e2e.ts's returning-visitor tests cover the same
// ground more cheaply. Text to speech and Word to PDF get their engines from the pack host (PACKS_URL): against
// a server on this machine the tests answer it locally (tests/pack-host.ts; Kokoro needs
// `pnpm --filter web models tts-kokoro`), and against the live site run them at most once, as each downloads
// tens of MB.

const media = (name: string) => readFileSync(new URL(`./media/${name}`, import.meta.url));
const upload = (page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) =>
	page.locator('input[type=file]').first().setInputFiles(files);
const resultReady = (page: Page, name = 'Download', timeout = 150_000) =>
	expect(page.getByRole('button', { name, exact: true })).toBeVisible({ timeout });

const FLOWS: Record<string, { path: string; timeout: number; run: (page: Page) => Promise<void> }> =
	{
		'code formatter': {
			path: 'tools/code-formatter-minifier',
			timeout: 120_000,
			run: (page) =>
				expect(page.getByRole('region', { name: 'Result' }).locator('pre')).toContainText(
					'const greet = (name) =>'
				)
		},
		'archive extractor': {
			path: 'tools/extract-rar-7z-tar',
			timeout: 120_000,
			async run(page) {
				await upload(page, [
					{ name: 'bins.rar', mimeType: 'application/vnd.rar', buffer: fixture('rar5.rar') }
				]);
				await expect(page.getByRole('region', { name: 'Archive contents' })).toContainText(
					'4 of 4 files'
				);
				await page.getByRole('button', { name: 'Extract RAR, 7z & TAR', exact: true }).click();
				await resultReady(page, 'Download all (.zip)');
			}
		},
		'PDF to images': {
			path: 'tools/pdf-to-images',
			timeout: 120_000,
			async run(page) {
				await upload(page, [pdfFile('two.pdf', await makePdf(['One', 'Two']))]);
				await page.getByRole('button', { name: 'PDF to images', exact: true }).click();
				await resultReady(page, 'Download all (.zip)');
			}
		},
		'QR scanner': {
			path: 'tools/qr-codes',
			timeout: 120_000,
			async run(page) {
				await page.getByLabel('Link or text').fill('https://example.org/warm-cache');
				const [download] = await Promise.all([
					page.waitForEvent('download'),
					page.getByRole('button', { name: 'PNG' }).click()
				]);
				const png = await downloaded(download);
				await page.getByRole('radio', { name: 'Scan' }).click();
				await upload(page, [{ name: 'code.png', mimeType: 'image/png', buffer: png }]);
				await expect(page.getByText('https://example.org/warm-cache').last()).toBeVisible();
			}
		},
		OCR: {
			path: 'tools/image-to-text-ocr',
			timeout: 300_000,
			async run(page) {
				await upload(page, [pngFile('note.png', await textImage(page, 'HELLO TIFFIN 2025'))]);
				await page.getByRole('button', { name: 'Image to text (OCR)', exact: true }).click();
				await expect(page.getByRole('region', { name: 'Results' })).toContainText(
					/HELLO\s+TIFFIN/i,
					{
						timeout: 200_000
					}
				);
			}
		},
		'video converter': {
			path: 'tools/convert-video-audio',
			timeout: 180_000,
			async run(page) {
				await upload(page, [
					{ name: 'clip.mp4', mimeType: 'video/mp4', buffer: media('clip.mp4') }
				]);
				await page.getByLabel('Convert to').selectOption('mkv');
				await page.getByRole('button', { name: 'Convert video & audio', exact: true }).click();
				await resultReady(page);
			}
		},
		'Word to PDF': {
			path: 'tools/word-to-pdf',
			timeout: 600_000,
			async run(page) {
				await upload(page, [
					{
						name: 'memo.docx',
						mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
						buffer: makeDocx('Warm cache memo')
					}
				]);
				// The first visit downloads the engine; after that it's on the device.
				await page
					.getByRole('button', { name: /^(Download \d+ MB & convert|Word to PDF)$/ })
					.click();
				await resultReady(page, 'Download', 480_000);
			}
		},
		'text to speech': {
			path: 'tools/text-to-speech',
			timeout: 600_000,
			async run(page) {
				await page.getByLabel('Text to read aloud').fill('Hello again.');
				await page.getByRole('button', { name: 'Speak', exact: true }).click();
				await expect(page.getByTestId('speech-audio')).toBeVisible({ timeout: 480_000 });
			}
		}
	};

for (const [name, flow] of Object.entries(FLOWS)) {
	test(`after a reload, the ${name} still works from the warm cache`, async ({ page, guard }) => {
		// WebKit's media controls log their icons as they load, as in media-tools.e2e.ts.
		guard.allow(/Button failed to load, iconName = [\w-]+-placard/);
		test.skip(
			!external,
			'Run against a served production build or a deployed site: set E2E_BASE_URL'
		);
		test.setTimeout(flow.timeout * 2 + 60_000);
		await page.goto(flow.path);
		await flow.run(page);
		await page.waitForLoadState('networkidle');
		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		expect(
			await page.evaluate(() => crossOriginIsolated),
			'cross-origin isolated after a reload'
		).toBe(true);
		await flow.run(page);
	});
}
