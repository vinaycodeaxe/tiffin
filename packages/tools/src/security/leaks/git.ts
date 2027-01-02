/**
 * Reads the history in a .git folder, without Git: all versions of all files that a branch, a tag or a stash leads to, each
 * version once, with its name and the first commit that has it. Objects are packed with zlib, most of them as the difference
 * from another one (gitformat-pack). Only what's asked for is unpacked, a few megabytes at a time.
 */
import { inflateSync } from 'fflate';
import { isSkippedFile, isSkippedFolder, readPart, sizeOf, type Data } from './files';
import { readTable } from './reftable';

/** A folder, wherever its files come from. Paths are inside .git, with slashes. */
export interface Folder {
	read(path: string): Promise<Data | null>;
	/** Names of files in a folder, or of folders. */
	files(path: string): Promise<string[]>;
	folders(path: string): Promise<string[]>;
}
export interface Commit {
	/** The short form of its number, which Git takes as well. */
	id: string;
	/** In seconds, as Git keeps it. */
	time: number;
}
export interface Version {
	path: string;
	commit: Commit;
	bytes: Uint8Array;
}

const enum Type { Commit = 1, Tree = 2, Blob = 3, Tag = 4, Offset = 6, Reference = 7 }
interface Thing {
	type: number;
	bytes: Uint8Array;
}
const TYPES: Record<string, number> = { commit: Type.Commit, tree: Type.Tree, blob: Type.Blob, tag: Type.Tag };
/** The last second that a date can have here. */
const LAST = 8.64e12;
/** Larger files are data, not something that people type keys into. */
const LARGEST = 20 * 1024 * 1024;
/** Packs are read in blocks, and the last ones stay in memory: related objects lie close together. */
const BLOCK = 1024 * 1024;
const BLOCKS = 64;
const CACHE = 96 * 1024 * 1024;

const hex = (bytes: Uint8Array, at = 0, length = bytes.length - at) => {
	let text = '';
	for (let i = at; i < at + length; i++) text += bytes[i]!.toString(16).padStart(2, '0');
	return text;
};
const fromHex = (text: string) => Uint8Array.from({ length: text.length / 2 }, (_, i) => parseInt(text.slice(i * 2, i * 2 + 2), 16));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** One .pack file and its index, which has the number of each object in order, and where it starts. */
class Pack {
	private readonly view: DataView;
	readonly count: number;
	/** Where each object starts, by place in the index, and all starts in order with the end of the last. */
	readonly starts: Float64Array;
	private readonly order: Float64Array;
	private readonly blocks = new Map<number, Uint8Array>();

	/** `size` is how many bytes the number of an object has: 20, or 32 in repositories with SHA-256. */
	constructor(private readonly index: Uint8Array, private readonly file: Data, private readonly size: number) {
		this.view = new DataView(index.buffer, index.byteOffset, index.byteLength);
		if (this.view.getUint32(0) !== 0xff744f63 || this.view.getUint32(4) !== 2) throw new Error('index');
		const n = (this.count = this.view.getUint32(8 + 255 * 4));
		const offsets = 1032 + n * (size + 4);
		if (offsets + n * 4 + 2 * size > index.length) throw new Error('index');
		this.starts = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			const start = this.view.getUint32(offsets + i * 4);
			this.starts[i] = start < 0x80000000 ? start : Number(this.view.getBigUint64(offsets + n * 4 + (start - 0x80000000) * 8));
		}
		this.order = new Float64Array(n + 1);
		this.order.set(this.starts);
		this.order[n] = sizeOf(file) - size;
		this.order.sort();
	}

	/** The place of an object in the index, or -1. */
	find(id: Uint8Array, at = 0): number {
		const { view, index, size } = this;
		const first = id[at]!;
		let low = first ? view.getUint32(8 + (first - 1) * 4) : 0;
		let high = view.getUint32(8 + first * 4);
		while (low < high) {
			const middle = (low + high) >> 1;
			let order = 0;
			for (let i = 0; i < size && !order; i++) order = id[at + i]! - index[1032 + middle * size + i]!;
			if (!order) return middle;
			if (order < 0) high = middle;
			else low = middle + 1;
		}
		return -1;
	}

	id(place: number): string {
		return hex(this.index, 1032 + place * this.size, this.size);
	}

	private async bytes(start: number, end: number): Promise<Uint8Array> {
		const first = Math.floor(start / BLOCK);
		if (end > (first + 1) * BLOCK) return readPart(this.file, start, end);
		let block = this.blocks.get(first);
		if (block) {
			if (this.blocks.size === BLOCKS) this.blocks.delete(first);
		} else block = await readPart(this.file, first * BLOCK, Math.min((first + 1) * BLOCK, sizeOf(this.file)));
		if (this.blocks.size === BLOCKS) this.blocks.delete(this.blocks.keys().next().value!);
		this.blocks.set(first, block);
		return block.subarray(start - first * BLOCK, end - first * BLOCK);
	}

	private end(start: number): number {
		let low = 0;
		let high = this.order.length - 1;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (this.order[middle]! <= start) low = middle + 1;
			else high = middle;
		}
		return this.order[low]!;
	}

	/** What an object has before it's put together: its type, size and packed bytes, and what it's the difference from. */
	async raw(start: number): Promise<{ type: number; size: number; packed: Uint8Array; base?: number; other?: Uint8Array }> {
		const end = this.end(start);
		if (!(end > start)) throw new Error('object');
		const bytes = await this.bytes(start, end);
		let at = 0;
		let c = bytes[at++]!;
		const type = (c >> 4) & 7;
		let size = c & 15;
		for (let scale = 16; c & 128; scale *= 128) size += ((c = bytes[at++]!) & 127) * scale;
		if (type === Type.Offset) {
			let back = (c = bytes[at++]!) & 127;
			while (c & 128) back = (back + 1) * 128 + ((c = bytes[at++]!) & 127);
			return { type, size, base: start - back, packed: bytes.subarray(at) };
		}
		if (type === Type.Reference) return { type, size, other: bytes.slice(at, at + this.size), packed: bytes.subarray(at + this.size) };
		return { type, size, packed: bytes.subarray(at) };
	}
}

