/** Goes through a project: its files first, then the history in its .git folder. Whatever it holds, it can be stopped. */
import { inflateSync } from 'fflate';
import { readDirectory } from '../../lib/zip';
import { Collector, type Secret } from './collect';
import { isKeyFile, isSkippedFile, isSkippedFolder, readPart, sizeOf, textOf, type Data } from './files';
import { openHistory, type Commit, type Folder } from './git';
import { findLeaks } from './scan';
import { uiLabel } from '@tiffin/core';

export interface Entry {
	path: string;
	/** Null when it can't be read. */
	open(): Promise<Data | null>;
}
export interface Tree {
	/** All files that are worth a look. Without the skipped ones, which are counted. */
	entries(): AsyncIterable<Entry> | Iterable<Entry>;
	/** How many there are, when that's known before. */
	total?: number;
	skipped(): number;
	/** The .git folders in it, and where the project of each starts. */
	histories(): { root: string; git: Folder }[];
}
export interface Progress {
	files: number;
	total?: number;
	found: number;
	/** Old versions of files that were looked at, and how many there are. */
	versions?: number;
	of?: number;
}
export interface Result {
	secrets: Secret[];
	files: number;
	skipped: number;
	unread: number;
	commits: number;
	versions: number;
	stopped: boolean;
	/** There were more secrets than are listed. */
	full: boolean;
}

const TOGETHER = 64;
const CHUNK = 16 * 1024 * 1024;
const OVERLAP = 64 * 1024;
const KEY_FILE = uiLabel('File for private keys');

export async function scanTree(tree: Tree, options: { history: boolean; stopped: () => boolean; progress: (now: Progress) => void }): Promise<Result> {
	const { stopped, progress } = options;
	const all = new Collector();
	const result: Result = { secrets: [], files: 0, skipped: 0, unread: 0, commits: 0, versions: 0, stopped: false, full: false };
	let last = 0;
	const tell = (more: Partial<Progress> = {}) => {
		if (Date.now() - last < 120) return;
		last = Date.now();
		progress({ files: result.files, total: tree.total, found: all.found, ...more });
	};

	async function look(path: string, data: Data) {
		const size = sizeOf(data);
		if (isKeyFile(path)) {
			all.add([{ rule: 'key-file', title: KEY_FILE, weight: 1, start: 0, end: 0 }], new Uint8Array(0), path);
			result.files++;
			return;
		}
		let line = 1;
		for (let from = 0; from < size || !from; from += CHUNK - OVERLAP) {
			const last = from + CHUNK >= size;
			const raw = await readPart(data, from, Math.min(from + CHUNK, size));
			const bytes = from ? raw : textOf(raw);
			if (!bytes) return void result.skipped++;
			// What starts in the part that the next one has too is found there.
			all.add(findLeaks(bytes, path).filter((l) => last || l.start < CHUNK - OVERLAP), bytes, path, undefined, line);
			if (last) break;
			for (let i = 0; i < CHUNK - OVERLAP; i++) if (bytes[i] === 10) line++;
			tell();
			if (stopped()) return;
		}
		result.files++;
	}

	const entries: AsyncGenerator<Entry> = (async function* () {
		yield* tree.entries();
	})();
	const open = async () => {
		const some: { path: string; data: Promise<Data | null> }[] = [];
		while (some.length < TOGETHER) {
			const { done, value } = await entries.next();
			if (done) break;
			some.push({ path: value.path, data: value.open().catch(() => null) });
		}
		return some;
	};
	// The next ones are read while these are looked at.
	let following = open();
	for (let some = await following; some.length && !stopped(); some = await following) {
		following = open();
		for (const { path, data } of some) {
			const file = await data;
			if (!file) result.unread++;
			else await look(path, file).catch(() => void result.unread++);
			if (stopped()) break;
		}
		tell();
	}

	for (const { root, git } of options.history && !stopped() ? tree.histories() : []) {
		const history = await openHistory(git, () => tell({ versions: 0 }), stopped).catch(() => null);
		if (!history) {
			result.unread++;
			continue;
		}
		result.commits += history.commits;
		let done = 0;
		for await (const { path: inside, commit, bytes } of history.read()) {
			if (stopped()) break;
			const path = root + inside;
			const text = isKeyFile(path) ? null : textOf(bytes);
			if (text) all.add(findLeaks(text, path), text, path, commit);
			else if (isKeyFile(path)) all.add([{ rule: 'key-file', title: KEY_FILE, weight: 1, start: 0, end: 0 }], new Uint8Array(0), path, commit);
			result.versions++;
			if (++done % 50 === 0) {
				tell({ versions: done, of: history.versions });
				// Lets a message to stop come in.
				await new Promise((next) => setTimeout(next, 0));
			}
		}
		result.unread += history.unread();
		if (stopped()) break;
	}
	return { ...result, secrets: all.list(), skipped: result.skipped + tree.skipped(), stopped: stopped(), full: all.full };
}

