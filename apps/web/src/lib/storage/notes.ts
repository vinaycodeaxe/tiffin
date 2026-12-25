import type { Note } from '@tiffin/tools/lib/notes';
import { eraseDatabase, mayExist } from './idb';

/**
 * The Private notepad's own database, apart from the shelf's: neither can block or lose the other's data when its
 * layout changes.
 */
const DB = 'tiffin-notes';
const STORE = 'notes';

let opening: Promise<IDBDatabase> | null = null;
let channel: BroadcastChannel | null | undefined;
type Change = 'changed' | 'erased';
/** Messages to and from other tabs. None where the browser blocks this site's data: Firefox refuses these too. */
function tabs(): BroadcastChannel | null {
	if (channel === undefined)
		try {
			channel = new BroadcastChannel(DB);
		} catch {
			channel = null;
		}
	return channel;
}

function open(): Promise<IDBDatabase> {
	opening ??= new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
		req.onsuccess = () => {
			const db = req.result;
			// Let go when another tab erases everything, or it would wait for this one.
			db.onversionchange = () => {
				db.close();
				opening = null;
			};
			db.onclose = () => (opening = null);
			resolve(db);
		};
		req.onerror = () => reject(req.error ?? new Error('Could not open browser storage.'));
	}).catch((error: unknown) => {
		opening = null;
		throw error;
	});
	return opening;
}

/** `use` returns what to resolve with once the transaction is safely stored. */
async function transact<T>(
	mode: IDBTransactionMode,
	use: (store: IDBObjectStore) => () => T
): Promise<T> {
	const db = await open();
	return new Promise<T>((resolve, reject) => {
		// Strict: a note counts as saved only once it's on the disk.
		const tx = db.transaction(STORE, mode, { durability: 'strict' });
		const result = use(tx.objectStore(STORE));
		tx.oncomplete = () => resolve(result());
		tx.onerror = tx.onabort = () =>
			reject(tx.error ?? new Error('Browser storage request failed.'));
	});
}

const tell = (change: Change) => tabs()?.postMessage(change);

export const notesStore = {
	all: () =>
		transact('readonly', (store) => {
			const req = store.getAll() as IDBRequest<Note[]>;
			return () => req.result;
		}),
	/**
	 * Save new text over the version it started from (`base` is that version's `updated`, or null for a new
	 * note). Returns null, saving nothing, when another tab has changed or deleted the note since.
	 */
	async save(note: Note, base: number | null): Promise<Note | null> {
		const saved = await transact('readwrite', (store) => {
			let written: Note | null = null;
			const req = store.get(note.id) as IDBRequest<Note | undefined>;
			req.onsuccess = () => {
				const stored = req.result;
				if ((stored?.updated ?? null) !== base) return;
				// Always later than the version it replaces, whatever the device clock does.
				const updated = Math.max(note.updated, (base ?? 0) + 1);
				written = { ...note, ...(stored && { pinned: stored.pinned }), updated };
				store.put(written);
			};
			return () => written;
		});
		if (saved) tell('changed');
		return saved;
	},
	async add(notes: Note[]): Promise<void> {
		await transact('readwrite', (store) => {
			for (const note of notes) store.put(note);
			return () => {};
		});
		tell('changed');
	},
	async pin(id: string, pinned: boolean): Promise<void> {
		await transact('readwrite', (store) => {
			const req = store.get(id) as IDBRequest<Note | undefined>;
			req.onsuccess = () => req.result && store.put({ ...req.result, pinned });
			return () => {};
		});
		tell('changed');
	},
	async remove(id: string): Promise<void> {
		await transact('readwrite', (store) => {
			store.delete(id);
			return () => {};
		});
		tell('changed');
	},
	/** How many notes there are, without creating an empty database just to look. */
	async count(): Promise<number> {
		if (!(await mayExist(DB))) return 0;
		return transact('readonly', (store) => {
			const req = store.count();
			return () => req.result;
		});
	},
	/** Close the notes in other tabs, then erase them. Fails if any note could be left. */
	async erase(): Promise<void> {
		tell('erased');
		void opening?.then(
			(db) => db.close(),
			() => {}
		);
		opening = null;
		try {
			await eraseDatabase(DB);
		} finally {
			// Other tabs look again: at nothing, or at notes that couldn't be erased.
			tell('changed');
		}
	},
	onChange(listener: (change: Change) => void): () => void {
		const receive = (e: MessageEvent<Change>) => listener(e.data);
		tabs()?.addEventListener('message', receive);
		return () => tabs()?.removeEventListener('message', receive);
	}
};
