import type { Page } from '@playwright/test';
import { activeDownloads, captureClipboard, downloaded, expect, test } from './fixtures';
import { expectAccessible } from './formats';
import { accessibleStudio, choose, keepShelf, narrow } from './publishing';

const version = 'tools/version-compatibility-calculator';
const query = 'tools/query-string-builder';
const change = 'tools/change-description-helper';
const ignore = 'tools/ignore-file-builder';
const features = 'tools/browser-compatibility-preview';
const shortcut = 'tools/keyboard-shortcut-preview';
const format = 'tools/code-formatter-minifier';
const regex = 'tools/regex-tester';
const codec = 'tools/encode-decode-hash';
const ids = 'tools/uuid-generator';
const base = { tag: '@base' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const privateData =
	/garden-?canary|dev-example\.invalid|test:shelf-write|sample-row-482|rc\.10\+local|aaaaaaaaaaab/i;
const leaks: string[] = [];

test.beforeEach(narrow);
test.beforeEach(async ({ page, context }) => {
	leaks.length = 0;
	await keepShelf(page);
	context.on('request', (request) => {
		if (
			request.method() !== 'GET' ||
			request.postData() ||
			privateData.test(decodeURIComponent(request.url()))
		)
			leaks.push(request.url());
	});
	page.on('console', (line) => {
		if (privateData.test(line.text())) leaks.push('console');
	});
});

test.afterEach(async ({ page, context }) => {
	expect(leaks).toEqual([]);
	expect(
		await page.evaluate(() =>
			JSON.stringify([localStorage, sessionStorage, location.href, history.state])
		)
	).not.toMatch(privateData);
	const { origins } = await context.storageState({ indexedDB: true });
	expect(JSON.stringify(origins)).not.toMatch(privateData);
});

async function layout(page: Page) {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		window.scrollTo({ top: 0, behavior: 'instant' });
	});
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	if (await page.locator('.publishing').count()) await accessibleStudio(page);
	else await expectAccessible(page);
}

test('SemVer compares prereleases, checks a range and distinguishes unsupported syntax', async ({
	page
}) => {
	await page.goto(version);
	const result = page.getByRole('region', { name: 'Version results' });
	await page.getByLabel('Candidate version').fill('1.0.0-rc.10+local');
	await page.getByLabel('Compare with').fill('1.0.0-rc.2');
	await page.getByLabel('Dependency range').fill('>=1.0.0-rc.2 <1.0.0');
	await expect(result).toContainText('higher precedence');
	await expect(result).toContainText('satisfies this range');
	await expect(page.getByRole('region', { name: 'Increments' })).toContainText('1.0.0-rc.11');
	await page.getByLabel('Compare with').fill('1.0.0');
	await expect(result).toContainText('lower precedence');
	await page.getByLabel('Compare with').fill('1.0.0-rc.10+build');
	await expect(result).toContainText('equal precedence');
	await page.getByLabel('Dependency range').fill('*');
	await expect(result).toContainText('does not satisfy');
	await layout(page);
	await page.getByLabel('Dependency range').fill('* || latest');
	await expect(page.getByRole('alert')).toContainText('Unsupported range');
	await expect(result).not.toContainText('satisfies this range');
	await button(page, 'Clear').click();
	await expect(page.getByLabel('Candidate version')).toHaveValue('');
});

test('query pairs are ordered, editable and copied as text without visiting the link', async ({
	page,
	baseURL
}) => {
	await page.goto(query);
	const clipboard = await captureClipboard(page);
	const panel = page.getByRole('region', { name: 'Query preview' });
	await page.getByLabel('Base link').fill('https://dev-example.invalid/GardenCanary#menu');
	await expect(panel.locator('code')).toHaveText('https://dev-example.invalid/GardenCanary#menu');
	for (const [i, name, value] of [
		[1, 'item', 'a+b'],
		[2, 'item', 'c&d'],
		[3, 'value', ''],
		[4, 'label', 'कमल']
	] as const) {
		await button(page, 'Add field').click();
		await page.getByLabel(`Name ${i}`).fill(name);
		await page.getByLabel(`Value ${i}`).fill(value);
	}
	const encoded = 'item=a%2Bb&item=c%26d&value=&label=%E0%A4%95%E0%A4%AE%E0%A4%B2';
	await expect(page.getByLabel('Plain query')).toHaveValue('item=a+b&item=c&d&value=&label=कमल');
	await expect(panel.getByRole('link')).toHaveCount(0);
	await button(page, 'Copy encoded query').click();
	expect(await clipboard()).toBe(encoded);
	await button(page, 'Copy encoded link').click();
	expect(await clipboard()).toBe(`https://dev-example.invalid/GardenCanary?${encoded}#menu`);
	await button(page, 'Move field 2 up').click();
	await expect(page.getByLabel('Value 1')).toHaveValue('c&d');
	await button(page, 'Remove field 4').click();
	await page.getByText('Add a campaign field').click();
	await button(page, 'utm_source').click();
	await expect(panel).toContainText('item=c%26d&item=a%2Bb&value=&utm_source=#menu');
	await expect(page).toHaveURL(`${baseURL}${query}`);
	await layout(page);
	await button(page, 'Clear all').click();
	await expect(panel.locator('code')).toHaveCount(0);
});

