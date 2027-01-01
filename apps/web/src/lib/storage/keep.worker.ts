/// <reference lib="webworker" />
// Copies files into the private storage, for tasks that go on after a refresh (kept-tasks.ts). Only a worker can find out
// whether there's room. What the page writes itself makes Chrome delete everything here once the disk is full.
import { claim, spare } from '@tiffin/tools/lib/result-file';
import { COPY, workFolder } from './work-folder.js';

export interface Copies {
	tab: string;
	files: { name: string; blob: Blob }[];
	/** So much more will have to fit without another look at the disk. Without it, nobody has to look now. */
	more?: number;
}

const PIECE = 2 ** 24;
/** A disk that takes longer to say whether there's room, in milliseconds, has enough to do. */
const PATIENCE = 20_000;

const full = () => new DOMException('No room', 'QuotaExceededError');

async function copy({ tab, files, more }: Copies) {
	const folder = await (await workFolder(true)).getDirectoryHandle(tab, { create: true });
	const left = spare(files.reduce((sum, { blob }) => sum + blob.size, 0));
	const made: string[] = [];
	const create = (name: string) => {
		made.push(name);
		return folder.getFileHandle(name, { create: true });
	};
	try {
		for (const { name, blob } of files) {
			const access = await (await create(name)).createSyncAccessHandle();
			try {
				// A private window hasn't got as much, and says so at once.
				access.truncate(blob.size + left);
				access.truncate(blob.size);
				for (let at = 0; at < blob.size; at += PIECE) {
					const part = new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer());
					if (access.write(part, { at }) < part.length) throw full();
				}
				access.flush();
			} finally {
				access.close();
			}
		}
		if (more === undefined) return;
		const test = await create(`${COPY}test`);
		const room = await claim(test, 0, left + more, PATIENCE);
		if (typeof room === 'string') throw full();
		room.close();
		await folder.removeEntry(test.name);
	} catch (error) {
		for (const name of made) await folder.removeEntry(name).catch(() => {});
		throw error;
	}
}

self.onmessage = ({ data }: MessageEvent<Copies>) =>
	copy(data).then(
		() => self.postMessage(''),
		(error: unknown) => self.postMessage(String(error) || 'failed')
	);
