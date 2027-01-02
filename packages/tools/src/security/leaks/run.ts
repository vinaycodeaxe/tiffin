/** Goes through a project: its files first, then the history in its .git folder. Whatever it holds, it can be stopped. */
import { inflateSync } from 'fflate';
import { readDirectory } from '../../lib/zip';
import { Collector, type Secret } from './collect';
import { encodingOf, inUtf8, isInSkipped, isKeyFile, isSkippedFile, readPart, sizeOf, textOf, type Data } from './files';
import { openHistory, type Commit, type Folder } from './git';
import { findLeaks } from './scan';
import { uiLabel } from '@tiffin/core';

export interface Entry {
	path: string;
	/** The same inside of the folder that was chosen. Its own name, such as "demo", says nothing about the files in it. */
	inside?: string;
	/** How much memory it takes once it's open, if that's a lot. */
	size?: number;
	/** Null when it can't be read. */
	open(): Promise<Data | null>;
}
export interface Tree {
	/** All files that are worth a look. Without the skipped ones, which are counted. */
	entries(): AsyncIterable<Entry> | Iterable<Entry>;
	/** How many there are, when that's known before. */
	total?: number;
	skipped(): number;
	/** Folders that couldn't be opened. */
	unread?(): number;
	/** The repositories in it, and where the project of each starts. */
	histories(): { root: string; git: Folder }[];
	/** How many projects keep their history in a folder that isn't among these. */
	elsewhere?(): Promise<number>;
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
	/** Something is missing in a history, or all of it. */
	historyUnread: boolean;
	/** Projects whose history is in another folder. */
	historyElsewhere: number;
	stopped: boolean;
	/** There were more secrets than are listed. */
	full: boolean;
}

const TOGETHER = 64;
const MOST_TOGETHER = 64 * 1024 * 1024;
const CHUNK = 16 * 1024 * 1024;
/** Parts share this much on both sides of each border, so that a name and its value are seen together. */
const EDGE = 64 * 1024;
const KEY_FILE = uiLabel('File for private keys');

