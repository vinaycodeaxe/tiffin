const DB = 'tiffin';
const VERSION = 2;
/** For another store, add its name and raise VERSION. "Erase everything" (destroy) covers it by itself. */
const STORES = ['shelf', 'invoices'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
	dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB, VERSION);
		req.onupgradeneeded = () => {
			for (const s of STORES)
				if (!req.result.objectStoreNames.contains(s))
					req.result.createObjectStore(s, { keyPath: 'id' });
		};
		req.onsuccess = () => {
			const db = req.result;
			// Another tab wants to erase or upgrade the database, which waits for this one to let go of it.
			// The next request here opens it again.
			db.onversionchange = db.onclose = () => {
				db.close();
				dbPromise = null;
			};
			resolve(db);
		};
		req.onerror = () => {
			dbPromise = null;
			reject(req.error ?? new Error('Could not open browser storage.'));
		};
	});
	return dbPromise;
}

export function transact<T>(
	db: IDBDatabase,
	stores: string[],
	mode: IDBTransactionMode,
	fn: (t: IDBTransaction) => IDBRequest<T> | void
): Promise<T> {
	return new Promise((resolve, reject) => {
		const t = db.transaction(stores, mode);
		const req = fn(t);
		t.oncomplete = () => resolve(req?.result as T);
		t.onerror = () => reject(t.error ?? new Error('Browser storage request failed.'));
		t.onabort = () => reject(t.error ?? new Error('Browser storage request was aborted.'));
	});
}

const tx = <T>(
	store: StoreName,
	mode: IDBTransactionMode,
	fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> => open().then((db) => transact(db, [store], mode, (t) => fn(t.objectStore(store))));

/** Opens a database as it is, whichever version of the app made it. Null when there's none. */
function existing(name: string): Promise<IDBDatabase | null> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(name);
		let made = false;
		req.onupgradeneeded = () => {
			// Opening just created it. Taking that back leaves nothing behind.
			made = true;
			req.transaction!.abort();
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () =>
			made ? resolve(null) : reject(req.error ?? new Error('Could not open browser storage.'));
	});
}

/**
 * Empties every store of a database, whatever other tabs have open. Only if that isn't possible does it delete
 * the database: a tab that keeps it open (as older versions of the app do) would hold up the deletion, and every
 * later request with it. Fails if anything may be left.
 */
export async function eraseDatabase(name: string): Promise<void> {
	const failed = () => new Error('Could not erase browser storage');
	const opening = existing(name);
	try {
		// Opening waits for a deletion in another tab, which can take until that tab closes.
		const db = await Promise.race([
			opening,
			new Promise<never>((_, reject) => setTimeout(() => reject(failed()), 10_000))
		]);
		if (!db) return;
		const stores = [...db.objectStoreNames];
		try {
			if (stores.length)
				await transact(db, stores, 'readwrite', (t) =>
					stores.forEach((s) => t.objectStore(s).clear())
				);
			return;
		} finally {
			db.close();
		}
	} catch {
		// Deleting it may still work.
		void opening.then(
			(db) => db?.close(),
			() => {}
		);
	}
	await new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase(name);
		req.onsuccess = () => resolve();
		req.onerror = req.onblocked = () => reject(failed());
		setTimeout(() => reject(failed()), 10_000);
	});
}

/** False when there's surely no such database, so that looking into it doesn't create one. */
export async function mayExist(name: string): Promise<boolean> {
	const known = await indexedDB.databases?.();
	return !known || known.some((db) => db.name === name);
}

export const idb = {
	all: <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
	get: <T>(store: StoreName, id: string) =>
		tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>),
	put: <T>(store: StoreName, value: T) => tx(store, 'readwrite', (s) => s.put(value)),
	delete: (store: StoreName, id: string) => tx(store, 'readwrite', (s) => s.delete(id)),
	clear: (store: StoreName) => tx(store, 'readwrite', (s) => s.clear()),
	count: async (store: StoreName): Promise<number> =>
		(await mayExist(DB)) ? tx(store, 'readonly', (s) => s.count()) : 0,
	/** Erases every store. Fails if anything may be left. */
	async destroy(): Promise<void> {
		void dbPromise?.then(
			(db) => db.close(),
			() => {}
		);
		dbPromise = null;
		await eraseDatabase(DB);
	}
};
