import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test as base, expect, makePdf, makePng, pdfFile, pngFile } from './fixtures';
import { scriptTools } from './scripted-tools';
import {
	button,
	card,
	compress,
	done,
	files,
	go,
	list,
	photo,
	press,
	results,
	row,
	said,
	share,
	sound,
	stopped
} from './tasks';

/** Like a normal window. In others, as in private ones, WebKit stores no files, and Chromium has little room for them. */
const test = base.extend({
	context: async ({ browserName, playwright }, use, info) => {
		const { launchOptions, ...options } = info.project.use;
		const folder = info.outputPath('profile');
		const context = await playwright[browserName].launchPersistentContext(folder, {
			...launchOptions,
			...(options as object)
		});
		await use(context);
		for (const page of context.pages()) await kept(page, true).catch(() => {});
		await context.close();
	}
});

/** How often the browser has asked. It can't tell a refresh from closing, and that loses tasks. */
const asked = new WeakMap<Page, number>();
base.beforeEach(({ page }) => {
	page.on('dialog', (dialog) => {
		asked.set(page, (asked.get(page) ?? 0) + 1);
		void dialog.accept();
	});
});

const again = 'The page was refreshed, so this step started again.';

/**
 * How many files the open tabs of this test have stored, and whether this one has described its tasks. WebKit has one
 * place for the files of all its profiles, so those of other tests can be there, too.
 */
const kept = (page: Page, remove = false) =>
	page.evaluate(async (remove) => {
		const root = await navigator.storage.getDirectory();
		const work = await root.getDirectoryHandle('work').catch(() => null);
		const { held = [] } = await navigator.locks.query();
		let files = 0;
		for (const { name = '' } of work ? held : []) {
			const tab = name.replace('tiffin-work-', '');
			const folder = await work!.getDirectoryHandle(tab).catch(() => null);
			try {
				if (folder) for await (const _ of folder.keys()) files++;
			} catch {
				// It's just being deleted.
			}
			if (folder && remove) await work!.removeEntry(tab, { recursive: true });
		}
		return { files, described: !!sessionStorage.getItem('tiffin:tasks') };
	}, remove);
const nothing = { files: 0, described: false };

/** Notes whether the page ever looks as if it had no task. */
const watchForEmpty = (page: Page) =>
	page.addInitScript(() => {
		new MutationObserver(() => {
			const drop = document.querySelector('main .drop');
			if (drop?.checkVisibility({ visibilityProperty: true })) window.empty = true;
		}).observe(document, { childList: true, subtree: true, attributes: true });
	});

/** In “Your recipes”: /recipes/run?id=a. */
const saveRecipe = (page: Page) =>
	page.addInitScript(() => {
		const step = (targetKB: number) => ({ tool: 'image.compress', v: 1, params: { targetKB } });
		const recipe = { schema: 'recipe/1', id: 'a', name: 'My small photos' };
		localStorage['tiffin:recipes'] ??= JSON.stringify([
			{ ...recipe, steps: [step(200), step(100)], created: 1, updated: 1, runs: 0, pinned: true }
		]);
	});

/** A page that crashes never gets to say that it goes. Afterwards, its entry in the history is empty in Chrome. */
const crashable = (page: Page) =>
	page.addInitScript(() => {
		for (const name of ['pagehide', 'visibilitychange'])
			addEventListener(name, (event) => window.crash && event.stopImmediatePropagation(), true);
	});
const crash = (page: Page) =>
	page.evaluate(() => {
		window.crash = true;
		history.replaceState(null, '');
	});

test('two tasks go on by themselves, each where it was, and the page shows its own at once', async ({
	page
}) => {
	const tools = await scriptTools(page);
	await watchForEmpty(page);
	await page.goto('tools/compress-image');
	await page.getByRole('radio', { name: '200 KB' }).click();
	await compress(page, tools, 'one.png');
	await press(page, 'Start another task');
	await compress(page, tools, 'two.png');
	await tools.say(1, share(0.5));
	await expect(card(page)).toContainText('50%');
	expect(await page.evaluate(() => window.empty)).toBe(true);

	// Twice in a row, too.
	await page.reload();
	await page.reload();
	expect(asked.get(page)).toBe(2);
	await expect(card(page)).toContainText(again);
	expect(await page.evaluate(() => window.empty)).toBeUndefined();
	await expect(page.getByText('two.png')).toBeVisible();
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task');
	const jobs = await tools.jobs(2);
	expect(jobs.map(({ files }) => files)).toEqual([['one.png'], ['two.png']]);
	expect(jobs.map(({ params }) => params.targetKB)).toEqual([200, 200]);

	await page.goBack();
	await expect(page.getByText('one.png')).toBeVisible();
	await expect(card(page)).toBeVisible();
	await page.goForward();
	await expect(page.getByText('two.png')).toBeVisible();
	await tools.say(1, done('two-small.png'));
	await expect(results(page)).toContainText('two-small.png');
	await tools.say(0, done('one-small.png'));
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 ready');
	await button(page).click();
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(results(page)).toContainText('one-small.png');
});

