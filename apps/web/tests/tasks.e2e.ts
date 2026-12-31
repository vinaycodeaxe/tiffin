import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { languages, type Locale } from '../src/lib/i18n/languages';
import { downloaded, expect, makePdf, makePng, pdfFile, pngFile, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { scriptTools, type Reply } from './scripted-tools';

/** The task on the page, at work. */
const card = (page: Page) => page.getByRole('region', { name: 'Work in progress' });
const results = (page: Page) => page.getByRole('region', { name: 'Results' });
const stopped = (page: Page) => page.locator('section[aria-labelledby="stopped-h"]');
/** In the header, for the tasks that aren't on this page. */
const button = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Tasks\./ });
const list = (page: Page) => page.getByRole('region', { name: 'Tasks', exact: true });
const row = (page: Page, file: string) =>
	list(page).getByRole('listitem').filter({ hasText: file });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
/** What screen readers hear about tasks that aren't on the page. */
const said = (page: Page) => page.getByRole('banner').locator('[aria-live]');
const files = (page: Page) => page.locator('input[type=file]').first();
async function go(page: Page, isMobile: boolean, name: 'Tools' | 'Recipes') {
	await page
		.getByRole('navigation', { name: isMobile ? 'Quick' : 'Main' })
		.getByRole('link', { name, exact: true })
		.click();
	await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}$`));
}

const photo = (name: string) => pngFile(name, makePng(4, 4));
const sound = (name: string) => ({ name, mimeType: 'audio/mpeg', buffer: Buffer.alloc(3000) });
const done = (name: string, type = 'image/png'): Reply => ({
	type: 'done',
	files: [{ name, type }]
});
const share = (fraction: number): Reply => ({ type: 'progress', fraction });

/** Compresses a photo, which is under way when this returns. */
async function compress(page: Page, tools: Awaited<ReturnType<typeof scriptTools>>, name: string) {
	const job = await page.evaluate(() => window.jobs.length);
	await files(page).setInputFiles(photo(name));
	await press(page, 'Compress image');
	await tools.say(job, share(0.1));
	await tools.pass(1);
	await expect(card(page)).toBeVisible();
	return job;
}

test('goes on in the background when somebody starts another, and Back and Forward lead to both', async ({
	page
}) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await page.getByRole('radio', { name: '200 KB' }).click();
	await expect(button(page)).toHaveCount(0);
	await compress(page, tools, 'one.png');
	await expect(button(page)).toHaveCount(0);

	await press(page, 'Start another task');
	await expect(card(page)).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Choose files' })).toBeFocused();
	await expect(page.getByRole('button', { name: 'Choose files' })).toBeInViewport();
	await expect(page.getByRole('radio', { name: '200 KB' })).toBeChecked();
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task');
	await expect(said(page)).toHaveText('Compress image goes on in the background.');
	await compress(page, tools, 'two.png');

	await page.goBack();
	await expect(card(page)).toBeVisible();
	await expect(page.getByText('one.png')).toBeVisible();
	await button(page).click();
	await expect(list(page).getByRole('listitem')).toHaveCount(1);
	await expect(row(page, 'two.png')).toContainText('Compress image · Working…');
	await page.keyboard.press('Escape');
	await expect(list(page)).toHaveCount(0);
	await expect(button(page)).toBeFocused();

	await page.goForward();
	await expect(page.getByText('two.png')).toBeVisible();
	await tools.say(1, done('two.png'));
	await expect(results(page)).toContainText('1 file ready');
	await tools.pass(1);
	await page.goBack();
	// It has been seen and took a moment, so there is nothing to come back for.
	await expect(button(page)).toHaveCount(0);
	await tools.say(0, done('one.png'));
	await expect(results(page)).toContainText('one.png');
	await page.goForward();
	await expect(results(page)).toContainText('two.png');
});

test('goes on when its page goes, and opens from anywhere the way it was', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await go(page, isMobile, 'Recipes');
	await expect(said(page)).toHaveText('Compress image goes on in the background.');
	await tools.work(0, 0.1, 0.5, 240);
	await expect(button(page)).toHaveAccessibleName(/^Tasks\. 1 task · [45] min$/);
	await expect(page).toHaveTitle(/^Recipes/);
	await button(page).click();
	await expect(row(page, 'one.png')).toContainText(/About [45] min left/);
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(page).toHaveURL(/\/tools\/compress-image$/);
	await expect(card(page)).toContainText('50%');
	await expect(page).toHaveTitle(/^50% · /);
	await expect(card(page)).toBeFocused();
	await expect(button(page)).toHaveCount(0);

	// From another task of the same tool, too.
	await press(page, 'Start another task');
	await compress(page, tools, 'two.png');
	await button(page).click();
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(card(page)).toContainText('50%');
	await expect(page.getByText('one.png')).toBeVisible();
	// It can be used like any other: stopped, cleared and started with something else.
	await tools.pass(1);
	await press(page, 'Stop');
	await tools.pass(1);
	const really = page.getByRole('group', { name: /Stop now\?/ });
	await really.getByRole('button', { name: 'Stop' }).click();
	await press(page, 'Clear');
	await files(page).setInputFiles(photo('three.png'));
	await press(page, 'Compress image');
	expect((await tools.jobs(3))[2]!.files).toEqual(['three.png']);
	await page.goBack();
	await expect(page.getByText('two.png')).toBeVisible();
	await expect(card(page)).toContainText('10%');
});

test('keeps a result that arrives just as somebody leaves', async ({ page }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	// Time stands still, so it's a short task, and all this is the same moment.
	await tools.still();
	await compress(page, tools, 'one.png');
	await tools.say(0, done('one-small.png'));
	await expect(results(page)).toContainText('one-small.png');
	await page.evaluate((name) => {
		const links = document.querySelectorAll<HTMLElement>('nav a');
		[...links].find((link) => link.textContent.trim() === name)!.click();
	}, 'Recipes');
	await tools.flow();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 ready');
});

test('lets a result go once somebody has gone on with it', async ({ page }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await tools.still();
	await compress(page, tools, 'one.png');
	await tools.say(0, done('one-small.png'));
	// However quick they are: they have it now, so it's no news.
	await results(page).locator('.next-chip').first().dispatchEvent('click');
	await tools.flow();
	await expect(page).not.toHaveURL(/compress-image/);
	await expect(page.getByText('one-small.png').first()).toBeVisible();
	await expect(button(page)).toHaveCount(0);
});

test('keeps chosen files while somebody looks after another task', async ({ page, isMobile }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await go(page, isMobile, 'Tools');
	await page
		.getByRole('main')
		.getByRole('link', { name: /^Compress image/ })
		.first()
		.click();
	await files(page).setInputFiles(photo('two.png'));
	await button(page).click();
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(card(page)).toBeVisible();
	await page.goBack();
	await expect(page.getByRole('region', { name: 'Input files' })).toContainText('two.png');
	await expect(card(page)).toHaveCount(0);
	await press(page, 'Compress image');
	expect((await tools.jobs(2))[1]!.files).toEqual(['two.png']);
});

test('says when they are ready, wherever somebody is, and saves from the list', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	for (const name of ['one.png', 'two.png']) {
		await compress(page, tools, name);
		await press(page, 'Start another task');
	}
	await expect(button(page)).toHaveAccessibleName('Tasks. 2 tasks');
	await go(page, isMobile, 'Recipes');
	await tools.say(1, done('two-small.png'));
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task. 1 ready');
	await expect(said(page)).toHaveText('Compress image, two.png: 1 file ready');
	await tools.say(0, done('one-small.png'));
	await expect(button(page)).toHaveAccessibleName('Tasks. 2 ready');

	await button(page).click();
	await expect(row(page, 'one.png')).toContainText('Compress image · 1 file ready');
	const download = page.waitForEvent('download');
	await row(page, 'one.png').getByRole('button', { name: 'Download' }).click();
	expect((await download).suggestedFilename()).toBe('one-small.png');
	expect((await downloaded(await download)).subarray(1, 4).toString()).toBe('PNG');
	await expect(row(page, 'one.png')).toBeVisible();
	// It's on the shelf, too, so nothing asks.
	await row(page, 'two.png').getByRole('button', { name: 'Remove two.png from the list' }).click();
	await expect(row(page, 'two.png')).toHaveCount(0);
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 ready');
	await go(page, isMobile, 'Tools');
	await expect(button(page)).toHaveCount(0);
});

test('stops in the list, but asks when there is work to lose, and says when one has failed', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await press(page, 'Start another task');
	await compress(page, tools, 'two.png');
	await go(page, isMobile, 'Recipes');
	await button(page).click();
	await row(page, 'two.png').getByRole('button', { name: 'Stop' }).click();
	await expect(row(page, 'two.png')).toHaveCount(0);

	await tools.pass(40);
	const one = row(page, 'one.png');
	await one.getByRole('button', { name: 'Stop' }).click();
	await expect(one).toContainText('Stop now? What’s done so far would be lost.');
	await expect(one.getByRole('button', { name: 'Keep going' })).toBeFocused();
	await tools.pass(1);
	await one.getByRole('button', { name: 'Keep going' }).click();
	await expect(one.getByRole('button', { name: 'Stop' })).toBeFocused();

	await tools.say(0, { type: 'error', message: 'x' });
	await expect(one).toContainText("That didn't work");
	await expect(button(page)).toHaveAccessibleName("Tasks. 1 task. That didn't work");
	await expect(said(page)).toHaveText("Compress image, one.png: That didn't work");
	await one.getByRole('button', { name: 'Open' }).click();
	await expect(stopped(page)).toContainText("That didn't work");
	await expect(stopped(page)).toBeFocused();
	await expect(button(page)).toHaveCount(0);
	// Nothing of it is kept, and it has been seen.
	await tools.pass(1);
	await go(page, isMobile, 'Tools');
	await expect(button(page)).toHaveCount(0);
});

test('keeps the finished steps of a recipe that is stopped in the list', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await page.goto('recipes/podcast-ready-audio');
	await files(page).setInputFiles(sound('episode.mp3'));
	await press(page, 'Run recipe');
	await tools.work(0, 0, 0.5, 240);
	await expect(card(page)).toContainText(/About \d min left/);
	await go(page, isMobile, 'Tools');
	// That's the first step's time. Nobody knows the other's yet.
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task');
	await button(page).click();
	await expect(row(page, 'episode.mp3')).toContainText(/Step 1 of 2.· About \d min left/);
	await page.goBack();
	await expect(card(page)).toBeVisible();
	await tools.say(0, done('episode-clean.mp3', 'audio/mpeg'));
	await tools.jobs(2);
	await go(page, isMobile, 'Tools');
	await tools.work(1, 0, 0.5, 240);
	await expect(button(page)).toHaveAccessibleName(/^Tasks\. 1 task · \d min$/);
	await button(page).click();
	const episode = row(page, 'episode.mp3');
	await expect(episode).toContainText(/Step 2 of 2.· About \d min left/);
	await episode.getByRole('button', { name: 'Stop' }).click();
	await expect(episode).toContainText('Stop now? Step 2 isn’t finished. What’s done is kept.');
	await tools.pass(1);
	await episode.getByRole('button', { name: 'Stop' }).click();
	await expect(episode).toContainText('Podcast-ready audio · Stopped');
	await episode.getByRole('button', { name: /^Remove/ }).click();
	await expect(episode).toContainText('What’s done so far would be lost.');
	await tools.pass(1);
	await press(page, 'Cancel');
	await episode.getByRole('button', { name: 'Open' }).click();
	await press(page, 'Go on with step 2');
	expect((await tools.jobs(3))[2]!.files).toEqual(['episode-clean.mp3']);
	// Not a sound: browsers would try to play it.
	await tools.say(2, done('episode.txt', 'text/plain'));
	await expect(results(page)).toContainText('1 file ready');
});

test('waits when enough big tasks are at work, and then starts by itself', async ({
	page,
	isMobile
}) => {
	await page.addInitScript(() => {
		for (const name of ['hardwareConcurrency', 'deviceMemory'])
			Object.defineProperty(navigator, name, { value: 8 });
	});
	const atOnce = isMobile ? 1 : 2;
	const tools = await scriptTools(page);
	await page.goto('tools/upscale-image');
	for (let i = 0; i <= atOnce; i++) {
		// With a smaller one, this tool takes only a moment.
		const buffer = Buffer.concat([makePng(4, 4), Buffer.alloc(120_000)]);
		await files(page).setInputFiles(pngFile(`${i}.png`, buffer));
		await press(page, 'Upscale image');
		await tools.pass(1);
		await expect(card(page)).toBeVisible();
		if (i < atOnce) await press(page, 'Start another task');
	}
	expect(await tools.jobs(atOnce)).toHaveLength(atOnce);
	await expect(card(page)).toContainText('Waiting for another task');
	await expect(card(page)).toContainText('It starts by itself when another task is done.');
	await expect(card(page)).not.toContainText('%');
	await expect(page).toHaveTitle(/^Waiting for another task · /);

	await go(page, isMobile, 'Recipes');
	await button(page).click();
	const last = row(page, `${atOnce}.png`);
	await expect(last).toContainText('Waiting for another task');
	await expect(row(page, '0.png')).toContainText('Working…');
	await tools.say(0, done('0-large.png'));
	await expect(row(page, '0.png')).toContainText('1 file ready');
	expect((await tools.jobs(atOnce + 1)).at(-1)!.files).toEqual([`${atOnce}.png`]);
	await expect(last).toContainText('Working…');
});

test('ends a sample with its page, and leaves nothing behind', async ({ page, isMobile }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/image-to-svg');
	await press(page, 'Try a sample');
	await press(page, 'Image to SVG');
	await tools.say(0, share(0.1));
	await tools.pass(1);
	await expect(card(page)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Start another task' })).toHaveCount(0);
	await go(page, isMobile, 'Recipes');
	await expect(button(page)).toHaveCount(0);
	await page.goBack();
	await expect(page.getByRole('button', { name: 'Try a sample' })).toBeVisible();
});

test('waits in the background for a review of photos, and makes the ZIP there', async ({
	page,
	isMobile
}) => {
	const tools = await scriptTools(page);
	await page.goto('recipes/product-photo-pack');
	await files(page).setInputFiles([photo('cup.png'), photo('bowl.png')]);
	await press(page, 'Run on 2 files');
	await tools.jobs(1);
	await tools.pass(1);
	await go(page, isMobile, 'Tools');
	await button(page).click();
	await expect(row(page, '2 files')).toContainText('Product photo pack · Working…');
	// Two photos, three steps each.
	for (let job = 0; job < 6; job++) await tools.say(job, { type: 'same' });
	await expect(row(page, '2 files')).toContainText('Product photo pack · Review before saving');
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task. Review before saving');
	await expect(said(page)).toHaveText('Product photo pack, 2 files: Review before saving');
	await row(page, '2 files').getByRole('button', { name: 'Open' }).click();
	const review = page.getByRole('region', { name: 'Files in ZIP' });
	await expect(review).toBeFocused();
	await expect(review).toContainText('ZIP: 2 of 2 photos');

	await press(page, 'Download ZIP');
	await tools.jobs(7);
	await go(page, isMobile, 'Tools');
	const download = page.waitForEvent('download');
	await tools.say(6, done('product-photos.zip', 'application/zip'));
	expect((await download).suggestedFilename()).toBe('product-photos.zip');
	// It has saved that by itself, so nothing is left to do.
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 ready');
	await go(page, isMobile, 'Recipes');
	await expect(button(page)).toHaveCount(0);
});

test('opens a recipe the way it was started, whatever has become of the saved one', async ({
	page,
	isMobile
}) => {
	await page.addInitScript(() => {
		const step = (tool: string) => ({ tool, v: 1, params: {} });
		const recipe = (id: string, name: string, ...tools: string[]) => ({
			...{ schema: 'recipe/1', id, name, steps: tools.map(step) },
			...{ created: 1, updated: 1, runs: 0, pinned: true }
		});
		localStorage['tiffin:recipes'] ??= JSON.stringify([
			recipe('a', 'My small photos', 'image.compress', 'image.compress'),
			recipe('b', 'My other photos', 'image.compress')
		]);
	});
	const tools = await scriptTools(page);
	const runs = () =>
		page.evaluate(() =>
			(JSON.parse(localStorage['tiffin:recipes'] as string) as { id: string; runs: number }[]).map(
				({ id, runs }) => `${id}${runs}`
			)
		);
	await page.goto('recipes/run?id=a');
	await files(page).setInputFiles(photo('one.png'));
	await press(page, 'Run recipe');
	await tools.say(0, share(0.5));
	await tools.pass(1);
	await expect(card(page)).toContainText('Step 1 of 2');

	// Straight on to another one, which has the same page.
	const search = isMobile ? page.locator('.tabbar') : page.getByRole('banner');
	await search.getByRole('button', { name: /^Search/ }).click();
	await page.getByRole('combobox').fill('My other photos');
	await page.getByRole('option', { name: /My other photos/ }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('My other photos');
	await expect(card(page)).toHaveCount(0);
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task');
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('My small photos');
	await expect(card(page)).toContainText('Step 1 of 2');

	await go(page, isMobile, 'Recipes');
	const mine = page.getByRole('listitem').filter({ hasText: 'My small photos' });
	await mine.getByRole('button', { name: 'Delete' }).click();
	await expect(mine).toHaveCount(0);
	expect(await runs()).toEqual(['b0']);
	await button(page).click();
	await expect(row(page, 'one.png')).toContainText('My small photos');
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('My small photos');
	await expect(card(page)).toContainText('Step 1 of 2');
	await tools.say(0, done('one-small.png'));
	await tools.say(1, done('one-smaller.png'));
	await expect(results(page)).toContainText('one-smaller.png');
});

test('leads back to a shared recipe, which stays when somebody skips to its content', async ({
	page,
	isMobile
}) => {
	const recipe = { n: 'Photos for Asha', s: [['image.compress', 1, {}]] };
	const code = deflateRawSync(JSON.stringify(recipe)).toString('base64url');
	const tools = await scriptTools(page);
	await page.goto(`recipes/run#r1.${code}`);
	await files(page).setInputFiles(photo('one.png'));
	await press(page, 'Run recipe');
	await tools.say(0, share(0.3));
	await tools.pass(1);
	await page.getByRole('link', { name: 'Skip to content' }).press('Enter');
	await expect(page).toHaveURL(/#main$/);
	await expect(card(page)).toContainText('30%');
	await go(page, isMobile, 'Tools');
	await button(page).click();
	await expect(row(page, 'one.png')).toContainText('Photos for Asha');
	await row(page, 'one.png').getByRole('button', { name: 'Open' }).click();
	await expect(page).toHaveURL(new RegExp(`/recipes/run#r1\\.${code}$`));
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Photos for Asha');
	await expect(card(page)).toContainText('30%');
});