test('the change helper formats supplied words without reading a repository', async ({ page }) => {
	await page.goto(change);
	const result = page.getByRole('region', { name: 'Change preview' });
	await page.getByRole('combobox', { name: 'Type' }).selectOption('fix');
	await page.getByLabel('Scope (optional)').fill('menu');
	await page.getByLabel('Description', { exact: true }).fill('show GardenCanary items');
	await page.getByRole('checkbox', { name: /Breaking change/ }).check();
	await expect(result).toContainText('fix(menu)!: show GardenCanary items');
	await expect(result).toContainText('fix/menu-show-garden-canary-items');
	await page.getByText(/Version control terms/).click();
	await expect(result).toContainText('A movable label');
	await layout(page);
	await page.reload();
	await expect(page.getByLabel('Description', { exact: true })).toHaveValue('');
});

test('ignore templates merge with a local file and release the explicitly downloaded copy', async ({
	page
}) => {
	await page.goto(ignore);
	const active = await activeDownloads(page);
	await page.getByLabel('Node.js').check();
	await page.getByLabel('Python').check();
	await page.locator('main input[type=file]').setInputFiles({
		name: '.gitignore',
		mimeType: 'text/plain',
		buffer: Buffer.from('GardenCanary/\n!GardenCanary/\n')
	});
	const review = page.getByLabel('.gitignore preview');
	await expect(review).toHaveValue(/!GardenCanary/);
	const text = await review.inputValue();
	expect(text.match(/^dist\/$/gm)).toHaveLength(1);
	expect(text).toContain('node_modules/');
	expect(text).toContain('__pycache__/');
	expect(await active()).toBe(0);
	// Chromium may rename the dotfile to gitignore.txt. Verify the requested name and the delivered bytes.
	await page.evaluate(() => {
		document.addEventListener(
			'click',
			(e) => {
				if (e.target instanceof HTMLAnchorElement && e.target.download)
					document.documentElement.dataset.exportName = e.target.download;
			},
			true
		);
	});
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		button(page, 'Download .gitignore').click()
	]);
	await expect(page.locator('html')).toHaveAttribute('data-export-name', '.gitignore');
	expect(file.suggestedFilename()).toMatch(/^\.?gitignore(?:\.txt)?$/);
	expect((await downloaded(file)).toString()).toBe(text);
	expect(await active()).toBe(1);
	await layout(page);
	await button(page, 'Clear templates').click();
	await expect(review).toHaveValue('GardenCanary/\n!GardenCanary/\n');
	await expect.poll(active).toBe(0);
	await button(page, 'Clear').click();
	await expect(review).toHaveValue('');
	await expect(button(page, 'Download .gitignore')).toHaveCount(0);
});