for (const [what, path, start] of [
	['tool', 'tools/compress-image', 'Compress image'],
	['saved recipe, even a deleted one,', 'recipes/run?id=a', 'Run recipe']
] as const)
	test(`on a slow computer, the page of a ${what} waits for its task`, async ({ page }) => {
		const tools = await scriptTools(page);
		await watchForEmpty(page);
		await saveRecipe(page);
		const gate = { open: () => {}, opened: Promise.resolve() };
		// A service worker would answer by itself.
		await page.addInitScript(() => {
			if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
		});
		await page.route(/\/chunks\/[^/]+\.js$|\/run\/keep\.ts/, async (route) => {
			const response = await route.fetch();
			const text = await response.text();
			// What brings tasks back (keep.ts).
			if (text.includes('tiffin:here')) await gate.opened;
			await route.fulfill({ response, body: text }).catch(() => {});
		});
		await page.goto(path);
		await files(page).setInputFiles(photo('one.png'));
		await press(page, start);
		await tools.say(0, share(0.5));
		await tools.pass(1);
		await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
		await page.evaluate(() => localStorage.setItem('tiffin:recipes', '[]'));

		gate.opened = new Promise((done) => (gate.open = done));
		await page.reload({ waitUntil: 'commit' });
		// After three seconds, the page works without it, but doesn't look empty.
		await page.locator('html[data-ready][data-back]').waitFor({ state: 'attached' });
		await expect(card(page)).toHaveCount(0);
		gate.open();
		await expect(card(page)).toContainText(again);
		await expect(page.getByText('one.png')).toBeVisible();
		await expect(button(page)).toHaveCount(0);
		expect(await page.evaluate(() => window.empty)).toBeUndefined();
		await expect(page.getByText("Can't open this recipe")).toHaveCount(0);
		for (const job of start === 'Run recipe' ? [0, 1] : [0])
			await tools.say(job, done('small.png'));
		await expect(results(page)).toContainText('small.png');
		await expect(page.locator('html[data-back]')).toHaveCount(0);
	});

test('what is over is there as before, and nothing happens twice', async ({ page, isMobile }) => {
	const tools = await scriptTools(page);
	const runs = () =>
		page.evaluate(
			() => (JSON.parse(localStorage['tiffin:stats'] as string) as { runs: number }).runs
		);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await press(page, 'Start another task');
	await compress(page, tools, 'two.png');
	await go(page, isMobile, 'Recipes');
	await tools.say(0, { type: 'log', message: 'It was small already.' });
	await tools.say(0, done('one-small.png'));
	await tools.say(1, { type: 'error', detail: 'It has no colours.', hint: 'Try another one.' });
	const both = "Tasks. 1 ready. That didn't work";
	await expect(button(page)).toHaveAccessibleName(both);
	expect(await runs()).toBe(1);
	await expect.poll(() => kept(page)).toEqual({ files: 3, described: true });

	await page.reload();
	expect(asked.get(page)).toBeUndefined();
	await expect(button(page)).toHaveAccessibleName(both);
	await tools.pass(2);
	await expect(said(page)).toHaveText('');
	expect([await runs(), await tools.jobs(0)]).toEqual([1, []]);
	await button(page).click();
	await expect(list(page)).toContainText('even after a refresh');
	await row(page, 'two.png').getByRole('button', { name: 'Open' }).click();
	await expect(page.getByRole('alert')).toContainText('It has no colours. Try another one.');
	await button(page).click();
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(results(page)).toContainText('one-small.png');
	await page.getByText(/^Finished in/).click();
	await expect(page.getByText('It was small already.')).toBeVisible();
	// The shelf is empty after a refresh, so they can't be there a second time either.
	await press(page, 'Clear');
	await expect(page.getByText(/^Use files from your shelf/)).toHaveCount(0);
});

