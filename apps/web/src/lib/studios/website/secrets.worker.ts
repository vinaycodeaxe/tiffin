/// <reference lib="webworker" />
// Looks through a project off the main thread. What's read stays in this worker, and goes away with it.
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import {
	isSkippedFile,
	isSkippedFolder,
	keptIn,
	type Data
} from '@tiffin/tools/security/leaks/files';
import type { Folder } from '@tiffin/tools/security/leaks/git';
import {
	countElsewhere,
	isGitFile,
	listTree,
	projectOf,
	scanTree,
	textTree,
	zipTree,
	type Entry,
	type Progress,
	type Result,
	type Tree
} from '@tiffin/tools/security/leaks/run';
import { sampleProject } from '@tiffin/tools/security/leaks/sample';

export type SecretsRequest =
	| {
			type: 'scan';
			/** Files that the page has, by their places in the folder that was chosen. */
			paths?: string[];
			folders?: FileSystemDirectoryHandle[];
			/** How much of what was dropped the page couldn't open. */
			unread?: number;
			text?: string;
			sample?: boolean;
			/** Also look at old versions. */
			history: boolean;
	  }
	| { type: 'data'; numbers: number[]; files: (Data | null)[] }
	| { type: 'stop' };
export type SecretsResponse =
	/** Asks for the content of files. Handing over 100,000 files themselves would stop the page for a minute. */
	| { type: 'read'; numbers: number[] }
	| { type: 'progress'; now: Progress }
	| { type: 'done'; result: Result }
	| { type: 'failed'; error: UiMessage };

let stopped = false;
const waiting = new Map<number, (data: Data | null) => void>();
let wanted: number[] = [];
function read(number: number): Promise<Data | null> {
	return new Promise((done) => {
		waiting.set(number, done);
		// All that are wanted at the same moment go into one message.
		if (wanted.push(number) === 1)
			queueMicrotask(() => {
				postMessage({ type: 'read', numbers: wanted } satisfies SecretsResponse);
				wanted = [];
			});
	});
}

self.onmessage = async ({ data }: MessageEvent<SecretsRequest>) => {
	if (data.type === 'stop') {
		stopped = true;
		return;
	}
	if (data.type === 'data') {
		for (const [i, number] of data.numbers.entries()) {
			waiting.get(number)?.(data.files[i]!);
			waiting.delete(number);
		}
		return;
	}
	stopped = false;
	let response: SecretsResponse;
	try {
		const trees: Tree[] = (data.folders ?? []).map(folderTree);
		if (data.sample) trees.push(listTree(await sampleProject()));
		if (data.text !== undefined) trees.push(textTree('', data.text));
		const plain: Entry[] = [];
		for (const [number, path] of (data.paths ?? []).entries()) {
			if (!/\.zip$/i.test(path) || path.includes('/'))
				plain.push({ path, open: () => read(number) });
			else {
				const file = await read(number);
				const zip = file && (await zipTree(file instanceof Blob ? file : new Blob([file])));
				if (!zip)
					throw new ToolError(
						phrase('{name} can’t be opened. Is it really a ZIP file?', { name: path })
					);
				trees.push(zip);
			}
		}
		if (plain.length) trees.push(listTree(plain));
		if (data.unread) trees.push({ ...listTree([]), unread: () => data.unread! });
		response = {
			type: 'done',
			result: await scanTree(join(trees), {
				history: data.history,
				stopped: () => stopped,
				progress: (now) => postMessage({ type: 'progress', now } satisfies SecretsResponse)
			})
		};
	} catch (error) {
		response = {
			type: 'failed',
			error:
				error instanceof ToolError
					? error.detail
					: uiLabel('Could not read this selection. Try choosing files instead.')
		};
	}
	postMessage(response);
};

function join(trees: Tree[]): Tree {
	if (trees.length === 1) return trees[0]!;
	return {
		async *entries() {
			for (const tree of trees) yield* tree.entries();
		},
		total: trees.every((t) => t.total !== undefined)
			? trees.reduce((sum, t) => sum + t.total!, 0)
			: undefined,
		skipped: () => trees.reduce((sum, t) => sum + t.skipped(), 0),
		unread: () => trees.reduce((sum, t) => sum + (t.unread?.() ?? 0), 0),
		histories: () => trees.flatMap((t) => t.histories()),
		async elsewhere() {
			let sum = 0;
			for (const tree of trees) sum += (await tree.elsewhere?.()) ?? 0;
			return sum;
		}
	};
}

