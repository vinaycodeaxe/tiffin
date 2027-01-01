import type { Page } from '@playwright/test';
import { media } from './clips';
import { downloaded, expect, stubWorkers, test } from './fixtures';
import { copies } from './storage';

/**
 * Results too large for memory are files in the browser's private storage (src/lib/storage/work-files.ts). Here a clip
 * of 120 KB is large already, because the page takes this for a phone with hardly any memory. WebKit's windows without
 * a profile have no private storage: there the same results are Blobs.
 */
test.use({
	userAgent: 'Mozilla/5.0 (Linux; Android 16; Tiny) AppleWebKit/537.36 (KHTML, like Gecko)',
	// Playwright's stand-in for a worker's code needs this.
	serviceWorkers: 'block'
});

// WebKit's own phone-style video controls can't load their icons in Playwright's build and log it.
test.beforeEach(({ guard }) => guard.allow(/Button failed to load, iconName = [\w-]+-placard/));

const clip = media('clip.mp4');

async function shrink(page: Page, gigabytes: number, inWorkers = '') {
	const code = `Object.defineProperty(Object.getPrototypeOf(navigator), 'deviceMemory', { configurable: true, get: () => ${gigabytes} });`;
	await page.addInitScript(code);
	// Chrome's 2 GB to spare would take a while to write on a slow machine.
	await stubWorkers(
		page,
		`${code} delete Object.getPrototypeOf(navigator).userAgentData; ${inWorkers}`
	);
}
/** Too little for a Blob of 120 KB. */
const TINY = 0.0004;

/** The files in private storage, by folder. Null where there is none. */
const stored = (page: Page) =>
	page.evaluate(async () => {
		const root = await navigator.storage.getDirectory().catch(() => null);
		if (!root) return null;
		const work = await root.getDirectoryHandle('work').catch(() => null);
		const files: Record<string, number> = {};
		if (work)
			for await (const [name, folder] of work.entries()) {
				let count = 0;
				try {
					if (folder.kind === 'directory')
						for await (const file of folder.values()) if (file.kind === 'file') count++;
					files[name] = count;
				} catch {
					// It's just being deleted.
				}
			}
		return files;
	});
const count = async (page: Page) => {
	const folders = await stored(page);
	return folders && Object.values(folders).reduce((n, files) => n + files, 0);
};

async function repackage(page: Page) {
	await page.goto('tools/convert-video-audio');
	await page
		.locator('main input[type=file]')
		.first()
		.setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: clip });
	await page.getByLabel('Convert to').selectOption('mkv');
	await page.getByRole('button', { name: 'Convert video & audio' }).last().click();
}
const ready = (page: Page) => page.getByRole('heading', { name: '1 file ready' });

test('a large result is a file until nothing needs it any more', async ({ page, browserName }) => {
	await shrink(page, browserName === 'chromium' ? TINY : 0.001);
	await repackage(page);
	await expect(ready(page)).toBeVisible();
	const files = await count(page);
	if (browserName === 'chromium') expect(files).toBe(1);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect((await downloaded(download)).length).toBeGreaterThan(100_000);

	// Without the page that made it, the shelf still offers it. The Privacy center lists it, and deletes it.
	await page
		.getByRole('navigation', { name: 'Footer' })
		.getByRole('link', { name: 'Privacy center' })
		.click();
	const row = page.getByRole('listitem').filter({ hasText: 'Copies of files and results' });
	await expect(row).toContainText(files ? /— 1\d\d KB\./ : '— 0 B.');
	expect(await count(page)).toBe(files);
	if (!files) return;
	await row.getByRole('button', { name: 'Clear: Tasks' }).click();
	await expect(row).toContainText('— 0 B.');
	expect(await count(page)).toBe(0);
	await expect(
		page.getByRole('listitem').filter({ hasText: 'files you opened or made' })
	).toContainText('(1, 119 KB)');
});