test('those that waited wait again, in the same order', async ({ page, isMobile }) => {
	await page.addInitScript(() => {
		for (const name of ['hardwareConcurrency', 'deviceMemory'])
			Object.defineProperty(navigator, name, { value: 8 });
	});
	const atOnce = isMobile ? 1 : 2;
	const tools = await scriptTools(page);
	await page.goto('tools/upscale-image');
	for (let i = 0; i < 4; i++) {
		// With a smaller one, this tool takes only a moment.
		const buffer = Buffer.concat([makePng(4, 4), Buffer.alloc(120_000)]);
		await files(page).setInputFiles(pngFile(`${i}.png`, buffer));
		await press(page, 'Upscale image');
		await tools.pass(1);
		await expect(card(page)).toBeVisible();
		if (i < 3) await press(page, 'Start another task');
	}
	await expect(card(page)).toContainText('Waiting for another task');
	await expect.poll(() => kept(page)).toEqual({ files: 4, described: true });

	await page.reload();
	await expect(card(page)).toContainText('Waiting for another task');
	// It hadn't begun yet.
	await expect(card(page)).not.toContainText(again);
	for (let i = 0; i < 4; i++) {
		const begun = Math.min(4, i + atOnce);
		const jobs = await tools.jobs(begun);
		expect(jobs.map(({ files }) => files[0])).toEqual(
			['0.png', '1.png', '2.png', '3.png'].slice(0, begun)
		);
		await tools.say(i, done(`${i}-large.png`));
	}
	await expect(results(page)).toContainText('3-large.png');
});

test('a recipe goes on after its last finished step, and counts once', async ({ page }) => {
	await saveRecipe(page);
	const tools = await scriptTools(page);
	const runs = () =>
		page.evaluate(
			() => (JSON.parse(localStorage['tiffin:recipes'] as string) as { runs: number }[])[0]!.runs
		);
	await page.goto('recipes/run?id=a');
	await files(page).setInputFiles(photo('one.png'));
	await press(page, 'Run recipe');
	await tools.say(0, share(0.5));
	await tools.pass(1);
	await tools.say(0, done('first.png'));
	await tools.say(1, share(0.5));
	await expect(card(page)).toContainText('Step 2 of 2');
	await expect.poll(() => kept(page)).toEqual({ files: 2, described: true });

	await page.reload();
	await expect(card(page)).toContainText('Step 2 of 2');
	await expect(card(page)).toContainText(again);
	const [job] = await tools.jobs(1);
	expect([job!.files, job!.params.targetKB]).toEqual([['first.png'], 100]);
	await tools.say(0, share(0.9));
	await expect(card(page)).toContainText(again);
	await tools.say(0, done('second.png'));
	await expect(results(page)).toContainText('second.png');
	await expect(page.getByText(again)).toHaveCount(0);
	expect([await runs(), await tools.jobs(1)]).toEqual([1, [job]]);
});

/** Only Transcribe keeps how far it is. It has a worker of its own, so another tool stands in for it. */
test('what can go on in the middle does, also after Stop and after a crash', async ({ page }) => {
	const tools = await scriptTools(page);
	await crashable(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await tools.say(0, { type: 'words', lines: [{ at: 1, text: 'Good morning.' }] });
	await tools.say(0, share(0.3));
	await tools.say(0, { type: 'keep', state: { upTo: 30 } });
	await tools.pass(1);
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });

	await page.reload();
	await expect(card(page)).toContainText('30%');
	await expect(card(page)).toContainText('Good morning.');
	await expect(card(page)).not.toContainText(again);
	expect((await tools.jobs(1))[0]!.kept).toEqual({ upTo: 30 });
	await tools.say(0, share(0.6));
	await tools.say(0, { type: 'keep', state: { upTo: 60 } });
	await tools.pass(1);
	await press(page, 'Stop');
	await expect(stopped(page)).toContainText('What’s done is kept.');

	await page.reload();
	await expect(stopped(page)).toContainText('What’s done is kept.');
	expect(await tools.jobs(0)).toEqual([]);
	await press(page, 'Resume');
	expect((await tools.jobs(1))[0]!.kept).toEqual({ upTo: 60 });
	await tools.say(0, { type: 'keep', state: { upTo: 90 } });
	// Nobody has to leave the page for that: it's written down every few seconds.
	await tools.pass(6);
	await crash(page);

	await page.reload();
	await expect(stopped(page)).toContainText('The tool stopped unexpectedly.');
	await expect(stopped(page)).toContainText('What’s done is kept.');
	await press(page, 'Resume');
	expect((await tools.jobs(1))[0]!.kept).toEqual({ upTo: 90 });
});

