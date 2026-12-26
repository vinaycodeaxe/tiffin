import { crc32 } from 'node:zlib';
import type { Page } from '@playwright/test';
import { activeDownloads, expect, pngFile, test } from './fixtures';
import { expectAccessible, imagePixels, pixelPng, pngSize } from './formats';
import {
	accessibleStudio,
	choose,
	keepShelf,
	matchesPreview,
	narrow,
	saveImage
} from './publishing';

const shot = 'tools/screenshot-beautifier';
const social = 'tools/social-card-maker';
const results = 'tools/ctf-results-cards';
const practice = 'tools/privacy-mini-ctf';
const base = { tag: '@base' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const pick = (page: Page) => page.getByRole('main').locator('input[type=file]');
const blue: [number, number, number, number] = [33, 88, 169, 255];
const black = [0, 0, 0, 255];
const privateText =
	/private-canary|privatecolumn|orchid, north|hello@example\.com|mira@example\.invalid|test:shelf-write/i;
const leaks: string[] = [];

test.beforeEach(narrow);
test.beforeEach(async ({ page, context }) => {
	leaks.length = 0;
	await keepShelf(page);
	context.on('request', (r) => {
		if (r.method() !== 'GET' || r.postData() || privateText.test(decodeURIComponent(r.url())))
			leaks.push(r.url());
	});
	page.on('console', (line) => {
		if (privateText.test(line.text())) leaks.push('console');
	});
});

test.afterEach(async ({ page, context }) => {
	expect(leaks).toEqual([]);
	expect(
		await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]))
	).not.toMatch(privateText);
	const { origins } = await context.storageState({ indexedDB: true });
	expect(origins).toMatchObject([
		{
			indexedDB: [
				{
					name: 'tiffin',
					stores: expect.arrayContaining([expect.objectContaining({ name: 'shelf', records: [] })])
				}
			]
		}
	]);
	expect(JSON.stringify(origins)).not.toMatch(privateText);
});

async function checkLayout(page: Page) {
	// Measure from the start, not mid-scroll with links underneath sticky navigation.
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise(requestAnimationFrame);
		window.scrollTo({ top: 0, behavior: 'instant' });
	});
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	if (await page.locator('.publishing').count()) await accessibleStudio(page);
	else await expectAccessible(page);
}

function withComment(png: Buffer) {
	const body = Buffer.from('tEXtComment\0private-canary');
	const size = Buffer.alloc(4);
	const crc = Buffer.alloc(4);
	size.writeUInt32BE(body.length - 4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([png.subarray(0, 33), size, body, crc, png.subarray(33)]);
}

async function reviewPng(page: Page) {
	await button(page, 'Review PNG').press('Enter');
	const check = page.getByRole('checkbox', { name: /I checked the reopened PNG/ });
	await expect(check).toBeVisible();
	await expect(button(page, 'Download reviewed PNG')).toHaveCount(0);
	await check.press('Space');
	const png = await saveImage(page, 'Download reviewed PNG');
	const same = await page
		.getByAltText('Reopened flattened screenshot')
		.evaluate(async (image: HTMLImageElement, b64) => {
			const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0));
			const copy = await createImageBitmap(new Blob([bytes]));
			const { width, height } = copy;
			if (image.naturalWidth !== width || image.naturalHeight !== height) return false;
			const g = new OffscreenCanvas(width, height).getContext('2d')!;
			g.drawImage(image, 0, 0);
			const preview = g.getImageData(0, 0, width, height).data;
			g.drawImage(copy, 0, 0);
			copy.close();
			const data = g.getImageData(0, 0, width, height).data;
			return data.every((v, i) => v === preview[i]);
		}, png.toString('base64'));
	expect(same).toBe(true);
	return png;
}

async function coordinates(page: Page, left: number, top: number, width: number, height: number) {
	for (const [label, value] of Object.entries({
		Left: left,
		Top: top,
		Width: width,
		Height: height
	}))
		await page.getByLabel(`${label} (px)`, { exact: true }).fill(String(value));
}

