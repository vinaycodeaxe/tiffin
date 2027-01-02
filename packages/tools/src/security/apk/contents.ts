/** Looks through all that's in an app, once: addresses, other apps, and whether its code is there. */
import { visible } from '../certificate';
import { Addresses, type Host } from '../addresses';
import type { Apk } from './app';
import { openArchive, Unreadable, type Archive, type Part } from '../archive';
import { readClasses, readTexts } from './dex';

export interface Contents {
	hosts: Host[];
	/** There are more addresses than are listed. */
	cut: boolean;
	/** Other apps, or code that isn't where an app's code belongs, by the names of their files. */
	inside: string[];
	/** Classes that the app needs to start, but doesn't have. */
	missing: string[];
	/** Parts that couldn't be read. */
	unread: string[];
}

const CODE = /^classes\d*\.dex$/;
const MEDIA = /\.(?:png|jpe?g|webp|gif|avif|heic|ttf|otf|ttc|woff2?|mp[34]|m4a|ogg|opus|wav|aac|webm|3gp|flac|mid)$/i;
/** More than the largest piece of code that Android's own tools make. */
const MAX_CODE = 128 * 1024 * 1024;
const OVERLAP = 2048;

const starts = (bytes: Uint8Array, text: string) => [...text].every((c, i) => bytes[i] === c.charCodeAt(0));

/** Whether a file inside is an app itself. */
async function isApp(archive: Archive, part: Part): Promise<boolean> {
	if (part.size > MAX_CODE) return /\.apk$/i.test(part.name);
	const blob = part.method === 8 ? new Blob([(await archive.read(part, MAX_CODE)) as BlobPart]) : await archive.stored(part);
	const inner = await openArchive(blob);
	return !!inner?.parts.some(({ name }) => name === 'AndroidManifest.xml' || CODE.test(name));
}

export async function lookThrough(apks: readonly Apk[], runs: readonly string[], progress: (fraction: number) => void): Promise<Contents> {
	const addresses = new Addresses();
	const wanted = new Set(runs);
	const inside: string[] = [];
	const unread: string[] = [];
	const total = apks.reduce((n, { archive }) => archive.parts.reduce((m, part) => m + part.packed, n), 0) || 1;
	let done = 0;
	for (const { name: file, archive } of apks) {
		let reached = 0;
		for (const part of [...archive.parts].sort((a, b) => a.at - b.at)) {
			const name = apks.length > 1 ? `${file}: ${part.name}` : part.name;
			try {
				// Parts that share the same bytes can make a small file as large as they like.
				const [from, to] = await archive.place(part);
				if (from < reached) throw new Unreadable('Two parts overlap');
				reached = Math.max(reached, to);
				if (CODE.test(part.name)) {
					const bytes = await archive.read(part, MAX_CODE);
					readClasses(bytes, (found) => wanted.delete(found));
					readTexts(bytes, (text) => addresses.text(text));
					addresses.scan(bytes);
				} else if (part.size) {
					let before: Uint8Array | undefined;
					for await (const piece of archive.pieces(part)) {
						if (!before) {
							if (starts(piece, 'dex\n') || (starts(piece, 'PK\x03\x04') && (await isApp(archive, part)))) inside.push(name);
							// The rest of a picture or a sound has nothing to read.
							if (MEDIA.test(part.name)) break;
							addresses.scan(piece);
						} else {
							// An address can start in one piece and end in the next.
							const both = new Uint8Array(before.length + piece.length);
							both.set(before);
							both.set(piece, before.length);
							addresses.scan(both);
						}
						before = piece.slice(-OVERLAP);
					}
				}
			} catch {
				unread.push(name);
			}
			progress((done += part.packed) / total);
		}
	}
	const names = (list: string[]) => list.map((name) => visible(name.slice(0, 300)));
	return { hosts: addresses.list(), cut: addresses.cut, inside: names(inside), missing: [...wanted].map(visible), unread: names(unread) };
}