type Handle = FileSystemFileHandle | FileSystemDirectoryHandle;
/** A folder that the browser lets us read by ourselves. Installed packages aren't even opened. */
function folderTree(root: FileSystemDirectoryHandle): Tree {
	let skipped = 0;
	let unread = 0;
	const histories: { root: string; git: Folder }[] = [];
	/** Folders of Git with a HEAD, and files that only say where such a folder is. */
	const heads: string[] = [];
	const links: Entry[] = [];

	async function list(folder: FileSystemDirectoryHandle): Promise<Map<string, Handle>> {
		const inside = new Map<string, Handle>();
		try {
			for await (const handle of folder.values()) {
				inside.set(handle.name, handle);
				if (stopped) break;
			}
		} catch {
			// It's gone, or we aren't allowed to. The others can still be read.
			unread++;
		}
		return inside;
	}
	async function* walk(folder: FileSystemDirectoryHandle, path: string): AsyncGenerator<Entry> {
		const inside = await list(folder);
		const entry = (whole: string, file: FileSystemFileHandle): Entry => ({
			path: whole,
			inside: whole.slice(root.name.length + 1),
			open: () => file.getFile()
		});
		if (inside.get('HEAD')?.kind === 'file' && inside.get('objects')?.kind === 'directory') {
			histories.push({ root: projectOf(`${path}/`), git: gitFolder(folder) });
			heads.push(`${path}/`);
			const [config, modules, trees] = ['config', 'modules', 'worktrees'].map((n) => inside.get(n));
			if (config?.kind === 'file') yield entry(`${path}/config`, config);
			if (modules?.kind === 'directory') yield* walk(modules, `${path}/modules`);
			if (trees?.kind === 'directory')
				for (const name of (await list(trees)).keys()) heads.push(`${path}/worktrees/${name}/`);
			return;
		}
		const folders: FileSystemDirectoryHandle[] = [];
		for (const [name, handle] of inside) {
			const whole = `${path}/${name}`;
			if (handle.kind === 'directory') {
				if (!isSkippedFolder(name, whole)) folders.push(handle);
				else {
					skipped++;
					for (const kept of keptIn(name)) {
						const file = await handle.getFileHandle(kept).catch(() => null);
						if (file) yield entry(`${whole}/${kept}`, file);
					}
				}
			} else if (isSkippedFile(whole) || isGitFile(whole)) skipped++;
			else {
				const file = entry(whole, handle);
				if (name === '.git') links.push(file);
				yield file;
			}
		}
		for (const handle of folders) yield* walk(handle, `${path}/${handle.name}`);
	}
	return {
		entries: () => walk(root, root.name),
		skipped: () => skipped,
		unread: () => unread,
		histories: () => histories,
		elsewhere: () => countElsewhere(links, heads)
	};
}

function gitFolder(root: FileSystemDirectoryHandle): Folder {
	const folders = new Map<string, Promise<FileSystemDirectoryHandle | null>>();
	const at = (path: string): Promise<FileSystemDirectoryHandle | null> => {
		if (!path) return Promise.resolve(root);
		let found = folders.get(path);
		if (!found) {
			const end = path.lastIndexOf('/');
			found = at(path.slice(0, Math.max(0, end))).then(
				(parent) => parent?.getDirectoryHandle(path.slice(end + 1)).catch(() => null) ?? null
			);
			folders.set(path, found);
		}
		return found;
	};
	const names = async (path: string, kind: 'file' | 'directory') => {
		const list: string[] = [];
		const folder = await at(path);
		if (folder)
			for await (const handle of folder.values()) if (handle.kind === kind) list.push(handle.name);
		return list;
	};
	return {
		async read(path) {
			const end = path.lastIndexOf('/');
			const folder = await at(path.slice(0, Math.max(0, end)));
			const file = await folder?.getFileHandle(path.slice(end + 1)).catch(() => null);
			return file ? file.getFile() : null;
		},
		files: (path) => names(path, 'file'),
		folders: (path) => names(path, 'directory')
	};
}
