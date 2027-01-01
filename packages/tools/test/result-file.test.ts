import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import * as M from 'mediabunny';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Disk, RunContext } from '@tiffin/core';
import { levelBitrate, likeSource, sameLook, transcode } from '../src/lib/media';
import { checkRoom, claim, fileFor, fromMemory } from '../src/lib/result-file';
import { makeFile } from '../src/lib/util';
import { readProtectedZip, zipLimits } from '../src/lib/zip';
import { run as makeProtectedZip } from '../src/archive/zip-encrypt.run';
import { run as makeZip } from '../src/archive/zip.run';
import { run as split } from '../src/media/split.run';
import { run as decrypt } from '../src/security/decrypt.run';
import { run as encrypt } from '../src/security/encrypt.run';
import { ctx, device, file } from './helpers';

/**
 * Private storage: the browser lets a file grow to `quota`, and the disk has `free` bytes left, and more without the
 * `copies` in it. It can delete a file that's still open.
 */
function storage({ quota = Infinity, free = Infinity, copies = 0, evicts = false } = {}) {
	const files = new Map<string, Uint8Array<ArrayBuffer>>();
	/** The largest each file has been. */
	const taken: number[] = [];
	let made = 0;
	const disk: Disk = {
		async create(ext) {
			const name = `7-${++made}.${ext}`;
			files.set(name, new Uint8Array());
			let written = 0;
			const resize = (size: number) => {
				const next = new Uint8Array(size);
				next.set(files.get(name)!.subarray(0, size));
				files.set(name, next);
			};
			const access = {
				truncate(size: number) {
					if (size > quota) throw new DOMException('No space available for this operation', 'QuotaExceededError');
					resize(size);
				},
				write(data: Uint8Array, { at }: { at: number }) {
					const end = at + data.length;
					if (end > free) throw new DOMException('No space available for this operation', 'QuotaExceededError');
					if (end > files.get(name)!.length) resize(end);
					files.get(name)!.set(data, at);
					taken[made - 1] = written = Math.max(written, end);
					return data.length;
				},
				read: (data: Uint8Array, { at }: { at: number }) => void data.set(files.get(name)!.subarray(at, at + data.length)),
				flush() {},
				close() {
					if (evicts) throw new Error('Chrome hangs here');
				}
			};
			const getFile = async () => {
				if (evicts) throw new DOMException('Not found', 'NotFoundError');
				return new File([files.get(name)!], name);
			};
			const handle = { name, createSyncAccessHandle: async () => access, getFile };
			return handle as unknown as FileSystemFileHandle;
		},
		remove: async (name) => void files.delete(name),
		async makeRoom() {
			const any = copies > 0;
			free += copies;
			copies = 0;
			return any;
		}
	};
	return { disk, files, taken };
}

/** The page's worker for checkRoom(), on the same thread. */
async function roomWorker() {
	const scope: { onmessage?: (e: { data: unknown }) => void; postMessage?: (room: unknown) => void } = {};
	vi.stubGlobal('self', scope);
	await import('../src/lib/room.worker');
	class RoomWorker {
		onmessage?: (e: { data: unknown }) => void;
		postMessage(data: unknown) {
			scope.postMessage = (room) => this.onmessage?.({ data: room });
			scope.onmessage?.({ data });
		}
		terminate() {}
	}
	vi.stubGlobal('Worker', RoomWorker);
}
afterEach(() => vi.unstubAllGlobals());

/** On a device where a clip of 125 KB counts as large. */
const small = (disk?: Disk, memoryBudget = 400_000): RunContext => ({ ...ctx(), device: { ...device, memoryBudget }, disk });

const clip = file('clip.mp4', 'video/mp4', readFileSync(new URL('../../../apps/web/tests/media/clip.mp4', import.meta.url)));
const copy = { container: 'mp4' } as const;

async function packets(blob: Blob) {
	const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
	const all: string[] = [];
	for (const track of await input.getTracks())
		for await (const { data, timestamp, type } of new M.EncodedPacketSink(track).packets()) all.push(`${track.type} ${timestamp.toFixed(3)} ${type} ${Buffer.from(data).toString('base64')}`);
	return all;
}
/** Where the index of an MP4 is among its parts. */
async function boxes(blob: Blob) {
	const bytes = Buffer.from(await blob.arrayBuffer());
	const names: string[] = [];
	for (let at = 0; at < bytes.length; ) {
		const size = bytes.readUInt32BE(at);
		names.push(bytes.toString('latin1', at + 4, at + 8));
		at += size === 1 ? Number(bytes.readBigUInt64BE(at + 8)) : size;
	}
	return names;
}

