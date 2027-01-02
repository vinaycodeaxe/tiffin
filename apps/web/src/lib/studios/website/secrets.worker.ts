/// <reference lib="webworker" />
// Looks through a project off the main thread. What's read stays in this worker, and goes away with it.
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { isSkippedFile, isSkippedFolder, type Data } from '@tiffin/tools/security/leaks/files';
import type { Folder } from '@tiffin/tools/security/leaks/git';
import {
	isGitFile,
	listTree,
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
		histories: () => trees.flatMap((t) => t.histories())
	};
}

/** A folder that the browser lets us read by ourselves. Installed packages aren't even opened. */
function folderTree(root: FileSystemDirectoryHandle): Tree {
	let skipped = 0;
	const histories: { root: string; git: Folder }[] = [];
	async function* walk(folder: FileSystemDirectoryHandle, path: string): AsyncGenerator<Entry> {
		const inside: FileSystemDirectoryHandle[] = [];
		for await (const handle of folder.values()) {
			const whole = `${path}/${handle.name}`;
			if (handle.kind === 'directory') {
				if (handle.name === '.git') {
					histories.push({ root: `${path}/`, git: gitFolder(handle) });
					const config = await handle.getFileHandle('config').catch(() => null);
					if (config) yield { path: `${whole}/config`, open: () => config.getFile() };
				} else if (isSkippedFolder(handle.name, whole)) skipped++;
				else inside.push(handle);
			} else if (isSkippedFile(whole) || isGitFile(whole)) skipped++;
			else yield { path: whole, open: () => handle.getFile() };
		}
		for (const handle of inside) yield* walk(handle, `${path}/${handle.name}`);
	}
	return {
		entries: () => walk(root, root.name),
		skipped: () => skipped,
		histories: () => histories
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
