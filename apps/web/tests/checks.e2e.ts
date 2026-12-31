import type { Page } from '@playwright/test';
import { checks } from '../checks.config.js';
import { basePath } from '../site.config.js';
import { locales } from '../src/lib/i18n/languages';
import { expect, inReach, makePng, pngFile, test } from './fixtures';
import { layout } from './layout';

// What independent services find on https://tiffin.tools (checks.config.js). They tested that site, so a copy at another
// address, as in the runs under a base path, shows nothing of it. The fixture fails if a page asks one of them.
const shown = basePath ? [] : checks.filter(({ off }) => !off);

const card = (page: Page) => page.getByRole('region', { name: 'Checked by others' });
const line = (page: Page) => page.getByRole('list', { name: 'Independent checks' });
const speak = (language: string) =>
	localStorage.setItem('tiffin:prefs', JSON.stringify({ language }));

test(
	'the Privacy center shows every result with a link, only on the site that was tested',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('privacy');
		await expect(page.getByRole('region', { name: "How it's enforced" })).toBeVisible();
		await expect(card(page)).toHaveCount(shown.length ? 1 : 0);
		await expect(card(page).getByRole('listitem')).toHaveCount(shown.length);
		for (const { name, url, result } of shown) {
			const row = card(page).getByRole('listitem').filter({ hasText: name });
			const link = row.getByRole('link', { name: `See the result ${name}` });
			await expect(link).toHaveAttribute('href', url);
			await expect(link).toHaveAttribute('target', '_blank');
			await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
			if (result !== 'safe') await expect(row.getByText(result, { exact: true })).toBeVisible();
		}
		await page.goto('./');
		await expect(line(page)).toHaveCount(shown.length ? 1 : 0);
		await page.goto('tools/merge-pdf');
		await expect(page.getByRole('main').locator('a[href*="/privacy"]')).toHaveCount(
			shown.length ? 1 : 0
		);
	}
);

test.describe('where the results are', () => {
	test.skip(!shown.length, 'This copy has none');

	test('the home page has three in short, until there are files', async ({ page }) => {
		const main = page.getByRole('main');
		const files = main.getByRole('region', { name: /^(Drop|Add) / });
		for (const width of [320, 390, 1280]) {
			await page.setViewportSize({ width, height: 844 });
			await page.goto('./');
			await expect(line(page).getByRole('listitem')).toHaveText([
				'A+ Mozilla security test',
				'No unsafe content Google Safe Browsing',
				'No ad trackers Blacklight',
				'See all checks'
			]);
			const [box, below, goals] = await Promise.all(
				[files, line(page), main.getByRole('region', { name: 'What do you want to do?' })].map(
					(part) => part.boundingBox()
				)
			);
			expect(below!.y).toBeGreaterThanOrEqual(box!.y + box!.height);
			expect(goals!.y).toBeGreaterThanOrEqual(below!.y + below!.height);
		}
		await main
			.locator('input[type=file]')
			.first()
			.setInputFiles(pngFile('photo.png', makePng(20, 20)));
		await expect(line(page)).toHaveCount(0);

		await page.goto('./');
		await line(page).getByRole('link').click();
		await expect(page).toHaveURL(/\/privacy#checks$/);
		await inReach(card(page).getByRole('heading'));
	});

	test.describe('on a touch screen', () => {
		test.use({ hasTouch: true });

		test('every link to them is 44 px tall', async ({ page }) => {
			for (const [path, part, count] of [
				['./', line(page), 1],
				['privacy', card(page), shown.length],
				['tools/compress-pdf', page.locator('header.head'), 1]
			] as const) {
				await page.goto(path);
				const links = part.locator('a[href$="#checks"], a[target=_blank]');
				await expect(links).toHaveCount(count);
				for (const link of await links.all())
					expect((await link.boundingBox())!.height, path).toBeGreaterThanOrEqual(44);
			}
		});
	});

	test('they fit a small phone in every language, and grades stay as they are', async ({
		page
	}) => {
		test.slow();
		await page.setViewportSize({ width: 320, height: 700 });
		for (const path of ['./', 'privacy']) {
			await page.goto(path);
			await layout(page);
		}
		for (const language of locales) {
			await page.evaluate(speak, language);
			for (const path of ['./', 'privacy']) {
				await page.goto(path);
				await expect(page.locator('html')).toHaveAttribute('lang', language);
				const grade = page.getByText('A+', { exact: true }).first();
				await expect(grade).toHaveCSS('direction', 'ltr');
				await expect(grade).toHaveAttribute('translate', 'no');
				await expect
					.poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
						message: `${path} in ${language}`
					})
					.toBeLessThanOrEqual(320);
			}
		}
		/** Lines that the link at a tool adds. The file box below mustn't go down by more than one. */
		const added: [string, number][] = [];
		for (const language of locales) {
			await page.evaluate(speak, language);
			await page.goto('tools/compress-pdf');
			await expect(page.locator('html')).toHaveAttribute('lang', language);
			const lines = await page.locator('header.head').evaluate((head) => {
				const link = head.querySelector<HTMLElement>('a[href$="#checks"]')!;
				const line = parseFloat(getComputedStyle(link).lineHeight);
				const height = head.getBoundingClientRect().height;
				link.style.display = 'none';
				return (height - head.getBoundingClientRect().height) / line;
			});
			added.push([language, Math.round(lines)]);
		}
		expect(added.filter(([, lines]) => lines > 1)).toEqual([]);
	});
});
