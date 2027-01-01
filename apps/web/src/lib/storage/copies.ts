/**
 * Copies of the files that a tab's tasks need after a refresh (kept-tasks.ts), in a database of their own. The browser
 * copies a file into it by itself. Reading one piece by piece took many times longer whenever other tasks were at work.
 * Pages, their workers and the service worker use this.
 */
import { eraseDatabase, mayExist, transact } from './idb.js';

const DB = 'tiffin-copies';
const STORE = 'copies';
type Key = [tab: string, name: string];

const COPY = 'copy';
let count = 0;
/**
 * Its name says when a copy was made and how large it is, so that nobody has to open it for that. In Chrome, one that is
 * open still takes its space after it was deleted, until the page lets go of it.
 */
export const copyName = (blob: Blob) => [COPY, Date.now(), ++count, blob.size].join('-');
export const isCopy = (name: string) => name.startsWith(`${COPY}-`);
export const timeOf = (name: string) => Number(name.split('-')[1]);
const sizeOf = (name: string) => Number(name.split('-')[3]);

/** What the page asks the service worker for (kept-tasks.ts). */
export interface CopyOrder {
	type: 'copy';
	tab: string;
	name: string;
	blob: Blob;
}

async function use<T>(
	mode: IDBTransactionMode,
	request: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const opening = indexedDB.open(DB, 1);
		opening.onupgradeneeded = () => void opening.result.createObjectStore(STORE);
		opening.onsuccess = () => resolve(opening.result);
		opening.onerror = () => reject(opening.error!);
	});
	try {
		return await transact(db, [STORE], mode, (t) => request(t.objectStore(STORE)));
	} finally {
		db.close();
	}
}

/** Waits until all copies before it are written. Nothing when there are none, or no storage. */
const read = async <T>(request: (store: IDBObjectStore) => IDBRequest<T>) => {
	try {
		if (await mayExist(DB)) return await use('readonly', request);
	} catch {
		// Storage is blocked.
	}
};

/** An array comes after every string. */
const all = (tab: string) => IDBKeyRange.bound([tab], [tab, []]);
const keys = async (range?: IDBKeyRange | Key) =>
	((await read((store) => store.getAllKeys(range))) ?? []) as Key[];

/** Copies a file. `begun`: the browser is at it, and only needs whoever called this to stay. */
export async function putCopy(tab: string, name: string, blob: Blob, begun?: () => void) {
	await use('readwrite', (store) => {
		const request = store.put(blob, [tab, name] satisfies Key);
		begun?.();
		return request;
	});
}

export const hasCopy = async (tab: string, name: string): Promise<boolean> =>
	(await keys([tab, name])).length > 0;

export async function openCopy(tab: string, name: string): Promise<Blob | undefined> {
	const blob = await read((store) => store.get([tab, name]) as IDBRequest<Blob | undefined>);
	// Safari doesn't say when a file from another disk didn't fit. The copy is too short then.
	return blob?.size === sizeOf(name) ? blob : undefined;
}

export const copiesOf = async (tab: string): Promise<string[]> =>
	(await keys(all(tab))).map(([, name]) => name);

export const tabsWithCopies = async (): Promise<string[]> => (await keys()).map(([tab]) => tab);

export const bytesOfCopies = async (): Promise<number> =>
	(await keys()).reduce((sum, [, name]) => sum + sizeOf(name), 0);

/** Without a name, all of this tab. */
export async function removeCopies(tab: string, name?: string): Promise<void> {
	if (await mayExist(DB))
		await use('readwrite', (store) => store.delete(name === undefined ? all(tab) : [tab, name]));
}

export const eraseCopies = () => eraseDatabase(DB);
