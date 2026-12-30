import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { packFileUrl } from '../../../packages/tools/src/lib/packs';
import { packsUrl } from '../site.config.js';
import { captureClipboard, expect, inReach, makePdf, pdfFile, test } from './fixtures';
import { vendorFile } from './hosting';
import { layout } from './layout';
import { scriptTools, type Reply, type Text } from './scripted-tools';

const card = (page: Page) => page.getByRole('region', { name: 'Work in progress' });
const stopped = (page: Page) => page.locator('section[aria-labelledby="stopped-h"]');
const steps = (page: Page) =>
	page.getByRole('list', { name: 'Recipe steps' }).getByRole('listitem');
const results = (page: Page) => page.getByRole('region', { name: 'Results' });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

const episode = { name: 'episode.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(3000) };
const done = (name: string, type = 'audio/mpeg'): Reply => ({
	type: 'done',
	files: [{ name, type }]
});
const quiet = done('episode-clean.mp3');
const ready = done('episode.txt', 'text/plain');

/** What a tool does and where it is, the way long-running tools say it. */
const doing = (what: Text, count: string, total: string): Text => ({
	source: '{what} · {where}',
	values: { what, where: { source: '{count} of {total}', values: { count, total } } }
});

/** Two steps, both in a worker: reduce the noise, then even out the sound. Time stands still from the start on. */
async function start(page: Page, files: (typeof episode)[] = [episode]) {
	const tools = await scriptTools(page);
	await page.goto('recipes/podcast-ready-audio');
	await page.locator('input[type=file]').first().setInputFiles(files);
	await tools.still();
	await press(page, files.length > 1 ? `Run on ${files.length} files` : 'Run recipe');
	await tools.jobs(1);
	return tools;
}

async function openNotes(summary: Locator) {
	await summary.click();
	return summary.locator('xpath=..').getByRole('listitem');
}

test('says what it does, how long that still takes, what comes next and how it went', async ({
	page,
	isMobile
}) => {
	const { jobs, say, pass, work } = await start(page);
	const title = await page.title();
	/** On phones the list of steps makes way for the work. */
	const listed = async (...texts: (string | RegExp)[]) => {
		if (!isMobile) await expect(steps(page)).toContainText(texts);
	};
	await pass(1);
	await expect(card(page)).toContainText('Step 1 of 2 · Remove background noise');
	await expect(page).toHaveTitle(`0% · ${title}`);

	// What comes before the work has a bar of its own.
	await say(0, {
		type: 'progress',
		fraction: 0.25,
		message: doing('Getting the model', '12', '48 MB'),
		stage: 'prepare'
	});
	await expect(card(page)).toContainText('Getting the model · only this once');
	await expect(card(page)).toContainText('12 of 48 MB');
	await expect(page).toHaveTitle(`12 of 48 MB · ${title}`);
	await listed('Preparing…', 'Up next');
	await pass(20);

	// Nobody can tell from the first percent how long it takes.
	const bar = card(page).getByRole('progressbar');
	await work(0, 0, 0.02, 4, doing('Cleaning', '0:20', '20:00'));
	await expect(card(page)).toContainText('Working…');
	await work(0, 0.02, 0.5, 96, doing('Cleaning', '10:00', '20:00'));
	await expect(card(page)).toContainText('Step 1 of 2 · Cleaning');
	await expect(card(page)).toContainText('About 2 min left');
	await expect(card(page)).toContainText('10:00 of 20:00');
	await expect(card(page)).toContainText('Next: Audio converter & ringtone maker');
	await expect(bar).toHaveAttribute('aria-valuenow', '50');
	await expect(bar).toHaveAttribute('aria-valuetext', '50% · About 2 min left');
	await expect(page).toHaveTitle(`50% · About 2 min left · ${title}`);
	await listed('Now', 'Up next');

	await say(0, { type: 'log', message: 'Noise reduced by 12 dB' });
	await say(0, quiet);
	expect((await jobs(2))[1]!.files).toEqual(['episode-clean.mp3']);
	await expect(card(page)).toContainText('Step 2 of 2 · Audio converter & ringtone maker');
	await expect(card(page)).toContainText('Last step');
	await listed(/Done in 2:\d\d/, 'Now');

	await work(1, 0, 0.9, 90, 'Saving');
	await expect(card(page)).toContainText('Less than a minute left');
	await say(1, ready);
	await expect(results(page)).toContainText('1 file ready');
	await expect(card(page)).toHaveCount(0);
	await expect(page).toHaveTitle(title);
	// What a tool found can matter for the result, so it shows right away.
	const finding = page.getByText('Noise reduced by 12 dB');
	await expect(finding).toBeVisible();
	const notes = await openNotes(page.getByText(/Finished in [45] min\. Nothing was uploaded\./));
	await expect(finding).toHaveCount(1);
	await expect(notes).toContainText([
		'Working on 1 file',
		'Step 1/2: Remove background noise',
		/^2:0\d ?Noise reduced by 12 dB$/,
		'Step 2/2: Audio converter & ringtone maker'
	]);
	await expect(notes).toHaveCount(4);
});

test('shows only in the button when it takes less than a moment', async ({ page }) => {
	const { say, pass, still } = await scriptTools(page);
	await page.goto('tools/remove-background-noise');
	await page.locator('input[type=file]').first().setInputFiles(episode);
	await page.evaluate(() => {
		new MutationObserver(() => {
			if (document.querySelector('.work, .run .now')) document.documentElement.dataset.flashed = '';
		}).observe(document.body, { childList: true, subtree: true });
	});
	await still();
	const button = page.getByRole('button', { name: 'Remove background noise', exact: true });
	await button.click();
	await expect(button).toHaveAttribute('aria-busy', 'true');
	await pass(0.9);
	await say(0, ready);
	await expect(results(page)).toBeVisible();
	await pass(2);
	await expect(page.locator('html')).not.toHaveAttribute('data-flashed');
});

test('shows one milestone, in the result from its first moment, and nothing over it', async ({
	page
}) => {
	// Four of them at once: the first run, the first recipe, 100 MB and 1 GB.
	await page.addInitScript(() => {
		localStorage.setItem('tiffin:stats', JSON.stringify({ keptLocal: 2 ** 30 - 1 }));
	});
	const { say, pass } = await start(page);
	await page.evaluate(() => {
		new MutationObserver((_, all) => {
			const card = document.querySelector('.results');
			if (!card) return;
			document.documentElement.dataset.first = `${card.textContent.includes('1 GB kept off')}`;
			all.disconnect();
		}).observe(document.body, { childList: true, subtree: true });
	});
	await say(0, quiet);
	await say(1, ready);
	const line = results(page).getByText('kept off the cloud');
	await expect(line).toHaveText(/^\s*1 GB kept off the cloud\s+Counted only in this browser\.\s*$/);
	await expect(page.locator('html')).toHaveAttribute('data-first', 'true');
	await expect(results(page)).not.toContainText(/First (file|recipe)|100 MB/);
	await expect(page.locator('.toast')).toHaveCount(0);
	await expect(page.locator('p[aria-live]')).not.toContainText('cloud');

	await pass(1);
	await press(page, 'Run again');
	await say(2, quiet);
	await say(3, ready);
	await expect(results(page)).toContainText('1 file ready');
	await expect(line).toHaveCount(0);
});

test('shows a transcript itself, and doesn’t call it a smaller recording', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const { say, flow } = await start(page);
	const words = Array.from({ length: 200 }, (_, i) => `آج ہم روٹی بنانا سیکھیں گے، حصہ ${i}۔`).join(
		'\n'
	);
	await say(0, quiet);
	await say(1, {
		type: 'done',
		files: [
			{ name: 'talk.txt', type: 'text/plain', text: words },
			{ name: 'talk.srt', type: 'application/x-subrip' }
		]
	});
	await flow();
	const box = results(page).getByRole('region', { name: 'talk.txt' });
	await expect(box).toContainText('روٹی بنانا');
	await inReach(box);
	await expect(box).toHaveCSS('direction', 'rtl');
	await expect(box).not.toHaveCSS('font-family', /mono/i);
	await expect(results(page).locator('header')).toHaveText(
		/^\s*2 files ready\s+\d+(\.\d+)? KB\s*$/
	);

	// It scrolls inside, with the keyboard too.
	await box.focus();
	await page.keyboard.press('End');
	await expect
		.poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
		.toBeLessThan(2);
	const copied = await captureClipboard(page);
	await results(page).getByRole('button', { name: 'Copy text' }).click();
	expect(await copied()).toBe(words);
	await layout(page);
});

