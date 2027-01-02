import { readdirSync, readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { recipes } from '../../../packages/tools/src/recipes';
import { siteUrl } from '../site.config.js';
import { languages, type Locale } from '../src/lib/i18n/languages';
import { starterGuide } from '../src/routes/recipes/[id]/guides.server';
import {
	captureClipboard,
	expect,
	inReach,
	makePdf,
	makePng,
	openMore,
	pdfFile,
	pngFile,
	test
} from './fixtures';
import { expectAccessible } from './formats';

test.use({ serviceWorkers: 'block' });

const messages = (locale: Locale) =>
	JSON.parse(readFileSync(`src/lib/i18n/locales/${locale}.json`, 'utf8')) as Record<string, string>;

async function choose(page: Page, locale: Locale) {
	await page.getByRole('banner').locator('button[aria-haspopup="dialog"]').press('Enter');
	await page.getByRole('button', { name: languages[locale], exact: true }).click();
	await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

async function menu(page: Page) {
	await page.keyboard.press('ControlOrMeta+k');
	const dialog = page.getByRole('dialog');
	const input = dialog.getByRole('combobox');
	await expect(input).toBeFocused();
	await expect(dialog.getByRole('status')).toBeEmpty();
	return async (query: string) => {
		await input.fill(query);
		return (await dialog.getByRole('option').locator('.t').allTextContents()).slice(0, 3);
	};
}

test('all 63 starter headings and 63 card names find their recipe in the first three menu options', async ({
	page
}) => {
	await page.goto('./');
	for (const locale of ['en', 'hi', 'es'] as const) {
		if (locale !== 'en') await choose(page, locale);
		const pack = locale === 'en' ? undefined : messages(locale);
		const label = (key: string) => (pack ? pack[key]! : key);
		const top = await menu(page);
		for (const field of ['name', 'heading'] as const) {
			const missing: string[] = [];
			for (const r of recipes) {
				const query = label(field === 'name' ? r.name : starterGuide(r.id).title);
				if (!(await top(query)).includes(label(r.name))) missing.push(r.id);
			}
			expect.soft(missing, `${locale} ${field}`).toEqual([]);
		}
		await page.keyboard.press('Escape');
	}
});

const tasks = [
	['compress pdf to 200 kb', 'Compress PDF'],
	['photo under 100 kb', 'Compress image'],
	['heic to jpg', 'Convert image'],
	['delete a page from a pdf', 'Organize pages'],
	['make scanned pdf searchable', 'OCR PDF'],
	['remove gps from photos', 'Remove photo metadata'],
	['hide email in screen recording', 'Screen recording redactor'],
	['check photo and signature size', 'Application file checker'],
	['logo to favicons and palette', 'Brand kit from a logo'],
	['merge and compress pdf', 'Email-ready PDF'],
	['make a video under 10 mb', 'Compress video'],
	['clean csv to json', 'CSV → clean JSON']
] as const;
const observed = [
	['duration calculator', 'Duration calculator'],
	['duration calculation', 'Duration calculator'],
	['extract frames from video online free', 'Extract frames from video'],
	['capture stills from video', 'Extract frames from video'],
	['get frames from video', 'Extract frames from video'],
	['reverse percentage calculator', 'Percentage calculator']
] as const;

test('menu finds everyday tasks and observed searches without substituting another format', async ({
	page
}) => {
	await page.goto('./');
	const top = await menu(page);
	for (const [query, title] of tasks) {
		const results = await top(query);
		expect.soft(results[0], query).toBe(title);
		if (query === 'clean csv to json') expect.soft(results).not.toContain('CSV to PDF');
	}
	for (const [query, title] of observed) expect.soft((await top(query))[0], query).toBe(title);
});

test(
	'the directory and keyboard menu distinguish a whole recipe from a single step',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		await page.goto('tools');
		const search = page.getByRole('searchbox');
		const links = page.getByRole('region', { name: 'Search results' }).getByRole('link');
		await search.fill('clean csv to json');
		await expect(links.first()).toHaveAttribute(
			'href',
			new URL('recipes/csv-to-api-json', baseURL).pathname
		);
		await expect(links.first()).toContainText('3 steps');
		await expect(links.filter({ hasText: 'CSV to PDF' })).toHaveCount(0);
		await search.fill('CSV to JSON');
		await expect(links.first()).toContainText('CSV to JSON converter');
		await search.fill('merge and compress PDFs');
		await expect(links.first()).toContainText('Watermark & page numbers');
		const top = await menu(page);
		await top('combine and compress PDFs');
		const selected = page.getByRole('option', { selected: true });
		await expect(selected).toContainText('3 steps');
		await expect(selected).toContainText('number PDFs');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(`${baseURL}recipes/email-ready-pdf`);
		await expect(page.getByRole('list', { name: 'Recipe steps' }).getByRole('link')).toHaveCount(3);
	}
);

test(
	'the menu keeps translated tool paths, shares only the public page and finds the bug report editor',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		const es = messages('es');
		const path = 'es/tools/compress-pdf';
		await page.goto(`${path}?draft=omit#main`);
		const clipboard = await captureClipboard(page);
		const main = page.getByRole('main');
		await main
			.locator('input[type=file]')
			.first()
			.setInputFiles(pdfFile('private.pdf', await makePdf(['Not part of the link'])));
		await main.getByRole('button', { name: es['Compress PDF']!, exact: true }).click();
		await openMore(main);
		await main.getByRole('button', { name: es['Copy public tool link']! }).click();
		expect(await clipboard()).toBe(`${siteUrl}/${path}`);

		const check = await menu(page);
		expect((await check(es['Check application files']!))[0]).toBe(es['Application file checker']);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(`${baseURL}es/tools/application-file-checker`);
		await expect(page.locator('html')).toHaveAttribute('lang', 'es');
		await expect(main).not.toContainText('private.pdf');

		const report = await menu(page);
		expect((await report('GitHub bug report'))[0]).toBe(es['Screen recording redactor']);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(`${baseURL}tools/screen-recording-redactor`);
		await expect(page.getByRole('region', { name: 'Add a video' })).toBeVisible();
	}
);

