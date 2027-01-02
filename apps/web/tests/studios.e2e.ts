import { inflateRawSync } from 'node:zlib';
import { buyMeACoffeeUrl, siteUrl } from '../site.config.js';
import {
	captureClipboard,
	downloaded,
	expect,
	inReach,
	makePdf,
	makePng,
	openMore,
	pageCount,
	pdfFile,
	pngFile,
	readZip,
	test
} from './fixtures';
import { expectAccessible, icoImages, imagePixels, pngSize } from './formats';

test.describe('studios', () => {
	test('regex: a catastrophic pattern is stopped and the page stays responsive', async ({
		page,
		browserName
	}) => {
		await page.goto('tools/regex-tester');
		await page.getByLabel('Test text').fill('a'.repeat(42) + '!');
		await page.locator('.pattern input').fill('^(a+)+$');
		// WebKit gives up on runaway patterns inside workers by itself (reporting no match); V8 needs our time limit.
		if (browserName === 'chromium')
			await expect(page.getByText(/Stopped after 1.5s/)).toBeVisible();
		else await expect(page.locator('#regex-status')).toContainText(/Stopped after|0 matches/);
		await page.locator('.pattern input').fill('a');
		await expect(page.getByText(/^42 matches/)).toBeVisible();
	});

	test('JSON: errors point at the line, valid input becomes a tree @smoke', async ({ page }) => {
		await page.goto('tools/json-studio');
		const input = page.locator('#json-in');
		await input.fill('{\n  "a": 1,\n  "b": [1, 2,]\n}');
		await expect(page.getByText(/line 3, column 14/)).toBeVisible();
		await expect(page.getByText(/trailing commas/)).toBeVisible();
		await input.fill('{"order":{"id":"A-1","items":[{"sku":"lassi"}]}}');
		const tree = page.getByRole('list', { name: 'JSON tree' });
		await expect(tree).toContainText('1 item');
		await page.getByRole('button', { name: 'Expand all' }).click();
		await expect(tree).toContainText('lassi');
	});

	test('SQL: query sample data in a worker @smoke', async ({ page }) => {
		await page.goto('tools/sql-on-files');
		await page.getByRole('button', { name: 'Try with sample orders' }).click();
		const table = page.getByRole('region', { name: 'Query result' });
		await expect(table).toContainText('revenue');
		await expect(table).toContainText('Pune');
	});

	test('QR: a created code scans back to the same text', async ({ page }) => {
		await page.goto('tools/qr-codes');
		await page.getByLabel('Link or text').fill('https://example.org/tiffin-e2e');
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'PNG' }).click()
		]);
		const png = await downloaded(download);
		await page.getByRole('radio', { name: 'Scan' }).click();
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'code.png', mimeType: 'image/png', buffer: png }]);
		await expect(page.getByText('https://example.org/tiffin-e2e').last()).toBeVisible();
	});

	test('QR: a UPI payment code checks the ID and scans back with a reminder to check the payee', async ({
		page
	}) => {
		await page.goto('tools/qr-codes');
		await page.getByRole('radio', { name: 'UPI payment' }).click();
		const save = page.getByRole('button', { name: 'PNG' });
		await page.getByLabel('UPI ID to pay').fill('chai@gmail.com');
		await expect(page.getByRole('main').getByRole('alert')).toContainText('email address');
		await page.getByLabel('UPI ID to pay').fill('chai.point@okhdfcbank');
		await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
		await expect(save).toBeDisabled();
		await page.getByLabel('Payee name').fill('चाय & Co');
		await expect(page.getByText('check the payee name it shows')).toBeVisible();
		const scan = async () => {
			const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
			const png = await downloaded(download);
			await page.getByRole('radio', { name: 'Scan' }).click();
			await page
				.locator('input[type=file]')
				.first()
				.setInputFiles([{ name: 'upi.png', mimeType: 'image/png', buffer: png }]);
			const found = page.locator('.found li').first();
			await expect(found).toContainText('chai.point@okhdfcbank');
			await expect(found).toContainText('check the payee name your payment app shows');
			return found;
		};
		// The amount is optional: without one, the person paying types it.
		const open = await scan();
		await expect(open).toContainText('चाय & Co');
		await expect(open).not.toContainText('₹');
		await page.getByRole('radio', { name: 'Create' }).click();
		await page.getByLabel('Amount in ₹ (optional)').fill('1,250.5');
		await page.getByLabel('Note (optional)').fill('Table 4');
		await expect(await scan()).toContainText(/₹1,250\.50\s*Payment note\s*Table 4/);
	});

	test('QR and 2FA: a camera allowed only after moving on is turned off again', async ({
		page
	}) => {
		await page.addInitScript(() => {
			const media = { allow: () => {}, tracks: [] as MediaStreamTrack[] };
			Object.assign(window, { media });
			if (typeof MediaDevices === 'undefined') return;
			const ask = () =>
				new Promise((resolve) => {
					media.allow = () => {
						const stream = document.createElement('canvas').captureStream(1);
						media.tracks.push(...stream.getTracks());
						resolve(stream);
					};
				});
			Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: ask });
		});
		const allow = () =>
			page.evaluate(async () => {
				const { media } = window as unknown as {
					media: { allow: () => void; tracks: MediaStreamTrack[] };
				};
				media.allow();
				await new Promise((resolve) => setTimeout(resolve, 100));
				return media.tracks.map((t) => t.readyState);
			});
		await page.goto('tools/qr-codes');
		test.skip(
			!(await page.evaluate(() => !!navigator.mediaDevices?.getUserMedia)),
			'No camera API'
		);
		await page.getByRole('radio', { name: 'Scan' }).click();
		await page.getByRole('button', { name: 'Use camera' }).click();
		await page.getByRole('radio', { name: 'Create' }).click();
		expect(await allow()).toEqual(['ended']);
		await page.goto('tools/2fa-code-generator');
		await page.getByRole('button', { name: 'Scan with camera' }).click();
		await page.getByRole('link', { name: 'Tiffin', exact: true }).first().click();
		await expect(page.locator('h1')).not.toContainText('2FA');
		expect(await allow()).toEqual(['ended']);
	});

	test('passwords are generated with the chosen length', async ({ page }) => {
		await page.goto('tools/password-generator');
		const value = await page.locator('output.value').textContent();
		expect(value?.length).toBe(20);
	});

	test('codec: decodes a JWT', async ({ page }) => {
		await page.goto('tools/encode-decode-hash#jwt');
		await expect(page.getByRole('region', { name: 'Payload', exact: true })).toContainText(
			'John Doe'
		);
	});
});

