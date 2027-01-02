import type { Page } from '@playwright/test';
import { captureClipboard, expect, test } from './fixtures';
import { expectAccessible } from './formats';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

test.beforeEach(narrow);

test('land converter uses the state’s size, accepts a corrected one and copies its basis', async ({
	page
}) => {
	await page.goto('tools/land-area-converter');
	const clipboard = await captureClipboard(page);
	const answer = page.locator('.answer');
	await expect(answer).toHaveText('0.625 Acre');
	await page
		.getByLabel('Size used there')
		.selectOption('Small bigha: Meerut, Agra and other western districts');
	await expect(answer).toHaveText('0.15625 Acre');
	await page
		.getByRole('combobox', { name: 'State or union territory' })
		.selectOption('West Bengal');
	await expect(answer).toHaveText('0.330579 Acre');
	await expect(page.getByRole('row', { name: /^Katha/ })).toContainText('20');
	await expect(page.getByText('This isn’t an official conversion.', { exact: true })).toBeVisible();

	const size = page.getByLabel('Square feet in one Bigha');
	await size.fill('21780');
	await expect(answer).toHaveText('0.5 Acre');
	await button(page, 'Copy with the sizes used').click();
	expect(await clipboard()).toContain('= 0.5 Acre');
	expect(await clipboard()).toContain('Based on 21,780 sq ft to one Bigha.');
	expect(await clipboard()).toContain('This isn’t an official conversion.');
	await button(page, 'Use 14,400 again').click();
	await expect(size).toHaveValue('14400');

	await page.getByRole('textbox', { name: 'Land area' }).fill('-2');
	await expect(page.getByRole('alert')).toContainText('Land area');
	await button(page, 'Reset').click();
	await expect(answer).toHaveText('0.625 Acre');
	await layout(page);
});

test('paint and tile estimator takes off openings and buys whole cans and boxes', async ({
	page
}) => {
	await page.goto('tools/paint-and-tile-estimator');
	const result = page.getByRole('region', { name: /^What to buy/ });
	await button(page, 'Try a sample').click();
	// 440 sq ft of wall less a door and a window, two coats at 110 sq ft to a litre, and 10% extra.
	await expect(result).toContainText('403 sq ft');
	await expect(result).toContainText('8.06 L');
	await expect(result.locator('.answer')).toHaveText('Cans: 3');
	await page.getByLabel('Price per can (optional)').fill('1250.50');
	await expect(result).toContainText('₹3,751.50');

	await radio(page, 'Tiles').click();
	await button(page, 'Try a sample').click();
	await expect(result.locator('.answer')).toHaveText('Boxes: 9');
	await expect(result).toContainText(/Tiles needed, with extra\s*35/);
	await layout(page);
	await page.getByLabel('Tile width').fill('0');
	await expect(page.getByRole('alert')).toContainText('Tile width');
});

test('meeting planner finds the overlap, shows clock changes and copies every local time', async ({
	page
}) => {
	await page.goto('tools/meeting-time-planner');
	const clipboard = await captureClipboard(page);
	const places = page.getByLabel('City or time zone');
	await expect(places).toHaveCount(2);
	await places.nth(0).fill('London');
	await places.nth(1).fill('EST');
	await page.getByLabel('Date', { exact: true }).fill('2026-03-17');
	// New York has changed its clocks by then and London hasn't, so they're four hours apart, not five.
	const answer = page.locator('.answer');
	await expect(answer).toHaveText(/^1:00\sPM – 5:00\sPM$/);
	await page.getByLabel('Date', { exact: true }).fill('2026-04-14');
	await expect(answer).toHaveText(/^2:00\sPM – 5:00\sPM$/);

	await page
		.getByRole('row')
		.filter({ hasText: /3:00\sPM/ })
		.first()
		.getByRole('button')
		.click();
	await button(page, 'Copy this time').click();
	expect(await clipboard()).toMatch(/London: .+ 3:00\sPM – 3:30\sPM \(UTC\+01:00\)/);
	expect(await clipboard()).toMatch(/New York: .+ 10:00\sAM – 10:30\sAM \(UTC-04:00\)/);

	await page.getByLabel('Date', { exact: true }).fill('2026-03-08');
	await expect(page.getByText(/Clocks change in New York on this date/)).toContainText(
		'from UTC-05:00 to UTC-04:00'
	);
	await layout(page);

	await button(page, 'Add place').click();
	await places.nth(2).fill('Mumbai');
	await expect(answer).toHaveText('No time suits everyone');
	await places.nth(2).fill('Atlantis');
	await expect(page.getByRole('alert')).toContainText('Atlantis');
	await button(page, 'Remove place 3').click();
	await expect(places).toHaveCount(2);
	// Around the clock, not “12:00 – 12:15”.
	for (const time of await page.getByLabel(/Work (starts|ends)/).all()) await time.fill('00:00');
	await expect(answer).toHaveText('The whole day');
});