export async function scanTree(tree: Tree, options: { history: boolean; stopped: () => boolean; progress: (now: Progress) => void }): Promise<Result> {
	const { stopped, progress } = options;
	const all = new Collector();
	const result: Result = { secrets: [], files: 0, skipped: 0, unread: 0, commits: 0, versions: 0, historyUnread: false, historyElsewhere: 0, stopped: false, full: false };
	let last = 0;
	const tell = (more: Partial<Progress> = {}) => {
		if (Date.now() - last < 120) return;
		last = Date.now();
		progress({ files: result.files, total: tree.total, found: all.found, ...more });
	};

	async function look(path: string, inside: string, data: Data) {
		const size = sizeOf(data);
		if (isKeyFile(path)) {
			all.add([{ rule: 'key-file', title: KEY_FILE, weight: 1, start: 0, end: 0 }], new Uint8Array(0), path);
			result.files++;
			return;
		}
		let line = 1;
		let encoding: string | null = null;
		let unfinished = false;
		for (let from = 0; ; from += CHUNK - 2 * EDGE) {
			const last = from + CHUNK >= size;
			const raw = await readPart(data, from, Math.min(from + CHUNK, size));
			encoding ??= encodingOf(raw);
			if (!encoding) return void result.skipped++;
			const bytes = inUtf8(raw, encoding);
			const at = (place: number) => (encoding === 'utf-8' ? place : inUtf8(raw.subarray(0, place), encoding!).length);
			all.add(findLeaks(bytes, inside, () => (unfinished = true)), bytes, path, { line, from: from ? at(EDGE) : 0, to: last ? Infinity : at(CHUNK - EDGE) });
			if (last) break;
			for (let i = 0, next = at(CHUNK - 2 * EDGE); i < next; i++) if (bytes[i] === 10) line++;
			tell();
			if (stopped()) return;
		}
		if (unfinished) result.unread++;
		result.files++;
	}

	const entries: AsyncGenerator<Entry> = (async function* () {
		yield* tree.entries();
	})();
	const open = async () => {
		const some: { path: string; inside: string; data: Promise<Data | null> }[] = [];
		for (let size = 0; some.length < TOGETHER && size < MOST_TOGETHER; ) {
			const { done, value } = await entries.next();
			if (done) break;
			size += value.size ?? 0;
			some.push({ path: value.path, inside: value.inside ?? value.path, data: value.open().catch(() => null) });
		}
		return some;
	};
	// The next ones are read while these are looked at.
	let following = open();
	for (let some = await following; some.length && !stopped(); some = await following) {
		following = open();
		for (const { path, inside, data } of some) {
			const file = await data;
			if (!file) result.unread++;
			else await look(path, inside, file).catch(() => void result.unread++);
			if (stopped()) break;
		}
		tell();
	}

	for (const { root, git } of options.history && !stopped() ? tree.histories() : []) {
		const history = await openHistory(git, () => tell({ versions: 0 }), stopped).catch(() => null);
		if (!history) {
			result.historyUnread = true;
			continue;
		}
		result.commits += history.commits;
		let done = 0;
		let breath = Date.now();
		for await (const { path: inside, commit, bytes } of history.read()) {
			if (stopped()) break;
			const path = root + inside;
			const text = isKeyFile(path) ? null : textOf(bytes);
			if (text) all.add(findLeaks(text, inside), text, path, { commit });
			else if (isKeyFile(path)) all.add([{ rule: 'key-file', title: KEY_FILE, weight: 1, start: 0, end: 0 }], new Uint8Array(0), path, { commit });
			result.versions++;
			done++;
			if (Date.now() - breath > 100) {
				tell({ versions: done, of: history.versions });
				// Lets a message to stop come in.
				await new Promise((next) => setTimeout(next, 0));
				breath = Date.now();
			}
		}
		result.unread += history.unread();
		if (!history.complete()) result.historyUnread = true;
		if (stopped()) break;
	}
	if (options.history) result.historyElsewhere = (await tree.elsewhere?.()) ?? 0;
	return { ...result, secrets: all.list(), skipped: result.skipped + tree.skipped(), unread: result.unread + (tree.unread?.() ?? 0), stopped: stopped(), full: all.full };
}

// ── Where files come from ────────────────────────────────────────────

/** Of what's in .git, only its settings are text that people write. They can have a password in an address. */
export const isGitFile = (path: string) => /(?:^|\/)\.git\//.test(path) && !/(?:^|\/)\.git\/config$/.test(path);