test('speaks the language that somebody uses now', async ({ page, isMobile }) => {
	const de = JSON.parse(readFileSync('src/lib/i18n/locales/de.json', 'utf8')) as Record<
		string,
		string
	>;
	const speak = async (locale: Locale) => {
		await page.getByRole('banner').locator('button[aria-haspopup="dialog"]').press('Enter');
		await page
			.getByRole('dialog')
			.getByRole('button', { name: languages[locale], exact: true })
			.click();
		await expect(page.locator('html')).toHaveAttribute('lang', locale);
	};
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await go(page, isMobile, 'Recipes');
	await speak('de');
	await page.getByRole('banner').locator('button[aria-controls="task-list"]').click();
	const item = page.locator('#task-list').getByRole('listitem');
	await expect(item).toContainText(`${de['Compress image']} · ${de['Working…']}`);
	await item.getByRole('button', { name: de.Open }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(de['Compress image']!);
	await expect(page.getByRole('region', { name: de['Work in progress'] })).toContainText('10%');
	// Here, too, it goes on in another language.
	await speak('en');
	await expect(card(page)).toContainText('10%');
	await expect(card(page)).toContainText('Compress image');
});

test('asks before the tab closes while there is something to lose, on every page', async ({
	page,
	isMobile
}) => {
	const asked: string[] = [];
	page.on('dialog', async (dialog) => {
		asked.push(dialog.type());
		await dialog.dismiss();
	});
	const reload = () => page.evaluate(() => location.reload());
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await reload();
	await expect.poll(() => asked).toEqual(['beforeunload']);
	await go(page, isMobile, 'Recipes');
	expect(asked).toHaveLength(1);
	await reload();
	await expect.poll(() => asked).toHaveLength(2);
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task');
	// The result is on the shelf, so closing loses nothing any more.
	await tools.say(0, done('one-small.png'));
	await expect(button(page)).toHaveAccessibleName(/1 ready/);
	await reload();
	await page.locator('html[data-ready]').waitFor();
	await expect(button(page)).toHaveCount(0);
	expect(asked).toHaveLength(2);
});

test('asks, too, when a release has replaced the code of the next page', async ({
	page,
	guard
}) => {
	guard.allow(/Failed to load resource|dynamically imported module|Importing a module script/);
	const asked: string[] = [];
	page.on('dialog', async (dialog) => {
		asked.push(dialog.type());
		await dialog.dismiss();
	});
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	// Then the next page can only be loaded anew, which would end everything here.
	await page.route('**/_app/version.json', (route) => route.fulfill({ json: { version: 'next' } }));
	await page.route(/\/_app\/immutable\/nodes\//, (route) => route.fulfill({ status: 404 }));
	await page.getByRole('contentinfo').getByRole('link', { name: 'About & licences' }).click();
	await expect.poll(() => asked).toEqual(['beforeunload']);
	await tools.say(0, done('one-small.png'));
	await expect(results(page)).toContainText('one-small.png');
});

test('keeps what a private tool makes to itself, and asks before it goes', async ({
	page,
	isMobile
}) => {
	const asked: string[] = [];
	page.on('dialog', async (dialog) => {
		asked.push(dialog.type());
		await dialog.dismiss();
	});
	const tools = await scriptTools(page);
	await page.goto('tools/watermark-page-numbers');
	await files(page).setInputFiles(pdfFile('secret.pdf', await makePdf(['One'])));
	await press(page, 'Watermark & page numbers');
	await tools.jobs(1);
	await go(page, isMobile, 'Recipes');
	await tools.say(0, { type: 'same' });
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 ready');
	await nothingStored(page, /secret/);
	await page.evaluate(() => location.reload());
	await expect.poll(() => asked).toEqual(['beforeunload']);

	await button(page).click();
	const remove = row(page, 'secret.pdf').getByRole('button', { name: /^Remove/ });
	await remove.click();
	await expect(row(page, 'secret.pdf')).toContainText('What’s done so far would be lost.');
	await tools.pass(1);
	await press(page, 'Cancel');
	const download = page.waitForEvent('download');
	await row(page, 'secret.pdf').getByRole('button', { name: 'Download' }).click();
	expect((await download).suggestedFilename()).toBe('secret.pdf');
	// Now it's nowhere else but on their disk.
	await remove.click();
	await expect(button(page)).toHaveCount(0);
	await page.evaluate(() => location.reload());
	await page.locator('html[data-ready]').waitFor();
	expect(asked).toHaveLength(1);
});

test('goes with everything else that Tiffin has', async ({ page, isMobile }) => {
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy center' }).click();
	await expect(button(page)).toHaveCount(1);
	await press(page, 'Erase everything');
	await expect(page.getByRole('group', { name: 'Erase everything' })).toContainText(
		'This also deletes: Tasks'
	);
	await tools.pass(1);
	await press(page, 'Erase everything');
	await expect(button(page)).toHaveCount(0);
	await expect(page.getByText('Everything erased from this browser')).toBeVisible();
	await go(page, isMobile, 'Tools');
	await expect(button(page)).toHaveCount(0);
});

test('goes when its large result is cleared', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'WebKit’s windows without a profile have no such storage');
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await press(page, 'Start another task');
	await compress(page, tools, 'two.png');
	await press(page, 'Start another task');
	await tools.say(0, { type: 'large', name: 'one.txt', mime: 'text/plain', text: 'large' });
	await tools.say(1, done('two-small.png'));
	await expect(button(page)).toHaveAccessibleName('Tasks. 2 ready');
	await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy center' }).click();
	const large = page.getByRole('listitem').filter({ hasText: 'Large results' });
	await large.getByRole('button', { name: 'Clear: Large results' }).click();
	await expect(large).toContainText('— 0 B.');
	await button(page).click();
	await expect(list(page).getByRole('listitem')).toHaveCount(1);
	await expect(row(page, 'two.png')).toBeVisible();
});