test('keyboard tester lights keys, counts several together and always lets go', async ({
	page
}) => {
	await page.goto('tools/keyboard-tester');
	const key = (code: string) => page.locator(`[data-code="${code}"]`);
	const { keyboard } = page;
	await layout(page);
	await button(page, 'Start').click();
	await keyboard.down('a');
	await expect(key('KeyA')).toHaveClass(/held/);
	await keyboard.down('s');
	await keyboard.down('d');
	await keyboard.up('a');
	await expect(key('KeyA')).not.toHaveClass(/held/);
	await expect(key('KeyA')).toHaveClass(/tested/);
	await keyboard.up('s');
	await keyboard.up('d');
	const counts = page.locator('.counts');
	await expect(counts).toContainText(/Most together\s*3/);
	// Keys that move focus or open search elsewhere on the site only count here.
	for (const press of ['Tab', '/', 'Space', 'Control+k']) await keyboard.press(press);
	await expect(key('Tab')).toHaveClass(/tested/);
	await expect(key('Slash')).toHaveClass(/tested/);
	await expect(page.getByRole('application')).toBeFocused();
	await layout(page);
	await expect(page.getByRole('application')).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);

	// The keyboard's own way out.
	await keyboard.press('Escape');
	await keyboard.press('Escape');
	await expect(button(page, 'Continue')).toBeFocused();
	await keyboard.press('b');
	await expect(key('KeyB')).not.toHaveClass(/tested/);
	// Another key can be set to act as Esc.
	await button(page, 'Continue').click();
	await page.evaluate(() => {
		for (let i = 0; i < 2; i++)
			dispatchEvent(new KeyboardEvent('keydown', { code: 'CapsLock', key: 'Escape' }));
	});
	await expect(button(page, 'Continue')).toBeFocused();
	// And the mouse's or finger's.
	await button(page, 'Continue').click();
	await button(page, 'Stop').click();
	await expect(button(page, 'Continue')).toBeFocused();
	await page.getByText(/^Not pressed yet/).click();
	const panel = page.getByRole('region', { name: 'Keyboard test' });
	await expect(panel.locator('details p')).toContainText(/Left shift/i);
	await nothingStored(page, /KeyA|"a","s"/);
	await button(page, 'Start over').click();
	await expect(counts).toContainText(/Most together\s*0/);
});

test('screen test fills the screen, never changes fast and has a way out', async ({ page }) => {
	await page.goto('tools/screen-test');
	await layout(page);
	const dialog = page.getByRole('dialog', { name: 'Screen test' });
	const stage = dialog.locator('.stage');
	await button(page, 'Start').click();
	await expect(dialog).toBeVisible();
	await expect(stage).toHaveCSS('background-color', 'rgb(255, 255, 255)');
	const { width, height } = page.viewportSize()!;
	expect(await stage.boundingBox()).toMatchObject({ x: 0, y: 0, width, height });
	// At most two changes a second, however fast someone asks.
	await page.waitForTimeout(600);
	for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
	await expect(dialog.getByRole('status')).toContainText('Black');
	await expect(stage).toHaveCSS('background-color', 'rgb(0, 0, 0)');
	await expectAccessible(page);
	const exit = dialog.getByRole('button', { name: 'Exit' });
	await dialog.getByRole('button', { name: 'Hide' }).click();
	await expect(exit).toBeHidden();
	await stage.click({ position: { x: 20, y: 20 } });
	await expect(exit).toBeVisible();
	await exit.click();
	await expect(dialog).toBeHidden();

	await button(page, 'Touch check').click();
	await page.mouse.move(10, 10);
	await page.mouse.down();
	await page.mouse.move(width - 10, 10, { steps: 4 });
	await page.mouse.up();
	await expect(dialog.getByRole('status')).toContainText(/ (?:[4-9]|\d\d+) of \d+ squares felt/);
	// On an iPad a swipe down leaves full screen. The check goes on in the page.
	await page.evaluate(async () => {
		if (document.fullscreenElement) await document.exitFullscreen();
	});
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
});

test('email signature copies formatted text, escapes everything and never loads the logo', async ({
	page
}) => {
	await page.goto('tools/email-signature-maker');
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', {
			value: {
				async write([item]: ClipboardItem[]) {
					const read = async (type: string) => (await item!.getType(type)).text();
					document.documentElement.dataset.html = await read('text/html');
					document.documentElement.dataset.text = await read('text/plain');
				}
			}
		});
	});
	const root = page.locator('html');
	const preview = page.getByRole('region', { name: 'Preview' });
	await button(page, 'Try a sample').click();
	await expect(preview).toContainText('Asha Rao');
	// The example has a logo address. The fixture fails this test if anything is loaded from it.
	await expect(preview.locator('img')).toHaveCount(0);
	// A tap on a link in the preview would lose what was typed.
	await expect(preview).toContainText('LinkedIn');
	await expect(preview.getByRole('link')).toHaveCount(0);
	const rows = preview.locator('table').first().locator(':scope > tr');
	await expect(rows).toHaveCount(1);
	await page.getByRole('combobox', { name: 'Logo position' }).selectOption('Above the text');
	await expect(rows).toHaveCount(2);
	await button(page, 'Copy signature').click();
	await expect(root).toHaveAttribute('data-html', /<img src="https:&#47;|<img src="https:\/\//);
	await expect(root).toHaveAttribute('data-text', /Asha Rao\nHead of Design, Example Studio/);
	await layout(page);

	const name = page.getByLabel('Full name', { exact: true });
	await name.fill('<img src=x onerror="document.title=1"> & "Co"');
	await expect(preview).toContainText('<img src=x onerror="document.title=1"> & "Co"');
	await expect(preview.locator('img')).toHaveCount(0);
	await page.getByLabel('Logo web address (optional)').fill('http://192.168.1.4/logo.png');
	await expect(page.getByRole('alert')).toContainText('https://');
	await button(page, 'Reset').click();
	await expect(name).toHaveValue('');
	await nothingStored(page, /Asha Rao/);
});