test('browser compatibility lists only local feature availability and its limits', async ({
	page
}) => {
	await page.goto(features);
	const panel = page.getByRole('region', { name: 'Local browser features' });
	const status = await page.evaluate(() =>
		'VideoDecoder' in window ? 'Supported' : 'Not detected'
	);
	await expect(panel.locator('.tile').filter({ hasText: 'Video decoding' })).toContainText(status);
	await expect(panel).toContainText('not permissions');
	await expect(panel).not.toContainText(/Mozilla\/|AppleWebKit\/|Chrome\//);
	await expect(panel.locator('input, button, a')).toHaveCount(0);
	await layout(page);
});

test('shortcut display is limited to the focused button and clears on release, Tab and blur', async ({
	page
}) => {
	await page.goto(shortcut);
	const pad = button(page, 'Focus to preview shortcuts');
	const shown = page.getByRole('region', { name: 'Shortcut pad' }).getByRole('status');
	await expect(shown).toHaveText('No keys held');
	await page.keyboard.down('a');
	await expect(shown).toHaveText('No keys held');
	await page.keyboard.up('a');
	await pad.click();
	await expect(pad).toBeFocused();
	await page.keyboard.down('Shift');
	await page.keyboard.down('j');
	await expect(shown).toHaveText('Shift + J');
	await page.keyboard.up('j');
	await expect(shown).toHaveText('No keys held');
	await page.keyboard.up('Shift');
	await page.keyboard.down('g');
	await expect(shown).toHaveText('G');
	await pad.blur();
	await expect(shown).toHaveText('No keys held');
	await page.keyboard.up('g');
	// Tab moves focus to the FAQ below the fold. Measure before the native focus scroll.
	await layout(page);
	await pad.focus();
	await page.keyboard.press('Tab');
	await expect(pad).not.toBeFocused();
	await page.keyboard.press('ControlOrMeta+k');
	const search = page.getByRole('dialog').getByRole('combobox');
	await search.pressSequentially('GardenCanary');
	await expect(search).toHaveValue('GardenCanary');
	await search.press('Escape');
	await expect(page.getByRole('dialog')).toBeHidden();
	await expect(shown).toHaveText('No keys held');
});

test('codec keeps the original default, reverses UTF-8, flags malformed bytes and opens references', async ({
	page
}) => {
	await page.goto(codec);
	await expect(radio(page, 'Base64')).toHaveAttribute('aria-checked', 'true');
	await page.getByText(/Common MIME labels/).click();
	await expect(page.getByText('application/json', { exact: true })).toBeVisible();
	await radio(page, 'URL').click();
	await page.getByText(/HTTP status codes/).click();
	await expect(page.getByText('Not found', { exact: true })).toBeVisible();
	await radio(page, 'Text codes').click();
	await page.getByLabel('Text input').fill('A 🍱');
	await expect(page.locator('pre.out')).toHaveText('41 20 f0 9f 8d b1');
	await button(page, 'Use output and reverse').click();
	await expect(page.locator('pre.out')).toHaveText('A 🍱');
	await page.getByLabel('UTF-8 hex input').fill('c0 80');
	await expect(page.getByRole('alert')).toContainText('not valid UTF-8');
	await page.getByRole('combobox', { name: 'Text format' }).selectOption('ascii');
	await page.getByLabel('ASCII values input').fill('65 66');
	await expect(page.locator('pre.out')).toHaveText('AB');
	await page.getByText(/ASCII values · offline reference/).click();
	await expect(page.getByText('65 / 0x41')).toBeVisible();
	await layout(page);
});

test('existing UUID alias still defaults to v7 with a separate compact sample mode', async ({
	page
}) => {
	await page.goto(ids);
	const output = page.locator('pre.uuids');
	await expect(output).toContainText(/[a-f0-9]{8}-[a-f0-9]{4}-7/);
	await radio(page, 'Sample IDs').click();
	await page.getByLabel('How many').fill('3');
	await page.getByLabel('Length').fill('4');
	await page.getByLabel('Alphabet').selectOption('Letters');
	await expect(output).toHaveText('aaaa\naaab\naaac');
	await page.getByLabel('Length').fill('12');
	await expect(output).toContainText('aaaaaaaaaaab');
	await layout(page);
	await page.getByLabel('Length').fill('2');
	await expect(page.getByRole('alert')).toContainText('3 to 16');
	await radio(page, 'v4 · random').click();
	await expect(output).toContainText(/[a-f0-9]{8}-[a-f0-9]{4}-4/);
});

test(
	'the bounded regex worker escapes literals, splits and exports matching groups only on request',
	base,
	async ({ page }) => {
		await page.goto(regex);
		const clipboard = await captureClipboard(page);
		const active = await activeDownloads(page);
		const pattern = page.locator('.pattern input');
		const text = page.getByLabel('Test text');
		await page.getByRole('checkbox', { name: /Literal text/ }).check();
		await pattern.fill('.');
		await text.fill('GardenCanary.tea..');
		await radio(page, 'Split').click();
		await expect(page.getByLabel('Split output')).toHaveText(
			'[\n  "GardenCanary",\n  "tea",\n  "",\n  ""\n]'
		);
		await button(page, 'Copy regex').click();
		expect(await clipboard()).toBe('/\\./g');
		await page.getByRole('checkbox', { name: /Literal text/ }).uncheck();
		await pattern.fill('(?<name>tea|jam)');
		await text.fill('tea jam tea');
		await radio(page, 'Groups').click();
		await expect(page.getByRole('list').filter({ hasText: 'jam' })).toBeVisible();
		expect(await active()).toBe(0);
		const [file] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Download matches JSON').click()
		]);
		expect(file.suggestedFilename()).toBe('matches.json');
		expect(JSON.parse((await downloaded(file)).toString())).toMatchObject([
			{ index: 0, value: 'tea', named: { name: 'tea' } },
			{ index: 4, end: 7, groups: ['jam'] },
			{ index: 8, value: 'tea' }
		]);
		await layout(page);
		await pattern.fill('[');
		await expect(button(page, 'Download matches JSON')).toHaveCount(0);
		await expect.poll(active).toBe(0);
		await button(page, 'Clear').click();
		await expect(page.locator('#regex-status')).toHaveText('');
	}
);