test('files dropped beside a drop zone never take the place of the page with its tasks', async ({
	page,
	isMobile
}) => {
	const drop = (selector: string) =>
		page.locator(selector).evaluate((target, png) => {
			const dataTransfer = new DataTransfer();
			const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
			dataTransfer.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
			const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
			return target.dispatchEvent(event) ? 'opens in the tab' : 'stays';
		}, makePng(4, 4).toString('base64'));
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	expect(await drop('footer.foot')).toBe('opens in the tab');
	await compress(page, tools, 'one.png');
	await go(page, isMobile, 'Tools');
	expect(await drop('footer.foot')).toBe('stays');
	await page
		.getByRole('main')
		.getByRole('link', { name: /^Compress image/ })
		.first()
		.click();
	expect(await drop('main .drop')).toBe('stays');
	await expect(page.getByRole('region', { name: 'Input files' })).toContainText('dropped.png');
});

test('a new version waits until the tasks are over, also when another tab has accepted it', async ({
	page,
	isMobile
}) => {
	await page.addInitScript(() => {
		const events = new EventTarget();
		const worker = (name: string) => ({ name, postMessage: () => {} });
		const next = worker('next');
		const container = Object.assign(events, {
			controller: worker('now'),
			ready: new Promise(() => {}),
			register: () => Promise.resolve(Object.assign(new EventTarget(), { waiting: next }))
		});
		Object.defineProperty(navigator, 'serviceWorker', { value: container });
		// Another tab lets the new version take over, for this one too.
		addEventListener('test:accept', () => {
			container.controller = next;
			events.dispatchEvent(new Event('controllerchange'));
		});
	});
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	const offer = page.getByText('A new version of Tiffin is ready.');
	await expect(offer).toBeVisible();
	await compress(page, tools, 'one.png');
	await expect(offer).toHaveCount(0);
	await go(page, isMobile, 'Recipes');
	await page.evaluate(() => dispatchEvent(new Event('test:accept')));
	await tools.say(0, share(0.6));
	await expect(button(page)).toHaveAccessibleName('Tasks. 1 task');
	await expect(offer).toHaveCount(0);
	await tools.say(0, done('one.png'));
	await expect(button(page)).toHaveAccessibleName(/1 ready/);
	await expect(offer).toBeVisible();
	await Promise.all([page.waitForEvent('load'), press(page, 'Refresh')]);
	await expect(button(page)).toHaveCount(0);
});

