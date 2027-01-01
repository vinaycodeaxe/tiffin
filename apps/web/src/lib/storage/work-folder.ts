/**
 * Each tab's files in the browser's private storage: work/<tab>/<job>-<number>.mp4 for results too large for memory
 * (@tiffin/tools/lib/result-file), and work/<tab>/copy-<number> for what its tasks need after a refresh (kept-tasks.ts).
 * While a tab is open, its page holds a lock with its name. Pages, their workers and the service worker use this.
 */
import type { Disk } from '@tiffin/core';

export const FOLDER = 'work';
export const COPY = 'copy-';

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
	const folder = await folderOf(tab);
	if (folder) await remove(folder, name, 10_000).catch(() => {});
}

/** Deletes the files of a tab, unless it's open. */
export async function removeTab(tab: string): Promise<void> {
	await navigator.locks.request(lockOf(tab), { ifAvailable: true }, async (closed) => {
		const work = closed && (await workFolder().catch(() => null));
		if (work) await remove(work, tab, 1000);
	});
}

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
			const folder = await folderOf(tab);
			const copies = (await namesIn(folder)).filter((name) => name.startsWith(COPY));
			for (const name of copies) await remove(folder!, name, 10_000).catch(() => {});
			return copies.length > 0;
		}
	};
}