test('a review waits again, and the ZIP is saved once', async ({ page }) => {
	const tools = await scriptTools(page);
	await page.goto('recipes/product-photo-pack');
	await files(page).setInputFiles([photo('cup.png'), photo('bowl.png')]);
	await press(page, 'Run on 2 files');
	// Two photos, three steps each.
	for (let job = 0; job < 6; job++) await tools.say(job, { type: 'same' });
	const review = page.getByRole('region', { name: 'Files in ZIP' });
	await expect(review).toContainText('ZIP: 2 of 2 photos');
	await tools.pass(1);
	await expect.poll(async () => (await kept(page)).described).toBe(true);

	await page.reload();
	await expect(review).toContainText('ZIP: 2 of 2 photos');
	await press(page, 'Download ZIP');
	const [zip] = await tools.jobs(1);
	expect([zip!.tool, zip!.files]).toEqual(['archive.zip', ['cup.png', 'bowl.png']]);
	const saved: string[] = [];
	page.on('download', (download) => saved.push(download.suggestedFilename()));
	await tools.say(0, done('product-photos.zip', 'application/zip'));
	await expect.poll(() => saved).toEqual(['product-photos.zip']);
	await page.reload();
	await tools.pass(2);
	expect([saved.length, await tools.jobs(0)]).toEqual([1, []]);
});

test('what failed or was stopped after a finished step can still go on', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await page.goto('recipes/podcast-ready-audio');
	for (const [job, name] of [
		[0, 'failed'],
		[2, 'stopped']
	] as const) {
		await files(page).setInputFiles(sound(`${name}.mp3`));
		await press(page, 'Run recipe');
		await tools.say(job, done(`${name}-clean.mp3`, 'audio/mpeg'));
		await tools.jobs(job + 2);
		await tools.pass(2);
		if (name === 'failed') {
			await press(page, 'Start another task');
			await tools.say(1, { type: 'error', detail: 'This sound is silent.', hint: 'Try again.' });
		} else await press(page, 'Stop');
	}
	await expect(stopped(page)).toContainText('Step 1 is safe. stopped-clean.mp3');
	await tools.pass(2);

	await page.reload();
	await expect(stopped(page)).toContainText('Step 1 is safe. stopped-clean.mp3');
	expect(await tools.jobs(0)).toEqual([]);
	await press(page, 'Go on with step 2');
	expect((await tools.jobs(1))[0]!.files).toEqual(['stopped-clean.mp3']);
	// Phones do one at a time. Not a sound, as browsers would try to play it.
	await tools.say(0, done('episode.txt', 'text/plain'));
	await go(page, isMobile, 'Tools');
	await button(page).click();
	await row(page, 'failed.mp3').getByRole('button', { name: 'Open' }).click();
	await expect(stopped(page)).toContainText('This sound is silent.');
	await press(page, 'Try step 2 again');
	expect((await tools.jobs(2))[1]!.files).toEqual(['failed-clean.mp3']);
});

test('after a crash they are stopped, and only go on when somebody wants that', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await crashable(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await go(page, isMobile, 'Recipes');
	await page
		.getByRole('link', { name: /Podcast-ready audio/ })
		.first()
		.click();
	await files(page).setInputFiles(sound('two.mp3'));
	await press(page, 'Run recipe');
	await tools.say(1, done('two-clean.mp3', 'audio/mpeg'));
	await tools.pass(1);
	await expect(card(page)).toContainText('Step 2 of 2');
	await expect.poll(() => kept(page)).toEqual({ files: 3, described: true });
	await crash(page);

	await page.reload();
	await expect(stopped(page)).toContainText('The tool stopped unexpectedly.');
	await expect(stopped(page)).toContainText('Step 1 is safe.');
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task. Stopped');
	await button(page).click();
	await expect(row(page, 'one.png')).toContainText('Stopped');
	await tools.pass(5);
	expect(await tools.jobs(0)).toEqual([]);
	await press(page, 'Go on with step 2');
	expect((await tools.jobs(1))[0]!.files).toEqual(['two-clean.mp3']);
	// It is news until somebody has seen it, as nobody has stopped it.
	await button(page).click();
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(stopped(page)).toContainText('The tool stopped unexpectedly.');
	await press(page, 'Try again');
	expect((await tools.jobs(2))[1]!.files).toEqual(['one.png']);
});

