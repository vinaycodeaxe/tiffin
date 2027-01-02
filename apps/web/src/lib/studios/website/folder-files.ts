import { isSkippedFolder } from '@tiffin/tools/security/leaks/files';

export interface PlacedFile {
	path: string;
	blob: Blob;
}

/** What was dropped or pasted. The browser only tells right now, so this doesn't wait for anything first. */
export function dropped(data: DataTransfer): {
	handles: Promise<FileSystemHandle | null>[];
	entries: (FileSystemEntry | File)[];
} {
	const items = [...data.items].filter((item) => item.kind === 'file');
	const entries = items
		.map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile())
		.filter((entry) => entry !== null);
	// Chrome and Edge can hand over the folder itself, which a worker then reads.
	const handles = items.map((item) =>
		'getAsFileSystemHandle' in item
			? (item as unknown as { getAsFileSystemHandle(): Promise<FileSystemHandle | null> })
					.getAsFileSystemHandle()
					.catch(() => null)
			: Promise.resolve(null)
	);
	return { handles, entries };
}

/** All files in what was dropped, with their places. Installed packages are left closed. */
export async function filesOf(
	entries: (FileSystemEntry | File)[],
	stopped: () => boolean = () => false
): Promise<PlacedFile[]> {
	const files: PlacedFile[] = [];
	async function visit(entry: FileSystemEntry, path: string): Promise<void> {
		if (stopped()) return;
		if (entry.isFile) {
			const file = await new Promise<File | null>((done) =>
				(entry as FileSystemFileEntry).file(done, () => done(null))
			);
			if (file) files.push({ path, blob: file });
			return;
		}
		if (path.includes('/') && isSkippedFolder(entry.name, path)) return;
		const reader = (entry as FileSystemDirectoryEntry).createReader();
		for (;;) {
			// It gives up to 100 at a time, and none at the end.
			const some = await new Promise<FileSystemEntry[]>((done) =>
				reader.readEntries(done, () => done([]))
			);
			if (!some.length) return;
			for (const child of some) await visit(child, `${path}/${child.name}`);
		}
	}
	for (const entry of entries)
		if (entry instanceof Blob) files.push({ path: entry.name, blob: entry });
		else await visit(entry, entry.name);
	return files;
}