test('shows the words it hears and the picture it makes', async ({ page }) => {
	const { say, pass } = await start(page);
	await pass(1);
	const words = card(page).getByRole('listitem');
	await say(0, { type: 'words', lines: [{ at: 61, text: 'Welcome back.' }] });
	await expect(words).toHaveText(['1:01 Welcome back.']);
	// Newer words come after them, and a later version of a line takes its place.
	await say(0, {
		type: 'words',
		lines: [
			{ at: 64, text: 'Today we bake' },
			{ at: 67, text: 'some bread,' }
		]
	});
	await say(0, {
		type: 'words',
		lines: [
			{ at: 67, text: 'some bread.' },
			{ at: 3700, text: 'It needs' },
			{ at: 3702, text: 'an hour.' }
		]
	});
	await expect(words).toHaveText(['1:07 some bread.', '1:01:40 It needs', '1:01:42 an hour.']);

	await say(0, { type: 'picture', width: 160, height: 90 });
	await expect(words).toHaveCount(0);
	const picture = card(page).locator('canvas');
	await expect(picture).toHaveJSProperty('width', 160);
	await expect(card(page)).toContainText('This is how it will look');
	await say(0, { type: 'picture', width: 120, height: 90 });
	await expect(picture).toHaveJSProperty('width', 120);
	// The next step has nothing to show yet.
	await say(0, quiet);
	await expect(card(page)).toContainText('Step 2 of 2');
	await expect(picture).toHaveCount(0);
});