test('a click on the message that one is ready opens it in the tab that has it', async ({
	page,
	context,
	browserName,
	isMobile
}) => {
	test.skip(
		browserName !== 'chromium' || isMobile,
		'Only here can a test reach the service worker'
	);
	await page.addInitScript(() => {
		// Headless browsers have no notifications.
		Object.defineProperty(window, 'Notification', {
			value: { permission: 'default', requestPermission: () => Promise.resolve('granted') }
		});
		Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', {
			value(title: string, { body, data }: NotificationOptions) {
				Object.assign(window, { told: { text: `${title} | ${body}`, data: data as unknown } });
				return Promise.resolve();
			}
		});
		document.hasFocus = () => false;
	});
	await page.goto('tools/compress-image');
	await page.waitForFunction(() => navigator.serviceWorker.controller);
	const tools = await scriptTools(page);
	await page.goto('tools/compress-image');
	await compress(page, tools, 'one.png');
	await tools.pass(70);
	await press(page, 'Tell me when it’s done');
	await go(page, isMobile, 'Recipes');
	await tools.say(0, done('one-small.png'));
	await page.waitForFunction(() => 'told' in window);
	const { text, data } = await page.evaluate(
		() => (window as unknown as { told: { text: string; data: unknown } }).told
	);
	expect(text).toBe('1 file ready | one.png · Compress image');

	// The tab used last isn't the one that has it.
	const other = await context.newPage();
	await other.goto('tools');
	const [worker] = context.serviceWorkers();
	const focused = await worker!.evaluate(async (data) => {
		let last = '';
		// Browsers allow it only after a real click.
		WindowClient.prototype.focus = function () {
			last = this.url;
			return Promise.resolve(this);
		};
		let over: Promise<unknown> = Promise.resolve();
		const event = Object.assign(new Event('notificationclick'), {
			notification: { data, close: () => {} },
			waitUntil: (work: Promise<unknown>) => (over = work)
		});
		dispatchEvent(event);
		await over;
		return last;
	}, data);
	// By then it may have opened the task.
	expect(focused).toMatch(/\/(recipes|tools\/compress-image)$/);
	await expect(page).toHaveURL(/\/tools\/compress-image$/);
	await expect(results(page)).toContainText('one-small.png');
	await expect(other).toHaveURL(/\/tools$/);
});

