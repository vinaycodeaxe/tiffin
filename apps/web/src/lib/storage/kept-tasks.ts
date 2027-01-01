/**
 * What this tab's tasks need to go on after a refresh: their files, as copies in the private storage (work-files.ts), and
 * one description of all of them in sessionStorage, which goes with the tab. What mustn't be stored never gets here.
 */
import { CancelledError, type TFile } from '@tiffin/core';
import { withType } from '@tiffin/tools/lib/util';
import { holdWith } from './held-files.js';
import type { Copies } from './keep.worker.js';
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
import { COPY, folderOf } from './work-folder.js';

/** Up to this many bytes, nobody looks whether there's room. That takes a moment. */
const LITTLE = 2 ** 28;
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

/**
 * Puts a file where it's still there after a refresh, and returns its name for describe(). Fails where there's no room or
 * no private storage. What is in there already, such as a large result, isn't copied.
 */
export async function keep(blob: TFile['blob']): Promise<string> {
	await openTab();
	if (!tab) throw new DOMException('No private storage', 'NotSupportedError');
	const before = blob.stored ?? (await copies.get(blob));
	// It can be gone: results come before copies when the disk is full.
	if (before && (await stored(before))) {
		types.set(before, blob.type);
		return before;
	}
	const copy = order(blob);
	copies.set(blob, copy);
	copy.catch(() => copies.delete(blob));
	return copy;
}

interface Order {
	name: string;
	blob: Blob;
	done: (name: string) => void;
	failed: (error: unknown) => void;
}
let orders: Order[] = [];
let busy = false;
let stop = () => {};
beforeErase.add(() => {
	const waiting = orders;
	orders = [];
	for (const { failed } of waiting) failed(new CancelledError());
	stop();
});
let count = 0;
/** How much was copied since somebody last looked whether there's room. */
let since = 0;

function order(blob: Blob): Promise<string> {
	const name = `${COPY}${Date.now()}-${++count}`;
	begun(name);
	return new Promise((done, failed) => {
		orders.push({ name, blob, done, failed });
		if (!busy) void work();
	});
}

/** One batch after another: all files of a task come at once, and there's one look whether they all have room. */
async function work() {
	busy = true;
	await Promise.resolve();
	while (orders.length) {
		const batch = orders;
		orders = [];
		const bytes = batch.reduce((sum, { blob }) => sum + blob.size, 0);
		const look = since + bytes > LITTLE;
		try {
			await copyAll({
				tab,
				files: batch.map(({ name, blob }) => ({ name, blob })),
				more: look ? LITTLE : undefined
			});
			since = look ? 0 : since + bytes;
			for (const { name, blob, done } of batch) {
				types.set(name, blob.type);
				fresh.set(name, Date.now());
				done(name);
			}
		} catch (error) {
			for (const { failed } of batch) failed(error);
		}
	}
	busy = false;
}

function copyAll(what: Copies): Promise<void> {
	const worker = new Worker(new URL('./keep.worker.ts', import.meta.url), { type: 'module' });
	return new Promise<void>((done, failed) => {
		stop = () => failed(new CancelledError());
		worker.onmessage = ({ data }: MessageEvent<string>) =>
			data ? failed(new Error(data)) : done();
		worker.onerror = (event) => {
			event.preventDefault();
			failed(new Error(event.message || 'Load failed'));
		};
		worker.postMessage(what);
	}).finally(() => worker.terminate());
}

const stored = async (name: string): Promise<File | undefined> =>
	(await folderOf(tab))
		?.getFileHandle(name)
		.then((handle) => handle.getFile())
		.catch(() => undefined);

/** A file that was kept, with its type, or nothing when it's gone. */
export async function file(name: string): Promise<TFile['blob'] | undefined> {
	await openTab();
	const found = await stored(name);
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
