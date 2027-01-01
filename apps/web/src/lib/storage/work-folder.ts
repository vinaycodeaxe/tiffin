/**
 * Each tab's stored files. Results too large for memory (@tiffin/tools/lib/result-file) are work/<tab>/<job>-<number>.mp4
 * in the browser's private storage. Copies of what its tasks need after a refresh (kept-tasks.ts) are in a database
 * (copies.ts). While a tab is open, its page holds a lock with its name. Pages, their workers and the service
 * worker use this.
 */
import type { Disk } from '@tiffin/core';
import { copiesOf, isCopy, removeCopies, timeOf } from './copies.js';

export const FOLDER = 'work';

export const lockOf = (tab: string) => `tiffin-work-${tab}`;

export async function workFolder(create = false): Promise<FileSystemDirectoryHandle> {
	return (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });
}

/** A tab's own folder, or null when it has none. */
export const folderOf = (tab: string) =>
	workFolder()
		.then((work) => work.getDirectoryHandle(tab))
		.catch(() => null);

/** All at once, as deleting during the listing could skip some. None when the folder itself goes meanwhile. */
export async function namesIn(folder: FileSystemDirectoryHandle | null): Promise<string[]> {
	const names: string[] = [];
	try {
		if (folder) for await (const name of folder.keys()) names.push(name);
	} catch {
		return [];
	}
	return names;
}

/** Everything that's stored for a tab. */
export const filesOf = async (tab: string) => [
	...(await namesIn(await folderOf(tab))),
	...(await copiesOf(tab))
];

/** A worker that was stopped lets go of its file a moment later. So this tries for so many milliseconds. */
export async function remove(folder: FileSystemDirectoryHandle, name: string, patience: number) {
	for (let wait = 100, waited = 0; ; waited += wait, wait *= 2)
		try {
			return await folder.removeEntry(name, { recursive: true });
		} catch (error) {
			if ((error as Error).name === 'NotFoundError') return;
			if (waited >= patience) throw error;
			await new Promise((done) => setTimeout(done, wait));
		}
}

export async function removeFile(tab: string, name: string): Promise<void> {
	if (isCopy(name)) return removeCopies(tab, name).catch(() => {});
	const folder = await folderOf(tab);
	if (folder) await remove(folder, name, 10_000).catch(() => {});
}

/** Deletes the files of a tab, unless it's open. True when nothing is left. */
export const removeTab = (tab: string): Promise<boolean> =>
	navigator.locks.request(lockOf(tab), { ifAvailable: true }, async (closed) => {
		if (!closed) return false;
		const work = await workFolder().catch(() => null);
		await Promise.all([removeCopies(tab), work && remove(work, tab, 1000)]);
		return true;
	});

let count = 0;

/** The files of one job. `begun` tells the page about each, because they outlive the worker. */
export function jobDisk(tab: string, job: number, begun: (name: string) => void): Disk {
	return {
		async create(ext) {
			const folder = await (await workFolder(true)).getDirectoryHandle(tab, { create: true });
			const name = `${job}-${++count}.${ext}`;
			begun(name);
			return folder.getFileHandle(name, { create: true });
		},
		remove: (name) => removeFile(tab, name),
		async makeRoom() {
			// Jobs have numbers from the time when the page was loaded. What was copied before is what it works on now.
			const copies = (await copiesOf(tab)).filter((name) => timeOf(name) > job);
			for (const name of copies) await removeFile(tab, name);
			return copies.length > 0;
		}
	};
}
