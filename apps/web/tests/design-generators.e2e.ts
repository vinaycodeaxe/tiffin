import type { Page } from '@playwright/test';
import { activeDownloads, captureClipboard, expect, inReach, test } from './fixtures';
import { imagePixels, pngSize } from './formats';
import { accessibleStudio, matchesPreview, narrow, saveImage } from './publishing';

test.beforeEach(narrow);

const css = (page: Page) => saveImage(page, 'Download CSS').then((b) => b.toString());

test('builds complementary ramps with contrast, materialized CSS, ASE and reset', async ({
	page
}) => {
	await page.goto('tools/palette-builder');
	const live = await activeDownloads(page);
	await page.getByLabel('Seed HEX').fill('#ff0000');
	await page.getByRole('combobox', { name: 'Harmony' }).selectOption('Complementary');
	await page.getByRole('slider', { name: 'Shade steps' }).press('Home');
	await expect(page.getByText('3.99:1 · Large only')).toBeVisible();
	await page.getByRole('button', { name: 'Compare against #00ffff' }).click();
	await expect(page.getByLabel('Compare against HEX')).toHaveValue('#00ffff');
	await expect(page.getByText('3.18:1 · Large only', { exact: true })).toBeVisible();
	await accessibleStudio(page);
	const tokens = await css(page);
	expect(tokens.match(/--palette-/g)).toHaveLength(6);
	expect(tokens).toContain('#ff0000;');
	expect(tokens).toContain('#00ffff;');
	const ase = await saveImage(page, 'Download ASE');
	expect(ase.toString('ascii', 0, 4)).toBe('ASEF');
	expect(ase.readUInt32BE(8)).toBe(6);
	expect(await live()).toBe(2);
	await page.getByLabel('Seed HEX').fill('invalid');
	await expect(page.getByRole('alert')).toContainText('HEX');
	expect(await live()).toBe(0);
	await page.getByRole('button', { name: 'Reset design' }).click();
	await expect(page.getByLabel('Seed HEX')).toHaveValue('#5146de');
});

test('component states keep separate shadows, colours and corners and export working style rules', async ({
	page
}) => {
	await page.goto('tools/css-component-designer');
	await page.getByLabel('Top left').fill('27');
	await page.getByRole('combobox', { name: 'Edit state' }).selectOption('Hover');
	await page.getByLabel('Fill', { exact: true }).fill('#663399');
	await page.getByRole('button', { name: 'Add shadow' }).click();
	const layer = page.getByRole('group', { name: 'Layer 2' });
	await layer.getByLabel('inset').check();
	await layer.getByRole('spinbutton', { name: 'x' }).fill('-3');
	await accessibleStudio(page);
	const styles = await css(page);
	const rules = await page.evaluate((text) => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(text);
		return [...sheet.cssRules].map((r) => {
			const rule = r as CSSStyleRule;
			return {
				selector: rule.selectorText,
				radius: rule.style.borderTopLeftRadius,
				fill: rule.style.backgroundColor,
				shadow: rule.style.boxShadow
			};
		});
	}, styles);
	expect(rules).toHaveLength(5);
	expect(rules[0]?.radius).toBe('27px');
	expect(rules[1]).toMatchObject({ selector: '.button:hover', fill: 'rgb(102, 51, 153)' });
	expect(rules[1]?.shadow).toContain('inset');
	expect(rules[1]?.shadow).toContain('-3px');
	expect(rules[0]?.fill).not.toBe(rules[1]?.fill);
	await page.getByRole('combobox', { name: 'Component' }).selectOption('Surface');
	await expect(page.getByLabel('Surface CSS')).toHaveValue(/^\.surface \{/);
	await page.getByLabel('Top right').fill('-100');
	await expect(page.getByRole('alert')).toContainText('corners');
	await expect(page.getByRole('button', { name: 'Download CSS' })).toHaveCount(0);
});

