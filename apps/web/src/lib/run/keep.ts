/**
 * Keeps tasks over a refresh. The tab's storage (lib/storage/kept-tasks.ts) has a description of each task and copies of
 * the files it needs. From these they come back before the page shows (hooks.client.ts), and go on.
 */
import { tick } from 'svelte';
import { engineOf, type MessageValues } from '@tiffin/core';
import { catalogue, type Catalogue } from '#lib/catalogue.js';
import { describe, file, gone, keep, reopen } from '#lib/storage/kept-tasks.js';
import { revive, save, type SavedTask } from './saved-task.js';
import { loadRuntime, type Task } from './task.svelte.js';
import { LONG, stays, tasks } from './tasks.svelte.js';

/** Raise it when tasks are described in a way that other versions of Tiffin can't read. They drop them then. */
const FORMAT = 1;
/**
 * The page, what its entry in the history has, and where its task is on the screen, while that entry names one that will be
 * back. So the page needn't look empty meanwhile (app.html), and the task is at the same place again.
 */
const HERE = 'tiffin:here';
const part = () => document.querySelector('main [data-task]');
/** By then somebody has seen why a task on their page has failed. If that came quickly, it needn't be stored at all. */
const SEEN = 1500;
/** A batch can make many files a second. They're stored together, so often. */
const PAUSE = 500;
/** What a step has so far can change every few seconds. While there are no new files, it's written down so often. */
const CALM = 5000;
/** By then it's known whether the disk had room for a copy. One that no task needs after all can go, too (kept-tasks.ts). */
const SURE = 65_000;
/** A task with a description this long, such as a book that was pasted, would leave no room for the others. */
const LONGEST = 1_000_000;

interface Description {
	format: number;
	/** Nobody was looking at the page. */
	away: boolean;
	tasks: Stored[];
}
interface Stored {
	/** A SavedTask as text, with names in place of files. */
	task: string;
	files: string[];
	/** It was done by then, but the result wasn't stored yet. So it runs again, and only counts once. */
	counted?: boolean;
}

/** What each file is stored as. */
const names = new WeakMap<Blob, string>();
/** How each task was described last. */
const last = new WeakMap<Task, Stored>();
/** There's no room for their files, or no storage. So they're gone after a refresh, as they always were. */
const lost = new WeakSet<Task>();
/** Until tasks from before a refresh are back, their description has to stay. */
let back: Promise<void> | undefined;

/**
 * Whether it's there again after a refresh: all that is in the list, and on its page a result until that is saved. What has
 * just begun can be over in a moment.
 */
function worth(task: Task): boolean {
	const { run, place, saved } = task;
	if (!run || !place) return !!run;
	if (run.running) return run.shown;
	return (run.status === 'done' && !saved) || stays(task) || run.durationMs >= LONG;
}

/** A task as it is now, and the files that it needs. `complete`: all of those are stored. */
function describeTask(task: Task) {
	const saved = worth(task) ? save(task) : undefined;
	if (!saved) return;
	const blobs = new Set<Blob>();
	const text = JSON.stringify(saved, (key, value: unknown) => {
		if (value instanceof Blob) {
			blobs.add(value);
			return { $file: names.get(value) };
		}
		// In a message, a value that isn't there shows as nothing, but one that is missing as its name.
		if (key === 'values' && value)
			return Object.fromEntries(
				Object.entries(value as MessageValues).map(([name, value]) => [name, value ?? null])
			);
		return typeof value === 'bigint' ? String(value) : value;
	});
	if (text.length > LONGEST) return;
	const files = [...blobs].flatMap((blob) => names.get(blob) ?? []);
	return { text, files, blobs, complete: files.length === blobs.size };
}

let written = 0;

/** Writes down all tasks: as they are now, or as they were when all their files were stored. */
export function write(): void {
	if (back) return;
	written = Date.now();
	const described: Stored[] = [];
	const needed = new Set<string>();
	for (const task of tasks.items) {
		const now = lost.has(task) ? undefined : describeTask(task);
		const done = task.run?.status === 'done';
		if (now?.complete) last.set(task, { task: now.text, files: now.files });
		// Nobody wants what they have stopped to go on by itself.
		else if (!now || !(task.running || done)) last.delete(task);
		const stored = last.get(task);
		task.safe = !!stored && !stored.files.some((name) => gone.has(name));
		if (stored) described.push(now?.complete ? stored : { ...stored, counted: done });
		for (const name of [...(stored?.files ?? []), ...(now?.files ?? [])]) needed.add(name);
	}
	const all: Description = { format: FORMAT, away: document.hidden, tasks: described };
	if (!describe(described.length ? all : undefined, [...needed]))
		for (const task of tasks.items) task.safe = false;
	const entry = JSON.stringify(history.state) ?? '';
	const here = tasks.items.some(({ id, safe }) => safe && entry.includes(id));
	const page = [location.href, history.state, part()?.getBoundingClientRect().top.toFixed()];
	try {
		if (here) sessionStorage.setItem(HERE, JSON.stringify(page));
		else sessionStorage.removeItem(HERE);
	} catch {
		// Storage is blocked, and nothing of this is in it.
	}
}

const storing = new WeakSet<Task>();
/** Ends the pause before the next files are stored. */
const hurry = new WeakMap<Task, () => void>();
let checking: ReturnType<typeof setTimeout> | undefined;

