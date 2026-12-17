import type { Locator, Page } from '@playwright/test';
import { downloaded, expect, pngFile } from './fixtures';
import { expectAccessible, pixelPng } from './formats';

export const red = pngFile(
	'red.png',
	pixelPng(128, 96, () => [255, 0, 0, 255])
);

export async function narrow({ page, isMobile }: { page: Page; isMobile: boolean }) {
	if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
}

export async function choose(panel: Locator, name: string) {
	const action = panel.locator('button').filter({ hasText: name });
	await expect(action).toHaveCount(1);
	if (!(await action.isVisible())) await panel.getByText('More tools for these files').click();
	await action.click();
}

export async function keepShelf(page: Page) {
	await page.addInitScript(() => {
		localStorage.setItem('tiffin:prefs', JSON.stringify({ keepShelf: true, calm: true }));
		// Private WebKit can reject Blob writes. Detect the attempt, not just its absence on reload.
		// eslint-disable-next-line @typescript-eslint/unbound-method -- rebound to the original store below
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
			if (this.name === 'shelf') sessionStorage.setItem('test:shelf-write', 'yes');
			return key === undefined ? put.call(this, value) : put.call(this, value, key);
		};
	});
}

export async function accessibleStudio(page: Page) {
	const workspace = page.locator('.publishing');
	// Wait for focus scrolling to settle before axe measures targets passing under the sticky bars.
	await page.waitForFunction(async () => {
		await document.fonts.ready;
		const y = scrollY;
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return scrollY === y;
	});
	// DropZone briefly scales up on delivery. Measure layout once the effect settles.
	await expect
		.poll(() => workspace.evaluate((el) => el.scrollWidth - el.clientWidth))
		.toBeLessThanOrEqual(1);
	for (const stage of await workspace.locator('.stage').all()) {
		const overflow = await stage.evaluate((el) =>
			Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)
		);
		expect(overflow, 'The full preview must fit inside its panel').toBeLessThanOrEqual(1);
	}
	const small = await workspace
		.locator('button, select, input:not([type=file]), [role=slider]')
		.evaluateAll((els) =>
			els
				.filter((el) => {
					const { width, height } = el.getBoundingClientRect();
					return width && height && Math.min(width, height) < 24;
				})
				.map((el) => el.getAttribute('aria-label') ?? el.tagName)
		);
	expect(small).toEqual([]);
	await expectAccessible(page);
}

export async function saveImage(page: Page, name = 'Download PNG') {
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name, exact: true }).click()
	]);
	return downloaded(file);
}

/** Independently decode the entire PNG, not the canvas backing the save button. */
export async function matchesPreview(page: Page, png: Buffer) {
	const same = await page
		.locator('.publishing canvas')
		.evaluate(async (preview: HTMLCanvasElement, b64) => {
			const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0));
			const output = await createImageBitmap(new Blob([bytes]));
			const { width, height } = output;
			if (preview.width !== width || preview.height !== height) return false;
			const g = new OffscreenCanvas(width, height).getContext('2d')!;
			g.drawImage(output, 0, 0);
			output.close();
			const actual = g.getImageData(0, 0, width, height).data;
			const expected = preview.getContext('2d')!.getImageData(0, 0, width, height).data;
			return actual.every((value, i) => value === expected[i]);
		}, png.toString('base64'));
	expect(same).toBe(true);
}