test('stops at once, but asks when there is work to lose, and goes on from what is finished', async ({
	page
}) => {
	const { jobs, say, pass, flow, work } = await start(page);
	await pass(5);
	await press(page, 'Stop');
	await expect(page.getByText('Stopped. Nothing was saved.')).toBeVisible();
	await pass(1);
	await press(page, 'Run recipe');
	await jobs(2);

	await work(1, 0, 0.5, 40);
	await press(page, 'Stop');
	const question = page.getByRole('group', { name: /Stop now\?/ });
	await expect(question).toHaveAccessibleName('Stop now? What’s done so far would be lost.');
	await expect(question.getByRole('button', { name: 'Keep going' })).toBeFocused();
	// The second tap of a double tap is no answer.
	await expect(question.getByRole('button', { name: 'Stop' })).toBeDisabled();
	await pass(1);
	await press(page, 'Keep going');
	await expect(question).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeFocused();

	await say(1, quiet);
	await jobs(3);
	await work(2, 0, 0.5, 5);
	await press(page, 'Stop');
	await expect(question).toHaveAccessibleName(
		'Stop now? Step 2 isn’t finished. What’s done is kept.'
	);
	await pass(1);
	await question.getByRole('button', { name: 'Stop' }).click();

	await expect(stopped(page).getByRole('heading', { name: 'Stopped' })).toBeFocused();
	await expect(stopped(page)).toContainText(
		/Step 1 is safe\. episode-clean\.mp3 · Done in 0:[45]\d/
	);
	await expect(steps(page)).toContainText([/Done in 0:[45]\d/, 'Stopped']);
	// What is kept can be lost, too, until it's saved.
	await press(page, 'Clear');
	await expect(page.getByText('What’s done so far would be lost.')).toBeVisible();
	await press(page, 'Cancel');
	const asked: string[] = [];
	page.on('dialog', async (dialog) => {
		asked.push(dialog.message());
		await dialog.dismiss();
	});
	await flow();
	await page.getByRole('link', { name: 'Tiffin — home' }).click();
	await expect.poll(() => asked).toEqual(['What’s done so far would be lost.']);
	const saved = page.waitForEvent('download');
	await press(page, 'Save what’s done');
	expect((await saved).suggestedFilename()).toBe('episode-clean.mp3');

	await press(page, 'Go on with step 2');
	const all = await jobs(4);
	expect(all[3]).toMatchObject({ tool: 'media.audio', files: ['episode-clean.mp3'] });
	await say(3, ready);
	await expect(results(page)).toContainText('1 file ready');
	await expect(stopped(page)).toHaveCount(0);
	await pass(1);
	await press(page, 'Run again');
	expect((await jobs(5))[4]).toMatchObject({ tool: 'media.denoise', files: ['episode.mp3'] });
});