test.describe('recipes', () => {
	test('step search keeps compatible matches, with an explicit override and a fresh picker each time', async ({
		page,
		isMobile
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('recipes/new');
		const first = page.getByRole('region', { name: 'What should happen first?' });
		const search = page.getByRole('searchbox', { name: 'Search steps' });
		const name = page.getByRole('textbox', { name: 'Name', exact: true });
		const steps = page.getByRole('list', { name: 'Steps', exact: true });
		const add = page.getByRole('button', { name: 'Add a step' });
		const next = page.getByRole('region', { name: 'Add the next step' });
		const override = next.getByRole('checkbox', { name: 'Show every tool' });
		await expect(name).toHaveCount(0);
		await expect(search).not.toBeFocused();
		await inReach(search);
		await inReach(first.getByRole('button', { name: /^Merge PDF/ }));
		await inReach(first.getByRole('button', { name: /^Compress PDF/ }));
		await search.press('/');
		await expect(search).toHaveValue('/');
		await search.press('ControlOrMeta+k');
		await expect(page.getByRole('dialog', { name: 'Search tools and recipes' })).toBeVisible();
		await page.keyboard.press('Escape');
		await search.fill('JSON Studio');
		await search.press('Enter');
		await expect(first.getByRole('status')).toContainText('No matching steps');
		await first.getByRole('button', { name: 'Clear search' }).click();
		await expect(search).toBeFocused();
		await expect(first.getByRole('heading', { name: 'Images' })).toBeVisible();
		await search.fill('shrink');
		await search.press('ArrowDown');
		await expect(first.getByRole('button', { name: /^Compress PDF/ })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(name).toHaveValue('Compress PDF');
		await name.fill('Keep my name');
		if (isMobile) {
			await add.tap();
			await expect(next.getByRole('heading', { name: 'Add the next step' })).toBeFocused();
		} else {
			await add.press('Enter');
			await expect(search).toBeFocused();
		}
		await inReach(search);
		await expect(search).toHaveValue('');
		await search.fill('page numbers');
		await expect(next.getByRole('button', { name: /^Watermark & page numbers/ })).toBeVisible();
		await search.press('Escape');
		await expect(search).toHaveValue('');
		// This compatible tool ranks below the first 30 catalogue hits for "file".
		await search.fill('file');
		await expect(next.getByRole('button', { name: /^Create ZIP/ })).toBeVisible();
		await search.fill('Compress image');
		await expect(next.getByRole('status')).toContainText('No matching steps');
		await override.check();
		await next.getByRole('button', { name: /^Compress image/ }).click();
		await expect(steps.getByRole('button', { name: 'Compress image' })).toHaveAccessibleDescription(
			/can't use the files from the previous step/
		);
		await expect(page.getByText('Possible output')).toHaveCount(0);
		const remove = steps.getByRole('button', { name: 'Remove step' });
		await remove.last().click();
		await expect(steps.getByRole('button', { name: 'Compress PDF' })).toBeFocused();
		await add.click();
		await expect(override).not.toBeChecked();
		await search.fill('page numbers');
		await next.getByRole('button', { name: 'Done' }).click();
		await expect(add).toBeFocused();
		await remove.click();
		await expect(first.getByRole('heading', { name: 'What should happen first?' })).toBeFocused();
		await expect(page.getByRole('button', { name: 'Save & run' })).toBeDisabled();
		await search.fill('PDF to images');
		await search.press('Enter');
		await expect(name).toHaveValue('Keep my name');
		await expect(page.getByRole('status').filter({ hasText: 'Possible output' })).toContainText(
			'PNG, JPG, WebP'
		);
	});

	test('recovering from invalid input and reordering steps updates the file type guidance', async ({
		page
	}) => {
		const search = page.getByRole('searchbox', { name: 'Search steps' });
		await page.goto('recipes/new?tool=data.json-studio');
		await expect(page.getByRole('alert')).toContainText("can't run inside a recipe");
		await expect(search).toBeVisible();
		await page.goto('recipes/new#r1.broken');
		await expect(page.getByRole('alert')).toContainText(
			'This recipe link is damaged or incomplete.'
		);
		await search.fill('Create ZIP');
		await search.press('Enter');
		const flow = page.getByRole('status').filter({ hasText: 'Possible output' });
		await expect(flow).toContainText('Any file type');
		await page.getByRole('button', { name: 'Add a step' }).click();
		await search.fill('Extract ZIP');
		await search.press('Enter');
		await expect(flow).toContainText('Depends on the input');
		await page.getByRole('button', { name: 'Move up' }).last().click();
		await expect(flow).not.toContainText('Depends on the input');
		await expect(flow).toContainText(/Input files\s*ZIP, APK\s*2 steps\s*Possible output\s*ZIP/);
	});

	test(
		'saved recipes run, reopen, edit and share offline without including files or passwords',
		{ tag: '@base' },
		async ({ page, context, browserName, isMobile, baseURL }) => {
			const requests: string[] = [];
			context.on('request', (r) => {
				if (
					r.method() !== 'GET' ||
					/PrivateBatch|local-only|private-query|\.pdf#|#r1\./i.test(r.url())
				)
					requests.push(r.url());
			});
			await page.goto('recipes/new');
			const search = page.getByRole('searchbox', { name: 'Search steps' });
			await search.fill('  MERGE  pdf ');
			await search.press('Enter');
			const name = page.getByRole('textbox', { name: 'Name', exact: true });
			await expect(name).toHaveValue('Merge PDF');
			await page.getByLabel('Output name').fill('packet.pdf');
			await page.getByRole('button', { name: 'Add a step' }).press('Enter');
			await search.fill('shrink');
			await search.press('Enter');
			const mode = page.getByRole('combobox', { name: 'Compression', exact: true });
			await mode.selectOption('lossless');
			const skip = page.getByRole('checkbox', { name: /If a file fails/ });
			await skip.check();
			await name.fill('PrivateBatch');
			const description = page.getByRole('textbox', { name: /What it's for/ });
			await description.fill('Combine for review');
			const icon = page.getByRole('radio', { name: 'Email', exact: true });
			await icon.check();
			await page.getByRole('button', { name: 'Add a step' }).click();
			await search.fill('private-query');
			await expect(page).toHaveURL(`${baseURL}recipes/new`);
			const save = page.getByRole('button', { name: 'Save & run' });
			await save.click();
			await expect(page.getByRole('heading', { name: 'PrivateBatch' })).toBeVisible();
			expect(await page.evaluate(() => localStorage.getItem('tiffin:recipes'))).not.toMatch(
				/private-query|password/i
			);
			const saved = page.url();
			await page
				.locator('input[type=file]')
				.first()
				.setInputFiles({
					name: 'wrong.txt',
					mimeType: 'text/plain',
					buffer: Buffer.from('not a PDF')
				});
			await expect(page.getByRole('status').filter({ hasText: 'wrong.txt' })).toContainText(
				"The first step (Merge PDF) can't use"
			);
			await expect(page.getByRole('button', { name: 'Run recipe' })).toBeDisabled();
			await page
				.locator('input[type=file]')
				.first()
				.setInputFiles([
					pdfFile('local-only.pdf', await makePdf(['Page one'])),
					pdfFile('second.pdf', await makePdf(['Page two']))
				]);
			await page.getByRole('button', { name: 'Run on 2 files' }).click();
			const [file] = await Promise.all([
				page.waitForEvent('download'),
				page.getByRole('button', { name: 'Download', exact: true }).click()
			]);
			expect(file.suggestedFilename()).toBe('packet-compressed.pdf');
			expect(await pageCount(await downloaded(file))).toBe(2);
			const results = page.getByRole('region', { name: 'Results' });
			await expect(results.getByText(/Copy public/)).toHaveCount(0);
			await expect(results.getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(0);

			await page.waitForFunction(() => !!navigator.serviceWorker.controller);
			if (browserName === 'chromium') {
				const cdp = await context.newCDPSession(page);
				await cdp.send('Network.clearBrowserCache');
				await cdp.detach();
			}
			await context.setOffline(true);
			await page.goto('tools');
			await page.getByRole('searchbox').fill('merge pdf');
			await expect(page.getByRole('region', { name: 'Search results' })).toContainText('Merge PDF');
			await page
				.getByRole('navigation', { name: isMobile ? 'Quick links' : 'Main' })
				.getByRole('link', { name: 'Recipes' })
				.click();
			const mine = page.getByRole('region', { name: /Your recipes/ });
			const starters = page.getByRole('region', { name: 'Starter recipes' }).getByRole('link');
			await expect(starters).toHaveCount(21);
			await expect(mine).toContainText('1 run');
			await page.reload();
			await expect(starters).toHaveCount(21);
			await expect(mine).toContainText('Merge PDF');
			await mine.getByRole('button', { name: 'Unpin' }).click();
			await mine.getByRole('button', { name: 'Pin', exact: true }).click();
			const clipboard = await captureClipboard(page);
			await mine.getByRole('button', { name: 'Copy share link' }).click();
			await expect(page.getByText('Share link copied')).toBeVisible();
			const link = (await clipboard())!;
			expect(link.startsWith(`${baseURL}recipes/run#r1.`)).toBe(true);
			const wire = inflateRawSync(Buffer.from(new URL(link).hash.slice(4), 'base64url')).toString();
			expect(wire).not.toMatch(
				/password|private-query|local-only|wrong\.txt|second\.pdf|data:|blob:/i
			);
			expect(JSON.parse(wire)).toMatchObject({
				n: 'PrivateBatch',
				e: '📧',
				d: 'Combine for review',
				s: [
					['pdf.merge', 1, { name: 'packet.pdf' }],
					['pdf.compress', 2, { mode: 'lossless' }, 'skip']
				]
			});
			await page.goto(link);
			await expect(page.getByText('Shared with you')).toBeVisible();
			await expect(page.getByRole('list', { name: 'Recipe steps' })).toContainText('Merge PDF');
			await page.goto('recipes');
			await mine.getByRole('link', { name: 'Edit', exact: true }).click();
			await expect(name).toHaveValue('PrivateBatch');
			await expect(icon).toBeChecked();
			await expect(description).toHaveValue('Combine for review');
			await page.getByRole('button', { name: 'Compress PDF', exact: true }).click();
			await expect(mode).toHaveValue('lossless');
			await expect(skip).toBeChecked();
			await page.getByRole('button', { name: 'Add a step' }).press('Enter');
			await expect(search).toHaveValue('');
			await search.fill('page numbers');
			await expect(page.getByRole('button', { name: /^Watermark & page numbers/ })).toBeVisible();
			await search.press('Escape');
			await search.press('Escape');
			await expect(page.getByRole('button', { name: 'Add a step' })).toBeFocused();
			await name.fill('PrivateBatch edited');
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(page.getByText('Recipe saved')).toBeVisible();
			await page.reload();
			await expect(name).toHaveValue('PrivateBatch edited');
			await save.click();
			await expect(page).toHaveURL(saved);
			await page.goto('recipes');
			await expect(mine).toContainText('PrivateBatch edited');
			await mine.getByRole('button', { name: 'Delete' }).click();
			await expect(mine).toHaveCount(0);
			await page.getByRole('button', { name: 'Undo' }).click();
			await mine.getByRole('link', { name: 'Run', exact: true }).click();
			await expect(page.getByRole('heading', { name: 'PrivateBatch edited' })).toBeVisible();
			await context.setOffline(false);
			expect(requests).toEqual([]);
		}
	);

	test('a starter recipe runs every step on several files @smoke', async ({ page }) => {
		test.setTimeout(180_000);
		await page.goto('recipes/email-ready-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pdfFile('cv.pdf', await makePdf(['CV p1', 'CV p2'])),
				pdfFile('letter.pdf', await makePdf(['Letter']))
			]);
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 150_000 })
		]);
		expect(await pageCount(await downloaded(download))).toBe(3);
	});

	test(
		'Brand Kit runs the sample through palette, favicon and ZIP, then accepts a real logo',
		{ tag: ['@base', '@smoke'] },
		async ({ page, isMobile }) => {
			if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
			const unexpected: string[] = [];
			page.on('request', (req) => {
				if (req.method() !== 'GET' || /\/previews\/|\/models\/|sample-logo|my-mark/.test(req.url()))
					unexpected.push(req.url());
			});
			let downloads = 0;
			page.on('download', () => downloads++);
			const path = 'recipes/brand-kit';
			await page.goto(`${path}?file=secret#local-only`);
			const clipboard = await captureClipboard(page);
			const demo = page.getByRole('button', { name: 'Try a sample logo' });
			const run = page.getByRole('button', { name: 'Run recipe' });
			const results = page.getByRole('region', { name: 'Results', exact: true });
			const selected = page.getByRole('list', { name: 'Selected files' });
			const downloadKit = async () => {
				const [zip] = await Promise.all([
					page.waitForEvent('download'),
					results.getByRole('button', { name: 'Download', exact: true }).click()
				]);
				expect(zip.suggestedFilename()).toBe('brand-kit.zip');
				return readZip(await downloaded(zip));
			};
			await expect(run).toBeDisabled();
			await expect(selected).toHaveCount(0);
			await expect(results).toHaveCount(0);
			await inReach(demo);
			await demo.press('Enter');
			await expect(selected).toContainText('sample-logo.png');
			await expect(results).toBeFocused();
			await expect(results.getByRole('list', { name: 'Dominant colours' })).toContainText(
				'#19273f'
			);
			await expect(results.getByRole('img', { name: 'favicon.ico · 16 px' })).toBeVisible();
			await expect(results.getByRole('img', { name: 'icon-192.png' })).toBeVisible();
			await inReach(results.getByRole('button', { name: 'Download', exact: true }));
			await expect(page.getByRole('complementary', { name: 'Install Tiffin' })).toHaveCount(0);
			expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
			await expect(results.getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(
				Number(!!buyMeACoffeeUrl)
			);
			await expectAccessible(page);
			expect(downloads).toBe(0);
			const files = await downloadKit();
			expect(Object.keys(files)).toHaveLength(12);
			expect(pngSize(files['sample-logo-palette.png']!).height).toBe(260);
			expect(files['sample-logo-palette.css']!.toString()).toContain('--palette-4:');
			expect(files['sample-logo-palette.ase']!.toString('ascii', 0, 4)).toBe('ASEF');
			expect(files['sample-logo-palette.gpl']!.toString()).toContain('GIMP Palette');
			expect(JSON.parse(files['sample-logo-palette.json']!.toString())).toMatchObject({
				source: 'sample-logo.png'
			});
			const favicon = icoImages(files['favicon.ico']!);
			expect(favicon.map((i) => i.width)).toEqual([16, 32, 48]);
			// The cyan and coral petals occupy opposite corners, unlike a horizontal swatch strip.
			for (const icon of [favicon[0]!.data, files['icon-512.png']!]) {
				const { width } = pngSize(icon);
				const near = width / 4;
				const { pixels } = await imagePixels(page, icon, [
					[near, near],
					[width - near - 1, near]
				]);
				expect(pixels[0]![2]).toBeGreaterThan(220);
				expect(pixels[0]![0]).toBeLessThan(140);
				expect(pixels[1]![0]).toBeGreaterThan(220);
				expect(pixels[1]![2]).toBeLessThan(140);
			}
			expect(pngSize(files['icon-512.png']!)).toEqual({ width: 512, height: 512 });

			await page.getByRole('button', { name: 'Run again' }).press('Enter');
			await expect(results).toBeFocused();
			await page.getByRole('button', { name: 'Clear sample' }).press('Enter');
			await expect(demo).toBeEnabled();
			await expect(results).toHaveCount(0);
			await page
				.locator('main input[type=file]')
				.setInputFiles(pngFile('my-mark.png', makePng(512, 512)));
			await expect(selected).toContainText('my-mark.png');
			await expect(demo).toHaveCount(0);
			await expect(results).toHaveCount(0);
			await run.click();
			const real = await downloadKit();
			expect(Object.keys(real)).not.toContain('sample-logo-palette.css');
			expect(Object.keys(real)).toHaveLength(12);
			for (const icon of [icoImages(real['favicon.ico']!)[0]!.data, real['icon-192.png']!]) {
				const middle = pngSize(icon).width / 2;
				expect((await imagePixels(page, icon, [[middle, middle]])).pixels[0]).toEqual([
					220, 60, 40, 255
				]);
			}
			expect(real['my-mark-palette.json']!.toString()).toContain('my-mark.png');
			await openMore(results);
			await results.getByRole('button', { name: 'Copy public recipe link' }).press('Enter');
			await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
			expect(await clipboard()).toBe(`${siteUrl}/${path}`);
			expect(downloads).toBe(2);
			expect(unexpected).toEqual([]);
		}
	);

	test(
		'sharing and customizing a starter keep the public guide out of the saved recipe',
		{ tag: '@base' },
		async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			const path = 'recipes/meeting-transcript';
			await page.goto(`${path}?source=private-query#local-only`);
			await inReach(page.getByRole('button', { name: 'Choose files' }));
			const clipboard = await captureClipboard(page);
			await expect(page.getByRole('button', { name: 'Try a sample logo' })).toHaveCount(0);
			await page.getByRole('button', { name: 'Copy recipe link', exact: true }).click();
			await expect.poll(clipboard).toBe(`${siteUrl}/${path}`);
			await page.getByRole('button', { name: 'Customize' }).click();
			await expect(page).toHaveURL(/\/recipes\/new#r1\./);
			await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
			const wire = inflateRawSync(
				Buffer.from(new URL(page.url()).hash.slice(4), 'base64url')
			).toString();
			expect(wire).not.toMatch(/private-query|local-only|Transcribe a meeting|related|hint/);
			expect(JSON.parse(wire)).toMatchObject({
				n: 'Meeting → transcript',
				s: [['media.transcribe', 2, { model: 'tiny', language: 'auto', outputs: 'txt+srt' }]]
			});
			await page.getByRole('button', { name: 'Save & run' }).click();
			await expect(page).toHaveURL(/\/recipes\/run\?id=/);
			await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
			await expect(page.locator('h1')).toHaveText('Meeting → transcript');
			await expect(page.getByRole('heading', { name: '1 step', exact: true })).toBeVisible();
			expect(await page.evaluate(() => localStorage.getItem('tiffin:recipes'))).not.toMatch(
				/private-query|local-only|Transcribe a meeting|related|hint/
			);
		}
	);

	test(
		'build, share by link, and open a recipe',
		{ tag: '@base' },
		async ({ page, context, browserName, baseURL }) => {
			if (browserName === 'chromium')
				await context.grantPermissions(['clipboard-read', 'clipboard-write']);
			await page.goto('recipes/new?tool=pdf.merge');
			const clipboard =
				browserName === 'chromium'
					? () => page.evaluate(() => navigator.clipboard.readText())
					: await captureClipboard(page);
			await page.getByRole('button', { name: 'Add a step' }).click();
			await page.getByRole('button', { name: /Compress PDF/ }).click();
			await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Merge & shrink');
			await page.getByRole('button', { name: 'Copy share link' }).click();
			await expect(page.getByText('Share link copied')).toBeVisible();
			const link = (await clipboard())!;
			expect(link.startsWith(`${baseURL}recipes/run#r1.`), link).toBe(true);
			await page.goto(link);
			await expect(page.getByRole('heading', { name: 'Merge & shrink' })).toBeVisible();
			await expect(page.getByText('Shared with you')).toBeVisible();
			await expect(page.getByRole('list', { name: 'Recipe steps' })).toContainText('Compress PDF');
			await page.getByRole('button', { name: 'Customize' }).click();
			await expect(page).toHaveURL(`${baseURL}recipes/new${new URL(link).hash}`);
			await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
				'Merge & shrink'
			);
			await expect(page.getByRole('list', { name: 'Steps', exact: true })).toContainText(
				/Merge PDF.*Compress PDF/
			);
		}
	);
});