/** zlib's two bytes at the start, then the data. The size is known, so a wrong one can't fill the memory. */
const unpack = (packed: Uint8Array, size: number) => inflateSync(packed.subarray(2), { out: new Uint8Array(size) });

/** Puts an object together from another one and the difference: copy these bytes, insert those. */
function apply(base: Uint8Array, delta: Uint8Array): Uint8Array {
	let at = 0;
	const number = () => {
		let value = 0;
		for (let scale = 1, c = 128; c & 128; scale *= 128) value += ((c = delta[at++]!) & 127) * scale;
		return value;
	};
	if (number() !== base.length) throw new Error('delta');
	const size = number();
	if (size > LARGEST * 2) throw new Error('delta');
	const out = new Uint8Array(size);
	let to = 0;
	while (at < delta.length) {
		const c = delta[at++]!;
		if (c & 128) {
			let from = 0;
			let length = 0;
			for (let i = 0; i < 4; i++) if (c & (1 << i)) from += delta[at++]! * 2 ** (8 * i);
			for (let i = 0; i < 3; i++) if (c & (16 << i)) length += delta[at++]! << (8 * i);
			length ||= 0x10000;
			if (from + length > base.length || to + length > size) throw new Error('delta');
			out.set(base.subarray(from, from + length), to);
			to += length;
		} else {
			if (!c || to + c > size) throw new Error('delta');
			out.set(delta.subarray(at, at + c), to);
			at += c;
			to += c;
		}
	}
	if (to !== size) throw new Error('delta');
	return out;
}

/** Reading that's done from memory never lets messages in, such as the one to stop. */
const pause = () => new Promise((next) => setTimeout(next, 0));

export interface History {
	commits: number;
	/** Versions of files that are worth a look. */
	versions: number;
	/** What couldn't be read: damaged, missing in a partial copy, or too large. */
	unread(): number;
	/** False when older commits or parts of them aren't there, as in a copy of only the newest ones. */
	complete(): boolean;
	read(): AsyncGenerator<Version>;
}