test('switching into and out of private editors discards a pending batch intake', async ({
	page
}) => {
	for (const [slug, open, close] of [
		['pixelate-or-blur-areas', 'Private screenshot review', 'Clear & return to batch tools'],
		['favicon-generator', 'Use initials or emoji', 'Clear & return to logos']
	] as const) {
		await page.goto(`tools/${slug}`);
		const finish = await page.evaluateHandle(() => {
			const file = new File(['not used'], 'private-canary.png', { type: 'image/png' });
			const head = file.slice();
			const bytes = head.arrayBuffer();
			let release: () => void;
			const wait = new Promise<void>((resolve) => (release = resolve));
			// Keep the type check in flight until the original batch workspace is visible again.
			head.arrayBuffer = async () => {
				document.documentElement.dataset.reading = 'yes';
				await wait;
				return bytes;
			};
			file.slice = () => head;
			const event = new Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'clipboardData', { value: { files: [file] } });
			document.body.dispatchEvent(event);
			return async () => {
				release();
				await bytes;
				await new Promise(requestAnimationFrame);
			};
		});
		await expect(page.locator('html')).toHaveAttribute('data-reading', 'yes');
		await button(page, open).click();
		await expect(pick(page)).toHaveCount(slug === 'favicon-generator' ? 0 : 1);
		await button(page, close).click();
		await finish.evaluate((release) => release());
		await finish.dispose();
		await expect(page.getByRole('region', { name: 'Add your files' })).toBeVisible();
		await expect(page.getByRole('region', { name: 'Input files' })).toHaveCount(0);
	}
});

test(
	'private area intake rejects bad files and flattens only approved pixels without source metadata',
	base,
	async ({ page }) => {
		const ocr: string[] = [];
		page.on('request', (r) => {
			if (r.url().includes('/vendor/tesseract')) ocr.push(r.url());
		});
		await page.goto('tools/pixelate-or-blur-areas');
		await button(page, 'Private screenshot review').press('Enter');
		await expect(page.getByRole('region', { name: 'Options' })).toHaveCount(0);
		await expect(button(page, 'Choose screenshot')).toBeVisible();
		const active = await activeDownloads(page);
		const oversized = pixelPng(1, 1, () => blue);
		oversized.writeUInt32BE(30000, 16);
		oversized.writeUInt32BE(30000, 20);
		await pick(page).setInputFiles(pngFile('large.png', oversized));
		await expect(page.getByRole('alert')).toContainText('too large');
		await pick(page).setInputFiles(pngFile('bad.png', Buffer.from('not a picture')));
		await expect(page.getByRole('alert')).toContainText('still JPEG');
		const png = withComment(pixelPng(320, 180, (x) => (x === 0 ? [0, 0, 0, 0] : blue)));
		await page.evaluate((data) => {
			const clipboardData = new DataTransfer();
			clipboardData.items.add(
				new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'private-canary.png', {
					type: 'image/png'
				})
			);
			document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
		}, png.toString('base64'));
		await button(page, 'Suggest details with OCR').click();
		await expect(page.getByText(/OCR is not cached/)).toBeVisible();
		expect(ocr).toEqual([]);
		await coordinates(page, 16, 12, 400, 24);
		await expect(button(page, 'Add cover')).toBeDisabled();
		await page.getByLabel('Width (px)').fill('48');
		await expect(button(page, 'Review PNG')).toBeDisabled();
		await button(page, 'Add cover').press('Enter');
		await checkLayout(page);
		const out = await reviewPng(page);
		for (let i = 8; i < out.length; i += out.readUInt32BE(i) + 12)
			expect(['IHDR', 'PLTE', 'IDAT', 'IEND']).toContain(out.toString('latin1', i + 4, i + 8));
		expect(out.includes('private-canary')).toBe(false);
		const decoded = await imagePixels(page, out, [
			[0, 3],
			[15, 12],
			[16, 12],
			[63, 35],
			[64, 35],
			[20, 36]
		]);
		expect(decoded).toEqual({
			width: 320,
			height: 180,
			pixels: [[255, 255, 255, 255], blue, black, black, blue, blue]
		});
		expect(await active()).toBe(1);
		await button(page, 'Back to editing').click();
		expect(await active()).toBe(0);
		await button(page, 'Remove cover 1').press('Enter');
		await expect(page.getByText(/0 opaque covers/)).toBeVisible();
		await button(page, 'Clear screenshot').click();
		await expect(page.locator('.publishing canvas')).toHaveCount(0);
		await expect(page.getByText(/private-canary/)).toHaveCount(0);
		await button(page, 'Clear & return to batch tools').click();
		await expect(page.getByRole('region', { name: 'Options' })).toBeVisible();
	}
);

