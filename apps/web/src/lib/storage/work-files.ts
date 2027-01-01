/**
 * This tab's stored files (work-folder.ts). They're the page's memory, not something it keeps.
 * Each is deleted once nothing here uses it any more and no task needs it after a refresh (kept-tasks.ts), and all of them
 * once the tab is gone for good. Nobody can tell that from a refresh at first. So the service worker looks a while later
 * whether the tab is back, and what it can't delete goes at a later visit.
 */
import { bytesOfCopies, eraseCopies, tabsWithCopies } from './copies.js';
import type { Hold } from './held-files.js';
import {
	filesOf,
	FOLDER,
	folderOf,
	lockOf,
	namesIn,
	remove,
	removeFile,
	removeTab,
	workFolder
} from './work-folder.js';

export { jobDisk } from './work-folder.js';

/**
 * Which tabs aren't open, and until when their files stay. +layout.svelte loads this file to tidy up only if there's such
 * an entry in localStorage.
 */
const MARK = 'tiffin:work';
interface Absent {
	until: number;
	/** It was closed or refreshed. Without that it has crashed, or the browser has put it aside, and can still come back. */
	left?: true;
}
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
/** The next step may be just about to take a file, and a player can read on for a moment (RELEASE_DELAY). */
const GRACE = 3000;

/** What the tasks of this tab were at, for after a refresh. In sessionStorage, as that goes with the tab. */
export const DESCRIBED = 'tiffin:tasks';
export interface Described {
	tab: string;
	tasks: unknown;
	/** The files they need, each with its type. */
	files: Record<string, string>;
}

/** This tab. Empty without private storage, as without https or in some private windows. */
export let tab = '';
/** The files that its tasks need after a refresh, as they're written down. */
export const described = new Map<string, string>();

function readAbsent(): Record<string, Absent> {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(MARK) ?? '{}');
		// Earlier versions wrote a 1.
		return saved && typeof saved === 'object' ? (saved as Record<string, Absent>) : {};
	} catch {
		return {};
	}
}

function changeAbsent(change: (tabs: Record<string, Absent>) => void): void {
	const tabs = readAbsent();
	change(tabs);
	try {
		localStorage.setItem(MARK, JSON.stringify(tabs));
	} catch {
		// Storage is blocked.
	}
}

function written(): Described | undefined {
	try {
		const saved = JSON.parse(
			sessionStorage.getItem(DESCRIBED) ?? 'null'
		) as Partial<Described> | null;
		if (typeof saved?.tab === 'string' && saved.files && typeof saved.files === 'object')
			return saved as Described;
	} catch {
		// Storage is blocked, or has something else in it.
	}
}

/** Holds a tab's lock until the page goes. False if another page still has it after so many milliseconds. */
const takeLock = (of: string, patience?: number) =>
	new Promise<boolean>((done) => {
		navigator.locks
			.request(lockOf(of), patience ? { signal: AbortSignal.timeout(patience) } : {}, () => {
				done(true);
				return new Promise(() => {});
			})
			.catch(() => done(false));
	});

interface Before extends Described {
	/** It was left properly, and didn't crash. */
	left: boolean;
}
let opening: Promise<Before | undefined> | undefined;

/** Finds out which tab this is. Returns what it had before, if it has only been refreshed. */
export const openTab = (): Promise<Before | undefined> =>
	(opening ??= open().catch(() => undefined));

async function open(): Promise<Before | undefined> {
	if (!navigator.locks || !crypto.randomUUID) return;
	const before = written();
	const gone = before && readAbsent()[before.tab];
	// The page before can take a moment to go. A duplicated tab has all this from one that's still open.
	if (!before || !(await takeLock(before.tab, gone ? 3000 : 500))) {
		forget();
		const fresh = crypto.randomUUID();
		if (await takeLock(fresh)) tab = fresh;
		return;
	}
	tab = before.tab;
	changeAbsent((tabs) => delete tabs[tab]);
	const names = await filesOf(tab);
	for (const name of names) if (!(name in before.files)) void removeFile(tab, name);
	const files = Object.entries(before.files);
	if (files.length && !files.some(([name]) => names.includes(name))) return void forget();
	for (const [name, type] of files) described.set(name, type);
	watch();
	// Chrome puts tabs aside to save memory, without a word to them.
	const { wasDiscarded } = document as { wasDiscarded?: boolean };
	return { ...before, left: !!gone?.left || !!wasDiscarded };
}

