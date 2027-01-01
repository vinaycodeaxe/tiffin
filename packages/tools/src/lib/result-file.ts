/**
 * Where a large result goes while it's made. In memory, a finished video was there up to three times, and no browser
 * makes a Blob from 2 GB or more in one piece. So it's a file in the browser's private storage from the start (ctx.disk),
 * or pieces that the browser holds as Blobs. Whether there's room shows before the work begins, not at the end.
 */
import { CancelledError, formatBytes, phrase, ToolError, type RunContext, type TFile } from '@tiffin/core';
import { withType } from './util';

const PIECE = 2 ** 24;

/** Only workers have this, so it isn't in the DOM types. */
interface SyncAccess {
	read(data: Uint8Array<ArrayBuffer>, options: { at: number }): number;
	write(data: Uint8Array<ArrayBuffer>, options: { at: number }): number;
	truncate(size: number): void;
	flush(): void;
	close(): void;
}

export interface ResultFile {
	/** Without a place, after what's there already. */
	write(data: Uint8Array, at?: number): void;
	/** The finished file, as long as what was written. */
	finish(type: string): Promise<TFile['blob']>;
	/** Leaves nothing behind. */
	discard(): Promise<void>;
	place: Place;
}

/** Where all results of a job go: `memory` for small ones, otherwise into Blobs or stored files. */
export type Place = 'memory' | 'blobs' | 'disk';

/** Up to here a result stays in memory: enough for most, and little enough to be there three times. */
export const smallResult = ({ device }: RunContext): number => device.memoryBudget / 8;

/** As much as fits into Blobs. Chrome gives all of them together a fifth of the memory, 2 GB at most. */
function blobLimit({ device }: RunContext): number {
	const { deviceMemory = Infinity } = navigator as { deviceMemory?: number };
	return Math.min(device.memoryBudget, 2 ** 31, (deviceMemory * 2 ** 30) / 5);
}

/**
 * Left free next to stored files. With less than 2 GB free, Chrome deletes what sites have stored, a file that's being
 * written included. Everywhere, a download takes as much again.
 */
export const spare = (bytes: number) => ('userAgentData' in navigator ? 2 ** 31 : Math.min(bytes, 2 ** 30));

const tooLarge = (bytes: number) =>
	new ToolError(
		phrase('The new file would be about {size}, too large for this browser window.', { size: formatBytes(bytes) }),
		'If it’s a private window, use a normal one. Otherwise split the file first.'
	);
const diskFull = (bytes: number) =>
	new ToolError(
		phrase('There isn’t enough free space on this device. This needs about {size}.', { size: formatBytes(bytes + spare(bytes)) }),
		'Free up some space and try again.'
	);

/** What claim() finds: a file with its room taken, a disk without enough, or no way to tell or to store one that large. */
type Claim = SyncAccess | 'full' | 'none';

/** One after another looks for room, or each would take the other's spare room for missing. */
const TURN = 'tiffin-room';
/** Whether somebody waits for that. */
const wanted = async () => !!(await navigator.locks?.query())?.pending?.some(({ name }) => name === TURN);

/**
 * Opens a stored file and takes the room for it. A browser promises more than the disk has left, and only what's written
 * is really there, so this writes. It stops with `none` when that takes more than `patience` milliseconds, or when it's
 * `polite` and somebody else wants to look. Only a worker can do this. When a write from the page (createWritable) finds
 * the disk full, Chrome deletes all the site has stored.
 */
export async function claim(handle: FileSystemFileHandle, bytes: number, extra = spare(bytes), patience = Infinity, polite = false): Promise<Claim> {
	const look = () => take(handle, bytes, bytes + extra, patience, polite);
	return navigator.locks ? navigator.locks.request(TURN, look) : look();
}

