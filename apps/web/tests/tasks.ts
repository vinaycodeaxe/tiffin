import type { Page } from '@playwright/test';
import { expect, makePng, pngFile } from './fixtures';
import type { Reply, scriptTools } from './scripted-tools';

/** The task on the page, at work. */
export const card = (page: Page) => page.getByRole('region', { name: 'Work in progress' });
export const results = (page: Page) => page.getByRole('region', { name: 'Results' });
export const stopped = (page: Page) => page.locator('section[aria-labelledby="stopped-h"]');
/** In the header, for the tasks that aren't on this page. */
export const button = (page: Page) =>
	page.getByRole('banner').getByRole('button', { name: /^Tasks\./ });
export const list = (page: Page) => page.getByRole('region', { name: 'Tasks', exact: true });
export const row = (page: Page, file: string) =>
	list(page).getByRole('listitem').filter({ hasText: file });
export const press = (page: Page, name: string) =>
	page.getByRole('button', { name, exact: true }).click();
/** What screen readers hear about tasks that aren't on the page. */
export const said = (page: Page) => page.getByRole('banner').locator('[aria-live]');
export const files = (page: Page) => page.locator('input[type=file]').first();
export async function go(page: Page, isMobile: boolean, name: 'Tools' | 'Recipes') {
	await page
		.getByRole('navigation', { name: isMobile ? 'Quick' : 'Main' })
		.getByRole('link', { name, exact: true })
		.click();
	await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}$`));
}

export const photo = (name: string) => pngFile(name, makePng(4, 4));
export const sound = (name: string) => ({
	name,
	mimeType: 'audio/mpeg',
	buffer: Buffer.alloc(3000)
});
export const done = (name: string, type = 'image/png'): Reply => ({
	type: 'done',
	files: [{ name, type }]
});
export const share = (fraction: number): Reply => ({ type: 'progress', fraction });

/** Compresses a photo, which is under way when this returns. */
export async function compress(
	page: Page,
	tools: Awaited<ReturnType<typeof scriptTools>>,
	name: string
) {
	const job = await page.evaluate(() => window.jobs.length);
	await files(page).setInputFiles(photo(name));
	await press(page, 'Compress image');
	await tools.say(job, share(0.1));
	await tools.pass(1);
	await expect(card(page)).toBeVisible();
	return job;
}