test('says why a step failed, keeps the finished ones and tries only that one again', async ({
	page
}) => {
	const { jobs, say, pass, flow } = await start(page);
	await pass(100);
	await say(0, quiet);
	await jobs(2);
	await pass(3);
	await say(1, { type: 'error', name: 'QuotaExceededError', message: 'No room for 2 GB.' });

	const alert = page.getByRole('alert');
	await expect(alert.getByRole('heading')).toHaveText('Step 2 didn’t finish');
	await expect(alert).toContainText('There isn’t enough free space on this device.');
	await expect(alert).toContainText(/Step 1 is safe\. episode-clean\.mp3 · Done in 1:[45]\d/);
	await expect(alert.getByText('No room for 2 GB.')).toBeHidden();
	const notes = await openNotes(alert.getByText('What happened'));
	await expect(notes.last()).toHaveText(/QuotaExceededError: No room for 2 GB\./);
	await expect(page.getByRole('progressbar')).toHaveCount(0);
	await expect(page.getByText(/Finished in|100%/)).toHaveCount(0);
	await expect(steps(page)).toContainText([/Done in 1:[45]\d/, 'Didn’t finish']);
	await flow();
	await layout(page);

	await press(page, 'Try step 2 again');
	const all = await jobs(3);
	expect(all[2]).toMatchObject({ tool: 'media.audio', files: ['episode-clean.mp3'] });
	await say(2, { type: 'error', detail: 'This sound is silent.', hint: 'Choose another file.' });
	await expect(alert).toContainText('This sound is silent. Choose another file.');
	await pass(1);
	await press(page, 'Start over');
	expect((await jobs(4))[3]).toMatchObject({ tool: 'media.denoise', files: ['episode.mp3'] });
	await say(3, { type: 'error', message: 'e is undefined' });
	// With nothing finished there is nothing to keep.
	await expect(alert.getByRole('heading')).toHaveText('Step 1 didn’t finish');
	await expect(alert).toContainText('Something went wrong.');
	await expect(alert.getByRole('button')).toHaveText(['Try again']);
});

test('counts the files of a batch, and after a stop goes on with the others', async ({ page }) => {
	const files = ['a', 'b', 'c', 'd'].map((name) => ({ ...episode, name: `${name}.mp3` }));
	const { jobs, say, pass } = await start(page, files);
	// Heavy tools take one file at a time, each through all steps.
	await pass(1);
	await expect(card(page)).toContainText('0 of 4 files done');
	await say(0, done('a-clean.mp3'));
	const seen = await jobs(2);
	await say(1, done(seen[1]!.files[0]!));
	await jobs(3);
	await say(2, done('b-clean.mp3'));
	await jobs(4);
	await expect(card(page)).toContainText(/[12] of 4 files done/);
	const through = await page
		.getByRole('region', { name: 'Batch queue' })
		.getByRole('listitem')
		.filter({ hasText: /done/ })
		.count();
	await pass(40);
	await press(page, 'Stop');
	await expect(page.getByRole('group', { name: /Stop now\?/ })).toHaveAccessibleName(
		`Stop now? ${through} of 4 files done. What’s done is kept.`
	);
	await pass(1);
	await page
		.getByRole('group', { name: /Stop now\?/ })
		.getByRole('button')
		.last()
		.click();
	await expect(stopped(page)).toContainText(`${through} of 4 files done.`);
	const before = (await jobs(1)).length;
	await press(page, 'Go on with the other files');
	let next = before;
	// Every other file goes through both steps, and those that are done through none.
	for (; next < before + (4 - through) * 2; next++) {
		await jobs(next + 1);
		await say(next, done(`${next}.mp3`));
	}
	await expect(results(page)).toContainText('4 files ready');
	expect((await jobs(next)).length).toBe(next);
});