async function take(handle: FileSystemFileHandle, bytes: number, all: number, patience: number, polite: boolean): Promise<Claim> {
	let access: SyncAccess | undefined;
	try {
		access = await (handle as unknown as { createSyncAccessHandle(): Promise<SyncAccess> }).createSyncAccessHandle();
		access.truncate(all);
	} catch {
		access?.close();
		return 'none';
	}
	const zeros = new Uint8Array(PIECE);
	const start = performance.now();
	let found: Claim = access;
	try {
		for (let at = 0; at < all && found === access; at += PIECE) {
			const part = zeros.subarray(0, all - at);
			if (access.write(part, { at }) < part.length) found = 'full';
			else if (performance.now() - start > patience) found = 'none';
			else if (polite && at % (8 * PIECE) === 0 && (await wanted())) found = 'none';
		}
		access.truncate(found === access ? bytes : 0);
	} catch {
		found = 'full';
	}
	if (found !== access) access.close();
	return found;
}

/** A stored file of about `bytes`. */
function onDisk(access: SyncAccess, stored: FileSystemFileHandle, bytes: number, remove: () => Promise<void>): ResultFile {
	let end = 0;
	/** Null when the browser has deleted it to get space. It mustn't be closed then: Chrome would never return. */
	const file = () => stored.getFile().catch(() => null);
	return {
		place: 'disk',
		write(data, at = end) {
			let written = 0;
			try {
				written = access.write(data as Uint8Array<ArrayBuffer>, { at });
			} catch {
				// It's this job's own file, so only space can be the problem.
			}
			if (written < data.length) throw diskFull(Math.max(bytes, at + data.length));
			end = Math.max(end, at + data.length);
		},
		async finish(type) {
			access.truncate(end);
			access.flush();
			const finished = await file();
			if (finished) {
				access.close();
				return withType(Object.assign(finished, { stored: stored.name }), type);
			}
			// As long as it's open, its content is still there.
			const saved = inBlobs();
			for (let at = 0; at < end; at += PIECE) {
				const part = new Uint8Array(Math.min(PIECE, end - at));
				access.read(part, { at });
				saved.write(part);
			}
			return saved.finish(type);
		},
		async discard() {
			if (await file()) access.close();
			await remove();
		}
	};
}

/** Pieces that the browser looks after. It moves them to the disk when there are too many, and nothing else deletes them. */
function inBlobs(): ResultFile {
	const done: Blob[] = [];
	const open = new Uint8Array(PIECE);
	let used = 0;
	/** Later changes to finished pieces, such as the length at the start of a video. */
	const changes: { at: number; data: Uint8Array }[] = [];
	const size = () => done.length * PIECE + used;
	let lost = false;
	// Chrome makes a Blob that it has no room for without a word. Reading it shows whether it's there.
	const verify = (piece: Blob) =>
		piece
			.slice(-1)
			.arrayBuffer()
			.catch(() => (lost = true));
	const check = () => {
		if (lost) throw tooLarge(size());
	};
	return {
		place: 'blobs',
		write(data, at = size()) {
			check();
			while (data.length) {
				const [piece, from] = [Math.floor(at / PIECE), at % PIECE];
				const part = data.subarray(0, PIECE - from);
				if (piece < done.length) changes.push({ at, data: part.slice() });
				else {
					open.set(part, from);
					used = Math.max(used, from + part.length);
				}
				if (used === PIECE) {
					void verify(done[piece] = new Blob([open]));
					used = 0;
				}
				at += part.length;
				data = data.subarray(part.length);
			}
		},
		async finish(type) {
			done.push(new Blob([open.subarray(0, used)]));
			await Promise.all(done.map(verify));
			check();
			for (const { at, data } of changes) {
				const piece = Math.floor(at / PIECE);
				const bytes = new Uint8Array(await done[piece]!.arrayBuffer());
				bytes.set(data, at % PIECE);
				await verify((done[piece] = new Blob([bytes])));
			}
			check();
			return new Blob(done, { type });
		},
		async discard() {
			done.length = 0;
		}
	};
}

/**
 * Where a result of about `bytes` is written, or null when it can stay in memory. Fails when there's no room for it: call
 * this before the work starts. When a job makes several files, placeFor() has decided for all of them: pass on what it said.
 */
