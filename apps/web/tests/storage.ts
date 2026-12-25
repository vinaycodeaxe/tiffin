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

/** The list of the private notepad's notes. On a phone it takes turns with the open note. */
export async function showNotes(page: Page) {
	const back = page.getByRole('button', { name: 'All notes', exact: true });
	if (await back.isVisible()) await back.click();
}