test('keeps a finished step that is on the disk until it’s cleared', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'WebKit’s windows without a profile have no such storage');
	const { jobs, say, pass } = await start(page);
	/** What a worker does with a result too large for memory (lib/storage/work-files.ts). */
	await page.evaluate(async () => {
		const { id, tab, reply } = window.jobs[0]!;
		reply({ type: 'disk' });
		const work = await (
			await navigator.storage.getDirectory()
		).getDirectoryHandle('work', { create: true });
		const folder = await work.getDirectoryHandle(tab, { create: true });
		const handle = await folder.getFileHandle(`${id}-1.wav`, { create: true });
		const writer = await handle.createWritable();
		await writer.write('less noise');
		await writer.close();
		const file = { name: 'episode-clean.wav', type: 'audio/wav', blob: await handle.getFile() };
		reply({ type: 'done', files: [file], stored: [handle.name] });
	});
	const stored = () =>
		page.evaluate(async () => {
			const root = await navigator.storage.getDirectory();
			const folder = await (
				await root.getDirectoryHandle('work')
			).getDirectoryHandle(window.jobs[0]!.tab);
			const names: string[] = [];
			for await (const name of folder.keys()) names.push(name);
			return names;
		});
	await jobs(2);
	await say(1, { type: 'error', detail: 'This sound is silent.' });
	await expect(stopped(page)).toContainText('Step 1 is safe. episode-clean.wav');
	// What nobody needs any more goes within seconds.
	await pass(30);
	expect(await stored()).toHaveLength(1);
	await press(page, 'Try step 2 again');
	await jobs(3);
	expect(await page.evaluate(() => window.jobs[2]!.files[0]!.blob.text())).toBe('less noise');
	await say(2, { type: 'error', detail: 'This sound is silent.' });
	await press(page, 'Clear');
	await expect
		.poll(async () => {
			await pass(1);
			return stored();
		})
		.toEqual([]);
});

test('keeps the finished files of a private tool while somebody tries other settings', async ({
	page
}) => {
	const { jobs, say, pass } = await scriptTools(page);
	await page.goto('tools/watermark-page-numbers');
	const pdf = await makePdf(['One']);
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles(['a.pdf', 'b.pdf', 'c.pdf'].map((name) => pdfFile(name, pdf)));
	await press(page, 'Watermark & page numbers · 3 files');
	await jobs(2);
	await say(0, done('a-stamped.pdf', 'application/pdf'));
	const begun = (await jobs(3)).length;
	await pass(40);
	await press(page, 'Stop');
	await pass(1);
	await page
		.getByRole('group', { name: /Stop now\?/ })
		.getByRole('button')
		.last()
		.click();
	const actions = stopped(page).getByRole('button');
	await expect(actions).toHaveText(['Go on with the other files', 'Save what’s done']);

	const place = (name: string) => page.getByRole('radio', { name, exact: true }).click();
	await place('Top right');
	// The other files would look different now.
	await expect(actions).toHaveText(['Save what’s done']);
	await expect(stopped(page)).toContainText('1 of 3 files done.');
	await place('Bottom center');
	await press(page, 'Go on with the other files');
	await jobs(begun + 2);
	for (const [i, name] of ['b', 'c'].entries())
		await say(begun + i, done(`${name}-stamped.pdf`, 'application/pdf'));
	await expect(results(page)).toContainText('3 files ready');
});