export async function fileFor(bytes: number, ext: string, ctx: RunContext, place?: Place): Promise<ResultFile | null> {
	const size = Math.ceil(bytes);
	if (place ? place === 'memory' : size <= smallResult(ctx)) return null;
	if (place === 'blobs') return inBlobs();
	// These would do, but a stored file takes no memory. Chrome on a phone keeps them on the disk by itself.
	const blobsDo = !place && size <= blobLimit(ctx);
	let found: Claim = 'none';
	const stored = blobsDo && ctx.device.platform === 'android' ? undefined : await ctx.disk?.create(ext).catch(() => undefined);
	if (stored) {
		const remove = () => ctx.disk!.remove(stored.name);
		const look = () => claim(stored, size, place ? 0 : undefined, blobsDo ? 1000 + size / 200_000 : undefined);
		found = await look();
		if (found === 'full' && (await ctx.disk!.makeRoom?.())) found = await look();
		if (typeof found !== 'string') return onDisk(found, stored, size, remove);
		await remove();
	}
	if (blobsDo) return inBlobs();
	throw found === 'full' ? diskFull(size) : tooLarge(size);
}

/** Where all files of a job go that makes `bytes` in total. Fails when there's no room for them. */
export async function placeFor(bytes: number, ext: string, ctx: RunContext): Promise<Place> {
	const file = await fileFor(bytes, ext, ctx);
	await file?.discard();
	return file?.place ?? 'memory';
}

/** What a page asks room.worker.ts, as in claim(), and what that answers. */
export interface Look {
	handle: FileSystemFileHandle;
	bytes: number;
	extra?: number;
	patience?: number;
	polite?: boolean;
}
export type Room = 'enough' | 'full' | 'none';

export function lookForRoom(look: Look, signal?: AbortSignal): Promise<Room> {
	const worker = new Worker(new URL('./room.worker.ts', import.meta.url), { type: 'module' });
	return new Promise<Room>((resolve, reject) => {
		worker.onmessage = ({ data }) => resolve(data);
		worker.onerror = reject;
		signal?.addEventListener('abort', () => resolve('none'));
		worker.postMessage(look);
	}).finally(() => worker.terminate());
}

/**
 * Fails when a result of about `bytes` will find no room, for a tool on the page that comes long before the one that makes
 * it. Says nothing where that can't be known yet.
 */
export async function checkRoom(bytes: number, ext: string, ctx: RunContext): Promise<void> {
	if (bytes <= blobLimit(ctx)) return;
	const handle = await ctx.disk?.create(ext).catch(() => undefined);
	const look = () => lookForRoom({ handle: handle!, bytes: Math.ceil(bytes) }).catch(() => 'enough' as const);
	let room: Room = handle ? await look() : 'none';
	if (room === 'full' && (await ctx.disk!.makeRoom?.())) room = await look();
	if (handle) await ctx.disk!.remove(handle.name);
	if (room !== 'enough') throw room === 'full' ? diskFull(bytes) : tooLarge(bytes);
}

/** A result made in memory. A large one goes into pieces, as there's a limit to one Blob. */
export async function fromMemory(bytes: Uint8Array<ArrayBuffer>, type: string, ctx: RunContext): Promise<TFile['blob']> {
	if (bytes.length <= smallResult(ctx)) return new Blob([bytes], { type });
	const file = inBlobs();
	file.write(bytes);
	return file.finish(type);
}

/** The result of a stream, such as an encrypted file, of about `bytes`. */
export async function fromStream(stream: ReadableStream<Uint8Array>, bytes: number, type: string, ext: string, ctx: RunContext): Promise<TFile['blob']> {
	const file = await fileFor(bytes, ext, ctx);
	if (!file) return withType(await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).blob(), type);
	const reader = stream.getReader();
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (ctx.signal.aborted) throw new CancelledError();
			if (done) return await file.finish(type);
			file.write(value);
		}
	} catch (error) {
		await file.discard();
		throw error;
	}
}

/** Deletes a result that isn't used after all, such as one that came out too large. */
export async function dropResult(blob: TFile['blob'], ctx: RunContext): Promise<void> {
	if (blob.stored) await ctx.disk?.remove(blob.stored);
}
