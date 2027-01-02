import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
	pack,
	signApk,
	writeCode,
	writeXml
} from '../../../packages/tools/src/security/apk/sample';
import { signedV2V3 } from '../../../packages/tools/test/apk-files';
import { captureClipboard, downloaded, expect, test } from './fixtures';
import { layout, nothingStored } from './layout';
import { narrow } from './publishing';

// Tools for files and mails that somebody isn't sure about.
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const pick = (page: Page, name: string, data: Uint8Array) =>
	page
		.locator('main .drop input[type=file]')
		.setInputFiles({ name, mimeType: '', buffer: Buffer.from(data) });
const save = async (page: Page, name: string) => {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), data: await downloaded(file) };
};

test.beforeEach(narrow);

test('APK checker shows the signs of a fake app before anybody installs it @smoke', async ({
	page
}) => {
	await page.goto('tools/apk-checker');
	const clipboard = await captureClipboard(page);
	await button(page, 'Try a sample').click();
	const signs = page.getByRole('region', { name: /^Signs of a fake app/ });
	await expect(signs.locator('.signs li')).toHaveCount(5);
	await expect(signs).toContainText('It can read your SMS and use the internet.');
	await expect(signs).toContainText('which it can install later: assets/update.apk');
	await expect(page.getByRole('heading', { name: 'Wedding invitation' })).toBeVisible();
	await expect(signs).toContainText('If that isn’t com.example.invitation, this is another app.');
	await expect(signs).toContainText('In India, call 1930');
	await expect(page.getByRole('region', { name: 'Who signed it' })).toContainText(
		'It hasn’t been changed since it was signed.'
	);
	// Addresses are text that nobody can open by accident.
	const where = page.getByRole('region', { name: 'Where it could connect' });
	await expect(where).toContainText('hxxp://203[.]0[.]113[.]9:8080/upload');
	await expect(page.locator('main .findings a')).toHaveCount(0);
	await button(page, 'Copy SHA-256').click();
	await expect.poll(clipboard).toMatch(/^[\da-f]{64}$/);
	await layout(page);

	const text = await save(page, 'Save as text');
	expect(text.name).toBe('wedding-invitation-report.txt');
	expect(text.data.toString()).toContain(
		'- Read your SMS, with the codes from your bank: READ_SMS'
	);
	const json = JSON.parse((await save(page, 'Save as JSON')).data.toString()) as Record<
		string,
		unknown
	>;
	expect(json).toMatchObject({
		package: 'com.example.invitation',
		changedAfterSigning: false,
		signs: ['sms', 'control', 'inside', 'icon', 'test']
	});
	await nothingStored(page, /invitation/i);
	await button(page, 'Close').click();
	await expect(signs).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'App file' })).toBeFocused();
});

test('APK checker reads an app made with Android’s own tools, and notices a changed copy', async ({
	page
}) => {
	const original = signedV2V3();
	await page.goto('tools/apk-checker');
	await pick(page, 'test.apk', original);
	await expect(page.getByRole('heading', { name: 'Test app' })).toBeVisible();
	const file = page.getByRole('region', { name: 'App file' });
	await expect(file).toContainText('Android 5.0 or newer');
	await expect(file).toContainText('Home name');
	expect(
		await file.locator('.who img').evaluate(async (img: HTMLImageElement) => {
			await img.decode();
			return img.naturalWidth;
		})
	).toBe(192);
	const signed = page.getByRole('region', { name: 'Who signed it' });
	await expect(signed).toContainText('It hasn’t been changed since it was signed.');
	await expect(signed).toContainText('Kinds of signature: v3, v2.');
	await page.getByText('Manifest as XML').click();
	await expect(page.locator('pre')).toContainText('<application android:label="@string/name"');
	await layout(page);

	const changed = original.slice();
	// A letter of a name that Android doesn’t read, so nothing else looks different.
	changed[40]! ^= 1;
	await pick(page, 'changed.apk', changed);
	await expect(signed).toContainText('It was changed after it was signed.');
	await expect(page.locator('.signs li').first()).toContainText('changed after it was signed');

	// Nobody who checks an ordinary app is told to call their bank.
	const launcher = { tag: 'action', attributes: { name: 'android.intent.action.MAIN' } };
	const shown = { tag: 'category', attributes: { name: 'android.intent.category.LAUNCHER' } };
	const main = {
		tag: 'activity',
		attributes: { name: '.Main' },
		children: [{ tag: 'intent-filter', children: [launcher, shown] }]
	};
	const manifest = writeXml({
		tag: 'manifest',
		attributes: { package: 'com.example.notes' },
		children: [{ tag: 'application', attributes: { label: 'Notes' }, children: [main] }]
	});
	const code = writeCode(['com.example.notes.Main'], []);
	const parts = pack({ 'AndroidManifest.xml': manifest, 'classes.dex': code });
	await pick(page, 'notes.apk', await signApk(parts, 'v3', 'Example'));
	const signs = page.getByRole('region', { name: /^Signs of a fake app/ });
	await expect(signs).toContainText('No warning signs found. That doesn’t prove it’s safe.');
	await expect(signs).toContainText('Don’t install it if somebody sent it to you');
	await expect(signs).not.toContainText(/bank|1930/);

	await pick(page, 'photo.apk', readFileSync('static/favicon.ico'));
	await expect(page.getByRole('alert')).toContainText('“photo.apk” isn’t an Android app');
	await expect(signed).toHaveCount(0);
});