test('can’t be lost by accident', async ({ page, isMobile }) => {
	const { say, pass, flow } = await start(page);
	await pass(1);
	await expect(card(page)).toBeVisible();
	for (const name of ['Clear', 'Remove episode.mp3', 'Choose files', 'Save to my recipes'])
		await expect(page.getByRole('button', { name })).toHaveCount(0);
	const refused = await page.evaluate(() => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File(['x'], 'other.mp3', { type: 'audio/mpeg' }));
		const init = { bubbles: true, cancelable: true };
		window.dispatchEvent(new ClipboardEvent('paste', { ...init, clipboardData: dataTransfer }));
		// If the page doesn't take a dropped file, the browser opens it in its place.
		return !document.body.dispatchEvent(new DragEvent('drop', { ...init, dataTransfer }));
	});
	expect(refused).toBe(true);
	await expect(page.getByRole('region', { name: 'Input files' })).toContainText('episode.mp3');

	const asked: string[] = [];
	let answer = false;
	page.on('dialog', async (dialog) => {
		asked.push(dialog.type() === 'confirm' ? dialog.message() : dialog.type());
		await (answer ? dialog.accept() : dialog.dismiss());
	});
	const tools = page
		.getByRole('navigation', { name: isMobile ? 'Quick' : 'Main' })
		.getByRole('link', { name: 'Tools', exact: true });
	await flow();
	await tools.click();
	await expect.poll(() => asked).toEqual(['This is still running. Leave and lose it?']);
	await expect(card(page)).toBeVisible();
	await page.close({ runBeforeUnload: true });
	await expect.poll(() => asked.at(-1)).toBe('beforeunload');
	await say(0, quiet);
	await expect(card(page)).toContainText('Step 2 of 2');
	answer = true;
	await tools.click();
	await expect(page).toHaveURL(/\/tools$/);
	expect(asked).toHaveLength(3);
	// Nothing runs any more, so nothing asks.
	await page.goBack();
	await expect(page.getByRole('button', { name: 'Run recipe' })).toBeVisible();
	expect(asked).toHaveLength(3);
});

test('keeps the screen awake while it works', async ({ page }) => {
	await page.addInitScript(() => {
		let count = 0;
		const awake = (now: string) => void (document.documentElement.dataset.awake = now);
		const lock = { released: false, release: () => Promise.resolve(awake('')) };
		const request = () => {
			awake(String(++count));
			return Promise.resolve(lock);
		};
		Object.defineProperty(navigator, 'wakeLock', { value: { request } });
		// The browser lets go of it when the tab is hidden.
		addEventListener('test:hide', () => (lock.released = true));
	});
	const { say, pass } = await start(page);
	const root = page.locator('html');
	await expect(root).not.toHaveAttribute('data-awake');
	await pass(1);
	await expect(root).toHaveAttribute('data-awake', '1');
	await page.evaluate(() => {
		dispatchEvent(new Event('test:hide'));
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await expect(root).toHaveAttribute('data-awake', '2');
	await say(0, { type: 'error', message: 'x' });
	await expect(root).toHaveAttribute('data-awake', '');
});

test('tells somebody in another tab when it is done, if they asked for that', async ({
	page,
	isMobile
}) => {
	await page.addInitScript(() => {
		const root = () => document.documentElement.dataset;
		// Headless browsers have no notifications.
		const Notification = {
			permission: 'default',
			requestPermission() {
				root().asked = '';
				return Promise.resolve((Notification.permission = 'granted'));
			}
		};
		Object.defineProperty(window, 'Notification', { value: Notification });
		Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', {
			value(title: string, options: NotificationOptions) {
				root().told = `${title} | ${options.body}`;
				return Promise.resolve();
			}
		});
		let hidden = false;
		Object.defineProperty(document, 'hidden', { get: () => hidden });
		addEventListener('test:switch', () => {
			hidden = !hidden;
			document.dispatchEvent(new Event('visibilitychange'));
		});
	});
	const switchTab = () => page.evaluate(() => dispatchEvent(new Event('test:switch')));
	await page.goto('recipes/podcast-ready-audio');
	const title = await page.title();
	await page.waitForFunction(() => navigator.serviceWorker.controller);
	const { jobs, say, pass, work } = await start(page);
	const root = page.locator('html');
	const tell = card(page).getByRole('button', { name: 'Tell me when it’s done' });
	await work(0, 0, 0.4, 20);
	await expect(card(page)).toContainText('Less than a minute left');
	await expect(tell).toHaveCount(0);
	await work(0, 0.4, 0.5, 40);
	await expect(card(page)).toContainText(/About \d min left/);
	if (!isMobile) {
		await expect(root).not.toHaveAttribute('data-asked');
		await tell.click();
		await expect(card(page)).toContainText('You’ll get a message when it’s done.');
		await expect(root).toHaveAttribute('data-asked', '');
	} else await expect(tell).toHaveCount(0);
	await switchTab();
	await say(0, quiet);
	await jobs(2);
	await pass(2);
	await say(1, ready);
	await expect(page).toHaveTitle(`✓ · ${title}`);
	if (!isMobile) await expect(root).toHaveAttribute('data-told', /^1 file ready \| \w/);
	await switchTab();
	await expect(page).toHaveTitle(title);

	// Nobody asks for it this time.
	await root.evaluate((el) => delete el.dataset.told);
	await pass(1);
	await press(page, 'Run again');
	await jobs(3);
	await pass(70);
	await expect(tell).toHaveCount(isMobile ? 0 : 1);
	await switchTab();
	await say(2, { type: 'error', message: 'x' });
	await expect(page).toHaveTitle(`✕ · ${title}`);
	await expect(root).not.toHaveAttribute('data-told');
});

