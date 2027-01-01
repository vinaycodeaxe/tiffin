import type { BrowserContext, Page } from '@playwright/test';

/** A tab that keeps a database open whatever happens, as older versions of the app do. */
export async function holdOpen(context: BrowserContext, database: string, store: string) {
	const tab = await context.newPage();
	await tab.goto('about');
	const count = await tab.evaluateHandle(
		([database, store]) =>
			new Promise<() => Promise<number>>((ready, reject) => {
				const open = indexedDB.open(database);
				open.onerror = () => reject(new Error(open.error?.message));
				open.onsuccess = () =>
					ready(
						() =>
							new Promise((resolve) => {
								const items = open.result.transaction(store).objectStore(store).count();
								items.onsuccess = () => resolve(items.result);
							})
					);
			}),
		[database, store] as const
	);
	/** How many items the store holds now. */
	return () => count.evaluate((read) => read());
}

/** The copies that tasks need after a refresh, as the names of each tab's (src/lib/storage/copies.ts). */
export const copies = (page: Page) =>
	page.evaluate(async () => {
		const tabs: Record<string, string[]> = {};
		const databases = await indexedDB.databases();
		if (!databases.some(({ name }) => name === 'tiffin-copies')) return tabs;
		const keys = await new Promise<unknown>((resolve, reject) => {
			const open = indexedDB.open('tiffin-copies');
			open.onerror = () => reject(new Error(open.error?.message));
			open.onsuccess = () => {
				const all = open.result.transaction('copies').objectStore('copies').getAllKeys();
				all.onsuccess = () => resolve(all.result);
				open.result.close();
			};
		});
		for (const [tab, name] of keys as [string, string][]) (tabs[tab] ??= []).push(name);
		return tabs;
	});

/** The list of the private notepad's notes. On a phone it takes turns with the open note. */
export async function showNotes(page: Page) {
	const back = page.getByRole('button', { name: 'All notes', exact: true });
	if (await back.isVisible()) await back.click();
}
