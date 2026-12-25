import { mimeFromName, phrase, type UiMessage, type TFile } from '@tiffin/core';

import type { SelectedFile } from '@tiffin/tools/lib/file-set';
import { throwIfAborted } from '@tiffin/tools/lib/util';

/** Some systems give no type for files they don't know, often HEIC photos. The name tells it then. */
export function picked(file: File): TFile {
	return { name: file.name, type: file.type || mimeFromName(file.name), blob: file };
}

// The browser only exposes drag items synchronously during the event. Capture every root before
// awaiting the first read; null entries can also be ordinary pasted files.
function roots(data: DataTransfer) {
	const items = [...(data.items ?? [])].filter((i) => i.kind === 'file');
	if (!items.length) return [...data.files];
	return items.map((item) => {
		try {
			const entry = item.webkitGetAsEntry?.();
			// WebKit gives pasted files a file entry that fails with NotFoundError, even
			// though getAsFile() returns their actual bytes. Only directories need a walk.
			return entry?.isDirectory ? entry : (item.getAsFile() ?? entry);
		} catch {
			return null;
		}
	});
}

export async function readSelection(
	input: TFile[] | DataTransfer,
	limit: number,
	signal: AbortSignal,
	progress: (count: number) => void
) {
	const files: SelectedFile[] = [];
	const skipped: UiMessage[] = [];
	let stopped = false;
	let visited = 0;

	function add(f: TFile, relative?: string) {
		const path = relative || (f.blob instanceof File && f.blob.webkitRelativePath) || f.name;
		if (path.length > 4096 || path.split('/').length > 64) {
			skipped.push(phrase('{name}: path exceeds 64 levels or 4,096 characters.', { name: f.name }));
		} else if (!Number.isSafeInteger(f.blob.size) || f.blob.size < 0) {
			skipped.push(phrase('{path}: file size unavailable.', { path }));
		} else {
			files.push({ name: f.name, type: f.type, blob: f.blob, path });
			if (files.length % 50 === 0) progress(files.length);
		}
	}

	async function visit(entry: FileSystemEntry, parent: string): Promise<void> {
		throwIfAborted(signal);
		const path = parent + entry.name;
		if (++visited > 20_000 || files.length >= limit) {
			stopped = true;
			skipped.push(
				phrase('{path}: stopped at the selection limit. Further entries were not counted.', {
					path
				})
			);
			return;
		}
		if (path.length > 4096 || path.split('/').length > 64) {
			skipped.push(phrase('{path}: path too long or too deep. Contents not counted.', { path }));
		} else if (entry.isFile) {
			try {
				const file = await new Promise<File>((ok, fail) =>
					(entry as FileSystemFileEntry).file(ok, fail)
				);
				add(picked(file), path);
			} catch {
				skipped.push(phrase('{path}: file could not be read.', { path }));
			}
		} else if (entry.isDirectory) {
			try {
				const reader = (entry as FileSystemDirectoryEntry).createReader();
				while (!stopped) {
					throwIfAborted(signal);
					const entries = await new Promise<FileSystemEntry[]>((ok, fail) =>
						reader.readEntries(ok, fail)
					);
					if (!entries.length) break;
					for (const child of entries) {
						await visit(child, `${path}/`);
						if (stopped) break;
					}
				}
			} catch {
				throwIfAborted(signal);
				skipped.push(
					phrase('{path}/: could not list all contents. Missing file count unknown.', { path })
				);
			}
		} else skipped.push(phrase('{path}: unsupported entry.', { path }));
	}

	const list = Array.isArray(input) ? input : roots(input);
	for (const [i, item] of list.entries()) {
		throwIfAborted(signal);
		if (files.length >= limit) {
			skipped.push(
				phrase('{value} more selection(s) exceeded the file limit. Contents not counted.', {
					value: list.length - i
				})
			);
			break;
		}
		if (!item) skipped.push(phrase('Entry {index}: access unavailable.', { index: i + 1 }));
		else if ('isFile' in item) await visit(item, '');
		else add('blob' in item ? item : picked(item));
		if (stopped) break;
	}
	throwIfAborted(signal);
	if (files.some((f) => f.path.includes('/'))) {
		files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	}
	return { files, skipped };
}
