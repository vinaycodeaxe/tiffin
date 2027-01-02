/** Looks through all that's in an app, once: addresses, other apps, and whether its code is there. */
import { visible } from '../certificate';
import { Addresses, type Host } from '../addresses';
import type { Apk } from './app';
import { Unreadable, type Archive, type Part } from '../archive';
import { readClasses, readTexts } from './dex';
import { isBotHost } from './meaning';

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

/** Whether a file inside is an app itself, or has one. */
const isApp = async (archive: Archive, part: Part): Promise<boolean> =>
	!!(await archive.inside(part))?.parts.some(({ name }) => name === 'AndroidManifest.xml' || CODE.test(name) || /\.apk$/i.test(name));

export async function lookThrough(apks: readonly Apk[], runs: readonly string[], progress: (fraction: number) => void): Promise<Contents> {
	const addresses = new Addresses(isBotHost);
	const wanted = new Set(runs);
	const inside: string[] = [];
	// Files of a bundle that couldn't be opened.
	const unread: string[] = apks.flatMap(({ skipped }) => skipped);
	const total = apks.reduce((n, { archive }) => archive.parts.reduce((m, part) => m + part.packed, n), 0) || 1;
	let done = 0;
	// Nobody can say that something is missing in code that can't be read.
	let isWhole = true;
	for (const { name: file, archive } of apks) {
		let reached = 0;
		for (const part of [...archive.parts].sort((a, b) => a.at - b.at)) {
			const name = apks.length > 1 ? `${file}: ${part.name}` : part.name;
			try {
				// Parts that share the same bytes can make a small file as large as they like.
				const [from, to] = await archive.place(part);
				if (from < reached || to > archive.blob.size) throw new Unreadable('Two parts overlap');
				reached = to;
				if (CODE.test(part.name)) {
					const bytes = await archive.read(part, MAX_CODE);
					readClasses(bytes, (found) => wanted.delete(found));
					readTexts(bytes, (text) => addresses.text(text));
					addresses.scan(bytes);
				} else if (part.size) {
					let before = new Uint8Array();
					let isFirst = true;
					for await (const piece of archive.pieces(part)) {
						if (isFirst && (starts(piece, 'dex\n') || (starts(piece, 'PK\x03\x04') && (await isApp(archive, part))))) inside.push(name);
						isFirst = false;
						// The rest of a picture or a sound has nothing to read.
						if (MEDIA.test(part.name)) break;
						// An address can start in one piece and end in the next.
						const both = new Uint8Array(before.length + piece.length);
						both.set(before);
						both.set(piece, before.length);
						addresses.scan(both, true);
						before = both.slice(-OVERLAP);
					}
					addresses.scan(before);
				}
			} catch {
				unread.push(name);
				if (CODE.test(part.name)) isWhole = false;
			}
			progress((done += part.packed) / total);
		}
	}
	const names = (list: string[]) => list.map((name) => visible(name.slice(0, 300)));
	return { hosts: addresses.list(), cut: addresses.cut, inside: names(inside), missing: isWhole ? [...wanted].map((name) => visible(name)) : [], unread: names(unread) };
}