/**
 * Follows a link with the keyboard. Chrome moves the page a little to show the link that gets the focus, and drops a jump in
 * that same moment, which nobody asks for by hand.
 */
async function follow(page: Page, link: Locator) {
	await link.focus();
	const place = () => page.evaluate(() => scrollY);
	await expect
		.poll(async () => {
			const before = await place();
			await page.waitForTimeout(150);
			return (await place()) - before;
		})
		.toBe(0);
	await page.keyboard.press('Enter');
}

test(
	'the category bar follows the page, keeps old links working and leads to a page for each category',
	{ tag: '@base' },
	async ({ page, baseURL }) => {
		await page.goto('tools#office');
		const bar = page.getByRole('navigation', { name: 'Categories' });
		const current = bar.locator('[aria-current]');
		const heading = page.getByRole('heading', { name: 'Office', exact: true });
		const below = (el: Locator) =>
			expect
				.poll(async () => {
					const top = (await el.boundingBox())!.y;
					const { y, height } = (await bar.boundingBox())!;
					return top >= y + height && top < y + height + 120;
				})
				.toBe(true);
		await below(heading);
		await expect(current).toHaveText('Office');
		await bar.getByRole('link', { name: 'Security' }).click();
		await expect(page).toHaveURL(`${baseURL}tools#security`);
		await below(page.getByRole('heading', { name: 'Security', exact: true }));
		await expect(current).toHaveText('Security');
		// The last section can't scroll to the top, but it is the one that was asked for.
		await follow(page, bar.getByRole('link', { name: 'Calculators' }));
		await expect(page.getByRole('heading', { name: 'Calculators', exact: true })).toBeInViewport();
		await expect(current).toHaveText('Calculators');
		await expect(current).toBeInViewport({ ratio: 1 });

		const more = page.getByRole('link', { name: /^See all \d+ · Office$/ });
		const count = Number((await more.textContent())!.match(/\d+/)![0]);
		await more.click();
		await expect(page).toHaveURL(`${baseURL}tools/office`);
		await expect(page.locator('h1')).toHaveText('Office file converters');
		await expect(current).toHaveText('Office');
		await expect(current).toHaveAttribute('aria-current', 'page');
		const tools = page.getByRole('region', { name: `All ${count} tools` });
		await expect(tools.locator('a.tile')).toHaveCount(count);
		// One engine runs them all: said once, and it isn't AI.
		await expect(tools.getByText(/48 MB/)).toHaveCount(1);
		await expect(tools).not.toContainText(/\bAI\b/);
		await bar.getByRole('link', { name: 'On-device AI' }).click();
		await expect(page.locator('h1')).toHaveText('On-device AI tools');
		await expect(page.locator('a.tile', { hasText: 'Translate text' })).toContainText(
			'Chrome only'
		);
		await expect(page.locator('a.tile', { hasText: 'Blur faces' }).locator('.tag')).toHaveCount(0);
		await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').click();
		await expect(page).toHaveURL(`${baseURL}tools`);
	}
);