/** Stores the files of a task, and writes it down. */
async function store(task: Task): Promise<void> {
	await back;
	if (!task.running) hurry.get(task)?.();
	if (storing.has(task) || (task.running && lost.has(task))) return;
	storing.add(task);
	lost.delete(task);
	try {
		for (let now = describeTask(task); now; now = describeTask(task)) {
			// Once it's over, all of them: copies can be gone by now, as they make room for results when the disk is full.
			const blobs = [...now.blobs].filter((blob) => !task.running || !names.has(blob));
			const stored = await Promise.all(blobs.map(keep));
			for (const [i, name] of stored.entries()) names.set(blobs[i]!, name);
			if (describeTask(task)?.complete !== false) break;
			write();
			if (task.running)
				await new Promise<void>((done) => {
					hurry.set(task, done);
					setTimeout(done, PAUSE);
				});
		}
	} catch {
		lost.add(task);
	} finally {
		storing.delete(task);
	}
	write();
	clearTimeout(checking);
	checking = setTimeout(write, SURE);
}

/** For an effect, which runs again when the task gets on or has other files: stores what is new. */
export function follow(task: Task): () => void {
	const { run, place, seen, saved, holds } = task;
	const { running, shown, secret, waiting, queued, status, durationMs = 0 } = run ?? {};
	void [saved, holds, shown, secret, waiting, queued];
	const soon = place && !running && status !== 'done' && !seen && durationMs < LONG;
	const known = running && last.has(task) && holds.every(({ blob }) => names.has(blob));
	const wait = soon ? SEEN : known ? written + CALM - Date.now() : 0;
	const timer = setTimeout(() => void store(task), wait);
	return () => clearTimeout(timer);
}

// Early, as the storage deletes what isn't written down when the page goes.
addEventListener('pagehide', write, { capture: true });
document.addEventListener('visibilitychange', write);

/**
 * Waits until the page shows its task, and puts it where it was on the screen, whatever has changed above it. What shows a
 * result is code of its own, which comes a moment after the page.
 */
async function shown(since: number): Promise<void> {
	await tick();
	const entry = JSON.stringify(history.state) ?? '';
	const result = tasks.items.some(({ id, run }) => entry.includes(id) && run?.results.length);
	for (let tries = 0; result && !part() && tries < 200; tries++)
		await new Promise((done) => setTimeout(done, 10));
	const [now, { back }] = [part()?.getBoundingClientRect().top, document.documentElement.dataset];
	// Later than that, somebody may have scrolled by themselves.
	if (back && now !== undefined && performance.now() - since < 1000)
		scrollBy({ top: now - Number(back), behavior: 'instant' });
}

/** Brings back the tasks that this tab had before a refresh. Returns what waits until the page shows its own. */
export async function bringBack(): Promise<typeof shown> {
	back ??= open()
		.then((all) => {
			tasks.items = [...all, ...tasks.items];
			void goOn(all);
		})
		.finally(() => {
			back = undefined;
			write();
		});
	await back;
	return shown;
}

async function open(): Promise<Task[]> {
	const parts = Promise.all([catalogue(), loadRuntime()]);
	parts.catch(() => {});
	const before = await reopen();
	const { format, away, tasks: stored } = (before?.tasks ?? {}) as Partial<Description>;
	if (!before || format !== FORMAT || !stored) return [];
	// Short of memory, Safari ends pages that nobody looks at. Unlike Chrome, it doesn't tell them afterwards.
	const crashed = !before.left && !(away && engineOf() === 'webkit');
	const [found] = await parts;
	// One that fails misses a file, or this version of Tiffin can't read it.
	const all = await Promise.all(stored.map((one) => read(one, crashed, found).catch(() => null)));
	// Somebody can also have opened another page by its address. Then it's as if they had left this one (tasks.leave).
	const [was, is] = [sessionStorage.getItem(HERE), JSON.stringify(history.state)];
	const left = ({ id }: Task) => !!was?.includes(id) && !is?.includes(id);
	return all.filter((task) => task !== null).filter((task) => stays(task) || !left(task));
}

async function read(stored: Stored, crashed: boolean, found: Catalogue): Promise<Task> {
	const files = new Map<unknown, Blob>();
	await Promise.all(
		stored.files.map(async (name) => {
			const blob = await file(name);
			if (!blob) throw new Error(`${name} is gone`);
			names.set(blob, name);
			files.set(name, blob);
		})
	);
	const saved = JSON.parse(stored.task, (_, value: { $file?: unknown } | null) =>
		value && typeof value === 'object' && '$file' in value ? files.get(value.$file) : value
	) as SavedTask;
	const task = await revive(saved, crashed, found);
	task.run!.counted ||= !!stored.counted;
	return task;
}

/** Tasks that were at work do the rest. Their turns are in the same order as before. */
async function goOn(all: Task[]) {
	for (const task of [...all].sort((a, b) => a.run!.number - b.run!.number)) {
		if (!task.running) continue;
		await new Promise<void>((entered) => {
			void task.carryOn(entered).finally(entered);
			// It has nothing to do before somebody has checked something, and the others needn't wait for that.
			if (task.run?.waiting) entered();
		});
	}
}