// ── Where files come from ────────────────────────────────────────────

/** Whether a file is in a folder that's left out. The path's own folders are all checked. */
function inSkipped(path: string): boolean {
	for (let at = path.indexOf('/'), from = 0; at >= 0; from = at + 1, at = path.indexOf('/', from)) if (isSkippedFolder(path.slice(from, at), path.slice(0, at))) return true;
	return false;
}
const GIT = /^((?:.*\/)?)\.git\/(.+)$/;
/** Of what's in .git, only its settings are text that people write. They can have a password in an address. */
export const isGitFile = (path: string) => /(?:^|\/)\.git\//.test(path) && !/(?:^|\/)\.git\/config$/.test(path);

export function listTree<T extends Entry>(files: Iterable<T>): Tree {
	const wanted: T[] = [];
	let skipped = 0;
	const folders = new Map<string, Map<string, T>>();
	for (const file of files) {
		const git = GIT.exec(file.path);
		if (git) {
			// A submodule has its own inside the main one.
			let inside = folders.get(git[1]!);
			if (!inside) folders.set(git[1]!, (inside = new Map()));
			inside.set(git[2]!, file);
			if (isGitFile(file.path)) continue;
		}
		if (inSkipped(file.path) || isSkippedFile(file.path)) skipped++;
		else wanted.push(file);
	}
	return { entries: () => wanted, total: wanted.length, skipped: () => skipped, histories: () => [...folders].filter(([, files]) => files.has('HEAD')).map(([root, files]) => ({ root, git: folderOf(files) })) };
}
function folderOf(files: Map<string, Entry>): Folder {
	const inside = new Map<string, { files: string[]; folders: Set<string> }>();
	const at = (path: string) => inside.get(path) ?? (inside.set(path, { files: [], folders: new Set() }), inside.get(path)!);
	for (const path of files.keys()) {
		const parts = path.split('/');
		at(parts.slice(0, -1).join('/')).files.push(parts.at(-1)!);
		for (let i = 1; i < parts.length; i++) at(parts.slice(0, i - 1).join('/')).folders.add(parts[i - 1]!);
	}
	return {
		read: async (path) => (await files.get(path)?.open()) ?? null,
		files: async (path) => inside.get(path)?.files ?? [],
		folders: async (path) => [...(inside.get(path)?.folders ?? [])]
	};
}

const LARGEST = 100 * 1024 * 1024;
/** The files in a ZIP. Only its list is read at first. Null when it isn't one. */
export async function zipTree(zip: Blob): Promise<Tree | null> {
	const tail = new Uint8Array(await zip.slice(Math.max(0, zip.size - 65_557 - 20)).arrayBuffer());
	const view = new DataView(tail.buffer);
	let end = tail.length - 22;
	while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0) return null;
	let [count, size, offset] = [view.getUint16(end + 10, true), view.getUint32(end + 12, true), view.getUint32(end + 16, true)];
	if ((count === 0xffff || offset === 0xffffffff) && end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
		const record = new DataView(await zip.slice(Number(view.getBigUint64(end - 12, true)), Number(view.getBigUint64(end - 12, true)) + 56).arrayBuffer());
		if (record.byteLength < 56 || record.getUint32(0, true) !== 0x06064b50) return null;
		[count, size, offset] = [32, 40, 48].map((at) => Number(record.getBigUint64(at, true))) as [number, number, number];
	}
	if (size > LARGEST * 2 || offset + size > zip.size) return null;
	const list = readDirectory(new Uint8Array(await zip.slice(offset, offset + size).arrayBuffer()), 0, count);
	return (
		list &&
		listTree(
			list.filter((e) => !e.name.endsWith('/')).map((e) => ({
				path: e.name.replaceAll('\\', '/'),
				async open() {
					if (e.encrypted || e.size > LARGEST || (e.method !== 0 && e.method !== 8)) return null;
					const head = new DataView(await zip.slice(e.offset, e.offset + 30).arrayBuffer());
					if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) return null;
					const from = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
					const data = zip.slice(from, from + e.compressedSize);
					// The size in the list is the most that it may become.
					return e.method ? (inflateSync(new Uint8Array(await data.arrayBuffer()), { out: new Uint8Array(e.size) }) as Uint8Array<ArrayBuffer>) : data;
				}
			}))
		)
	);
}

/** Pasted text, or a sample that also has an older version of a file. */
export const textTree = (path: string, text: string): Tree => listTree([{ path, open: async () => new TextEncoder().encode(text) }]);
export type { Commit };