test('a tab that Chrome has put aside is as it was', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'Others don’t do that, or don’t say so');
	const tools = await scriptTools(page);
	await crashable(page);
	await page.addInitScript(() =>
		Object.defineProperty(document, 'wasDiscarded', { value: !!sessionStorage['tiffin:tasks'] })
	);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await press(page, 'Start another task');
	await compress(page, tools, 'two.png');
	await page.waitForFunction(() => sessionStorage.getItem('tiffin:tasks')?.includes('two.png'));
	// The page isn't told.
	await crash(page);
	await page.reload();
	await expect(card(page)).toContainText(again);
	await expect(page.getByText('two.png')).toBeVisible();
	await tools.jobs(1);
	await page.goBack();
	await expect(page.getByText('one.png')).toBeVisible();
});

test('Safari ends pages in the background to save memory, and then they go on by themselves', async ({
	page,
	browserName
}) => {
	const tools = await scriptTools(page);
	await crashable(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	await page.evaluate(() => {
		Object.defineProperty(document, 'hidden', { value: true });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await crash(page);
	await page.reload();
	// Other browsers say so when they do that. There, this is a crash.
	await expect(browserName === 'webkit' ? card(page) : stopped(page)).toBeVisible();
	// In view, it's one in Safari, too.
	await crash(page);
	await page.reload();
	await expect(stopped(page)).toContainText('The tool stopped unexpectedly.');
});

for (const [what, path, start] of [
	[
		'a sample',
		'tools/image-to-svg',
		async (page) => {
			await press(page, 'Try a sample');
			await press(page, 'Image to SVG');
		}
	],
	[
		'a private tool',
		'tools/watermark-page-numbers',
		async (page) => {
			await files(page).setInputFiles(pdfFile('secret.pdf', await makePdf(['One'])));
			await press(page, 'Watermark & page numbers');
		}
	],
	[
		'a password',
		'tools/encrypt-files',
		async (page) => {
			await files(page).setInputFiles(photo('secret.png'));
			await page.getByLabel('Passphrase').fill('correct horse battery staple');
			await press(page, 'Encrypt files');
		}
	]
] satisfies [string, string, (page: Page) => Promise<void>][])
	test(`nothing of ${what} is ever stored, so that is gone`, async ({ page }) => {
		const tools = await scriptTools(page);
		await page.goto(path);
		await start(page);
		await tools.say(0, share(0.1));
		await tools.pass(5);
		await expect(card(page)).toBeVisible();
		expect(await kept(page)).toEqual(nothing);
		await page.reload();
		expect(asked.get(page)).toBe(what === 'a sample' ? undefined : 1);
		await expect(card(page)).toHaveCount(0);
		await expect(button(page)).toHaveCount(0);
		await expect(page.locator('main .drop').first()).toBeVisible();
		expect([await kept(page), await tools.jobs(0)]).toEqual([nothing, []]);
	});

base('in a private window they are gone, as the list says', async ({ page }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await press(page, 'Start another task');
	await button(page).click();
	await tools.pass(2);
	await expect(list(page)).toContainText('Keep this tab open.');
	await expect(list(page)).not.toContainText('even after a refresh');
	await page.reload();
	expect(asked.get(page)).toBe(1);
	await expect(button(page)).toHaveCount(0);
});

test('what nobody needs any more goes at once, and after “Erase everything” nothing comes back', async ({
	page,
	isMobile,
	browserName
}) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	// One that somebody has seen and that took a moment is never stored.
	await compress(page, tools, 'short.png');
	await tools.say(0, done('short-small.png'));
	await expect(results(page)).toBeVisible();
	await tools.pass(4);
	await expect.poll(() => kept(page)).toEqual(nothing);
	await page.reload();
	await expect(page.locator('main .drop')).toBeVisible();

	for (const [job, name] of ['one.png', 'two.png', 'three.png'].entries()) {
		await compress(page, tools, name);
		await press(page, 'Start another task');
		if (job < 2) await tools.say(job, done(`small-${name}`));
	}
	await expect.poll(() => kept(page)).toEqual({ files: 5, described: true });
	await button(page).click();
	await press(page, 'Remove one.png from the list');
	await expect(row(page, 'one.png')).toHaveCount(0);
	await tools.pass(4);
	await expect.poll(() => kept(page)).toEqual({ files: 3, described: true });
	await Promise.all([
		page.waitForEvent('download'),
		row(page, 'two.png').getByRole('button', { name: 'Download' }).click()
	]);
	await page.reload();
	// A downloaded one is in the list until somebody moves on.
	await button(page).click();
	await expect(row(page, 'two.png')).toContainText('1 file ready');
	await go(page, isMobile, 'Recipes');
	await tools.pass(4);
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });

	// That would take the files of other tests in WebKit.
	if (browserName === 'webkit') return;
	const privacy = page.getByRole('contentinfo').getByRole('link', { name: 'Privacy center' });
	await privacy.click();
	const stored = page.getByRole('listitem').filter({ hasText: 'Copies of files and results' });
	await expect(stored).toContainText(/^Tasks — \d+ B\./);
	await stored.getByRole('button', { name: 'Clear: Tasks' }).click();
	await tools.pass(1);
	await press(page, 'Delete for good');
	await expect(button(page)).toHaveCount(0);
	await expect.poll(() => kept(page)).toEqual(nothing);

	await page.goBack();
	await go(page, isMobile, 'Tools');
	await page
		.getByRole('link', { name: /^Compress image/ })
		.first()
		.click();
	await compress(page, tools, 'four.png');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	await privacy.click();
	await press(page, 'Erase everything');
	await tools.pass(1);
	await press(page, 'Erase everything');
	await expect(page.getByText('Everything erased from this browser')).toBeVisible();
	expect(await kept(page)).toEqual(nothing);
	await page.reload();
	await expect(button(page)).toHaveCount(0);
	expect(await kept(page)).toEqual(nothing);
});