test.describe('on a small phone', () => {
	test.use({ viewport: { width: 320, height: 640 } });
	// The longest words, and a language that runs from right to left.
	for (const language of ['ru', 'ur'])
		test(`has room for the button and for every kind of row (${language})`, async ({ page }) => {
			await page.addInitScript((language) => {
				localStorage.setItem('tiffin:prefs', JSON.stringify({ language, theme: 'light' }));
			}, language);
			const tools = await scriptTools(page);
			await page.goto('tools/compress-image');
			await expect(page.locator('html')).toHaveAttribute('lang', language);
			const ends: (Reply | undefined)[] = [
				{ type: 'error', message: 'x' },
				done('two.png'),
				undefined
			];
			for (const [job, end] of ends.entries()) {
				await files(page).setInputFiles(photo(`${job}.png`));
				await page.locator('.run button').click();
				await tools.jobs(job + 1);
				await tools.pass(1);
				await page.locator('.work footer button').click();
				await expect(page.locator('main .drop')).toBeVisible();
				if (end) await tools.say(job, end);
			}
			await tools.pass(40);

			// The home page has one more button up there.
			const header = page.getByRole('banner');
			await header.getByRole('link').first().click();
			await expect(page).not.toHaveURL(/compress-image/);
			const open = header.locator('button[aria-controls="task-list"]');
			await expect(open).toBeInViewport({ ratio: 1 });
			expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
			await page.goBack();
			await open.click();
			const tasks = page.locator('#task-list');
			await expect(tasks.getByRole('listitem')).toHaveCount(3);
			await layout(page);
			await tasks.getByRole('listitem').last().getByRole('button').last().click();
			await expect(tasks.locator('.ask')).toBeInViewport({ ratio: 0.95 });
			await layout(page);
			const [end, top] = await page.evaluate(() =>
				['#task-list', '.tabbar'].map((of) => document.querySelector(of)!.getBoundingClientRect())
			);
			expect(end!.bottom).toBeLessThanOrEqual(top!.top);
		});
});
