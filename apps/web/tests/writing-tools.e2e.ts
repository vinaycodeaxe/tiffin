import type { Page } from '@playwright/test';
import { downloaded, expect, test } from './fixtures';
import { layout } from './layout';
import { narrow } from './publishing';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(narrow);

test.describe('private notepad', () => {
	const open = async (page: Page) => {
		await page.goto('tools/private-notepad');
		// Once it finds no notes, a blank one opens. On a phone that takes the place of the list.
		await expect(page.getByLabel('Your note', { exact: true })).toBeVisible();
	};
	const saved = (page: Page) => expect(page.getByText('Saved in this browser')).toBeVisible();
	/** On a phone the list and the open note take turns. */
	const showList = async (page: Page) => {
		const back = button(page, 'All notes');
		if (await back.isVisible()) await back.click();
	};

	test('keeps notes between visits, finds them, and moves them in a backup', async ({ page }) => {
		await open(page);
		await expect(page.getByText('stay only in this browser')).toBeVisible();
		const note = page.getByLabel('Your note', { exact: true });
		await note.fill('Shopping list\nrice, dal');
		await saved(page);
		await showList(page);
		await button(page, 'New note').click();
		await note.fill('Résumé draft\nkamal-canary');
		await saved(page);
		await layout(page);
		expect(await page.evaluate(() => JSON.stringify([localStorage, location.href]))).not.toContain(
			'kamal-canary'
		);

		await page.reload();
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		await showList(page);
		const list = page.getByRole('region', { name: 'Your notes', exact: true });
		await expect(list.getByRole('listitem')).toHaveCount(2);
		await page.getByLabel('Search notes').fill('RESUME canary');
		await expect(list.getByRole('listitem')).toHaveCount(1);
		await list.getByRole('listitem').getByRole('button').click();
		await expect(note).toHaveValue('Résumé draft\nkamal-canary');

		const [backup] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Export all notes').click()
		]);
		expect(backup.suggestedFilename()).toMatch(/^tiffin-notes-\d{4}-\d\d-\d\d\.json$/);
		const file = await downloaded(backup);
		await button(page, 'Delete all notes').click();
		await button(page, 'Delete all').click();
		await showList(page);
		await expect(list).toContainText('No saved notes yet');
		const load = () =>
			page.locator('input[type=file]').setInputFiles({
				name: 'backup.json',
				mimeType: 'application/json',
				buffer: file
			});
		await load();
		await expect(list.getByRole('listitem')).toHaveCount(2);
		// The same backup twice doesn't make copies.
		await load();
		await expect(page.getByText('No new notes in that file')).toBeVisible();
		await expect(list.getByRole('listitem')).toHaveCount(2);
	});

	test('undoes a deletion, and never overwrites another tab', async ({ page, context }) => {
		await open(page);
		const note = page.getByLabel('Your note', { exact: true });
		await note.fill('From the first tab');
		await saved(page);
		await button(page, 'Delete').click();
		await button(page, 'Undo').click();
		await showList(page);
		const item = page.getByRole('button', { name: /^From the first tab/ });
		await item.click();

		const other = await context.newPage();
		await other.goto(page.url());
		await other.locator('html[data-ready]').waitFor({ state: 'attached' });
		await showList(other);
		await other.getByRole('button', { name: /^From the first tab/ }).click();
		const twin = other.getByLabel('Your note', { exact: true });
		await twin.fill('Changed in the second tab');
		await saved(other);
		await expect(note).toHaveValue('Changed in the second tab');
		await other.close();
	});

	test('keeps text it can’t save, asks before losing it, and saves it once there’s room', async ({
		page
	}) => {
		await open(page);
		const note = page.getByLabel('Your note', { exact: true });
		await note.fill('An older note');
		await saved(page);
		// A paste that doesn't fit is refused, not cut short.
		await note.fill('x'.repeat(100_001));
		await expect(page.getByRole('alert')).toContainText('Text unchanged');
		await expect(note).toHaveValue('An older note');

		await showList(page);
		await button(page, 'New note').click();
		await page.evaluate(() => {
			// eslint-disable-next-line @typescript-eslint/unbound-method -- put back below
			const put = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function () {
				this.transaction.abort();
				return undefined as never;
			};
			addEventListener('room', () => (IDBObjectStore.prototype.put = put), { once: true });
		});
		await note.fill('unsaved-canary');
		await expect(page.getByText('Not saved').last()).toBeVisible();
		let question = '';
		page.once('dialog', (dialog) => {
			question = dialog.message();
			void dialog.dismiss();
		});
		await page.getByRole('banner').getByRole('link', { name: 'Tiffin — home' }).click();
		await expect.poll(() => question).toContain('isn’t saved');
		await expect(note).toHaveValue('unsaved-canary');
		const [backup] = await Promise.all([
			page.waitForEvent('download'),
			button(page, 'Export all notes').click()
		]);
		expect(String(await downloaded(backup))).toContain('unsaved-canary');

		// Other notes still open, and deleting one makes room.
		await showList(page);
		await page.getByRole('button', { name: /^An older note/ }).click();
		await expect(note).toHaveValue('An older note');
		await page.evaluate(() => dispatchEvent(new Event('room')));
		await button(page, 'Delete').click();
		await page.getByRole('button', { name: /^unsaved-canary/ }).click();
		await expect(note).toHaveValue('unsaved-canary');
		await saved(page);
		await expect(page.getByText('Not saved')).toHaveCount(0);
	});

	test('Back waits for a save, and asks before losing text', async ({ page }) => {
		await page.goto('privacy');
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
		const stored = page.getByRole('heading', { name: "What's stored on this device" });
		const row = page.getByRole('listitem').filter({ hasText: 'Private notepad' });
		const visit = () => row.getByRole('link', { name: 'Open notes' }).click();
		const note = page.getByLabel('Your note', { exact: true });
		await page.evaluate(() => {
			// eslint-disable-next-line @typescript-eslint/unbound-method -- called with its store below
			const put = IDBObjectStore.prototype.put;
			// As on a busy phone: each save takes half a second.
			IDBObjectStore.prototype.put = function (value: unknown) {
				const end = performance.now() + 500;
				const hold = () => {
					if (performance.now() < end) this.get('').onsuccess = hold;
				};
				hold();
				return put.call(this, value);
			};
		});
		await visit();
		await note.fill('Typed just before Back');
		await page.goBack();
		await expect(stored).toBeVisible();
		await expect(row).toContainText('1 saved');

		await visit();
		await page.getByRole('button', { name: /^Typed just before Back/ }).click();
		await expect(note).toHaveValue('Typed just before Back');
		await page.evaluate(() => {
			IDBObjectStore.prototype.put = function () {
				this.transaction.abort();
				return undefined as never;
			};
		});
		await note.fill('unsaved-canary');
		let question = '';
		page.once('dialog', (dialog) => {
			question = dialog.message();
			void dialog.dismiss();
		});
		await page.goBack();
		await expect.poll(() => question).toContain('isn’t saved');
		await expect(page).toHaveURL(/private-notepad$/);
		await expect(note).toHaveValue('unsaved-canary');
		page.once('dialog', (dialog) => void dialog.accept());
		await page.goBack();
		await expect(stored).toBeVisible();
		await expect(row).toContainText('1 saved');
	});

	test('is listed in the Privacy center, where erasing takes a second tap', async ({ page }) => {
		await open(page);
		await page.getByLabel('Your note', { exact: true }).fill('erase-me-canary');
		await saved(page);
		await page.goto('privacy');
		const row = page.getByRole('listitem').filter({ hasText: 'Private notepad' });
		await expect(row).toContainText('1 saved');
		await row.getByRole('button', { name: 'Clear saved notes' }).click();
		await expect(row).toContainText('1 saved');
		await row.getByRole('button', { name: 'Delete for good' }).click();
		await expect(row).toContainText('0 saved');
		const { origins } = await page.context().storageState({ indexedDB: true });
		expect(JSON.stringify(origins)).not.toContain('erase-me-canary');
	});
});

