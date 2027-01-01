/**
 * What this tab's tasks need to go on after a refresh: copies of their files (copies.ts), and one description of all of
 * them in sessionStorage, which goes with the tab. What mustn't be stored never gets here.
 */
import { CancelledError, engineOf, type TFile } from '@tiffin/core';
import { lookForRoom, spare } from '@tiffin/tools/lib/result-file';
import { withType } from '@tiffin/tools/lib/util';
import { copyName, hasCopy, isCopy, openCopy, putCopy, type CopyOrder } from './copies.js';
import { holdWith } from './held-files.js';
import {
	beforeErase,
	begun,
	DESCRIBED,
	described,
	forget,
	hold,
	letGo,
	openTab,
	tab,
	type Described
} from './work-files.js';
import { folderOf, remove, removeFile, workFolder } from './work-folder.js';

/** Up to this many bytes, nobody looks whether there's room. That takes a moment. */
const LITTLE = 2 ** 28;
/** A disk that takes longer to say whether there's room, in milliseconds, has enough to do. That doesn't make it full. */
const PATIENCE = 10_000;
/** A copy that no description has had yet stays this long, in milliseconds. */
const MINUTE = 60_000;

/**
 * What the tab's tasks were at before it was refreshed. Nothing if there were none, if their files are gone, or if this
 * is a duplicate of a tab that's still open. `left`: the page before was left properly. Otherwise one of them may have
 * made it crash.
 */
export async function reopen(): Promise<{ tasks: unknown; left: boolean } | undefined> {
	const before = await openTab();
	if (!before) return;
	// From now on, files that are in the storage already count as used.
	holdWith(hold);
	return { tasks: before.tasks, left: before.left };
}

const types = new Map<string, string>();
const copies = new WeakMap<Blob, Promise<string>>();
/** Copies that no description has had yet, and since when they're there. */
const fresh = new Map<string, number>();
/** Copies that the browser is still writing. */
const underway = new Set<string>();
/** Copies that didn't stay, as the disk turned out to be full. A task that needs one doesn't come back. */
export const gone = new Set<string>();

/**
 * Puts a file where it's still there after a refresh, and returns its name for describe(). Fails where there's no storage
 * for it, as in private windows. What is stored already, such as a large result, isn't copied.
 */
export async function keep(blob: TFile['blob']): Promise<string> {
	const time = erased;
	await openTab();
	if (!tab) throw new DOMException('No private storage', 'NotSupportedError');
	const before = blob.stored ?? (await copies.get(blob));
	// It can be gone: results come before copies when the disk is full.
	if (before && (underway.has(before) || (await isStored(before)))) {
		types.set(before, blob.type);
		return before;
	}
	const copy = make(blob, time);
	copies.set(blob, copy);
	copy.catch(() => copies.delete(blob));
	return copy;
}

/** How often everything was erased. */
let erased = 0;
beforeErase.add(() => {
	erased++;
	looking?.abort();
});

/** `time`: how often everything had been erased when somebody asked for this copy. */
async function make(blob: Blob, time: number): Promise<string> {
	const name = copyName(blob);
	begun(name);
	const failed = await copied(name, blob);
	if (failed) throw new Error(failed);
	if (erased !== time) {
		void removeFile(tab, name);
		throw new CancelledError();
	}
	types.set(name, blob.type);
	fresh.set(name, Date.now());
	underway.add(name);
	void hasCopy(tab, name).then((there) => {
		underway.delete(name);
		if (there) unsure.set(name, blob.size);
		else gone.add(name);
		return check();
	});
	return name;
}

/**
 * Returns once a copy is safe, or what went wrong. The service worker makes it, which goes on with that even when the page
 * goes. So that's as soon as the browser has begun. One that the page makes has to be finished first.
 */
function copied(name: string, blob: Blob): Promise<string> {
	return new Promise((done) => {
		const copyHere = () =>
			void putCopy(tab, name, blob).then(
				() => done(''),
				(error: unknown) => done(String(error) || 'failed')
			);
		// In Safari it couldn't deliver a page meanwhile: writing a file holds up the worker that does it, though not a page.
		const worker = engineOf() !== 'webkit' && navigator.serviceWorker?.controller;
		if (!worker) return copyHere();
		// It may be busy, or from a version that doesn't know this.
		const late = setTimeout(copyHere, 3000);
		const { port1, port2 } = new MessageChannel();
		port1.onmessage = ({ data }: MessageEvent<string>) => {
			clearTimeout(late);
			port1.close();
			done(data);
		};
		const order: CopyOrder = { type: 'copy', tab, name, blob };
		worker.postMessage(order, [port2]);
	});
}

/** The copies since somebody last looked whether there's room, and their sizes. */
const unsure = new Map<string, number>();
let looking: AbortController | undefined;

/** Looks whether the disk has enough left, and deletes copies if not. That comes after them, so that nothing waits for it. */
async function check(): Promise<void> {
	const bytes = [...unsure.values()].reduce((sum, size) => sum + size, 0);
	if (looking || bytes <= LITTLE) return;
	looking = new AbortController();
	const names = [...unsure.keys()];
	unsure.clear();
	const room = await look(bytes, looking.signal).catch(() => 'none');
	looking = undefined;
	if (room === 'full')
		for (const name of names) {
			gone.add(name);
			await removeFile(tab, name);
		}
	return check();
}

async function look(bytes: number, signal: AbortSignal) {
	const folder = await (await workFolder(true)).getDirectoryHandle(tab, { create: true });
	const handle = await folder.getFileHandle('room', { create: true });
	try {
		const extra = spare(bytes) + LITTLE;
		return await lookForRoom({ handle, bytes: 0, extra, patience: PATIENCE, polite: true }, signal);
	} finally {
		await remove(folder, handle.name, 1000).catch(() => {});
	}
}

const result = async (name: string): Promise<File | undefined> =>
	(await folderOf(tab))
		?.getFileHandle(name)
		.then((handle) => handle.getFile())
		.catch(() => undefined);
const isStored = async (name: string) =>
	isCopy(name) ? hasCopy(tab, name) : !!(await result(name));

/** A file that was kept, with its type, or nothing when it's gone. */
export async function file(name: string): Promise<TFile['blob'] | undefined> {
	await openTab();
	const found = await (isCopy(name) ? openCopy(tab, name) : result(name));
	const type = described.get(name) ?? types.get(name) ?? '';
	return found && withType(Object.assign(found, { stored: name }), type);
}

/**
 * Writes down all tasks of this tab, and which files they need. Files that were needed before and aren't now go, unless
 * something on the page still uses them. Without tasks, nothing comes back. Everything happens at once, so this also works
 * while the page goes. False when it didn't fit: then nothing comes back either.
 */
export function describe(tasks: unknown, files: string[]): boolean {
	if (!tab) return false;
	const before = new Map(described);
	described.clear();
	const any = Array.isArray(tasks) ? tasks.length > 0 : tasks !== undefined && tasks !== null;
	if (any) for (const name of files) described.set(name, before.get(name) ?? types.get(name) ?? '');
	const old = [...fresh].filter(([, at]) => at < Date.now() - MINUTE).map(([name]) => name);
	for (const name of [...before.keys(), ...old]) if (!described.has(name)) letGo(name);
	for (const name of [...described.keys(), ...old]) fresh.delete(name);
	if (!any) {
		forget();
		return true;
	}
	try {
		const all: Described = { tab, tasks, files: Object.fromEntries(described) };
		sessionStorage.setItem(DESCRIBED, JSON.stringify(all));
		return true;
	} catch {
		for (const name of described.keys()) letGo(name);
		forget();
		return false;
	}
}