test('a run that ends just before a refresh counts once', async ({ page, isMobile }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await go(page, isMobile, 'Recipes');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	await Promise.all([
		page.waitForEvent('load'),
		page.evaluate(async () => {
			// The result can't be stored in between.
			window.Worker = class {
				postMessage() {}
				terminate() {}
			} as never;
			const blob = new Blob(['small'], { type: 'image/png' });
			const file = { name: 'small.png', type: blob.type, blob };
			window.jobs[0]!.reply({ type: 'done', files: [file] });
			for (let i = 0; i < 50; i++) await Promise.resolve();
			location.reload();
		})
	]);
	await tools.say(0, done('small.png'));
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 ready');
	const stats = await page.evaluate(() => localStorage['tiffin:stats'] as string);
	expect(JSON.parse(stats)).toMatchObject({ runs: 1 });
});

test('what Safari can’t read any more while the page goes is no failure', async ({
	page,
	browserName
}) => {
	const tools = await scriptTools(page);
	// iPhones have no such event.
	await page.addInitScript(() =>
		addEventListener('beforeunload', (e) => window.phone && e.stopImmediatePropagation(), true)
	);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	for (const phone of browserName === 'webkit' ? [false, true] : [false]) {
		await Promise.all([
			page.waitForEvent('load'),
			page.evaluate((phone) => {
				window.phone = phone;
				const error = { name: 'NotReadableError', message: 'The I/O read operation failed.' };
				const stop = () => window.jobs[0]!.reply({ type: 'error', error });
				if (phone) stop();
				else addEventListener('beforeunload', () => queueMicrotask(stop));
				setTimeout(() => location.reload(), 100);
			}, phone)
		]);
		await expect(card(page)).toContainText(again);
		await expect(stopped(page)).toHaveCount(0);
		await tools.jobs(1);
	}
	// One that comes while the page stays is one.
	await tools.say(0, { type: 'error', name: 'NotReadableError', message: 'It is gone.' });
	await tools.pass(12);
	await expect(stopped(page)).toContainText('The file can’t be read any more.');
});

