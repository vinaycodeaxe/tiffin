import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { holdOpen } from './storage';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const note = (page: Page) => page.getByLabel('Your note', { exact: true });
const row = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
const erased = (page: Page) => page.getByText('Everything erased from this browser');

async function open(tab: Page, path: string) {
	await tab.goto(path);
	await tab.locator('html[data-ready]').waitFor({ state: 'attached' });
}

async function write(page: Page, text: string) {
	await note(page).fill(text);
	await expect(page.getByText('Saved in this browser')).toBeVisible();
}

test('“Erase everything” asks first, then deletes notes and flashcards in every tab', async ({
	page,
	context
}) => {
	await open(page, 'tools/private-notepad');
	await write(page, 'canary note');
	const cards = await context.newPage();
	await open(cards, 'tools/flashcards');
	await cards.getByLabel('One card on each line: front, then back').fill('canary - पानी');
	await cards.getByLabel('Deck name').fill('Birds');
	await button(cards, 'Save in this browser').click();
	await expect(button(cards, 'Open Birds')).toBeVisible();
	const kept = await holdOpen(context, 'tiffin-notes', 'notes');
	expect(await kept()).toBe(1);

	const other = await context.newPage();
	await open(other, 'privacy');
	await expect(row(other, 'Private notepad')).toContainText('1 saved');
	await expect(row(other, 'Flashcard decks')).toContainText('1 saved');
	// What's written while the Privacy center is open counts too.
	await button(page, 'New note').click();
	await write(page, 'canary, the second');
	await expect(row(other, 'Private notepad')).toContainText('2 saved');

	await button(other, 'Erase everything').click();
	await expect(other.getByRole('alert')).toHaveText(
		'This also deletes your saved notes (2) and flashcard decks (1). Nobody can recover them.'
	);
	expect(await kept()).toBe(2);
	await button(other, 'Erase everything').click();
	await expect(erased(other)).toBeVisible();
	expect(await kept()).toBe(0);
	await expect(row(other, 'Private notepad')).toContainText('0 saved');
	await expect(row(other, 'Flashcard decks')).toContainText('0 saved');

	// The other tabs stop showing them, and don't bring them back.
	await expect(note(page)).toHaveCount(0);
	await expect(page.getByText('No saved notes yet')).toBeVisible();
	await expect(button(cards, 'Open Birds')).toHaveCount(0);
	const { origins } = await context.storageState({ indexedDB: true });
	expect(JSON.stringify(origins)).not.toContain('canary');

	// Nothing waits for the tab that holds the database open: saving works again at once.
	await button(page, 'New note').click();
	await write(page, 'A fresh start');
	expect(await kept()).toBe(1);
	await button(cards, 'Save in this browser').click();
	await expect(button(cards, 'Open Birds')).toBeVisible();
});

test('“Erase everything” says so when notes could not be erased', async ({ page, context }) => {
	await open(page, 'tools/private-notepad');
	await write(page, 'Still here');
	const kept = await holdOpen(context, 'tiffin-notes', 'notes');
	await open(page, 'privacy');
	await page.evaluate(() => {
		IDBObjectStore.prototype.clear = () => {
			throw new DOMException('The disk is full.', 'UnknownError');
		};
	});
	await button(page, 'Erase everything').click();
	await button(page, 'Erase everything').click();
	await expect(page.getByText('Could not erase browser storage')).toBeVisible();
	await expect(erased(page)).toHaveCount(0);
	expect(await kept()).toBe(1);
	await expect(row(page, 'Private notepad')).toContainText('1 saved');
});