/** Null when none of the history can be read. */
export async function openHistory(git: Folder, progress: (commits: number) => void = () => undefined, stopped: () => boolean = () => false): Promise<History | null> {
	const textIn = async (path: string) => {
		const file = await git.read(path);
		return file ? text(await readPart(file)) : '';
	};
	const size = /objectformat\s*=\s*sha256/i.test(await textIn('config')) ? 32 : 20;
	let complete = true;

	const packs: Pack[] = [];
	for (const name of await git.files('objects/pack')) {
		if (!name.endsWith('.idx')) continue;
		const [index, file] = await Promise.all([git.read(`objects/pack/${name}`), git.read(`objects/pack/${name.slice(0, -3)}pack`)]);
		try {
			if (!index || !file) throw new Error('missing');
			packs.push(new Pack(await readPart(index), file, size));
		} catch {
			// The others can still be read.
			complete = false;
		}
	}
	/** Each object gets a number: first those in the packs, then the ones in files of their own. */
	const bases: number[] = [];
	let total = 0;
	for (const pack of packs) {
		bases.push(total);
		total += pack.count;
	}
	const loose = new Map<string, number>();
	const looseNames: string[] = [];
	for (const folder of (await git.folders('objects')).filter((name) => /^[\da-f]{2}$/.test(name)))
		for (const name of await git.files(`objects/${folder}`))
			if (name.length === size * 2 - 2 && /^[\da-f]+$/.test(name)) {
				loose.set(folder + name, total + looseNames.length);
				looseNames.push(`${folder}/${name}`);
			}
	const numberOf = (id: Uint8Array, at = 0): number => {
		if (id.length - at < size) return -1;
		for (let i = 0; i < packs.length; i++) {
			const place = packs[i]!.find(id, at);
			if (place >= 0) return bases[i]! + place;
		}
		return loose.size ? (loose.get(hex(id, at, size)) ?? -1) : -1;
	};
	const packOf = (n: number) => {
		let i = bases.length - 1;
		while (i > 0 && bases[i]! > n) i--;
		return i;
	};

	/** What was unpacked last, since the next difference is often from it. */
	const cache = new Map<string, Thing>();
	let cached = 0;
	function keep(key: string, thing: Thing): Thing {
		if (thing.bytes.length > CACHE / 8) return thing;
		cache.set(key, thing);
		cached += thing.bytes.length;
		for (const [old, { bytes }] of cache) {
			if (cached <= CACHE) break;
			cache.delete(old);
			cached -= bytes.length;
		}
		return thing;
	}
	async function packed(i: number, start: number): Promise<Thing> {
		// A chain of differences, from the one that's asked for to one that's whole.
		const chain: { key: string; delta: Uint8Array }[] = [];
		let work = 0;
		for (let pack = packs[i]!; ; ) {
			const key = `${i}:${start}`;
			let thing = cache.get(key);
			if (!thing) {
				const raw = await pack.raw(start);
				if (raw.size > LARGEST) throw new Error('large');
				const bytes = unpack(raw.packed, raw.size);
				if (raw.base === undefined && !raw.other) thing = keep(key, { type: raw.type, bytes });
				else {
					chain.push({ key, delta: bytes });
					// In a damaged pack, one can be the difference from itself.
					if (chain.length > 5000 || (work += raw.size) > LARGEST * 5) throw new Error('chain');
					if (raw.base !== undefined) start = raw.base;
					else {
						const n = numberOf(raw.other!);
						if (n < 0) throw new Error('missing');
						if (n >= total) thing = await single(n);
						else {
							i = packOf(n);
							pack = packs[i]!;
							start = pack.starts[n - bases[i]!]!;
						}
					}
				}
			}
			if (thing) {
				while (chain.length) {
					const { key, delta } = chain.pop()!;
					thing = keep(key, { type: thing.type, bytes: apply(thing.bytes, delta) });
					if ((work += thing.bytes.length) > LARGEST * 100) throw new Error('chain');
				}
				return thing;
			}
		}
	}
	async function single(n: number): Promise<Thing> {
		const file = await git.read(`objects/${looseNames[n - total]}`);
		if (!file || sizeOf(file) > LARGEST) throw new Error('missing');
		const bytes = await readPart(file);
		// Its first bytes say how large it is: "blob 1234", then a byte 0.
		const head = text(inflateSync(bytes.subarray(2), { out: new Uint8Array(32) })).split('\0')[0]!;
		const [type = '', size = ''] = head.split(' ');
		if (!TYPES[type] || !/^\d+$/.test(size) || Number(size) > LARGEST) throw new Error('object');
		return { type: TYPES[type], bytes: unpack(bytes, head.length + 1 + Number(size)).subarray(head.length + 1) };
	}
	const open = (n: number) => {
		if (n >= total) return single(n);
		const i = packOf(n);
		return packed(i, packs[i]!.starts[n - bases[i]!]!);
	};

	// Where to start: all branches, tags, stashes and copies of other places' branches.
	const starts = new Set<string>();
	const note = (line: string) => {
		const id = /^([\da-f]{40,64})\b/.exec(line.trim())?.[1];
		if (id) starts.add(id);
	};
	const tables = new Map<string, Uint8Array[]>();
	for (const name of (await textIn('reftable/tables.list')).split('\n').filter(Boolean)) {
		try {
			readTable(await readPart((await git.read(`reftable/${name}`))!), size, tables);
		} catch {
			complete = false;
		}
	}
	for (const ids of tables.values()) for (const id of ids) starts.add(hex(id));
	for (const line of (await textIn('packed-refs')).split('\n')) note(line.replace(/^\^/, ''));
	for (const name of ['HEAD', 'ORIG_HEAD', 'MERGE_HEAD', 'FETCH_HEAD']) note(await textIn(name));
	// A stash keeps its older entries only in its log.
	for (const line of (await textIn('logs/refs/stash')).split('\n')) note(line.slice(size * 2 + 1));
	for (const name of await git.folders('worktrees')) note(await textIn(`worktrees/${name}/HEAD`));
	const walk = async (path: string, depth: number): Promise<void> => {
		for (const name of await git.files(path)) note(await textIn(`${path}/${name}`));
		if (depth < 12) for (const name of await git.folders(path)) await walk(`${path}/${name}`, depth + 1);
	};
	await walk('refs', 0);

	let unread = 0;
	const known = new Uint8Array(total + looseNames.length);
	const commits: { tree: number; commit: Commit }[] = [];
	const queue = [...starts].map((id) => numberOf(fromHex(id))).filter((n) => n >= 0);
	// A new repository without any commit has no starts either.
	if (!queue.length && (starts.size || !complete)) return null;
	let breath = Date.now();
	while (queue.length) {
		const n = queue.pop()!;
		if (known[n]) continue;
		known[n] = 1;
		try {
			const { type, bytes } = await open(n);
			if (type === Type.Tag) queue.push(numberOf(fromHex(/^object ([\da-f]{40,64})/.exec(text(bytes))?.[1] ?? '')));
			if (type !== Type.Commit) continue;
			const end = text(bytes).split('\n\n', 1)[0]!;
			const tree = numberOf(fromHex(/^tree ([\da-f]{40,64})/.exec(end)?.[1] ?? ''));
			for (const [, parent] of end.matchAll(/^parent ([\da-f]{40,64})$/gm)) {
				const other = numberOf(fromHex(parent!));
				// In a shallow copy, the older commits aren't there.
				if (other < 0) complete = false;
				else if (!known[other]) queue.push(other);
			}
			const i = n < total ? packOf(n) : -1;
			const id = n < total ? packs[i]!.id(n - bases[i]!) : looseNames[n - total]!.replace('/', '');
			if (tree >= 0) commits.push({ tree, commit: { id: id.slice(0, 10), time: Math.min(Number(/^committer .*> (\d+)/m.exec(end)?.[1] ?? 0), LAST) } });
			if (Date.now() - breath > 100) {
				progress(commits.length);
				await pause();
				if (stopped()) break;
				breath = Date.now();
			}
		} catch {
			unread++;
		}
	}
	commits.sort((a, b) => a.commit.time - b.commit.time);

	// Each folder and each version of a file counts once, where it came first.
	const found: { n: number; path: string; commit: Commit }[] = [];
	for (const { tree, commit } of commits) {
		const folders: [number, string][] = [[tree, '']];
		while (folders.length) {
			const [n, path] = folders.pop()!;
			if (known[n]) continue;
			known[n] = 1;
			if (Date.now() - breath > 100) {
				progress(commits.length);
				await pause();
				if (stopped()) break;
				breath = Date.now();
			}
			try {
				const { bytes } = await open(n);
				for (let at = 0; at < bytes.length; ) {
					const space = bytes.indexOf(32, at);
					const end = bytes.indexOf(0, space);
					if (space < 0 || end < 0 || end + 1 + size > bytes.length) break;
					const name = text(bytes.subarray(space + 1, end));
					const child = numberOf(bytes, end + 1);
					const mode = bytes[at]! === 52 ? 'folder' : bytes[at]! === 49 && bytes[at + 1]! === 48 && bytes[at + 2]! === 48 ? 'file' : '';
					at = end + 1 + size;
					if (!mode || (child >= 0 && known[child])) continue;
					const whole = path ? `${path}/${name}` : name;
					if (child < 0) {
						unread++;
						complete = false;
					}
					else if (mode === 'folder') {
						if (!isSkippedFolder(name, whole)) folders.push([child, whole]);
					} else {
						// The same file can have a name elsewhere that is worth a look.
						if (isSkippedFile(whole)) continue;
						known[child] = 1;
						found.push({ n: child, path: whole, commit });
					}
				}
			} catch {
				unread++;
			}
		}
		if (stopped()) break;
	}
	// In the order in which they're packed, each part of the file is read once.
	const place = new Map<number, number>();
	for (const { n } of found) place.set(n, n < total ? packs[packOf(n)]!.starts[n - bases[packOf(n)]!]! : 0);
	found.sort((a, b) => (a.n < total ? packOf(a.n) : packs.length) - (b.n < total ? packOf(b.n) : packs.length) || place.get(a.n)! - place.get(b.n)!);

	return {
		commits: commits.length, versions: found.length, unread: () => unread, complete: () => complete,
		async *read() {
			for (const { n, path, commit } of found) {
				try {
					const { bytes } = await open(n);
					yield { path, commit, bytes };
				} catch {
					unread++;
					yield { path, commit, bytes: new Uint8Array(0) };
				}
			}
		}
	};
}