test(
	'a large category is in groups, and a link to a group leads there',
	{ tag: '@base' },
	async ({ page, baseURL, browserName }) => {
		/** Right below the category bar, which covers what is above. */
		const below = (name: string) =>
			expect
				.poll(async () => {
					const bar = await page.getByRole('navigation', { name: 'Categories' }).boundingBox();
					const heading = page.getByRole('heading', { name, level: 3, exact: true });
					const space = (await heading.boundingBox())!.y - bar!.y - bar!.height;
					return space >= 0 && space < 24;
				})
				.toBe(true);
		await page.goto('tools/security#website');
		await below('Your website and code');

		const all = page.getByRole('region', { name: /^All \d+ tools$/ });
		const row = all.getByRole('navigation');
		await follow(page, row.getByRole('link', { name: 'Look inside files' }));
		await expect(page).toHaveURL(`${baseURL}tools/security#inside`);
		await below('Look inside files');
		// With the keyboard, it goes on from there. Safari only goes from link to link with Option.
		await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
		await expect(page.locator('#inside + ul a').first()).toBeFocused();

		// From another page, without loading this one afresh.
		await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').click();
		await expect(page.locator('h1')).toHaveText('All tools');
		await page.evaluate((href) => {
			const link = Object.assign(document.createElement('a'), { href, textContent: 'To print' });
			document.querySelector('main')!.prepend(link);
		}, `${baseURL}tools/pdf#print`);
		await page.getByRole('link', { name: 'To print' }).click();
		await expect(page.locator('h1')).toHaveText('PDF tools');
		await below('Prepare for printing');

		// Each group has its heading, and nothing is missing or there twice.
		const names = await row.getByRole('link').allTextContents();
		await expect(all.getByRole('heading', { level: 3 })).toHaveText(names);
		const count = Number(
			(await all.getByRole('heading', { level: 2 }).textContent())!.match(/\d+/)![0]
		);
		const tools = await all
			.locator('a.tile')
			.evaluateAll((tiles) => tiles.map((tile) => (tile as HTMLAnchorElement).href));
		expect([tools.length, new Set(tools).size]).toEqual([count, count]);
		await expectAccessible(page);
	}
);