test(
	'grammar checker downloads its engine only on request, applies fixes and works offline',
	{ tag: '@base' },
	async ({ page, context }) => {
		const engine: string[] = [];
		context.on('request', (request) => {
			if (request.url().includes('/vendor/harper')) engine.push(request.url());
		});
		await page.goto('tools/grammar-checker');
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('7.5 MB download · 19.4 MB on this device')).toBeVisible();
		expect(engine).toEqual([]);

		await button(page, 'Download the checker').click();
		await expect(button(page, 'Check text')).toBeVisible({ timeout: 90_000 });
		// Nothing was checked yet, but it already works offline.
		await context.setOffline(true);
		await button(page, 'Try a sample').click();
		const list = page.getByRole('region', { name: 'Suggestions' });
		await expect(list.getByRole('listitem').first()).toBeVisible({ timeout: 90_000 });
		await context.setOffline(false);
		// The worker uses the copy just saved, so it isn't downloaded a second time.
		expect(engine).toHaveLength(1);
		await layout(page);

		const text = page.getByLabel('Your text');
		await list.getByRole('button', { name: 'received', exact: true }).click();
		await expect(text).toHaveValue(/^I received teh parcel/);
		await list.getByRole('button', { name: 'the', exact: true }).first().click();
		await expect(text).toHaveValue(/^I received the parcel/);
		// Taking back a fix keeps what was typed after it.
		await text.fill(`${await text.inputValue()} Thanks.`);
		await button(page, 'Undo last fix').click();
		await expect(text).toHaveValue(/^I received teh parcel.* Thanks\.$/s);

		await context.setOffline(true);
		await text.fill('This are a compleet sentence. Tiffinbox arrived.');
		await expect(list.getByRole('button', { name: 'Ignore “compleet”' })).toBeVisible();
		await list.getByRole('button', { name: 'Ignore “Tiffinbox”' }).click();
		await expect(list.getByRole('button', { name: 'Ignore “Tiffinbox”' })).toHaveCount(0);
		await context.setOffline(false);
		expect(engine).toHaveLength(1);
		expect(
			await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]))
		).not.toContain('Tiffinbox');
	}
);
