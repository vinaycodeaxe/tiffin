import type { Page } from '@playwright/test';
import { expect, overflow } from './fixtures';
import { expectAccessible } from './formats';

/** The page fits its width, controls are large enough to hit, and axe finds nothing (WCAG 2.2 AA). */
export async function layout(page: Page) {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		window.scrollTo({ top: 0, behavior: 'instant' });
	});
	await expect.poll(() => overflow(page)).toBe(0);
	const small = await page
		.locator('main')
		.locator('button, select, input:not([type=file]), textarea, summary')
		.evaluateAll((els) =>
			els
				.filter((el) => {
					// A click on its label counts for a box as well.
					const box = el.matches('[type=checkbox], [type=radio]') ? el.closest('label') : null;
					const { width, height } = (box ?? el).getBoundingClientRect();
					return width && height && Math.min(width, height) < 24;
				})
				.map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName)
		);
	expect(small).toEqual([]);
	await expectAccessible(page);
}

/** Nothing matching `secret` is in the address, page storage or IndexedDB. */
export async function nothingStored(page: Page, secret: RegExp) {
	expect(
		await page.evaluate(() =>
			JSON.stringify([localStorage, sessionStorage, location.href, history.state])
		)
	).not.toMatch(secret);
	const { origins } = await page.context().storageState({ indexedDB: true });
	expect(JSON.stringify(origins)).not.toMatch(secret);
}