test(
	'the formatter locates XML errors and previews only inert input or fixed examples',
	base,
	async ({ page }) => {
		await page.goto(format);
		const editor = page.locator('#fmt-in');
		const result = page.getByRole('region', { name: 'Result', exact: true });
		await expect(result.locator('pre')).toContainText('const greet');
		await editor.fill('<root>\n  <item id=1/>\n</root>');
		await button(page, 'Check XML').click();
		await expect(result.getByRole('alert')).toContainText('line 2, column 12');
		await button(page, 'Show').click();
		expect(await editor.evaluate((el: HTMLTextAreaElement) => el.value[el.selectionStart])).toBe(
			'1'
		);
		await editor.fill('<root>GardenCanary &amp; tea</root>');
		await button(page, 'Check XML').click();
		await expect(result.getByRole('status')).toContainText('Well-formed XML');
		await page.locator('#fmt-lang').selectOption('html');
		await editor.fill('<h1>GardenCanary</h1><p>Tea &amp; rice</p>');
		await button(page, 'Static preview').click();
		const preview = result.getByRole('region', { name: 'Static preview' });
		await expect(preview).toContainText('Tea & rice');
		await editor.fill('<img src="https://dev-example.invalid/GardenCanary.png">');
		await expect(preview.getByRole('alert')).toContainText('no attributes');
		await expect(preview.locator('img, a, script, style, iframe')).toHaveCount(0);
		await radio(page, 'CSS example').click();
		await expect(preview).toContainText('#eeffff');
		await expect(preview.locator('.swatch span').first()).toHaveCSS(
			'background-color',
			'rgb(20, 51, 72)'
		);
		await radio(page, 'JSON example').click();
		await expect(preview).toContainText('servings');
		await expect(editor).toHaveValue(/GardenCanary\.png/);
		await layout(page);
		await button(page, 'Clear').click();
		await expect(editor).toHaveValue('');
		await expect(preview).toHaveCount(0);
	}
);

test(
	'home handoffs are consumed once without writing code or rules to a persistent shelf',
	base,
	async ({ page }) => {
		const main = page.getByRole('main');
		for (const [title, name, input, field] of [
			['Ignore file builder', 'rules.txt', 'GardenCanary/', page.getByLabel('Additional rules')],
			['Code formatter & minifier', 'menu.json', '{"dish":"GardenCanary"}', page.locator('#fmt-in')]
		] as const) {
			await page.goto('./');
			await main
				.locator('input[type=file]')
				.first()
				.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(input) });
			await choose(main, title);
			await expect(field).toHaveValue(input);
			if (name === 'menu.json')
				await expect(page.getByLabel('Formatted code')).toContainText('GardenCanary');
			await page.reload();
			await expect(field).toBeVisible();
			await expect(field).not.toHaveValue(/GardenCanary/);
		}
		expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
	}
);