/** Where the files of a repository would be. That of a submodule is inside of the main one: shop/.git/modules/lib. */
export function projectOf(repository: string): string {
	const at = repository.startsWith('.git/') ? 0 : repository.lastIndexOf('/.git/') + 1;
	return at || repository.startsWith('.git/') ? repository.slice(0, at) + repository.slice(at + 5).replace(/(^|\/)modules\//g, '$1') : repository;
}
/** In a submodule and in a worktree, .git is only a file that says where the history is. Counts those that lead out of the `heads`, the folders at hand with a HEAD. */
export async function countElsewhere(links: Entry[], heads: string[]): Promise<number> {
	const found = await Promise.all(
		links.map(async (link) => {
			const data = await link.open().catch(() => null);
			const target = data && /^gitdir:\s*(.+?)[\\/]?\s*$/.exec(new TextDecoder().decode(await readPart(data)))?.[1]?.replaceAll('\\', '/');
			const inside = target && /\.git\/(?:modules|worktrees)\/.+$/.exec(target)?.[0];
			return !!target && !(inside && heads.some((head) => head.endsWith(`${inside}/`)));
		})
	);
	return found.filter(Boolean).length;
}
const LINK = /(?:^|\/)\.git$/;

export function listTree<T extends Entry>(files: Iterable<T>): Tree {
	const list = [...files];
	// A repository is a folder with HEAD and objects: .git, or a copy without the project's files.
	const heads = new Set<string>();
	const stores = new Set<string>();
	for (const { path } of list) {
		if (/(?:^|\/)HEAD$/.test(path)) heads.add(path.slice(0, -4));
		const store = /^((?:.*\/)?)objects\/(?:pack|info|[\da-f]{2})\/[^/]+$/.exec(path);
		if (store) stores.add(store[1]!);
	}
	const repositories = new Map([...stores].filter((folder) => heads.has(folder)).map((folder) => [folder, new Map<string, T>()]));
	function inside(path: string): string | null {
		for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) if (repositories.has(path.slice(0, at + 1))) return path.slice(0, at + 1);
		return repositories.has('') ? '' : null;
	}
	const top = list[0]?.path.split('/')[0] ?? '';
	const from = list.every(({ path }) => path.startsWith(`${top}/`)) ? top.length + 1 : 0;
	const wanted: Entry[] = [];
	const links: Entry[] = [];
	let skipped = 0;
	for (const file of list) {
		const { path, size } = file;
		const folder = repositories.size ? inside(path) : null;
		if (folder !== null) repositories.get(folder)!.set(path.slice(folder.length), file);
		if (folder === null ? isGitFile(path) : path !== `${folder}config`) continue;
		if (LINK.test(path)) links.push(file);
		const place = path.slice(from);
		if (isInSkipped(place) || isSkippedFile(path)) skipped++;
		else wanted.push({ path, size, inside: place, open: () => file.open() });
	}
	return {
		entries: () => wanted, total: wanted.length, skipped: () => skipped,
		histories: () => [...repositories].map(([folder, files]) => ({ root: projectOf(folder), git: folderOf(files) })),
		elsewhere: () => countElsewhere(links, [...heads])
	};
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

/** A ZIP in which one file is larger than this could fill the memory. */
const LARGEST = 2 ** 31;
/** Larger ones are unpacked by the browser itself, which can keep them on the disk. */
const LARGE = 32 * 1024 * 1024;
async function unpack(data: Blob, size: number): Promise<Data | null> {
	// The size in the list is the most that it may become.
	if (size <= LARGE) return inflateSync(new Uint8Array(await data.arrayBuffer()), { out: new Uint8Array(size) }) as Uint8Array<ArrayBuffer>;
	if (typeof DecompressionStream === 'undefined') return null;
	let left = size;
	const limit = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
		transform(part, to) {
			if ((left -= part.length) < 0) to.error(new Error('large'));
			else to.enqueue(part);
		}
	});
	return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(limit)).blob();
}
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
	if (size > 200 * 1024 * 1024 || offset + size > zip.size) return null;
	const directory = new Uint8Array(await zip.slice(offset, offset + size).arrayBuffer());
	// Some programs write only the last 16 bits of the number, even if there are more files. So they're counted.
	const entries = new DataView(directory.buffer);
	for (let at = count = 0; at + 46 <= size && entries.getUint32(at, true) === 0x02014b50; count++) at += 46 + entries.getUint16(at + 28, true) + entries.getUint16(at + 30, true) + entries.getUint16(at + 32, true);
	const list = readDirectory(directory, 0, count);
	return (
		list &&
		listTree(
			list.filter((e) => !e.name.endsWith('/')).map((e) => ({
				path: e.name.replaceAll('\\', '/'),
				size: e.method && e.size <= LARGE ? e.size : 0,
				async open() {
					if (e.encrypted || e.size > LARGEST || (e.method !== 0 && e.method !== 8)) return null;
					const head = new DataView(await zip.slice(e.offset, e.offset + 30).arrayBuffer());
					if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) return null;
					const from = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
					const data = zip.slice(from, from + e.compressedSize);
					return e.method ? unpack(data, e.size) : data;
				}
			}))
		)
	);
}

/** Pasted text, or a sample that also has an older version of a file. */
export const textTree = (path: string, text: string): Tree => listTree([{ path, open: async () => new TextEncoder().encode(text) }]);
export type { Commit };