test('each tab keeps its own, also one that is a copy of another', async ({ page, context }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });

	// It gets all that the first one has in its session.
	const opened = context.waitForEvent('page');
	await page.evaluate(() => void window.open(location.href));
	const copy = await opened;
	copy.on('dialog', (dialog) => void dialog.accept());
	const others = await scriptTools(copy);
	await copy.reload();
	await copy.locator('html[data-ready]').waitFor();
	await expect(copy.locator('main .drop')).toBeVisible();
	expect((await kept(copy)).described).toBe(false);
	await compress(copy, others, 'two.png');
	await expect.poll(() => kept(copy)).toEqual({ files: 2, described: true });

	for (const [tab, name] of [
		[page, 'one.png'],
		[copy, 'two.png']
	] as const) {
		await tab.reload();
		await tab.locator('html[data-ready]').waitFor();
		await expect(card(tab)).toBeVisible();
		await expect(tab.getByText(name)).toBeVisible();
		await expect(button(tab)).toHaveCount(0);
	}
	expect((await tools.jobs(1))[0]!.files).toEqual(['one.png']);
	expect((await others.jobs(1))[0]!.files).toEqual(['two.png']);
});

test('what another version of Tiffin has written down is no problem', async ({ page }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	for (const change of [
		(text: string) => text.replace('"format":1', '"format":99'),
		(text: string) => text.replaceAll('image.compress', 'image.gone'),
		(text: string) => text.replaceAll('status', 'state'),
		() => '{"tasks":[1]}',
		() => 'x'
	]) {
		const text = await page.evaluate(() => sessionStorage.getItem('tiffin:tasks')!);
		// The page writes once more when it goes.
		await page.evaluate((text) => {
			sessionStorage.setItem('tiffin:tasks', text);
			Storage.prototype.setItem = () => {};
		}, change(text));
		await page.reload();
		await expect(page.locator('main .drop')).toBeVisible();
		await expect(page.getByText('one.png')).toHaveCount(0);
		await expect(button(page)).toHaveCount(0);
		await compress(page, tools, 'one.png');
		await expect.poll(async () => (await kept(page)).described).toBe(true);
	}
});

test('without a connection, too, and the message that it’s done still comes', async ({
	page,
	context,
	browserName,
	isMobile
}) => {
	test.skip(browserName !== 'chromium', 'Only Chromium can empty its HTTP cache for a test');
	const tools = await scriptTools(page);
	await page.addInitScript(() => {
		// Headless browsers have no notifications.
		Object.defineProperty(window, 'Notification', {
			value: { permission: 'default', requestPermission: () => Promise.resolve('granted') }
		});
		ServiceWorkerRegistration.prototype.showNotification = (title, options) => {
			window.told = `${title} | ${options?.body}`;
			return Promise.resolve();
		};
		document.hasFocus = () => false;
	});
	await page.goto('tools/compress-image');
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await compress(page, tools, 'one.png');
	await tools.pass(70);
	// Phones suspend pages in the background, so they don't offer that.
	if (!isMobile) await press(page, 'Tell me when it’s done');
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);
	await page.reload();
	await expect(card(page)).toContainText(again);
	await tools.say(0, done('small.png'));
	await expect(results(page)).toContainText('small.png');
	const told = isMobile ? undefined : '1 file ready | one.png · Compress image';
	await expect.poll(() => page.evaluate(() => window.told)).toBe(told);
});

test('it all stays in the language that somebody uses', async ({ page }) => {
	const hi = JSON.parse(readFileSync('src/lib/i18n/locales/hi.json', 'utf8')) as Record<
		string,
		string
	>;
	await page.addInitScript(() =>
		localStorage.setItem('tiffin:prefs', JSON.stringify({ language: 'hi' }))
	);
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
	await files(page).setInputFiles(photo('one.png'));
	await page.locator('.run button').click();
	await tools.say(0, share(0.5));
	await tools.pass(1);
	await expect.poll(() => kept(page)).toEqual({ files: 1, described: true });
	await page.reload();
	const work = page.getByRole('region', { name: hi['Work in progress'] });
	await expect(work).toContainText(hi[again]!);
	await work.getByRole('button', { name: hi['Start another task'] }).click();
	await page.getByRole('banner').locator('button[aria-controls="task-list"]').click();
	await expect(page.locator('#task-list')).toContainText(
		hi['Tasks go on while you use Tiffin, even after a refresh. Keep this tab open.']!
	);
});

declare global {
	interface Window {
		/** The page has looked as if it had no task. */
		empty?: boolean;
		crash?: boolean;
		phone?: boolean;
		/** The message that a task is over. */
		told?: string;
	}
}
