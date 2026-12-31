/**
 * Results too large for memory (@tiffin/tools/lib/result-file) are files in the browser's private storage:
 * work/<tab>/<job>-<number>.mp4. They're this page's memory, not something it keeps. Each is deleted once nothing here
 * uses it any more, and all of them when the page closes. What a crash leaves behind goes at the next visit. An open tab
 * holds a lock with its name, so that no other tab deletes its files.
 */
import type { Disk } from '@tiffin/core';
import type { Hold } from './held-files.js';

const FOLDER = 'work';
/** Set while there may be files. +layout.svelte loads this only then to tidy up. */
const MARK = 'tiffin:work';
/** The next step may be just about to take a file, and a player can read on for a moment (RELEASE_DELAY). */
const GRACE = 3000;

/** Not there without https, and neither is the storage. */
export const tab = crypto.randomUUID?.() ?? '';
const lockName = (of: string) => `tiffin-work-${of}`;

async function workFolder(create = false): Promise<FileSystemDirectoryHandle> {
	return (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });
}

/** A tab's own folder, or null when it has none. */
const folderOf = (of: string) =>
	workFolder()
		.then((work) => work.getDirectoryHandle(of))
		.catch(() => null);

/** All at once, as deleting during the listing could skip some. */
async function namesIn(folder: FileSystemDirectoryHandle | null): Promise<string[]> {
	const names: string[] = [];
	if (folder) for await (const name of folder.keys()) names.push(name);
	return names;
}

/** A worker that was stopped lets go of its file a moment later. So this tries for so many milliseconds. */
async function remove(folder: FileSystemDirectoryHandle, name: string, patience: number) {
	for (let wait = 100, waited = 0; ; waited += wait, wait *= 2)
		try {
			return await folder.removeEntry(name, { recursive: true });
		} catch (error) {
			if ((error as Error).name === 'NotFoundError') return;
			if (waited >= patience) throw error;
			await new Promise((done) => setTimeout(done, wait));
		}
}

async function removeFile(of: string, name: string): Promise<void> {
	const folder = await folderOf(of);
	if (folder) await remove(folder, name, 10_000).catch(() => {});
}

let lock: Promise<void> | undefined;

/** Holds the tab's lock for as long as this page or worker is there. */
function stayOpen(of: string): Promise<void> {
	return (lock ??= new Promise((held, failed) => {
		navigator.locks
			.request(lockName(of), { mode: 'shared' }, () => {
				held();
				return new Promise(() => {});
			})
			.catch(failed);
	}));
}

let count = 0;

/** The files of one job. `begun` tells the page about each, because they outlive the worker. */
export function jobDisk(of: string, job: number, begun: () => void): Disk {
	return {
		async create(ext) {
			// Before the folder, or another tab could take it for one that was left behind.
			await stayOpen(of);
			const folder = await (await workFolder(true)).getDirectoryHandle(of, { create: true });
			begun();
			return folder.getFileHandle(`${job}-${++count}.${ext}`, { create: true });
		},
		remove: (name) => removeFile(of, name)
	};
}

let watching = false;

/** The page has files now. */
export function workBegun(): void {
	if (watching) return;
	watching = true;
	void stayOpen(tab);
	// Short of space, Chrome deletes what sites have stored, unless it has agreed to keep it. Firefox would ask the person.
	if ('userAgentData' in navigator) void navigator.storage.persist().catch(() => {});
	try {
		localStorage.setItem(MARK, '1');
	} catch {
		/* storage blocked */
	}
	let work: FileSystemDirectoryHandle | undefined;
	void workFolder(true).then((folder) => (work = folder));
	window.addEventListener('pagehide', ({ persisted }) => {
		// A page that may come back keeps them.
		if (!persisted) void work?.removeEntry(tab, { recursive: true }).catch(() => {});
	});
}

/** Deletes what a job has left: everything when it failed or was stopped, otherwise all but its results. */
export async function endJob(job: number, results: (string | undefined)[] = []): Promise<void> {
	if (!watching) return;
	for (const name of await namesIn(await folderOf(tab)))
		if (name.startsWith(`${job}-`) && !results.includes(name)) await removeFile(tab, name);
}

/** How many places on the page use a file. */
const uses = new Map<string, number>();

/** What holdFiles() does once there are such files. */
export const hold: Hold = (files) => {
	const held = new Set<string>();
	for (const { blob } of files) if (blob.stored) held.add(blob.stored);
	for (const name of held) uses.set(name, (uses.get(name) ?? 0) + 1);
	return () => {
		for (const name of held) {
			const left = uses.get(name)! - 1;
			uses.set(name, left);
			if (left) continue;
			setTimeout(() => {
				if (uses.get(name)) return;
				uses.delete(name);
				void removeFile(tab, name);
			}, GRACE);
		}
		held.clear();
	};
};

/** Deletes what closed tabs have left behind. */
export async function tidy(): Promise<void> {
	const work = await workFolder().catch(() => null);
	let others = false;
	for (const name of await namesIn(work))
		await navigator.locks.request(lockName(name), { ifAvailable: true }, async (free) => {
			if (free) await work!.removeEntry(name, { recursive: true });
			else others = true;
		});
	if (!others) localStorage.removeItem(MARK);
}

/** Bytes in all of these files, those of other tabs too. */
export async function workBytes(): Promise<number> {
	const work = await workFolder().catch(() => null);
	let bytes = 0;
	if (work)
		for await (const folder of work.values()) {
			if (folder.kind !== 'directory') continue;
			for await (const file of folder.values())
				if (file.kind === 'file') bytes += (await file.getFile().catch(() => null))?.size ?? 0;
		}
	return bytes;
}

/** Deletes all of these files. Fails if one may be left, such as one that another tab is still writing. */
export async function eraseWork(): Promise<void> {
	// Without private storage, as in some private windows, there's nothing in it.
	const root = await navigator.storage?.getDirectory?.().catch(() => null);
	if (root) await remove(root, FOLDER, 1500);
}