test('saved recipes are searchable by their own text and steps, not their settings', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem(
			'tiffin:recipes',
			JSON.stringify([
				{
					id: 'saved',
					schema: 'recipe/1',
					name: 'Team packet',
					description: 'Editorial review',
					created: 1,
					updated: 1,
					runs: 0,
					pinned: true,
					steps: [{ tool: 'pdf.merge', v: 1, params: { name: 'LocalSetting.pdf' } }]
				}
			])
		);
	});
	await page.goto('recipes');
	const mine = page.getByRole('region', { name: /Your recipes/ });
	await page.getByRole('radio', { name: 'Your recipes' }).press('Enter');
	const search = page.getByRole('searchbox');
	await search.fill('merge pdf');
	await expect(mine.getByRole('button', { name: 'Unpin' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Starter recipes' })).toHaveCount(0);
	await search.fill('LocalSetting');
	await expect(mine).toHaveCount(0);
	await page.getByRole('button', { name: 'Clear search' }).press('Enter');
	await expect(search).toBeFocused();
	await expect(mine).toContainText('Team packet');
	const top = await menu(page);
	expect(await top('LocalSetting')).toEqual([]);
	expect((await top('Editorial review'))[0]).toContain('Team packet');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/recipes\/run\?id=saved$/);
});