test('one temporary Home handoff supports drag, annotations, framing and replacement', async ({
	page
}) => {
	await page.goto('./');
	await pick(page)
		.first()
		.setInputFiles(
			pngFile(
				'private-canary.png',
				pixelPng(400, 220, () => blue)
			)
		);
	await choose(page.getByRole('main'), 'Screenshot beautifier');
	await expect(button(page, 'Download PNG')).toBeEnabled();
	await page.getByRole('radio', { name: 'Device' }).click();
	const device = await saveImage(page);
	expect((await imagePixels(page, device, [[231, 40]])).pixels[0]).toEqual([7, 9, 18, 255]);
	await button(page, 'Private review & markup').click();
	const canvas = page.locator('.publishing canvas');
	await canvas.evaluate((c) => c.scrollIntoView({ block: 'center', behavior: 'instant' }));
	const box = (await canvas.boundingBox())!;
	await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3, { steps: 4 });
	await page.mouse.up();
	await expect(button(page, 'Discard selection')).toBeVisible();
	await button(page, 'Add cover').click();
	await page.getByLabel('Mark type').selectOption('label');
	await coordinates(page, 250, 20, 128, 42);
	await page.getByLabel('Annotation text').fill('PrivateColumn');
	await button(page, 'Add label').click();
	await page.getByLabel('Include frame and background').check();
	await page.getByRole('radio', { name: 'Browser', exact: true }).click();
	await expect(page.getByRole('radio', { name: 'Browser', exact: true })).toBeChecked();
	await expect(page.locator('body')).not.toContainText('Download PNG');
	const active = await activeDownloads(page);
	const png = await reviewPng(page);
	const framed = await imagePixels(page, png, [
		[231, 40],
		[180, 140],
		[290, 73],
		[250, 200]
	]);
	expect(framed).toEqual({
		width: 462,
		height: 301,
		pixels: [[230, 235, 243, 255], black, [52, 25, 117, 255], blue]
	});
	await pick(page).setInputFiles(
		pngFile(
			'next.png',
			pixelPng(48, 48, () => blue)
		)
	);
	await expect(page.getByText(/0 opaque covers/)).toBeVisible();
	await expect(button(page, 'Download reviewed PNG')).toHaveCount(0);
	expect(await active()).toBe(0);
	await button(page, 'Clear & return to framing').click();
	await expect(button(page, 'Download PNG')).toBeDisabled();
	await page.reload();
	await expect(button(page, 'Choose screenshot')).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
});

async function openPrivate(page: Page) {
	await page.goto(shot);
	await button(page, 'Private review & markup').click();
	await expect(button(page, 'Choose screenshot')).toBeVisible();
}

async function sampleOcr(page: Page) {
	const b64 = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 880;
		c.height = 280;
		const g = c.getContext('2d')!;
		g.textRendering = 'geometricPrecision';
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, c.width, c.height);
		g.font = '52px Arial, sans-serif';
		g.fillStyle = '#142040';
		g.fillText('Name: Marina Vale', 48, 90);
		g.fillText('hello@example.com', 48, 214);
		return c.toDataURL().split(',')[1]!;
	});
	await pick(page).setInputFiles(pngFile('private-canary.png', Buffer.from(b64, 'base64')));
	await button(page, 'Suggest details with OCR').click();
	await expect(button(page, 'Approve cover')).toBeVisible({ timeout: 60_000 });
	await expect(page.getByText(/0 opaque covers/)).toBeVisible();
	await expect(button(page, 'Review PNG')).toBeDisabled();
	await expect(page.getByText(/Possible name at/)).toBeVisible();
	await button(page, 'Dismiss').press('Enter');
	await expect(page.getByText(/Possible email at/)).toBeVisible();
	await expect(page.getByText(/0 opaque covers/)).toBeVisible();
	await button(page, 'Approve cover').press('Enter');
	const out = await reviewPng(page);
	const sample = await imagePixels(page, out, [
		[250, 75],
		[250, 200],
		[760, 200]
	]);
	expect(sample.pixels[0]).not.toEqual(black);
	expect(sample.pixels[1]).toEqual(black);
	expect(sample.pixels[2]).toEqual([255, 255, 255, 255]);
}