test('reads out the start, each step, every quarter and the end, and nothing else', async ({
	page
}) => {
	// From the beginning, as the first announcement can come while the test is still on its way here.
	await page.addInitScript(() => {
		const heard: string[] = [];
		Object.assign(window, { heard });
		new MutationObserver(() => {
			const text = document.querySelector('p[aria-live]')?.textContent.trim();
			if (text && text !== heard.at(-1)) heard.push(text);
		}).observe(document, { childList: true, characterData: true, subtree: true });
	});
	const { jobs, say, pass, work } = await start(page);
	await pass(1);
	await work(0, 0, 0.99, 400, 'Cleaning');
	await say(0, quiet);
	await jobs(2);
	await work(1, 0, 0.99, 10);
	await say(1, ready);
	await expect(results(page)).toBeVisible();
	expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
		'Step 1 of 2. Remove background noise',
		expect.stringMatching(/^2\d%\. About \d min left$/),
		expect.stringMatching(/^5\d%\. About \d min left$/),
		expect.stringMatching(/^7\d%\. About \d min left$/),
		'Step 2 of 2. Audio converter & ringtone maker',
		'Done'
	]);
	await expect(page.locator('.work [aria-live], .work[aria-live]')).toHaveCount(0);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 320, height: 640 } });
	for (const language of ['en', 'de', 'ur'])
		test(`keeps the time left and Stop in reach (${language})`, async ({ page }) => {
			await page.addInitScript((language) => {
				localStorage.setItem('tiffin:prefs', JSON.stringify({ language, theme: 'light' }));
			}, language);
			const tools = await scriptTools(page);
			await page.goto('recipes/podcast-ready-audio');
			await expect(page.locator('html')).toHaveAttribute('lang', language);
			await page.locator('input[type=file]').first().setInputFiles(episode);
			await page.locator('.run button').click();
			await tools.jobs(1);
			await tools.pass(1);
			await tools.work(0, 0, 0.4, 120, doing('Cleaning', '1:08:00', '2:49:00'));
			await tools.say(0, {
				type: 'words',
				lines: [
					{ at: 4100, text: 'A long sentence that takes more than one line on a small phone.' }
				]
			});
			await expect(page.locator('.chain')).toBeHidden();
			const bar = page.locator('.run');
			await expect(bar).toContainText('40%');
			await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
			await expect(bar).toBeInViewport({ ratio: 1 });
			// It stays clear of the end of the page.
			const [end, top] = await page.evaluate(() => [
				document.querySelector('footer.foot')!.lastElementChild!.getBoundingClientRect().bottom,
				document.querySelector('.run')!.getBoundingClientRect().top
			]);
			expect(end).toBeLessThanOrEqual(top);
			await layout(page);
			await bar.getByRole('button').click();
			await expect(bar.getByRole('button')).toHaveCount(2);
			await layout(page);
			await tools.pass(1);
			await tools.say(0, quiet);
			await tools.jobs(2);
			await bar.getByRole('button').nth(1).click();
			await expect(stopped(page)).toBeInViewport();
			await layout(page);
		});
});

