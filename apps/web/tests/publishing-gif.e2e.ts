import { activeDownloads, expect, pngFile, showToolShortcuts, test } from './fixtures';
import { imagePixels, pixelPng } from './formats';
import { accessibleStudio, narrow, red, saveImage } from './publishing';

const green = pngFile(
	'green.png',
	pixelPng(48, 96, () => [0, 255, 0, 255])
);
const blue = pngFile(
	'blue.png',
	pixelPng(128, 96, () => [0, 0, 255, 255])
);

/** Keep the original global and local colour tables and compressed data. Decode each full frame
 * as its own GIF in the browser so WebKit doesn't need WebCodecs' ImageDecoder. */
function readFrames(gif: Buffer) {
	expect(gif.subarray(0, 6).toString()).toBe('GIF89a');
	const table = (packed: number) => (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);
	const blocks = (at: number) => {
		while (gif[at]) at += gif[at]! + 1;
		return at + 1;
	};
	const header = gif.subarray(0, 13 + table(gif[10]!));
	const frames: Buffer[] = [];
	const delays: number[] = [];
	let repeat: number | undefined;
	let at = header.length;
	while (gif[at] !== 0x3b) {
		if (gif[at] === 0x21) {
			if (gif[at + 1] === 0xf9) delays.push(10 * gif.readUInt16LE(at + 4));
			if (gif[at + 1] === 0xff && gif.toString('ascii', at + 3, at + 14) === 'NETSCAPE2.0')
				repeat = gif.readUInt16LE(at + 16);
			at = blocks(at + 2);
		} else {
			expect(gif[at]).toBe(0x2c);
			const start = at;
			at = blocks(at + 11 + table(gif[at + 9]!));
			frames.push(Buffer.concat([header, gif.subarray(start, at), Buffer.from([0x3b])]));
		}
	}
	expect(at).toBe(gif.length - 1);
	return { frames, delays, repeat };
}

test.beforeEach(narrow);

test(
	'decodes ordered GIF frames with individual delays, padding and loop choice @smoke',
	{ tag: '@base' },
	async ({ page }) => {
		await page.goto('tools/images-to-gif');
		const picker = page.locator('input[type=file]');
		await picker.setInputFiles([red, green, blue]);
		const make = page.getByRole('button', { name: 'Make GIF' });
		const delay = (i: number) => page.getByRole('spinbutton', { name: `Frame ${i} delay (ms)` });
		await delay(2).fill('25');
		await expect(make).toBeDisabled();
		await expect(page.getByRole('alert')).toContainText('Frame 2');
		await delay(1).fill('120');
		await delay(2).fill('230');
		await delay(3).fill('340');
		await page.getByRole('button', { name: 'Move frame 3 earlier' }).press('Enter');
		await expect(delay(2)).toHaveValue('340');
		await page.getByRole('checkbox', { name: 'Loop forever' }).uncheck();
		await make.click();
		await expect(page.getByText(/GIF ready · 3 frames/)).toBeVisible();
		const preview = page.getByRole('img', { name: /Animated preview/ });
		await expect(preview).toHaveCount(0);
		await showToolShortcuts(page);
		await accessibleStudio(page);
		const active = await activeDownloads(page);
		const result = readFrames(await saveImage(page, 'Download GIF'));
		expect(result.frames).toHaveLength(3);
		expect(result.delays).toEqual([120, 340, 230]);
		expect(result.repeat).toBeUndefined();
		const decoded = [];
		for (const frame of result.frames) {
			const { width, height, pixels } = await imagePixels(page, frame, [
				[64, 48],
				[0, 48]
			]);
			expect([width, height]).toEqual([128, 96]);
			decoded.push(pixels);
		}
		expect(decoded).toEqual([
			[
				[255, 0, 0, 255],
				[255, 0, 0, 255]
			],
			[
				[0, 0, 255, 255],
				[0, 0, 255, 255]
			],
			[
				[0, 255, 0, 255],
				[255, 255, 255, 255]
			]
		]);
		await page.getByRole('button', { name: 'Play preview' }).click();
		await expect(preview).toBeVisible();
		expect(await active()).toBe(1);
		await page.getByRole('checkbox', { name: 'Loop forever' }).check();
		await expect(preview).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Download GIF' })).toHaveCount(0);
		expect(await active()).toBe(0);
		await make.click();
		const looped = readFrames(await saveImage(page, 'Download GIF'));
		expect(looped.repeat).toBe(0);
		expect(looped.delays).toEqual(result.delays);
		expect(await active()).toBe(1);
		await page.getByRole('button', { name: 'Clear all' }).click();
		await expect(make).toHaveCount(0);
		await expect(page.getByRole('spinbutton')).toHaveCount(0);
		expect(await active()).toBe(0);
	}
);