test('a closed tab’s files go at the next visit, an open one’s stay', async ({
	page,
	context,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'needs private storage');
	await shrink(page, TINY);
	await repackage(page);
	await expect(ready(page)).toBeVisible();
	const [own] = Object.keys((await stored(page))!);
	// One was closed a while ago, one just now, and one has crashed. The last two may still come back.
	await page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		const work = await root.getDirectoryHandle('work');
		for (const tab of ['closed', 'leaving', 'crashed']) {
			const folder = await work.getDirectoryHandle(tab, { create: true });
			await folder.getFileHandle('3-1.mp4', { create: true });
		}
		const until = { closed: Date.now() - 1, leaving: Date.now() + 60_000 };
		const absent = Object.entries(until).map(([tab, until]) => [tab, { until, left: true }]);
		localStorage.setItem('tiffin:work', JSON.stringify(Object.fromEntries(absent)));
	});
	const visit = await context.newPage();
	await visit.clock.install();
	await visit.goto('tools');
	await visit.locator('html[data-ready]').waitFor({ state: 'attached' });
	await visit.clock.runFor(20_000);
	await expect.poll(() => stored(visit)).toEqual({ [own!]: 1, leaving: 1, crashed: 1 });
	// Once it's saved, its files go with the tab. Before that, it could be a refresh.
	await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	await page.close();
	await expect.poll(() => stored(visit)).toEqual({ leaving: 1, crashed: 1 });
});

test('says before the work when there’s no room for the result', async ({ page }) => {
	const none = `Object.defineProperty(navigator.storage, 'getDirectory', { value: () => Promise.reject(new DOMException('No', 'SecurityError')) });`;
	await shrink(page, TINY, none);
	await repackage(page);
	await expect(
		page.getByText(/The new file would be about 1\d\d KB, too large for this browser window\./)
	).toBeVisible();
	await expect(page.getByText(/If it’s a private window, use a normal one\./)).toBeVisible();
	await expect(ready(page)).toHaveCount(0);
});

test.describe('once a tab has left', () => {
	test.use({ serviceWorkers: 'allow' });

	test('the service worker finishes its copies, and deletes its files later unless it’s back by then', async ({
		page,
		context,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'needs private storage');
		await page.goto('tools');
		await page.waitForFunction(() => navigator.serviceWorker.controller);
		// It's still on its way out when the others are deleted.
		const slow = await context.newPage();
		await slow.goto('tools');
		await slow.evaluate(async () => {
			const folder = await (
				await navigator.storage.getDirectory()
			).getDirectoryHandle('work', { create: true });
			await folder.getDirectoryHandle('slow', { create: true });
			void navigator.locks.request('tiffin-work-slow', () => new Promise(() => {}));
			navigator.serviceWorker.controller!.postMessage({ type: 'left', tab: 'slow' });
		});
		await page.evaluate(async () => {
			const root = await navigator.storage.getDirectory();
			const work = await root.getDirectoryHandle('work', { create: true });
			const blob = new Blob(new Array(40).fill(new Uint8Array(2 ** 20)));
			const name = `copy-1-1-${blob.size}`;
			for (const tab of ['closed', 'refreshed']) {
				const folder = await work.getDirectoryHandle(tab, { create: true });
				await folder.getFileHandle('1-1.mp4', { create: true });
				const worker = navigator.serviceWorker.controller!;
				const copy = { type: 'copy', tab, name, blob };
				worker.postMessage(copy, [new MessageChannel().port2]);
				worker.postMessage({ type: 'left', tab });
			}
			// Before the browser can have copied anything.
			location.reload();
		});
		await page.waitForFunction(() => navigator.serviceWorker.controller);
		await page.evaluate(
			() => void navigator.locks.request('tiffin-work-refreshed', () => new Promise(() => {}))
		);
		const both = ['copy-1-1-41943040'];
		await expect.poll(() => copies(page)).toEqual({ closed: both, refreshed: both });
		expect(await stored(page)).toEqual({ closed: 1, refreshed: 1, slow: 0 });
		await expect.poll(() => stored(page), { timeout: 60_000 }).toEqual({ refreshed: 1, slow: 0 });
		await slow.close();
		await expect.poll(() => stored(page), { timeout: 30_000 }).toEqual({ refreshed: 1 });
		await expect.poll(() => copies(page)).toEqual({ refreshed: both });
	});
});