describe('large results', () => {
	it('go to a file with the same pictures and sound, no longer than it needs to be', async () => {
		const memory = await transcode(clip, copy, ctx());
		expect(memory.blob.stored).toBeUndefined();
		expect(await boxes(memory.blob)).toEqual(['ftyp', 'moov', 'mdat']);

		const { disk, files, taken } = storage();
		const { blob } = await transcode(clip, copy, small(disk));
		expect(blob.stored).toBe('7-1.mp4');
		expect(blob.type).toBe('video/mp4');
		expect([...files.keys()]).toEqual(['7-1.mp4']);
		// Its room was taken before the first picture, and as much again for the download.
		expect(taken[0]).toBeGreaterThanOrEqual(2 * clip.blob.size * 0.95);
		expect(await boxes(blob)).toEqual(['ftyp', 'mdat', 'moov']);
		expect(await packets(blob)).toEqual(await packets(memory.blob));
	});

	it('are Blobs in a private window or with a full disk, and refused before the work when those can’t hold them', async () => {
		const memory = await transcode(clip, copy, ctx());
		for (const [none, reason] of [
			[storage({ quota: 50_000 }), /The new file would be about 1\d\d KB, too large for this browser window\./],
			[{ disk: undefined, files: new Map() }, /too large for this browser window/],
			[storage({ free: 200_000 }), /There isn’t enough free space on this device\. This needs about 2\d\d KB\./]
		] as const) {
			const { blob } = await transcode(clip, copy, small(none.disk));
			expect(blob.stored).toBeUndefined();
			expect(await packets(blob)).toEqual(await packets(memory.blob));
			let worked = false;
			await expect(transcode(clip, copy, { ...small(none.disk, 80_000), progress: () => (worked = true) })).rejects.toThrow(reason);
			expect(worked).toBe(false);
			expect(none.files.size).toBe(0);
		}
	});

	it('are saved when the browser deletes the file meanwhile, to get space', async () => {
		const { disk, files } = storage({ evicts: true });
		const { blob } = await transcode(clip, copy, small(disk));
		expect(blob.stored).toBeUndefined();
		expect(await packets(blob)).toEqual(await packets((await transcode(clip, copy, ctx())).blob));
		await (await fileFor(90_000, 'mp4', small(disk)))!.discard();
		expect([...files.keys()]).toEqual(['7-1.mp4']);
	});

	it('come out right in pieces, with later changes anywhere', async () => {
		const [size, step] = [40_000_000, 3_333_333];
		const wanted = new Uint8Array(size).map((_, i) => (i * 31) >> 7);
		const file = (await fileFor(size, 'mkv', small(), 'blobs'))!;
		for (let at = 0; at < size; at += step) file.write(wanted.subarray(at, at + step));
		for (const [at, length] of [[4, 8], [2 ** 24 - 3, 7], [2 ** 25 - 1, 2], [size - 5, 5], [4, 2]] as const) {
			wanted.fill(at % 251, at, at + length);
			file.write(wanted.slice(at, at + length), at);
		}
		const blob = await file.finish('video/x-matroska');
		expect(blob.type).toBe('video/x-matroska');
		expect(Buffer.compare(Buffer.from(await blob.arrayBuffer()), wanted)).toBe(0);
		// A result that was only expected to be small.
		const grown = await fromMemory(wanted, 'video/mp4', small());
		expect(Buffer.compare(Buffer.from(await grown.arrayBuffer()), wanted)).toBe(0);
	});

	it('can be asked about on the page, long before they are made', async () => {
		await roomWorker();
		const ask = (options: Parameters<typeof storage>[0], memoryBudget?: number) => {
			const { disk, files } = storage(options);
			return checkRoom(30_000_000, 'mp4', small(disk, memoryBudget)).finally(() => expect(files.size).toBe(0));
		};
		await ask({});
		await expect(ask({ free: 50_000_000 })).rejects.toThrow(/free space/);
		await expect(ask({ free: 50_000_000, copies: 5_000_000 })).rejects.toThrow(/free space/);
		await ask({ free: 50_000_000, copies: 20_000_000 });
		await expect(ask({ quota: 20_000_000 })).rejects.toThrow(/too large for this browser window/);
		// Blobs will do for it.
		await ask({ quota: 20_000_000 }, 60_000_000);
	});

	it('needn’t wait while a copy for after a refresh looks whether the disk has enough left', async () => {
		const pending: { name: string }[] = [];
		const query = vi.fn(async () => ({ pending }));
		vi.stubGlobal('navigator', { locks: { request: (_: string, look: () => unknown) => look(), query } });
		const look = async (polite: boolean) => {
			const { disk, taken } = storage();
			const found = await claim(await disk.create('room'), 0, 2 ** 28, Infinity, polite);
			return [typeof found === 'string' ? found : 'enough', taken[0]];
		};
		expect(await look(true)).toEqual(['enough', 2 ** 28]);
		pending.push({ name: 'tiffin-room' });
		expect(await look(false)).toEqual(['enough', 2 ** 28]);
		expect(await look(true)).toEqual(['none', 2 ** 24]);
	});

	it('can be archives and encrypted files', async () => {
		const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7919) >> 5);
		const film = file('film.mp4', 'video/mp4', bytes);
		const { disk, files } = storage();
		const [zip] = await makeZip([film], {}, small(disk));
		const [locked] = await makeProtectedZip([film], { password: 'correct horse' }, small(disk));
		const [secret] = await encrypt([film], { passphrase: 'correct horse' }, small(disk));
		const [open] = await decrypt([secret!], { passphrase: 'correct horse' }, small(disk));
		expect([zip, locked, secret, open].map((f) => f!.blob.stored)).toEqual([...files.keys()]);
		expect(unzipSync(new Uint8Array(await zip!.blob.arrayBuffer()))['film.mp4']).toEqual(bytes);
		expect((await readProtectedZip(locked!.blob, 'film.zip', 'correct horse', zipLimits))[0]!.data).toEqual(bytes);
		expect({ name: open!.name, type: open!.blob.type }).toEqual({ name: 'film.mp4', type: 'video/mp4' });
		expect(new Uint8Array(await open!.blob.arrayBuffer())).toEqual(bytes);
	}, 30_000);

	it('are still known as stored files under another name and type', async () => {
		const stored = await (await fileFor(90_000, 'webm', small(storage().disk)))!.finish('video/webm');
		expect(makeFile('voice.weba', 'audio/webm', stored).blob.stored).toBe('7-1.webm');
	});

	it('count together when a video is split, and all of them have to fit before the first is made', async () => {
		const parts = { by: 'parts', parts: 3, method: 'quick' };
		const { disk, files } = storage();
		const made = await split([clip], parts, small(disk));
		expect(made.map((part) => part.blob.stored)).toEqual([...files.keys()]);
		expect(files.size).toBe(3);
		const full = storage({ free: 200_000 });
		await expect(split([clip], parts, small(full.disk, 80_000))).rejects.toThrow(/free space/);
		expect(full.files.size).toBe(0);
		// What's only there for a refresh makes way.
		expect(await split([clip], parts, small(storage({ free: 200_000, copies: 200_000 }).disk, 80_000))).toHaveLength(3);
	});
});