test(
	'saved English OCR proposes name and email separately and keeps working offline',
	base,
	async ({ page, context, browserName }) => {
		await page.goto('settings');
		const pack = page.getByRole('listitem').filter({ hasText: 'Text recognition (OCR)' });
		await pack.getByRole('button', { name: 'Download', exact: true }).click();
		await expect(pack.getByText('Offline', { exact: true })).toBeVisible({ timeout: 60_000 });
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		await openPrivate(page);
		await sampleOcr(page);
		if (browserName === 'chromium') await clearHttpCache(page);
		await context.setOffline(true);
		await openPrivate(page);
		await sampleOcr(page);
		await context.setOffline(false);
	}
);

async function mapColumns(page: Page, rank: string, team: string, score: string) {
	for (const [name, label] of [
		['Rank', rank],
		['Team alias', team],
		['Score', score]
	] as const)
		await page.getByLabel(`${name} column`).selectOption({ label });
}

/** Capture the actual draw calls as well as independently decoding every exported pixel. */
async function drawnText(page: Page) {
	const handle = await page.evaluateHandle(() => {
		const labels: string[] = [];
		// eslint-disable-next-line @typescript-eslint/unbound-method -- preserving the target canvas
		const fill = CanvasRenderingContext2D.prototype.fillText;
		CanvasRenderingContext2D.prototype.fillText = function (...args) {
			if (this.canvas.closest('.card-preview')) labels.push(args[0]);
			fill.apply(this, args);
		};
		return () => labels;
	});
	return () => handle.evaluate((get) => get());
}

test(
	'CSV cards require explicit review, preserve public ties and zero, and exclude other data',
	base,
	async ({ page }) => {
		await page.goto(results);
		const active = await activeDownloads(page);
		const labels = await drawnText(page);
		const input =
			'\uFEFFEmail,Team,Score,Rank,Internal note\r\nx@example.invalid,Pine,0,4,PrivateColumn\r\na@example.invalid,"Orchid, North",960,1,PrivateColumn\r\nb@example.invalid,Cedar,880,2,PrivateColumn\r\nc@example.invalid,कमल,880,2,PrivateColumn';
		await page.getByRole('region', { name: 'Add a CSV file' }).evaluate((el, csv) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File([csv], 'private-canary.csv', { type: 'text/csv' }));
			el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
		}, input);
		await expect(page.getByLabel('Rank column')).toHaveValue('-1');
		await mapColumns(page, 'Rank', 'Rank', 'Score');
		await expect(page.getByRole('alert')).toContainText('different columns');
		await page.getByLabel('Team alias column').selectOption({ label: 'Team' });
		const expected = [
			'1',
			'Orchid, North',
			'960',
			'2',
			'Cedar',
			'880',
			'2',
			'कमल',
			'880',
			'4',
			'Pine',
			'0'
		];
		await expect(page.getByRole('cell')).toHaveText(expected);
		await expect(page.locator('.publishing canvas')).toHaveCount(0);
		await button(page, 'Approve results & make card').press('Enter');
		await expect(page.getByRole('heading', { name: 'Results card preview' })).toBeFocused();
		await checkLayout(page);
		const png = await saveImage(page);
		await matchesPreview(page, png);
		expect((await labels()).slice(-12)).toEqual(expected);
		expect((await labels()).join(' ')).not.toMatch(
			/privatecolumn|email|internal|example\.invalid/i
		);
		expect(pngSize(png)).toEqual({ width: 1200, height: 752 });
		await page.getByLabel('Ranks to show').selectOption('3');
		await expect(page.getByRole('cell')).toHaveText(expected.slice(0, 9));
		await expect(button(page, 'Download PNG')).toHaveCount(0);
		expect(await active()).toBe(0);
		const file = (text: string) => ({
			name: 'change.csv',
			mimeType: 'text/csv',
			buffer: Buffer.from(text)
		});
		await pick(page).setInputFiles(
			file(
				input
					.replaceAll('PrivateColumn', 'different!')
					.replaceAll('@example.invalid', '@other.invalid')
			)
		);
		await mapColumns(page, 'Rank', 'Team', 'Score');
		await button(page, 'Approve results & make card').click();
		expect((await saveImage(page)).equals(png)).toBe(true);
		const longAlias = 'W'.repeat(36);
		await pick(page).setInputFiles(file(`Rank,Team,Score\n1,${longAlias},1234567890.0001`));
		await mapColumns(page, 'Rank', 'Team', 'Score');
		await button(page, 'Approve results & make card').click();
		await matchesPreview(page, await saveImage(page));
		const wrapped = (await labels()).slice(-3);
		expect(wrapped.slice(0, 2).join('')).toBe(longAlias);
		expect(wrapped[2]).toBe('1234567890.0001');
		await pick(page).setInputFiles(file(`Rank,Team,Score\n1,${'W'.repeat(80)},0`));
		await mapColumns(page, 'Rank', 'Team', 'Score');
		await button(page, 'Approve results & make card').click();
		await expect(page.getByRole('alert')).toContainText('too wide');
		await expect(button(page, 'Download PNG')).toHaveCount(0);
		await pick(page).setInputFiles(file('a,b,c\n1,"oops,2'));
		await expect(page.getByRole('alert')).toContainText('quote');
		await expect(button(page, 'Download PNG')).toHaveCount(0);
		await pick(page).setInputFiles(file('x'.repeat(1024 * 1024 + 1)));
		await expect(page.getByRole('alert')).toContainText('1024 KiB');
		expect(await active()).toBe(0);
		await button(page, 'Clear').click();
		await expect(page.getByRole('alert')).toHaveCount(0);
	}
);