test('lets people choose first what a long run depends on, and a link and a copy keep it', async ({
	page
}) => {
	await page.goto('recipes/auto-caption-video');
	const copied = await captureClipboard(page);
	await expect(steps(page).nth(0).getByLabel('Language')).toHaveValue('auto');
	await press(page, 'Copy recipe link');
	expect(new URL((await copied())!).hash).toBe('');
	// The other model says itself how large it is.
	const note = page.getByRole('main').getByText(/The first run downloads 4\d\.\d MB once\./);
	const model = (name: string) => steps(page).nth(0).getByText(name).click();
	await expect(note.first()).toBeVisible();
	await model('Accurate (');
	await expect(note).toHaveCount(0);
	await model('Fast (');
	await expect(note.first()).toBeVisible();
	await steps(page).nth(0).getByLabel('Language').selectOption('Hindi');
	await steps(page).nth(1).getByText('Large', { exact: true }).click();
	await steps(page).nth(1).getByText('Top', { exact: true }).click();
	await press(page, 'Copy link with settings');
	const { hash } = new URL((await copied())!);
	expect(Object.fromEntries(new URLSearchParams(hash.slice(1)))).toEqual({
		language: 'hindi',
		size: 'large',
		position: 'top'
	});

	await page.goto('recipes/meeting-transcript#language=hindi&size=large');
	await expect(steps(page).getByLabel('Language')).toHaveValue('hindi');
	await page.goto(`recipes/auto-caption-video${hash}`);
	await expect(steps(page).nth(0).getByLabel('Language')).toHaveValue('hindi');
	await expect(steps(page).nth(1).getByRole('radio', { name: 'Large' })).toBeChecked();
	await press(page, 'Save to my recipes');
	await expect(page).toHaveURL(/\/recipes\/run\?id=/);
	await expect(steps(page)).toContainText([/Hindi · Web subtitles/, /Large · Top/]);
});

test('says what the first run downloads only while that isn’t here', async ({
	page,
	baseURL,
	browserName
}) => {
	test.skip(browserName === 'webkit', 'Private WebKit windows forget the cache on a reload');
	const note = page.getByText(/The first run downloads [\d.]+ MB once\./).last();
	const url = (path: string) => new URL(path.slice(1), baseURL).href;
	const packs = JSON.parse(readFileSync('../../packages/tools/src/ai/packs.json', 'utf8')) as {
		id: string;
		files: { path: string }[];
	}[];
	const model = packs.find(({ id }) => id === 'asr-tiny')!;
	const urls = [
		...model.files.map(({ path }) =>
			packFileUrl({ assetUrl: url, packsUrl: packsUrl || undefined }, path)
		),
		url(vendorFile('/vendor/ort/ort-wasm.wasm'))
	];
	const talk = { name: 'talk.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(100) };
	for (const path of ['recipes/auto-caption-video', 'tools/transcribe-audio-video']) {
		await page.goto(path);
		// Everything but the engine, as a download that was cut short leaves it.
		for (const saved of [urls.slice(0, -1), urls]) {
			await page.evaluate(async (urls) => {
				const cache = await caches.open('tiffin-packs-v1');
				for (const url of urls) await cache.put(url, new Response('x'));
			}, saved);
			await page.reload();
			await page.locator('input[type=file]').first().setInputFiles(talk);
			await expect(page.getByRole('region', { name: 'Input files' })).toContainText('talk.mp3');
			if (saved === urls) await expect(note).toBeHidden();
			else await expect(note).toBeVisible();
		}
		await page.evaluate(() => caches.delete('tiffin-packs-v1'));
	}
});
