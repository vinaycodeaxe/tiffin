const DB = 'tiffin';
const VERSION = 2;
/** For another store, add its name and raise VERSION. "Erase everything" (destroy) covers it by itself. */
const STORES = ['shelf', 'invoices'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

/** Without a version, opens the database as it is, whichever version of the app made it. */
function connect(version?: number): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, version);
		req.onupgradeneeded = () => {
			for (const s of STORES)
				if (!req.result.objectStoreNames.contains(s))
					req.result.createObjectStore(s, { keyPath: 'id' });
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error ?? new Error('Could not open browser storage.'));
	});
}

function open(): Promise<IDBDatabase> {
	dbPromise ??= connect(VERSION).then((db) => {
		// Another tab wants to erase or upgrade the database, which waits for this one to let go of it.
		// The next request here opens it again.
		db.onversionchange = db.onclose = () => {
			db.close();
			dbPromise = null;
		};
		return db;
	});
	return dbPromise;
}

function transact<T>(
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

export const idb = {
	all: <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
	get: <T>(store: StoreName, id: string) =>
		tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>),
	put: <T>(store: StoreName, value: T) => tx(store, 'readwrite', (s) => s.put(value)),
	delete: (store: StoreName, id: string) => tx(store, 'readwrite', (s) => s.delete(id)),
	clear: (store: StoreName) => tx(store, 'readwrite', (s) => s.clear()),
	/**
	 * Empties every store, whatever other tabs have open. Only if that isn't possible does it delete the
	 * database: a tab that keeps it open (as older versions of the app do) would hold up the deletion, and
	 * every later request with it. Fails if anything may be left.
	 */
	async destroy(): Promise<void> {
		void dbPromise?.then(
			(db) => db.close(),
			() => {}
		);
		dbPromise = null;
		try {
			// Opening waits for a deletion in another tab, which can take until that tab closes.
			const db = await Promise.race([
				connect(),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error()), 10_000))
			]);
			const stores = [...db.objectStoreNames];
			try {
				await transact(db, stores, 'readwrite', (t) =>
					stores.forEach((s) => t.objectStore(s).clear())
				);
				return;
			} finally {
				db.close();
			}
		} catch {
			// Deleting it may still work.
		}
		await new Promise<void>((resolve, reject) => {
			const req = indexedDB.deleteDatabase(DB);
			req.onsuccess = () => resolve();
			req.onerror = req.onblocked = () => reject(new Error('Could not erase browser storage'));
		});
	}
};