async function play(page: Page, first: string, second: string) {
	await page.getByRole('checkbox', { name: new RegExp(first) }).press('Space');
	await button(page, 'Check choices').press('Enter');
	await expect(page.getByRole('heading', { name: 'Score: 1 / 4' })).toBeFocused();
	await expect(page.getByText(/· Missed\./)).toBeVisible();
	await button(page, 'Next scene').press('Enter');
	await page.getByRole('checkbox', { name: second }).press('Space');
	await button(page, 'Check choices').press('Enter');
	await expect(page.getByRole('heading', { name: 'Score: 2 / 4' })).toBeFocused();
}

test('fictional practice works by keyboard and shares the same score image for different choices', async ({
	page
}) => {
	await page.goto(practice);
	const active = await activeDownloads(page);
	const labels = await drawnText(page);
	await expect(pick(page)).toHaveCount(0);
	await page.getByText('Show a hint').press('Enter');
	await expect(page.getByText(/Look beyond/)).toBeVisible();
	await page.getByRole('checkbox', { name: /Signed in/ }).press('Space');
	await button(page, 'Reset practice').press('Enter');
	await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
	await expect(page.getByText(/Look beyond/)).toBeHidden();
	await play(page, 'Signed in', 'Phone');
	await checkLayout(page);
	const score = await saveImage(page);
	await matchesPreview(page, score);
	expect(await labels()).toEqual(['PRIVACY    /    MINI-CTF', 'Practice score', '2 / 4']);
	await button(page, 'Play again').press('Enter');
	expect(await active()).toBe(0);
	await expect(button(page, 'Download PNG')).toHaveCount(0);
	await play(page, 'Reminders', 'Home');
	expect((await saveImage(page)).equals(score)).toBe(true);
	await page
		.getByRole('region', { name: 'Related tools' })
		.getByRole('link', { name: /^CTF results/ })
		.click();
	await expect(button(page, 'Use fictional results')).toBeVisible();
	expect(await active()).toBe(0);
});