test('rejects a whole folder or a partial drop without silently changing frame order', async ({
	page
}) => {
	await page.goto('tools/images-to-gif');
	await page.locator('input[type=file]').setInputFiles([red, blue]);
	const zone = page.getByRole('region', { name: 'Add more stills' });
	for (const folder of [true, false]) {
		await zone.evaluate(
			(target, { folder, data }) => {
				const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'extra.png', {
					type: 'image/png'
				});
				const leaf = { name: file.name, isFile: true, file: (ok: (f: File) => void) => ok(file) };
				let read = false;
				const directory = {
					isDirectory: true,
					createReader: () => ({
						readEntries(ok: (entries: object[]) => void) {
							ok(read ? [] : [leaf, { name: '.skipped.png', isFile: true }]);
							read = true;
						}
					})
				};
				const items = folder
					? [{ kind: 'file', webkitGetAsEntry: () => directory }]
					: [{ kind: 'file' }, { kind: 'file' }];
				const event = new Event('drop', { bubbles: true, cancelable: true });
				Object.defineProperty(event, 'dataTransfer', { value: { items, files: [file] } });
				target.dispatchEvent(event);
			},
			{ folder, data: green.buffer.toString('base64') }
		);
		await expect(page.getByRole('alert')).toHaveText(
			folder
				? 'Drop individual files, not a folder. No frames added.'
				: 'Could not read every file. Choose the files again. No frames added.'
		);
		await expect(page.getByRole('listitem').filter({ hasText: /\.png/ })).toHaveText([
			/1\. red\.png/,
			/2\. blue\.png/
		]);
	}
});

test('rejects a whole invalid selection and cancels before a GIF can be offered', async ({
	page
}) => {
	await page.goto('tools/images-to-gif');
	const picker = page.locator('input[type=file]');
	await picker.setInputFiles(Array.from({ length: 33 }, () => red));
	await expect(page.getByRole('alert')).toContainText('32 frames');
	await picker.setInputFiles([red, pngFile('not-a-still.png', Buffer.from('not an image')), green]);
	await expect(page.getByRole('alert')).toContainText('No frames added. Still 2');
	await expect(page.getByRole('listitem').filter({ hasText: 'red.png' })).toHaveCount(0);
	await picker.setInputFiles([red, blue]);
	const make = page.getByRole('button', { name: 'Make GIF' });
	await expect(make).toBeEnabled();
	// Cancel in the same event loop turn, before even a very fast local worker can return.
	await make.evaluate(async (button: HTMLButtonElement) => {
		button.click();
		await Promise.resolve();
		const cancel = [...document.querySelectorAll('button')].find(
			(b) => b.textContent.trim() === 'Cancel'
		);
		cancel?.click();
	});
	await expect(page.getByText(/Cancelled\. No new frames/)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Download GIF' })).toHaveCount(0);
	await expect(make).toBeEnabled();
	await make.click();
	await expect(page.getByText(/GIF ready · 2 frames/)).toBeVisible();
});
