const DB = 'tiffin';
const VERSION = 2;
export const STORES = ['shelf', 'invoices'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
	dbPromise ??= new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, VERSION);
		req.onupgradeneeded = () => {
			for (const s of STORES)
				if (!req.result.objectStoreNames.contains(s))
					req.result.createObjectStore(s, { keyPath: 'id' });
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error ?? new Error('Could not open browser storage.'));
	});
	return dbPromise;
}

function tx<T>(
	store: StoreName,
	mode: IDBTransactionMode,
	fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	return open().then(
		(db) =>
			new Promise<T>((resolve, reject) => {
				const t = db.transaction(store, mode);
				const req = fn(t.objectStore(store));
				t.oncomplete = () => resolve(req.result);
				t.onerror = () => reject(t.error ?? new Error('Browser storage request failed.'));
				t.onabort = () => reject(t.error ?? new Error('Browser storage request was aborted.'));
			})
	);
}

export const idb = {
	all: <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
	get: <T>(store: StoreName, id: string) =>
		tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>),
	put: <T>(store: StoreName, value: T) => tx(store, 'readwrite', (s) => s.put(value)),
	delete: (store: StoreName, id: string) => tx(store, 'readwrite', (s) => s.delete(id)),
	clear: (store: StoreName) => tx(store, 'readwrite', (s) => s.clear()),
	async destroy(): Promise<void> {
		const db = await dbPromise?.catch(() => null);
		db?.close();
		dbPromise = null;
		await new Promise<void>((resolve) => {
			const req = indexedDB.deleteDatabase(DB);
			req.onsuccess = req.onerror = req.onblocked = () => resolve();
		});
	}
};