test('thumbnail text fits the chosen safe area and preview guides never reach the PNG', async ({
	page
}) => {
	await page.goto(social);
	await page.getByLabel('Output size').selectOption('thumbnail');
	await page.getByLabel('Headline', { exact: true }).fill('Light');
	await page.getByLabel('Supporting line').fill('');
	await page.getByLabel('Circle accents').uncheck();
	await page.getByRole('combobox', { name: 'Safe area', exact: true }).selectOption('vertical');
	await page.getByLabel('Caption placement').selectOption('bottom');
	const plain = await saveImage(page);
	await page.getByLabel('Show safe area').check();
	await checkLayout(page);
	const guide = await saveImage(page);
	expect(guide.equals(plain)).toBe(true);
	expect(pngSize(guide)).toEqual({ width: 1280, height: 720 });
	for (const placement of ['top', 'bottom']) {
		await page.getByLabel('Caption placement').selectOption(placement);
		const points: [number, number][] = [];
		for (let x = 0; x < 650; x += 6) for (let y = 0; y < 720; y += 6) points.push([x, y]);
		const { pixels } = await imagePixels(page, await saveImage(page), points);
		const ink = points.filter((_, i) => pixels[i]![0]! > 240);
		expect(ink.length).toBeGreaterThan(80);
		expect(
			ink.every(
				([x, y]) => x >= 128 && y >= 144 && y <= 576 && (placement === 'top' ? y < 360 : y > 360)
			)
		).toBe(true);
	}
	await page.getByLabel('Output size').selectOption('vertical');
	expect(pngSize(await saveImage(page))).toEqual({ width: 720, height: 1280 });
});

async function clearHttpCache(page: Page) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await cdp.detach();
}

test(
	'search and inbound links lead to reusable offline studios under the site base',
	base,
	async ({ page, context, browserName, baseURL }) => {
		await page.goto('tools');
		const hit = page.getByRole('region', { name: 'Search results' }).getByRole('link').first();
		const queries = [
			['screenshot privacy', shot],
			['thumbnail maker', social],
			['ctf scoreboard', results],
			['privacy quiz', practice]
		] as const;
		for (const [query, path] of queries) {
			await page.getByRole('searchbox').fill(query);
			await expect(hit).toHaveAttribute('href', new URL(path, baseURL).pathname);
		}
		await page.keyboard.press('ControlOrMeta+k');
		const palette = page.getByRole('dialog');
		await palette.getByRole('combobox').fill('privacy mini ctf');
		await palette.getByRole('combobox').press('Enter');
		await expect(button(page, 'Check choices')).toBeVisible();
		const links = page.getByRole('region', { name: 'Related tools' });
		await page.goto('tools/text-redactor');
		await links.getByRole('link', { name: /^Privacy mini-CTF/ }).click();
		await links.getByRole('link', { name: /^CTF results cards/ }).click();
		await expect(button(page, 'Use fictional results')).toBeVisible();
		await links.getByRole('link', { name: /^Social card maker/ }).click();
		await expect(page.getByLabel('Caption placement')).toBeVisible();
		await links.getByRole('link', { name: /^Screenshot beautifier/ }).click();
		await button(page, 'Private review & markup').click();
		await expect(button(page, 'Choose screenshot')).toBeVisible();
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		// Save lazy chunks through normal use under worker control, not by relying on the HTTP cache.
		await openPrivate(page);
		await page.goto(practice);
		await expect(button(page, 'Check choices')).toBeVisible();
		await page.goto(results);
		await expect(button(page, 'Use fictional results')).toBeVisible();
		if (browserName === 'chromium') await clearHttpCache(page);
		await context.setOffline(true);
		await openPrivate(page);
		await pick(page).setInputFiles(
			pngFile(
				'local.png',
				pixelPng(120, 60, () => blue)
			)
		);
		await button(page, 'Add cover').click();
		expect((await imagePixels(page, await reviewPng(page), [[2, 2]])).pixels[0]).toEqual(black);
		await page.goto(practice);
		await play(page, 'Reminders', 'Home');
		expect(pngSize(await saveImage(page))).toEqual({ width: 1200, height: 630 });
		await page.goto(results);
		await button(page, 'Use fictional results').click();
		await mapColumns(page, 'Place', 'Crew', 'Points');
		await button(page, 'Approve results & make card').click();
		await matchesPreview(page, await saveImage(page));
		await page.goto(social);
		await page.getByLabel('Output size').selectOption('compact');
		expect(pngSize(await saveImage(page))).toEqual({ width: 800, height: 800 });
		await context.setOffline(false);
	}
);