test(
	'developer searches and incoming links resolve under the configured base',
	base,
	async ({ page, baseURL }) => {
		await page.goto('tools');
		const first = page.getByRole('region', { name: 'Search results' }).getByRole('link').first();
		for (const [term, path] of [
			['semver', version],
			['utm builder', query],
			['conventional commit', change],
			['gitignore', ignore],
			['keyboard shortcuts', shortcut],
			['browser features', features],
			['morse code', codec],
			['base32', codec],
			['ascii values', codec],
			['http status codes', 'tools/url-encode-decode'],
			['mime labels', 'tools/base64-encode-decode'],
			['sample identifiers', ids],
			['xml validator', format],
			['static html preview', format],
			['escape regex', regex]
		] as const) {
			await page.getByRole('searchbox').fill(term);
			await expect(first, term).toHaveAttribute('href', new URL(path, baseURL).pathname);
		}
		await first.click();
		await expect(page.getByLabel('Test text')).toBeVisible();
		const related = page.getByRole('region', { name: 'Related tools' });
		await related.getByRole('link', { name: /^Keyboard shortcut preview/ }).click();
		await expect(button(page, 'Focus to preview shortcuts')).toBeVisible();
		await related.getByRole('link', { name: /^Browser compatibility preview/ }).click();
		await expect(page.getByRole('region', { name: 'Local browser features' })).toBeVisible();
		await related.getByRole('link', { name: /^Query string builder/ }).click();
		await expect(page.getByLabel('Base link')).toBeVisible();
		await page.goto('tools/diff-checker');
		await expect(page.getByRole('table', { name: 'Line differences' })).toBeVisible();
		await page.getByText(/Version control terms/).click();
		await expect(page.getByText('A movable label for a line of work.')).toBeVisible();
		await related.getByRole('link', { name: /^Change description helper/ }).click();
		await expect(page.getByLabel('Description', { exact: true })).toBeVisible();
		await related.getByRole('link', { name: /^Version compatibility calculator/ }).click();
		await expect(page.getByLabel('Candidate version')).toBeVisible();
		await related.getByRole('link', { name: /^Ignore file builder/ }).click();
		await expect(page.getByLabel('.gitignore preview')).toBeVisible();
	}
);

test(
	'six developer studios and upgraded tools reopen offline after first use',
	base,
	async ({ page, context, browserName }) => {
		await page.goto('./');
		test.skip(
			!(await page.evaluate(() => !!navigator.serviceWorker)),
			'No service worker in this browser.'
		);
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		for (const offline of [false, true]) {
			if (offline) {
				if (browserName === 'chromium') {
					const cdp = await context.newCDPSession(page);
					await cdp.send('Network.clearBrowserCache');
					await cdp.detach();
				}
				await context.setOffline(true);
			}
			await page.goto(version);
			await expect(page.getByRole('region', { name: 'Version results' })).toContainText(
				'higher precedence'
			);
			await page.goto(query);
			await button(page, 'Add field').click();
			await page.getByLabel('Name 1').fill('sample-row-482');
			await expect(page.getByLabel('Plain query')).toHaveValue('sample-row-482=');
			await page.goto(change);
			await button(page, 'Try a sample').click();
			await expect(page.getByText('feat/menu-show-seasonal-items')).toBeVisible();
			await page.goto(ignore);
			await page.getByLabel('Python').check();
			await expect(page.getByLabel('.gitignore preview')).toHaveValue(/__pycache__/);
			await page.goto(features);
			await expect(page.getByText('WebAssembly', { exact: true })).toBeVisible();
			await page.goto(shortcut);
			await button(page, 'Focus to preview shortcuts').focus();
			await page.keyboard.down('u');
			await expect(page.locator('main kbd')).toHaveText('U');
			await page.keyboard.up('u');
			await page.goto(`${codec}#text`);
			await page.getByLabel('Text input').fill('Z');
			await expect(page.locator('pre.out')).toHaveText('5a');
			await page.goto(ids);
			await radio(page, 'Sample IDs').click();
			await expect(page.locator('pre.uuids')).toContainText('AAAAAB');
			await page.goto(regex);
			await radio(page, 'Split').click();
			await expect(page.getByLabel('Split output')).toContainText('2025');
			await page.goto(format);
			await expect(page.getByLabel('Formatted code')).toContainText('const greet');
			await page.locator('#fmt-in').fill('<menu/>');
			await button(page, 'Check XML').click();
			await expect(page.getByText('Well-formed XML 1.0 document.')).toBeVisible();
			await button(page, 'Static preview').click();
			await radio(page, 'HTML example').click();
			await expect(page.getByRole('region', { name: 'Static preview' })).toContainText(
				'Lunch menu'
			);
		}
		await context.setOffline(false);
	}
);
