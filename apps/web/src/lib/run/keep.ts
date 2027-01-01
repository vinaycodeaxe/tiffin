/**
 * Keeps tasks over a refresh. The tab's storage (lib/storage/kept-tasks.ts) has a description of each task and copies of
 * the files it needs. From these they come back before the page shows (hooks.client.ts), and go on.
 */
import { engineOf, type MessageValues } from '@tiffin/core';
import { catalogue, type Catalogue } from '#lib/catalogue.js';
import { describe, file, gone, keep, reopen } from '#lib/storage/kept-tasks.js';
import { revive, save, type SavedTask } from './saved-task.js';
import { loadRuntime, type Task } from './task.svelte.js';
import { LONG, stays, tasks } from './tasks.svelte.js';

/** Raise it when tasks are described in a way that other versions of Tiffin can't read. They drop them then. */
const FORMAT = 1;
/** The page and what its entry in the history has, while that names a task that will be back. So it needn't look empty (app.html). */
const HERE = 'tiffin:here';
/** By then somebody has seen a result that is on their page. If it came quickly, it needn't be stored at all. */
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

/** Whether the list has it, or would have it. What has just begun can be over in a moment. */
function worth(task: Task): boolean {
	const { run, place } = task;
	if (!run || !place) return !!run;
	return run.running ? run.shown : stays(task) || run.durationMs >= LONG;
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
	try {
		if (here) sessionStorage.setItem(HERE, JSON.stringify([location.href, history.state]));
		else sessionStorage.removeItem(HERE);
	} catch {
		// Storage is blocked, and nothing of this is in it.
	}
}

const storing = new WeakSet<Task>();
let checking: ReturnType<typeof setTimeout> | undefined;

/** Stores the files of a task, and writes it down. */
async function store(task: Task): Promise<void> {
	await back;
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
			await new Promise((done) => setTimeout(done, PAUSE));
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
	const { running, shown, secret, waiting, queued, durationMs = 0 } = run ?? {};
	void [saved, holds, shown, secret, waiting, queued];
	const soon = place && !running && !seen && durationMs < LONG;
	const known = running && last.has(task) && holds.every(({ blob }) => names.has(blob));
	const wait = soon ? SEEN : known ? written + CALM - Date.now() : 0;
	const timer = setTimeout(() => void store(task), wait);
	return () => clearTimeout(timer);
}

// Early, as the storage deletes what isn't written down when the page goes.
addEventListener('pagehide', write, { capture: true });
document.addEventListener('visibilitychange', write);

/** Brings back the tasks that this tab had before a refresh. */
export function bringBack(): Promise<void> {
	return (back ??= open()
		.then((all) => {
			tasks.items = [...all, ...tasks.items];
			void goOn(all);
		})
		.finally(() => {
			back = undefined;
			write();
		}));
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
	return all.filter((task) => task !== null);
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
	for (const task of all.toSorted((a, b) => a.run!.number - b.run!.number)) {
		if (!task.running) continue;
		await new Promise<void>((entered) => {
			void task.carryOn(entered).finally(entered);
			// It has nothing to do before somebody has checked something, and the others needn't wait for that.
			if (task.run?.waiting) entered();
		});
	}
}