describe('the rate for a picture like its source', () => {
	const hd = { width: 1280, height: 720 };

	it('agrees with Mediabunny about its quality levels', () => {
		for (const codec of ['avc', 'hevc', 'vp9', 'av1', 'vp8'] as const)
			for (const level of ['low', 'medium', 'high'] as const) {
				const theirs = (new M.Quality(level) as unknown as { _toVideoBitrate(c: string, w: number, h: number): number })._toVideoBitrate(codec, 1280, 720);
				expect(Math.abs(levelBitrate({ codec, ...hd }, level) - theirs), `${codec} ${level}`).toBeLessThanOrEqual(1000);
			}
	});

	it('is half as much again, within what "low" and "high" ask for', () => {
		const h264 = { codec: 'avc', ...hd } as const;
		expect(likeSource({ ...h264, bitrate: 1_200_000 }, h264)).toBe(1_800_000);
		expect(likeSource({ ...h264, bitrate: 6_000_000 }, h264)).toBe(Math.round(levelBitrate(h264, 'high')));
		expect(likeSource({ ...h264, bitrate: 90_000 }, h264)).toBe(Math.round(levelBitrate(h264, 'low')));
		// Not known: as good as today.
		expect(likeSource({ ...h264, bitrate: 0 }, h264)).toBe(Math.round(levelBitrate(h264, 'high')));
	});

	it('leaves a source that needs that much to "high" itself, as browsers can keep its quality constant', () => {
		const h264 = { codec: 'avc', ...hd } as const;
		const asks = (...bitrates: number[]) => sameLook(M, bitrates.map((bitrate) => ({ ...h264, bitrate })), h264).quality;
		expect(asks(1_200_000)).toEqual(new M.Quality({ bitrate: 1_800_000, bitrateMode: 'variable' }));
		expect(asks(6_000_000)).toEqual(new M.Quality('high'));
		expect(asks(1_200_000, 6_000_000)).toEqual(new M.Quality('high'));
	});

	it('allows for another codec and a smaller picture', () => {
		const h264 = { codec: 'avc', ...hd } as const;
		expect(likeSource({ codec: 'vp9', ...hd, bitrate: 900_000 }, h264)).toBe(2_250_000);
		expect(likeSource({ ...h264, bitrate: 900_000 }, { codec: 'vp9', ...hd })).toBe(810_000);
		const halved = likeSource({ codec: 'avc', width: 2560, height: 1440, bitrate: 2_000_000 }, h264);
		expect(halved).toBeGreaterThan(900_000);
		expect(halved).toBeLessThan(1_500_000);
	});
});