test.describe('task discovery on a narrow phone', () => {
	test.use({ hasTouch: true, viewport: { width: 320, height: 740 }, deviceScaleFactor: 1 });

	test(
		'home offers public links for every goal and the directory leads with popular tools, without loading search or packs',
		{ tag: '@base' },
		async ({ page }) => {
			const chunks = 'build/_app/immutable/chunks';
			const catalogue = readdirSync(chunks).find((file) => {
				const body = readFileSync(`${chunks}/${file}`, 'utf8');
				return ['Merge PDF', 'Compress image', 'Unit converter'].every((t) => body.includes(t));
			});
			expect(catalogue).toBeTruthy();
			const early: string[] = [];
			page.on('request', (request) => {
				const path = new URL(request.url()).pathname;
				if (path.endsWith(`/${catalogue}`) || /\/models\/|\/assets\/[^/]+\.json$/.test(path))
					early.push(path);
			});
			const tall = (links: Locator) =>
				links.evaluateAll((links) => links.every((a) => a.getBoundingClientRect().height >= 44));
			await page.goto('./');
			const goals = page.getByRole('region', { name: 'What do you want to do?' });
			const links = goals.getByRole('link');
			// All 24 are in the page for search engines; a phone shows one goal's at a time.
			const all = await goals
				.locator('a')
				.evaluateAll((links) => links.map((a) => a.getAttribute('href')!));
			expect(new Set(all).size).toBe(24);
			for (const href of all) expect(href).toMatch(/\/(tools|recipes)\/[a-z0-9-]+$/);
			const shown: string[] = [];
			for (const goal of await goals.getByRole('radio').all()) {
				await goal.press('Space');
				await expect(goal).toBeChecked();
				await expect(links).toHaveCount(4);
				await links.last().focus();
				await inReach(links.last());
				expect(await tall(links)).toBe(true);
				shown.push(...(await links.evaluateAll((a) => a.map((a) => a.getAttribute('href')!))));
			}
			expect(shown).toEqual(all);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

			await page.goto('tools');
			const popular = page.getByRole('region', { name: 'Popular tools' });
			await expect(popular.getByRole('link')).toHaveCount(8);
			await inReach(popular.getByRole('link').first());
			expect(await tall(popular.getByRole('link'))).toBe(true);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			await page.goto('recipes');
			const search = page.getByRole('searchbox', { name: 'Search recipes' });
			await inReach(search);
			await search.fill('searchable study notes');
			const cards = page.getByRole('region', { name: 'Starter recipes' }).getByRole('link');
			await expect(cards).toHaveCount(1);
			await expect(cards.first()).toHaveAttribute('href', /\/recipes\/scan-to-searchable-pdf$/);
			expect(early).toEqual([]);
		}
	);

	test('recipe filters, translated steps and empty-state recovery work in RTL without saving queries', async ({
		page
	}) => {
		const ar = messages('ar');
		const marker = 'PrivateOrchid';
		const exposed: string[] = [];
		page.on('request', (r) => {
			if (r.url().includes(marker)) exposed.push(r.url());
		});
		page.on('console', (m) => {
			if (m.text().includes(marker)) exposed.push(m.text());
		});
		await page.goto('recipes');
		const search = page.getByRole('searchbox');
		const cards = page.locator('#starter-h + .recipe-grid a');
		await expect(cards).toHaveCount(recipes.length);
		await page.getByRole('radio', { name: 'Study' }).press('Enter');
		await search.fill('OCR PDF');
		await expect(cards).toHaveCount(2);
		await search.fill(marker);
		await expect(page.getByText('No matching recipes. Try another task.')).toBeVisible();
		await page.getByRole('button', { name: 'Reset' }).press('Enter');
		await expect(search).toBeFocused();
		await expect(search).toHaveValue('');
		await expect(cards).toHaveCount(recipes.length);
		await choose(page, 'ar');
		await expect(search).toHaveAccessibleName(ar['Search recipes']!);
		await page.getByRole('radio', { checked: true }).press('ArrowLeft');
		await expect(page.getByRole('radio', { name: ar.Applications! })).toBeChecked();
		await expect(page.locator('main a[href$="/tools/application-file-checker"]')).toBeVisible();
		await page.getByRole('radio', { name: ar.Design! }).press('Enter');
		for (const label of [ar['Favicon generator']!, 'colour palette']) {
			await search.fill(label);
			await expect(cards).toHaveCount(1);
			await expect(cards.first()).toHaveAttribute('href', /\/recipes\/brand-kit$/);
		}
		await expectAccessible(page);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		expect(
			await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage]))
		).not.toContain(marker);
		expect(exposed).toEqual([]);
	});

	test(
		'a file goal hands over the selection in order and start over removes earlier files',
		{ tag: '@base' },
		async ({ page }) => {
			await page.goto('./');
			const picker = page.locator('main input[type=file]').first();
			const goals = page.getByRole('region', { name: 'Browse by task' });
			const selected = page.getByRole('list', { name: 'Selected files' });
			await picker.setInputFiles(pngFile('unlabelled.png', makePng(512, 512)));
			const brand = goals.getByRole('button', { name: /Brand kit/ });
			await inReach(brand);
			await brand.press('Enter');
			await expect(page).toHaveURL(/\/recipes\/brand-kit$/);
			await expect(selected).toContainText('unlabelled.png');
			await page.goto('./');
			await picker.setInputFiles({
				name: 'other.csv',
				mimeType: 'text/csv',
				buffer: Buffer.from('id,n\n1,2')
			});
			for (const name of ['Clean CSV', 'CSV to JSON converter', 'CSV to Excel'])
				await inReach(goals.getByRole('button', { name, exact: true }));
			await page.getByRole('button', { name: 'Start over' }).tap();
			await page.getByRole('region', { name: /^(Drop|Add) / }).evaluate(async (node) => {
				const canvas = document.createElement('canvas');
				const jpeg = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg'));
				const dataTransfer = new DataTransfer();
				for (const name of ['z.jpg', 'a.jpg'])
					dataTransfer.items.add(new File([jpeg!], name, { type: 'image/jpeg' }));
				node.dispatchEvent(
					new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
				);
			});
			for (const name of [/Combine into one PDF/, /searchable PDF/, /Smaller photos/])
				await inReach(goals.getByRole('button', { name }));
			await expect(goals.getByRole('button', { name: /Brand kit|CSV/ })).toHaveCount(0);
			await expectAccessible(page);
			await goals.getByRole('button', { name: /searchable PDF/ }).tap();
			await expect(page).toHaveURL(/\/recipes\/scan-to-searchable-pdf$/);
			await expect(selected).toContainText(/z\.jpg.*a\.jpg/s);
			await expect(selected).not.toContainText('other.csv');
		}
	);
});