test('fluid stylesheet resolves 16, 20 and 24 px body text and matching gutters in a browser', async ({
	page
}) => {
	await page.goto('tools/responsive-type-and-spacing-scale');
	await expect(page.getByText('--type-body · 20 px')).toBeVisible();
	const maximum = page.getByLabel('Maximum viewport');
	await maximum.focus();
	await inReach(maximum);
	await maximum.fill('320');
	await expect(page.getByRole('alert')).toContainText('must exceed');
	await expect(maximum).toBeFocused();
	await inReach(maximum);
	await maximum.fill('1280');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await inReach(maximum);
	const columns = page.getByLabel('Grid columns');
	await columns.fill('8');
	await expect(columns).toBeFocused();
	await inReach(columns);
	await accessibleStudio(page);
	const output = await css(page);
	await page.evaluate((text) => {
		const style = document.createElement('style');
		style.textContent = text;
		document.head.append(style);
		const sample = document.createElement('div');
		sample.id = 'fluid-reference';
		sample.className = 'body-copy layout-grid';
		document.body.append(sample);
	}, output);
	for (const [width, font, gap] of [
		[320, 16, 8],
		[800, 20, 12],
		[1280, 24, 16]
	] as const) {
		await page.setViewportSize({ width, height: 760 });
		const actual = await page.locator('#fluid-reference').evaluate((el) => {
			const style = getComputedStyle(el);
			return {
				size: parseFloat(style.fontSize),
				gap: parseFloat(style.columnGap),
				columns: style.gridTemplateColumns.split(' ').length
			};
		});
		expect(actual.size).toBeCloseTo(font, 2);
		expect(actual.gap).toBeCloseTo(gap, 2);
		expect(actual.columns).toBe(8);
	}
});

test('dot and stripe tiles repeat at the chosen period and noise depends on its seed', async ({
	page
}) => {
	await page.goto('tools/pattern-and-texture-designer');
	await page.getByLabel('Tile size').fill('32');
	await page.getByLabel('Pattern colour HEX').fill('#080808');
	await page.getByLabel('Base colour HEX').fill('#eeeeee');
	const dots = await saveImage(page);
	expect(pngSize(dots)).toEqual({ width: 32, height: 32 });
	expect(
		(
			await imagePixels(page, dots, [
				[16, 16],
				[0, 0]
			])
		).pixels
	).toEqual([
		[8, 8, 8, 255],
		[238, 238, 238, 255]
	]);
	await accessibleStudio(page);
	const pattern = page.getByRole('combobox', { name: 'Pattern style' });
	await pattern.selectOption('stripes');
	await page.getByLabel('Direction').selectOption('vertical');
	const output = await css(page);
	expect(output).toContain('32px 32px repeat');
	const stripe = await saveImage(page);
	expect(
		(
			await imagePixels(page, stripe, [
				[0, 1],
				[31, 1]
			])
		).pixels
	).toEqual([
		[8, 8, 8, 255],
		[238, 238, 238, 255]
	]);
	await pattern.selectOption('noise');
	await expect(page.getByRole('button', { name: 'Download CSS' })).toHaveCount(0);
	const original = await saveImage(page);
	await page.getByLabel('Noise seed').fill('100');
	expect((await saveImage(page)).equals(original)).toBe(false);
	await page.getByLabel('Noise seed').fill('731');
	expect((await saveImage(page)).equals(original)).toBe(true);
});

test(
	'placeholder bitmap draws both dimensions and the local caption at exact odd sizes',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('tools/placeholder-image-maker');
		const log = await page.evaluateHandle(() => {
			const lines: string[] = [];
			// eslint-disable-next-line @typescript-eslint/unbound-method -- forwarded with its original receiver
			const draw = CanvasRenderingContext2D.prototype.fillText;
			CanvasRenderingContext2D.prototype.fillText = function (...args) {
				lines.push(args[0]);
				draw.call(this, ...args);
			};
			return lines;
		});
		await page.getByLabel('Width (px)').fill('501');
		await page.getByLabel('Height (px)').fill('279');
		await page.getByLabel('Local type').selectOption('mono');
		await page.getByLabel('Caption (optional)').fill('SecretLeaf');
		const png = await saveImage(page);
		expect(pngSize(png)).toEqual({ width: 501, height: 279 });
		await matchesPreview(page, png);
		expect(await log.evaluate((lines) => lines.slice(-2))).toEqual(['501 × 279', 'SecretLeaf']);
		await accessibleStudio(page);
		await page.getByLabel('Height (px)').fill('5000');
		await expect(page.getByRole('alert')).toContainText('4096');
		await expect(page.getByRole('button', { name: 'Download PNG' })).toHaveCount(0);
		await page.getByRole('button', { name: 'Reset design' }).click();
		await expect(page.getByLabel('Caption (optional)')).toHaveValue('');
		const clipboard = await captureClipboard(page);
		await page
			.getByRole('region', { name: 'Related tools' })
			.getByRole('link', { name: /^Pattern and texture/ })
			.click();
		await page.getByRole('button', { name: 'Copy CSS' }).click();
		expect(await clipboard()).toContain('radial-gradient');
	}
);