/** Nothing of this tab comes back after a refresh. */
export function forget(): void {
	described.clear();
	try {
		sessionStorage.removeItem(DESCRIBED);
	} catch {
		// Storage is blocked.
	}
}

/** The files that this page has made. */
const mine = new Set<string>();

/** The page has this file now. */
export function begun(name: string): void {
	mine.add(name);
	watch();
}

let watching = false;

function watch() {
	if (watching) return;
	watching = true;
	// Short of space, Chrome deletes what sites have stored, unless it has agreed to keep it. Firefox would ask the person.
	if ('userAgentData' in navigator) void navigator.storage.persist().catch(() => {});
	changeAbsent(() => {});
	let work: FileSystemDirectoryHandle | undefined;
	let folder: FileSystemDirectoryHandle | undefined;
	void workFolder(true)
		.then(
			async (found) => (folder = await (work = found).getDirectoryHandle(tab, { create: true }))
		)
		.catch(() => {});
	const leave = () => {
		changeAbsent((tabs) => (tabs[tab] = { until: Date.now() + MINUTE, left: true }));
		navigator.serviceWorker?.controller?.postMessage({ type: 'left', tab });
	};
	// Twice, as Firefox breaks off the first listener when the last page of a site closes.
	window.addEventListener('pagehide', leave, { capture: true });
	window.addEventListener('pagehide', ({ persisted }) => {
		leave();
		// The browser may show this page again the way it is.
		if (persisted) return;
		const all = { recursive: true };
		if (!described.size) return void work?.removeEntry(tab, all).catch(() => {});
		for (const name of mine)
			if (!described.has(name)) void folder?.removeEntry(name).catch(() => {});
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

/** Deletes a file in a moment, unless it's needed by then. */
export function letGo(name: string): void {
	setTimeout(() => {
		if (uses.get(name) || described.has(name)) return;
		uses.delete(name);
		mine.delete(name);
		void removeFile(tab, name);
	}, GRACE);
}

/** What holdFiles() does once there are such files. */
export const hold: Hold = (files) => {
	const held = new Set<string>();
	for (const { blob } of files) if (blob.stored) held.add(blob.stored);
	for (const name of held) uses.set(name, (uses.get(name) ?? 0) + 1);
	return () => {
		for (const name of held) {
			const left = uses.get(name)! - 1;
			uses.set(name, left);
			if (!left) letGo(name);
		}
		held.clear();
	};
};

/** Deletes what closed tabs have left behind. One that may still come back keeps its files for a day. */
export async function tidy(): Promise<void> {
	const all = async () => [
		...new Set([
			...(await namesIn(await workFolder().catch(() => null))),
			...(await tabsWithCopies())
		])
	];
	const { held = [] } = await navigator.locks.query();
	for (const name of await all()) {
		if (held.some((lock) => lock.name === lockOf(name))) continue;
		const gone = readAbsent()[name];
		if (!gone) changeAbsent((tabs) => (tabs[name] = { until: Date.now() + DAY }));
		else if (gone.until <= Date.now()) await removeTab(name).catch(() => {});
	}
	const left = await all();
	changeAbsent((tabs) => {
		for (const name of Object.keys(tabs)) if (!left.includes(name)) delete tabs[name];
	});
	if (!left.length) localStorage.removeItem(MARK);
}

/** Bytes in all of these files, those of other tabs too. */
export async function workBytes(): Promise<number> {
	const work = await workFolder().catch(() => null);
	let bytes = await bytesOfCopies();
	if (work)
		for await (const folder of work.values()) {
			if (folder.kind !== 'directory') continue;
			for await (const file of folder.values())
				if (file.kind === 'file') bytes += (await file.getFile().catch(() => null))?.size ?? 0;
		}
	return bytes;
}

/** Stops what would still write something (kept-tasks.ts). */
export const beforeErase = new Set<() => void>();

/** Deletes all of these files. Fails if one may be left, such as one that another tab is still writing. */
export async function eraseWork(): Promise<void> {
	for (const stop of beforeErase) stop();
	forget();
	// Without private storage, as in some private windows, there's nothing in it.
	const root = await navigator.storage?.getDirectory?.().catch(() => null);
	await Promise.all([eraseCopies(), root && remove(root, FOLDER, 1500)]);
}
