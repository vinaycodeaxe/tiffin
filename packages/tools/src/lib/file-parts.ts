/**
 * Files inside of a file: pictures in a program, an archive behind a photo, a certificate in firmware. Finds where known
 * formats start and, from what they say about themselves, where they end. Every format checks more than its first letters,
 * as those turn up by chance.
 */
import { Gunzip } from 'fflate';
import { windows } from './byte-windows';
import type { PageSource } from './file-pages';
import { crc32 } from './office-package';

export const partSorts = ['picture', 'document', 'archive', 'program', 'sound', 'video', 'font', 'data', 'key', 'disk', 'encrypted', 'rest'] as const;
export type PartSort = (typeof partSorts)[number];

export interface FilePart {
	at: number;
	length: number;
	/** Whether it says where it ends. If not, it goes up to the next one that isn't inside of it. */
	exact: boolean;
	name: string;
	ext: string;
	sort: PartSort;
	/** How many others it's inside of. */
	depth: number;
}

export interface FileParts {
	parts: FilePart[];
	/** Whether there can be more: after the first `PARTS_MOST`, or where a damaged file would have taken too long. */
	more: boolean;
}
export const PARTS_MOST = 1000;

/** The file ends too early, or a damaged file would take too long. */
class Short extends Error {}

class Reader {
	/** How much each format may still read, so that one of them can't use up what the others need. */
	private readonly budgets = new Map<string, { left: number }>();
	private budget = { left: 0 };
	private free = 0;
	/** Whether a format had to stop early. */
	spent = false;
	constructor(private readonly source: PageSource) {}
	get size(): number {
		return this.source.size;
	}
	/** What's read from here on is for this format. Most places are ruled out by a few reads. These are free, as a table of numbers can have millions of such places. */
	turn(format = ''): void {
		let budget = this.budgets.get(format);
		if (!budget) this.budgets.set(format, (budget = { left: 500_000 + this.size / 32 }));
		this.budget = budget;
		this.free = 16;
	}
	bytes(at: number, length: number): Uint8Array {
		if (!(at >= 0 && at + length <= this.size)) throw new Short();
		const cost = 1 + (length >> 8);
		this.free -= cost;
		if (this.free < 0 && (this.budget.left -= cost) < 0) {
			this.spent = true;
			throw new Short();
		}
		return this.source.read(at, length);
	}
	/** A whole number with its higher bytes first. */
	big(at: number, length: number): number {
		return this.bytes(at, length).reduce((sum, byte) => sum * 256 + byte, 0);
	}
	/** A whole number with its lower bytes first. */
	little(at: number, length: number): number {
		return this.bytes(at, length).reduceRight((sum, byte) => sum * 256 + byte, 0);
	}
	text(at: number, length: number): string {
		return String.fromCharCode(...this.bytes(at, length));
	}
	/** Goes on reading until `see` has found what it looks for, and says where that is. */
	scan(at: number, see: (bytes: Uint8Array, at: number) => number | undefined, overlap = 16): number {
		for (const size = 64 * 1024; ; at += size - overlap) {
			const bytes = this.bytes(at, Math.min(size, this.size - at));
			const found = see(bytes, at);
			if (found !== undefined) return found;
			if (at + size >= this.size) throw new Short();
		}
	}
}

/** `null` if it only looked like one. */
type Found = { end?: number; /** What's surely part of it, if the end isn't known. */ least?: number; name?: string; ext?: string; sort?: PartSort } | null;

interface Format {
	name: string;
	ext: string;
	sort: PartSort;
	/** Bytes that are always there, and how far from the start. */
	sign: string;
	back?: number;
	/** Which two of them to look for first. Those that are rare are the fastest. */
	key?: number;
	/** Too few or too common bytes to trust them alone, where a file is cut short. */
	weak?: boolean;
	/** What's in it as a piece of it, such as the next block of the same kind. */
	pieces?: string[];
	/** Checks it, and finds its end. */
	read?: (file: Reader, at: number) => Found;
}

const pad = (size: number, to: number) => Math.ceil(size / to) * to;
const isPower = (number: number) => number > 0 && Number.isInteger(Math.log2(number));

function png(file: Reader, at: number): Found {
	if (file.text(at + 8, 8) !== '\0\0\0\rIHDR') return null;
	for (let p = at + 8; ;) {
		const type = file.text(p + 4, 4);
		if (!/^[A-Za-z]{4}$/.test(type)) return { least: p - at };
		p += 12 + file.big(p, 4);
		if (type === 'IEND') return { end: p };
	}
}

function jpeg(file: Reader, at: number): Found {
	let scans = 0;
	for (let p = at + 2, marks = 0; ; marks++) {
		// It can break off, but not before it's clear what it is.
		if (marks > 2 && p + 4 > file.size) return scans && p + 2 <= file.size && file.text(p, 2) === '\xff\xd9' ? { end: p + 2 } : { least: 1 };
		const [first, kind] = file.bytes(p, 2) as unknown as [number, number];
		if (first !== 0xff || kind < 0xc0 || kind === 0xd8) return scans ? { end: p } : null;
		if (kind === 0xff) {
			p++;
			continue;
		}
		if (kind === 0xd9) return scans ? { end: p + 2 } : null;
		if (kind >= 0xd0 && kind < 0xd8) return null;
		p += 2 + file.big(p + 2, 2);
		if (kind !== 0xda) continue;
		scans++;
		// Inside the picture, FF is followed by 00 or a restart mark.
		const next = (bytes: Uint8Array, from: number) => {
			for (let i = bytes.indexOf(0xff); i >= 0 && i + 1 < bytes.length; i = bytes.indexOf(0xff, i + 1)) {
				const mark = bytes[i + 1]!;
				if (mark && mark !== 0xff && (mark < 0xd0 || mark > 0xd7)) return from + i;
			}
			return undefined;
		};
		try {
			p = file.scan(p, next);
		} catch (error) {
			if (error instanceof Short) return { least: 1 };
			throw error;
		}
	}
}

function gif(file: Reader, at: number): Found {
	const colours = (flags: number) => (flags & 0x80 ? 6 << (flags & 7) : 0);
	let p = at + 13 + colours(file.big(at + 10, 1));
	const blocks = () => {
		for (let size = -1; size;) p += 1 + (size = file.big(p, 1));
	};
	for (;;) {
		const kind = file.big(p++, 1);
		if (kind === 0x3b) return { end: p };
		if (kind === 0x21) p++;
		else if (kind === 0x2c) p += 10 + colours(file.big(p + 8, 1));
		else return { least: p - 1 - at };
		blocks();
	}
}

function bmp(file: Reader, at: number): Found {
	const [size, zero, start, header] = [2, 6, 10, 14].map((o) => file.little(at + o, 4)) as [number, number, number, number];
	const fits = !zero && [12, 40, 52, 56, 64, 108, 124].includes(header) && start >= 14 + header && start < 5000 && size > start;
	const o = header === 12 ? 22 : 26;
	return fits && file.little(at + o, 2) === 1 && [1, 2, 4, 8, 16, 24, 32].includes(file.little(at + o + 2, 2)) ? { end: at + size } : null;
}

/** RIFF, and AIFF with its bytes the other way round. */
function riff(file: Reader, at: number): Found {
	const big = file.text(at, 1) === 'F';
	const size = (big ? file.big(at + 4, 4) : file.little(at + 4, 4)) + 8;
	const kinds: Record<string, Found> = big
		? { AIFF: { name: 'AIFF', ext: 'aiff' }, AIFC: { name: 'AIFF', ext: 'aifc' } }
		: { WAVE: { name: 'WAV', ext: 'wav' }, WEBP: { name: 'WebP', ext: 'webp', sort: 'picture' }, 'AVI ': { name: 'AVI', ext: 'avi', sort: 'video' }, RMID: { name: 'MIDI (RIFF)', ext: 'rmi' }, ACON: { name: 'ANI', ext: 'ani', sort: 'picture' } };
	const kind = kinds[file.text(at + 8, 4)];
	return kind && size >= 20 ? { ...kind, end: at + size + (size % 2 && at + size < file.size ? 1 : 0) } : null;
}

function psd(file: Reader, at: number): Found {
	const [channels, height, width, depth] = [file.big(at + 12, 2), file.big(at + 14, 4), file.big(at + 18, 4), file.big(at + 22, 2)];
	if (file.text(at + 4, 8) !== '\0\x01\0\0\0\0\0\0' || !channels || channels > 56 || ![1, 8, 16, 32].includes(depth)) return null;
	let p = at + 26;
	for (let i = 0; i < 3; i++) p += 4 + file.big(p, 4);
	const packing = file.big(p, 2);
	if (!packing) return { end: p + 2 + channels * height * Math.ceil((width * depth) / 8) };
	if (packing > 1) return { least: p - at };
	const rows = file.bytes(p + 2, channels * height * 2);
	let size = 0;
	for (let i = 0; i < rows.length; i += 2) size += rows[i]! * 256 + rows[i + 1]!;
	return { end: p + 2 + rows.length + size };
}

const TIFF_SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

function tiff(file: Reader, at: number): Found {
	const number = (p: number, length: number) => (file.text(at, 1) === 'I' ? file.little(p, length) : file.big(p, length));
	let end = at + 8;
	const directories = [number(at + 4, 4)];
	let wide = false;
	for (let i = 0; i < directories.length && i < 64; i++) {
		const start = at + directories[i]!;
		const count = number(start, 2);
		if (directories[i]! < 8 || !count || count > 500) return i ? { least: end - at } : null;
		const data: Record<number, number[]> = {};
		for (let p = start + 2; p < start + 2 + count * 12; p += 12) {
			const [tag, type, much] = [number(p, 2), number(p + 2, 2), number(p + 4, 4)];
			const size = TIFF_SIZES[type];
			if (!size) return i ? { least: end - at } : null;
			wide ||= tag === 256;
			const from = size * much > 4 ? at + number(p + 8, 4) : p + 8;
			end = Math.max(end, from + size * much);
			if ([273, 279, 324, 325, 330, 513, 514, 34665].includes(tag) && much < 100_000) data[tag] = Array.from({ length: much }, (_, k) => number(from + k * size, size));
		}
		// A photo's details are written like this too, but without a width they aren't a picture.
		if (!i && !wide) return null;
		end = Math.max(end, start + 6 + count * 12);
		for (const [starts, sizes] of [[273, 279], [324, 325], [513, 514]] as const) data[starts]?.forEach((from, k) => (end = Math.max(end, at + from + (data[sizes]?.[k] ?? 0))));
		const next = number(start + 2 + count * 12, 4);
		for (const other of [...(data[330] ?? []), ...(data[34665] ?? []), next]) if (other && !directories.includes(other)) directories.push(other);
	}
	return file.text(at + 8, 2) === 'CR' ? { end, name: 'CR2', ext: 'cr2' } : { end };
}

function icon(file: Reader, at: number): Found {
	const count = file.little(at + 4, 2);
	if (!count || count > 64) return null;
	let end = 0;
	for (let i = 0; i < count; i++) {
		const entry = at + 6 + i * 16;
		const [size, start] = [file.little(entry + 8, 4), file.little(entry + 12, 4)];
		if (file.big(entry + 3, 1) || start < 6 + count * 16 || !size || !['\x28\0\0\0', '\x89PNG'].includes(file.text(at + start, 4))) return null;
		end = Math.max(end, at + start + size);
	}
	return { end };
}

/** MP4, QuickTime, HEIC, AVIF, JPEG 2000 and JPEG XL are boxes, each with its size. */
function boxes(file: Reader, at: number): Found {
	const first = file.big(at, 4);
	const type = file.text(at + 4, 4);
	const brand = file.text(at + 8, 4);
	// JPEG 2000 and JPEG XL have such a box too, after one of their own.
	if (/^j[px]/.test(brand)) return null;
	if (type === 'ftyp' ? first < 16 || first > 4096 || !/^[\x20-\x7e]{4}$/.test(brand) : first !== 12) return null;
	let p = at;
	let open = false;
	while (p < file.size) {
		// Whatever comes next may be too short to be a box.
		if (p + 8 > file.size || !/^(ftyp|styp|moov|mdat|free|skip|wide|pnot|udta|uuid|meta|moof|mfra|sidx|ssix|prft|emsg|idat|jP {2}|jp2[hci]|JXL |jxl[cpi]|Exif|xml |jbrd|brob|jumb)$/.test(file.text(p + 4, 4))) break;
		const size = file.big(p, 4);
		if (size > 1 && size < 8) break;
		// The last one can go up to the end of the file, wherever that is.
		open = !size;
		if (open) break;
		const length = size === 1 ? file.big(p + 8, 8) : size;
		if (size === 1 && length < 16) break;
		p += length;
	}
	const kinds: [RegExp, string, string, PartSort][] = [
		[/^(hei[cxms]|hev[cmxs]|mif1|msf1)/, 'HEIC', 'heic', 'picture'], [/^avi[fs]/, 'AVIF', 'avif', 'picture'], [/^qt/, 'MOV', 'mov', 'video'], [/^M4[AB]/, 'M4A', 'm4a', 'sound'],
		[/^3g/, '3GP', '3gp', 'video'], [/^crx/, 'CR3', 'cr3', 'picture']
	];
	const [, name, ext, sort] = type === 'JXL ' ? [0, 'JPEG XL', 'jxl', 'picture' as const] : type === 'ftyp' ? (kinds.find(([test]) => test.test(brand)) ?? [0, 'MP4', 'mp4', 'video' as const]) : [0, 'JPEG 2000', 'jp2', 'picture' as const];
	return { ...(open ? { least: p + 8 - at } : { end: p }), name, ext, sort };
}

function sevenZip(file: Reader, at: number): Found {
	return crc32(file.bytes(at + 12, 20)) === file.little(at + 8, 4) ? { end: at + 32 + file.little(at + 12, 8) + file.little(at + 20, 8) } : null;
}

function rar(file: Reader, at: number): Found {
	let p = at + 7;
	if (file.big(at + 6, 1) === 1) {
		// Numbers of any length, seven bits at a time.
		const number = () => {
			for (let sum = 0, by = 1; ; by *= 128) {
				const byte = file.big(p++, 1);
				sum += (byte & 127) * by;
				if (byte < 128) return sum;
			}
		};
		for (p++; ;) {
			p += 4;
			const size = number();
			const start = p;
			const type = number();
			const flags = number();
			// From here on everything may be encrypted.
			if (type < 1 || type > 5 || type === 4 || !size) return { least: start - at };
			if (flags & 1) number();
			const data = flags & 2 ? number() : 0;
			p = start + size + data;
			if (type === 5) return { end: p };
		}
	}
	for (; p + 7 <= file.size;) {
		const [type, flags, size] = [file.big(p + 2, 1), file.little(p + 3, 2), file.little(p + 5, 2)];
		if (type < 0x72 || type > 0x7b || size < 7) break;
		const data = flags & 0x8000 ? file.little(p + 7, 4) + (type === 0x74 && flags & 0x100 ? file.little(p + 32, 4) * 2 ** 32 : 0) : 0;
		p += size + data;
		if (type === 0x7b) break;
		if (type === 0x73 && flags & 0x80) return { least: p - at };
	}
	return p > at + 7 ? { end: p } : null;
}

function gzip(file: Reader, at: number): Found {
	const [flags, , , , , extra, system] = file.bytes(at + 3, 8) as unknown as number[];
	if (flags! >= 32 || ![0, 2, 4].includes(extra!) || (system! > 13 && system !== 255)) return null;
	// Programs that write such files have the same first bytes in them.
	let size = 0;
	try {
		new Gunzip((chunk) => (size += chunk.length)).push(file.bytes(at, Math.min(16_384, file.size - at)));
	} catch {
		// Something else may follow.
	}
	return size ? {} : null;
}

function xz(file: Reader, at: number): Found {
	const flags = file.bytes(at + 6, 2);
	if (crc32(flags) !== file.little(at + 8, 4)) return null;
	return {
		end: file.scan(at + 12, (bytes, from) => {
			for (let i = bytes.indexOf(0x59); i >= 0; i = bytes.indexOf(0x59, i + 1)) {
				if (bytes[i + 1] !== 0x5a || bytes[i - 1] !== flags[1] || bytes[i - 2] !== flags[0] || i < 10) continue;
				if (crc32(bytes.subarray(i - 6, i)) === (bytes[i - 10]! | (bytes[i - 9]! << 8) | (bytes[i - 8]! << 16) | (bytes[i - 7]! << 24)) >>> 0) return from + i + 2;
			}
			return undefined;
		})
	};
}

function zstd(file: Reader, at: number): Found {
	const flags = file.big(at + 4, 1);
	if (flags & 8) return null;
	const single = (flags >> 5) & 1;
	for (let p = at + 6 - single + [0, 1, 2, 4][flags & 3]! + [single, 2, 4, 8][flags >> 6]!; ;) {
		const block = file.little(p, 3);
		const type = (block >> 1) & 3;
		if (type === 3) return null;
		p += 3 + (type === 1 ? 1 : block >> 3);
		if (block & 1) return { end: p + (flags & 4 ? 4 : 0) };
	}
}

function lz4(file: Reader, at: number): Found {
	const [flags, size] = file.bytes(at + 4, 2) as unknown as [number, number];
	if (flags >> 6 !== 1 || flags & 2 || size & 0x8f || size < 0x40) return null;
	for (let p = at + 7 + (flags & 8) + (flags & 1 ? 4 : 0); ;) {
		const block = file.little(p, 4) % 2 ** 31;
		p += 4 + block + (block && flags & 16 ? 4 : 0);
		if (!block) return { end: p + (flags & 4 ? 4 : 0) };
	}
}

function lzma(file: Reader, at: number): Found {
	const [dictionary, size] = [file.little(at + 1, 4), file.little(at + 5, 8)];
	return dictionary >= 2 ** 16 && dictionary <= 2 ** 28 && (isPower(dictionary) || isPower(dictionary / 3)) && (size >= 2 ** 64 - 2048 || (size && size < 2 ** 36)) && !file.big(at + 13, 1) ? {} : null;
}

function tar(file: Reader, at: number): Found {
	const octal = (p: number, length: number) => parseInt(file.text(p, length).replace(/[\0 ]+$/, '').trim() || '0', 8);
	const blank = (p: number, length: number) => p + length <= file.size && file.bytes(p, length).every((byte) => !byte);
	let p = at;
	for (; p + 512 <= file.size && file.text(p + 257, 5) === 'ustar'; ) {
		const head = file.bytes(p, 512);
		const sum = head.reduce((all, byte, i) => all + (i >= 148 && i < 156 ? 32 : byte), 0);
		if (sum !== octal(p + 148, 8)) break;
		p += 512 + pad(head[124]! & 128 ? file.big(p + 128, 8) : octal(p + 124, 12), 512);
	}
	if (p === at) return null;
	if (!blank(p, 512)) return { end: p };
	// It ends with empty blocks, often many of them.
	const full = at + pad(p + 1024 - at, 10_240);
	return { end: blank(p, full - p) ? full : blank(p, 1024) ? p + 1024 : p + 512 };
}

function cpio(file: Reader, at: number): Found {
	const start = at;
	for (let last = false; !last;) {
		// The older kind has shorter numbers, with the digits 0 to 7, and no gaps.
		const old = file.text(at + 5, 1) === '7';
		const head = file.text(at, old ? 76 : 110);
		if (!(old ? /^070707[0-7]{70}$/ : /^07070[12][\da-f]{104}$/i).test(head)) return at > start ? { end: at } : null;
		const [size, letters] = old ? [parseInt(head.slice(65), 8), parseInt(head.slice(59, 65), 8)] : [parseInt(head.slice(54, 62), 16), parseInt(head.slice(94, 102), 16)];
		if (letters > 4096) return null;
		last = file.text(at + head.length, letters) === 'TRAILER!!!\0';
		const step = old ? 1 : 4;
		at = start + pad(pad(at - start + head.length + letters, step) + size, step);
	}
	const full = start + pad(at - start, 512);
	return { end: full <= file.size && file.bytes(at, full - at).every((byte) => !byte) ? full : at };
}

function ar(file: Reader, at: number): Found {
	let p = at + 8;
	while (p + 60 <= file.size && file.text(p + 58, 2) === '`\n') {
		const size = parseInt(file.text(p + 48, 10), 10) || 0;
		p += 60 + size + (size % 2);
	}
	if (p === at + 8) return null;
	return file.text(at + 8, 13) === 'debian-binary' ? { end: Math.min(p, file.size), name: 'DEB', ext: 'deb' } : { end: Math.min(p, file.size) };
}

function iso(file: Reader, at: number): Found {
	const [blocks, size] = [file.little(at + 32_848, 4), file.little(at + 32_896, 2)];
	return file.big(at + 32_768, 1) === 1 && isPower(size) && size >= 512 && blocks ? { end: at + blocks * size } : null;
}

function elf(file: Reader, at: number): Found {
	const [size, order, version] = file.bytes(at + 4, 3) as unknown as [number, number, number];
	if (size < 1 || size > 2 || order < 1 || order > 2 || version !== 1) return null;
	const number = (p: number, length: number) => (order === 1 ? file.little(at + p, length) : file.big(at + p, length));
	const wide = size === 2;
	const long = wide ? 8 : 4;
	if (number(20, 4) !== 1) return null;
	const [segments, sections] = [number(wide ? 32 : 28, long), number(wide ? 40 : 32, long)];
	const [segmentSize, segmentCount, sectionSize, sectionCount] = [0, 2, 4, 6].map((o) => number((wide ? 54 : 42) + o, 2)) as [number, number, number, number];
	let end = Math.max(wide ? 64 : 52, segments + segmentSize * segmentCount, sections + sectionSize * sectionCount);
	for (let i = 0, p = segments; i < segmentCount; i++, p += segmentSize) end = Math.max(end, number(p + (wide ? 8 : 4), long) + number(p + (wide ? 32 : 16), long));
	for (let i = 0, p = sections; i < sectionCount; i++, p += sectionSize) if (number(p + 4, 4) !== 8) end = Math.max(end, number(p + (wide ? 24 : 16), long) + number(p + (wide ? 32 : 20), long));
	return { end: at + end };
}

/** Programs for Windows. Older ones for DOS have only the first two letters, which are everywhere. */
function pe(file: Reader, at: number): Found {
	const header = file.little(at + 60, 4);
	if (header > 0x10000 || file.text(at + header, 4) !== 'PE\0\0') return null;
	const p = at + header;
	const [sections, optional, flags] = [file.little(p + 6, 2), file.little(p + 20, 2), file.little(p + 22, 2)];
	let end = optional >= 64 ? file.little(p + 84, 4) : 0;
	for (let i = 0; i < sections; i++) {
		const entry = p + 24 + optional + i * 40;
		const size = file.little(entry + 16, 4);
		if (size) end = Math.max(end, size + file.little(entry + 20, 4));
	}
	// A signature comes after the last section.
	const signature = p + 24 + (file.little(p + 24, 2) === 0x20b ? 144 : 128);
	if (optional >= 168) end = Math.max(end, file.little(signature, 4) + file.little(signature + 4, 4));
	return { end: at + end, name: flags & 0x2000 ? 'PE (DLL)' : 'PE (EXE)' };
}

const PROCESSORS = [1, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 18];

function machO(file: Reader, at: number): Found {
	const sign = file.big(at, 4);
	const little = sign % 256 === 0xfe;
	const number = (p: number, length: number) => (little ? file.little(p, length) : file.big(p, length));
	const wide = (little ? sign >>> 24 : sign % 256) === 0xcf;
	const count = number(at + 16, 4);
	if (!PROCESSORS.includes(number(at + 4, 4) % 2 ** 24) || number(at + 12, 4) > 15 || !count || count > 10_000) return null;
	let end = 32 + number(at + 20, 4);
	for (let i = 0, p = at + (wide ? 32 : 28); i < count; i++) {
		const kind = number(p, 4);
		if (kind === 1) end = Math.max(end, number(p + 32, 4) + number(p + 36, 4));
		else if (kind === 0x19) end = Math.max(end, number(p + 40, 8) + number(p + 48, 8));
		else if (kind === 2) end = Math.max(end, number(p + 16, 4) + number(p + 20, 4));
		else if (kind === 0x1d) end = Math.max(end, number(p + 8, 4) + number(p + 12, 4));
		p += Math.max(8, number(p + 4, 4));
	}
	return { end: at + end };
}

/** Java classes and macOS programs for several processors begin alike. */
function cafe(file: Reader, at: number): Found {
	const count = file.big(at + 4, 4);
	if (count && count < 20) {
		let end = 0;
		for (let p = at + 8; p < at + 8 + count * 20; p += 20) {
			if (!PROCESSORS.includes(file.big(p, 4) % 2 ** 24)) return null;
			end = Math.max(end, file.big(p + 8, 4) + file.big(p + 12, 4));
		}
		return { end: at + end, name: 'Mach-O' };
	}
	const [minor, major, tag] = [count >>> 16, count % 65536, file.big(at + 10, 1)];
	return major >= 45 && major < 90 && (minor < 4 || minor === 65535) && file.big(at + 8, 2) > 1 && tag && tag < 21 ? {} : null;
}

/** By their number, which place the sections have. */
const WASM_ORDER = [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 11, 6];

function wasm(file: Reader, at: number): Found {
	let last = 0;
	for (let p = at + 8; ;) {
		if (p === file.size) return { end: p };
		const id = file.big(p, 1);
		const place = WASM_ORDER[id] ?? 0;
		let size = 0;
		let q = p + 1;
		for (let by = 1; q < p + 6; by *= 128) {
			const byte = file.big(q++, 1);
			size += (byte & 127) * by;
			if (byte < 128) break;
		}
		// Each kind comes once, in a fixed order. Only those with a name can be anywhere.
		if (id > 13 || !size || q + size > file.size || (id && place <= last)) return { end: p };
		if (id) last = place;
		p = q + size;
	}
}

function ole(file: Reader, at: number): Found {
	const size = 2 ** file.little(at + 30, 2);
	const tables = file.little(at + 44, 4);
	if ((size !== 512 && size !== 4096) || !tables) return null;
	const sector = (n: number) => at + (n + 1) * size;
	const last = tables - 1;
	let p = at + 76 + last * 4;
	if (last >= 109) {
		const each = size / 4 - 1;
		let list = file.little(at + 68, 4);
		for (let i = Math.floor((last - 109) / each); i > 0; i--) list = file.little(sector(list) + each * 4, 4);
		p = sector(list) + ((last - 109) % each) * 4;
	}
	// The last table that says which sectors are in use.
	const table = file.bytes(sector(file.little(p, 4)), size);
	let used = table.length - 4;
	while (used >= 0 && table.subarray(used, used + 4).every((byte) => byte === 255)) used -= 4;
	return used < 0 ? { least: size } : { end: sector((last * size) / 4 + used / 4 + 1) };
}

function rtf(file: Reader, at: number): Found {
	let depth = 0;
	let skip = false;
	return {
		end: file.scan(at, (bytes, from) => {
			for (let i = 0; i < bytes.length; i++) {
				const byte = bytes[i];
				if (skip) skip = false;
				else if (byte === 0x5c) skip = true;
				else if (byte === 0x7b) depth++;
				else if (byte === 0x7d && !--depth) return from + i + 1;
			}
			return undefined;
		}, 0)
	};
}

const RATES = [44100, 48000, 32000];
const SPEEDS = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];

function mp3(file: Reader, at: number): Found {
	let p = at;
	const tagged = file.text(at, 3) === 'ID3';
	if (tagged) {
		const [version, revision, flags, ...size] = file.bytes(at + 3, 7) as unknown as [number, number, number, number, number, number, number];
		if (version < 2 || version > 4 || revision === 255 || flags & 15 || size.some((byte) => byte > 127)) return null;
		p += 10 + size.reduce((sum, byte) => sum * 128 + byte, 0) + (flags & 16 ? 10 : 0);
	}
	const start = p;
	let frames = 0;
	for (; p + 4 <= file.size; frames++) {
		const [sync, kind, rate] = file.bytes(p, 3) as unknown as [number, number, number];
		const [version, speed, hertz] = [(kind >> 3) & 3, rate >> 4, (rate >> 2) & 3];
		if (sync !== 255 || (kind & 0xe6) !== 0xe2 || version === 1 || !speed || speed === 15 || hertz === 3) break;
		const old = version !== 3;
		p += Math.floor(((old ? 72 : 144) * SPEEDS[old ? 1 : 0]![speed]! * 1000) / (RATES[hertz]! / (version === 3 ? 1 : version === 2 ? 2 : 4))) + ((rate >> 1) & 1);
	}
	if (tagged ? !frames : frames < 8) return tagged ? { least: start - at } : null;
	if (p + 128 <= file.size && file.text(p, 3) === 'TAG') p += 128;
	return { end: Math.min(p, file.size) };
}

function flac(file: Reader, at: number): Found {
	if (![0, 128].includes(file.big(at + 4, 1)) || file.big(at + 5, 3) !== 34) return null;
	for (let p = at + 4; ;) {
		const kind = file.big(p, 1);
		p += 4 + file.big(p + 1, 3);
		if (kind & 128) return { least: p - at };
	}
}

function ogg(file: Reader, at: number): Found {
	let p = at;
	for (; p + 27 <= file.size && file.text(p, 5) === 'OggS\0';) {
		const count = file.big(p + 26, 1);
		p += 27 + count + file.bytes(p + 27, count).reduce((sum, size) => sum + size, 0);
	}
	if (p === at) return null;
	return /theora/.test(file.text(at, Math.min(64, p - at))) ? { end: p, ext: 'ogv', sort: 'video' } : { end: p };
}

function midi(file: Reader, at: number): Found {
	let p = at + 14;
	for (let i = file.big(at + 10, 2); i > 0; i--) {
		if (file.text(p, 4) !== 'MTrk') return p > at + 14 ? { end: p } : null;
		p += 8 + file.big(p + 4, 4);
	}
	return { end: p };
}

function matroska(file: Reader, at: number): Found {
	/** A size, whose first byte tells how long it is. All ones means it isn't known. */
	const size = (p: number): [size: number, next: number] => {
		const first = file.big(p, 1);
		const length = Math.clz32(first) - 23;
		const value = length > 8 ? Infinity : (first & (0xff >> length)) * 256 ** (length - 1) + (length > 1 ? file.big(p + 1, length - 1) : 0);
		return [value >= 2 ** (7 * length) - 1 ? Infinity : value, p + length];
	};
	const [head, start] = size(at + 4);
	if (head > 4096) return null;
	const kind = file.text(start, head).includes('webm') ? { name: 'WebM', ext: 'webm' } : {};
	if (file.big(start + head, 4) !== 0x18538067) return null;
	const [length, data] = size(start + head + 4);
	return length === Infinity ? { ...kind, least: data - at } : { ...kind, end: data + length };
}

function sfnt(file: Reader, at: number, base = at): Found {
	const count = file.big(at + 4, 2);
	const power = Math.floor(Math.log2(count || 1));
	if (count < 4 || count > 64 || file.big(at + 6, 2) !== 16 << power || file.big(at + 8, 2) !== power) return null;
	let end = 0;
	for (let p = at + 12; p < at + 12 + count * 16; p += 16) {
		if (!/^[\x20-\x7e]{4}$/.test(file.text(p, 4))) return null;
		end = Math.max(end, file.big(p + 8, 4) + file.big(p + 12, 4));
	}
	return { end: Math.min(base + pad(end, 4), Math.max(file.size, base + end)) };
}

function fonts(file: Reader, at: number): Found {
	const count = file.big(at + 8, 4);
	if (!count || count > 256) return null;
	let end = 0;
	for (let i = 0; i < count; i++) end = Math.max(end, sfnt(file, at + file.big(at + 12 + i * 4, 4), at)?.end ?? 0);
	return end ? { end } : null;
}

const woff = (file: Reader, at: number): Found => (['\0\x01\0\0', 'OTTO', 'true', 'ttcf'].includes(file.text(at + 4, 4)) && !file.big(at + 14, 2) ? { end: at + file.big(at + 8, 4) } : null);

function pcap(file: Reader, at: number): Found {
	const little = file.big(at, 1) !== 0xa1;
	const number = (p: number, length: number) => (little ? file.little(p, length) : file.big(p, length));
	if (number(at + 4, 2) !== 2 || number(at + 6, 2) !== 4) return null;
	let p = at + 24;
	for (; p + 16 <= file.size;) {
		const [kept, whole] = [number(p + 8, 4), number(p + 12, 4)];
		if (kept > 262_144 || kept > whole || p + 16 + kept > file.size) break;
		p += 16 + kept;
	}
	return { end: p };
}

function pcapng(file: Reader, at: number): Found {
	const order = file.big(at + 8, 4);
	if (order !== 0x1a2b3c4d && order !== 0x4d3c2b1a) return null;
	const number = (p: number) => (order === 0x4d3c2b1a ? file.little(p, 4) : file.big(p, 4));
	let p = at;
	for (; p + 12 <= file.size;) {
		const size = number(p + 4);
		if (size < 12 || size % 4 || p + size > file.size || number(p + size - 4) !== size) break;
		p += size;
	}
	return p > at ? { end: p } : null;
}

function sqlite(file: Reader, at: number): Found {
	const size = file.big(at + 16, 2);
	const pages = file.big(at + 28, 4);
	return !isPower(size) ? null : pages ? { end: at + (size === 1 ? 65536 : size) * pages } : {};
}

/** Certificates and keys: a list whose first parts tell what it is. */
function der(file: Reader, at: number): Found {
	const long = file.big(at + 1, 1) - 128;
	const inside = file.text(at + 2 + long, 48);
	const end = at + 2 + long + file.big(at + 2, long);
	if (/^0(?:\x81[^]|\x82[^]{2})(?:\xa0\x03\x02\x01[\0-\x02])?\x02[\x01-\x15][^]{1,21}?0[\x05-\x41]\x06[\x03-\x09][\x2a\x2b]/.test(inside)) return { end, name: 'X.509', ext: 'der' };
	if (/^\x02\x01\0(\x02\x82|0[\x0b-\x1f]\x06[\x07-\x09]\x2a\x86\x48[\x86\xce])/.test(inside)) return { end, name: 'DER (PRIVATE KEY)', ext: 'der' };
	if (/^\x02\x01\x030\x82[^]{2}\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x07/.test(inside)) return { end, name: 'PKCS #12', ext: 'p12' };
	if (/^\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x07\x02/.test(inside)) return { end, name: 'PKCS #7', ext: 'p7b' };
	return null;
}

function pem(file: Reader, at: number): Found {
	const label = /^-----BEGIN ([A-Z0-9 ]{3,40})-----/.exec(file.text(at, Math.min(64, file.size - at)))?.[1];
	if (!label) return null;
	const text = file.text(at, Math.min(32_768, file.size - at));
	const line = `-----END ${label}-----`;
	const end = text.indexOf(line);
	return end < 0 ? null : { end: at + end + line.length + (/^\r?\n/.exec(text.slice(end + line.length))?.[0].length ?? 0), name: `PEM (${label})` };
}

/** A disk with the older kind of list of its parts. */
function mbr(file: Reader, at: number): Found {
	let end = 0;
	for (let p = at + 446; p < at + 510; p += 16) {
		const [state, type, start, size] = [file.big(p, 1), file.big(p + 4, 1), file.little(p + 8, 4), file.little(p + 12, 4)];
		if (!type && !start && !size) continue;
		if (state & 127 || !type || !start || !size) return null;
		// The newer kind has one of these too, which covers all of it.
		if (type === 0xee) return null;
		end = Math.max(end, start + size);
	}
	return end ? { end: at + end * 512 } : null;
}

/** Where a disk or a part of one starts, for the kinds that say how large they are. */
function disk(name: 'NTFS' | 'exFAT' | 'FAT') {
	return (file: Reader, at: number): Found => {
		if (file.text(at + 510, 2) !== '\x55\xaa') return null;
		if (name === 'exFAT') return { end: at + file.little(at + 72, 8) * 2 ** file.big(at + 108, 1) };
		const size = file.little(at + 11, 2);
		if (!isPower(size) || size < 512 || size > 4096) return null;
		if (name === 'NTFS') return { end: at + (file.little(at + 40, 8) + 1) * size };
		return { end: at + (file.little(at + 19, 2) || file.little(at + 32, 4)) * size };
	};
}

function ext(file: Reader, at: number): Found {
	const p = at + 1024;
	const [inodes, blocks, first, power, perGroup] = [0, 4, 20, 24, 32].map((o) => file.little(p + o, 4)) as [number, number, number, number, number];
	const features = file.little(p + 96, 4);
	if (!inodes || !blocks || first > 1 || power > 6 || perGroup < 8 || perGroup % 8 || perGroup > 8192 << power || file.little(p + 76, 4) > 1 || ![1, 2, 4].includes(file.little(p + 58, 2))) return null;
	return { end: at + (blocks + (features & 0x80 ? file.little(p + 336, 4) * 2 ** 32 : 0)) * (1024 << power), name: features & 0x40 ? 'ext4' : file.little(p + 92, 4) & 4 ? 'ext3' : 'ext2' };
}

const text = (file: Reader, at: number, sign: string) => file.text(at, sign.length) === sign;

const formats: Format[] = [
	{ name: 'PNG', ext: 'png', sort: 'picture', sign: '\x89PNG\r\n\x1a\n', read: png },
	{ name: 'JPEG', ext: 'jpg', sort: 'picture', sign: '\xff\xd8\xff', read: jpeg },
	{ name: 'GIF', ext: 'gif', sort: 'picture', sign: 'GIF87a', read: gif },
	{ name: 'GIF', ext: 'gif', sort: 'picture', sign: 'GIF89a', read: gif },
	{ name: 'BMP', ext: 'bmp', sort: 'picture', sign: 'BM', read: bmp },
	{ name: 'TIFF', ext: 'tif', sort: 'picture', sign: 'II*\0', read: tiff },
	{ name: 'TIFF', ext: 'tif', sort: 'picture', sign: 'MM\0*', read: tiff },
	{ name: 'PSD', ext: 'psd', sort: 'picture', sign: '8BPS', read: psd },
	{ name: 'ICO', ext: 'ico', sort: 'picture', sign: '\0\0\x01\0', key: 1, weak: true, read: icon },
	{ name: 'MP4', ext: 'mp4', sort: 'video', sign: 'ftyp', back: 4, read: boxes },
	{ name: 'JPEG 2000', ext: 'jp2', sort: 'picture', sign: 'jP  \r\n\x87\n', back: 4, read: boxes },
	{ name: 'JPEG XL', ext: 'jxl', sort: 'picture', sign: 'JXL \r\n\x87\n', back: 4, read: boxes },
	{ name: 'WAV', ext: 'wav', sort: 'sound', sign: 'RIFF', read: riff },
	{ name: 'AIFF', ext: 'aiff', sort: 'sound', sign: 'FORM', read: riff },
	{ name: 'MP3', ext: 'mp3', sort: 'sound', sign: 'ID3', read: mp3, pieces: ['MP3'] },
	...['\xfb', '\xfa', '\xf3', '\xf2'].map((kind): Format => ({ name: 'MP3', ext: 'mp3', sort: 'sound', sign: `\xff${kind}`, read: mp3, pieces: ['MP3'] })),
	{ name: 'FLAC', ext: 'flac', sort: 'sound', sign: 'fLaC', read: flac },
	{ name: 'Ogg', ext: 'ogg', sort: 'sound', sign: 'OggS\0', read: ogg, pieces: ['Ogg'] },
	{ name: 'MIDI', ext: 'mid', sort: 'sound', sign: 'MThd\0\0\0\x06', read: midi },
	{ name: 'Matroska', ext: 'mkv', sort: 'video', sign: '\x1aE\xdf\xa3', read: matroska },
	{ name: 'PDF', ext: 'pdf', sort: 'document', sign: '%PDF-', read: (file, at) => (/^\d\.\d/.test(file.text(at + 5, 3)) ? {} : null) },
	{ name: 'OLE', ext: 'ole', sort: 'document', sign: '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', read: ole },
	{ name: 'RTF', ext: 'rtf', sort: 'document', sign: '{\\rtf', read: rtf },
	{ name: '7z', ext: '7z', sort: 'archive', sign: '7z\xbc\xaf\x27\x1c\0', read: sevenZip },
	{ name: 'RAR', ext: 'rar', sort: 'archive', sign: 'Rar!\x1a\x07\0', read: rar },
	{ name: 'RAR', ext: 'rar', sort: 'archive', sign: 'Rar!\x1a\x07\x01\0', read: rar },
	{ name: 'gzip', ext: 'gz', sort: 'archive', sign: '\x1f\x8b\x08', read: gzip },
	{ name: 'bzip2', ext: 'bz2', sort: 'archive', sign: 'BZh', read: (file, at) => (/^[1-9]1AY&SY$/.test(file.text(at + 3, 7)) ? {} : null) },
	{ name: 'xz', ext: 'xz', sort: 'archive', sign: '\xfd7zXZ\0', read: xz },
	{ name: 'Zstandard', ext: 'zst', sort: 'archive', sign: '\x28\xb5\x2f\xfd', read: zstd },
	{ name: 'LZ4', ext: 'lz4', sort: 'archive', sign: '\x04\x22\x4d\x18', read: lz4 },
	{ name: 'LZMA', ext: 'lzma', sort: 'archive', sign: '\x5d\0\0', read: lzma },
	{ name: 'TAR', ext: 'tar', sort: 'archive', sign: 'ustar', back: 257, read: tar, pieces: ['TAR'] },
	{ name: 'CPIO', ext: 'cpio', sort: 'archive', sign: '07070', weak: true, read: cpio, pieces: ['CPIO'] },
	{ name: 'AR', ext: 'a', sort: 'archive', sign: '!<arch>\n', read: ar },
	{ name: 'CAB', ext: 'cab', sort: 'archive', sign: 'MSCF\0\0\0\0', read: (file, at) => (file.little(at + 24, 2) === 0x103 ? { end: at + file.little(at + 8, 4) } : null) },
	{ name: 'RPM', ext: 'rpm', sort: 'archive', sign: '\xed\xab\xee\xdb', read: (file, at) => ([3, 4].includes(file.big(at + 4, 1)) ? { least: 96 } : null) },
	{ name: 'ELF', ext: 'bin', sort: 'program', sign: '\x7fELF', read: elf },
	{ name: 'PE (EXE)', ext: 'bin', sort: 'program', sign: 'MZ', read: pe },
	...['\xcf\xfa\xed\xfe', '\xce\xfa\xed\xfe', '\xfe\xed\xfa\xcf', '\xfe\xed\xfa\xce'].map((sign): Format => ({ name: 'Mach-O', ext: 'bin', sort: 'program', sign, read: machO })),
	{ name: 'Java class', ext: 'bin', sort: 'program', sign: '\xca\xfe\xba\xbe', read: cafe },
	{ name: 'WebAssembly', ext: 'wasm', sort: 'program', sign: '\0asm\x01\0\0\0', read: wasm },
	{ name: 'DEX', ext: 'bin', sort: 'program', sign: 'dex\n0', read: (file, at) => (file.little(at + 40, 4) === 0x12345678 ? { end: at + file.little(at + 32, 4) } : null) },
	{ name: 'TrueType', ext: 'ttf', sort: 'font', sign: '\0\x01\0\0', weak: true, read: sfnt },
	{ name: 'OpenType', ext: 'otf', sort: 'font', sign: 'OTTO', read: sfnt },
	{ name: 'TrueType', ext: 'ttf', sort: 'font', sign: 'true\0', weak: true, read: sfnt },
	{ name: 'TrueType (TTC)', ext: 'ttc', sort: 'font', sign: 'ttcf\0', read: fonts, pieces: ['TrueType', 'OpenType'] },
	{ name: 'WOFF', ext: 'woff', sort: 'font', sign: 'wOFF', read: woff },
	{ name: 'WOFF2', ext: 'woff2', sort: 'font', sign: 'wOF2', read: woff },
	{ name: 'SQLite', ext: 'sqlite', sort: 'data', sign: 'SQLite format 3\0', read: sqlite },
	{ name: 'EVTX', ext: 'evtx', sort: 'data', sign: 'ElfFile\0', read: (file, at) => (file.little(at + 40, 2) === 4096 ? { end: at + 4096 + file.little(at + 42, 2) * 65_536 } : null) },
	{ name: 'Registry hive', ext: 'hiv', sort: 'data', sign: 'regf', read: (file, at) => (file.little(at + 20, 4) === 1 && text(file, at + 4096, 'hbin') ? { end: at + 4096 + file.little(at + 40, 4) } : null) },
	...['\xd4\xc3\xb2\xa1', '\xa1\xb2\xc3\xd4', '\x4d\x3c\xb2\xa1', '\xa1\xb2\x3c\x4d'].map((sign): Format => ({ name: 'PCAP', ext: 'pcap', sort: 'data', sign, read: pcap })),
	{ name: 'PCAPNG', ext: 'pcapng', sort: 'data', sign: '\n\r\r\n', read: pcapng },
	{ name: 'LNK', ext: 'bin', sort: 'data', sign: 'L\0\0\0\x01\x14\x02\0\0\0\0\0\xc0\0\0\0\0\0\0F' },
	{ name: 'DER', ext: 'der', sort: 'key', sign: '0\x82', read: der },
	{ name: 'DER', ext: 'der', sort: 'key', sign: '0\x81', read: der },
	{ name: 'PEM', ext: 'pem', sort: 'key', sign: '-----BEGIN ', read: pem },
	{ name: 'ISO 9660', ext: 'iso', sort: 'disk', sign: 'CD001\x01', back: 32_769, read: iso, pieces: ['ISO 9660'] },
	{ name: 'MBR', ext: 'img', sort: 'disk', sign: '\x55\xaa', back: 510, read: mbr },
	{ name: 'GPT', ext: 'img', sort: 'disk', sign: 'EFI PART\0\0\x01\0', back: 512, read: (file, at) => (file.little(at + 536, 8) === 1 ? { end: at + (file.little(at + 544, 8) + 1) * 512 } : null) },
	{ name: 'NTFS', ext: 'img', sort: 'disk', sign: '\xebR\x90NTFS    ', read: disk('NTFS'), pieces: ['NTFS'] },
	{ name: 'exFAT', ext: 'img', sort: 'disk', sign: '\xebv\x90EXFAT   ', read: disk('exFAT'), pieces: ['exFAT'] },
	{ name: 'FAT32', ext: 'img', sort: 'disk', sign: 'FAT32   ', back: 82, read: disk('FAT'), pieces: ['FAT32'] },
	{ name: 'FAT16', ext: 'img', sort: 'disk', sign: 'FAT16   ', back: 54, read: disk('FAT'), pieces: ['FAT16'] },
	{ name: 'FAT12', ext: 'img', sort: 'disk', sign: 'FAT12   ', back: 54, read: disk('FAT'), pieces: ['FAT12'] },
	{ name: 'ext4', ext: 'img', sort: 'disk', sign: '\x53\xef', back: 1080, read: ext, pieces: ['ext4'] },
	{ name: 'SquashFS', ext: 'squashfs', sort: 'disk', sign: 'hsqs', read: (file, at) => (file.little(at + 28, 2) === 4 && file.little(at + 12, 4) === 2 ** file.little(at + 22, 2) ? { end: at + file.little(at + 40, 8) } : null) },
	{ name: 'romfs', ext: 'romfs', sort: 'disk', sign: '-rom1fs-', read: (file, at) => ({ end: at + file.big(at + 8, 4) }) },
	{ name: 'uImage', ext: 'bin', sort: 'disk', sign: '\x27\x05\x19\x56', read: (file, at) => { const head = file.bytes(at, 64); const sum = file.big(at + 4, 4); head.fill(0, 4, 8); return crc32(head) === sum ? { end: at + 64 + file.big(at + 12, 4) } : null; } },
	{ name: 'DTB', ext: 'dtb', sort: 'disk', sign: '\xd0\x0d\xfe\xed', read: (file, at) => (file.big(at + 20, 4) < 32 && file.big(at + 24, 4) <= file.big(at + 20, 4) ? { end: at + file.big(at + 4, 4) } : null) },
	{ name: 'LUKS', ext: 'img', sort: 'encrypted', sign: 'LUKS\xba\xbe\0', read: (file, at) => ([1, 2].includes(file.big(at + 7, 1)) ? { least: 592 } : null) },
	{ name: 'BitLocker', ext: 'img', sort: 'encrypted', sign: '\xebX\x90-FVE-FS-' },
	{ name: 'OpenSSL (Salted__)', ext: 'enc', sort: 'encrypted', sign: 'Salted__' },
	{ name: 'KeePass', ext: 'kdbx', sort: 'encrypted', sign: '\x03\xd9\xa2\x9a\x67\xfb\x4b\xb5' }
];

const AFTER = 32;

/** Formats by two of their bytes, so that most places in a file need a single look. */
const byPair = new Map<number, Format[]>();
const marked = new Uint8Array(65_536);
for (const format of formats) {
	const key = format.key ?? 0;
	const pair = (format.sign.charCodeAt(key) << 8) | format.sign.charCodeAt(key + 1);
	marked[pair] = 1;
	byPair.set(pair, [...(byPair.get(pair) ?? []), format]);
}
const [ZIP_ENTRY, ZIP_LIST, ZIP_END, PDF_END] = ['PK\x03\x04', 'PK\x01\x02', 'PK\x05\x06', '%%EOF'];
for (const sign of [ZIP_ENTRY, PDF_END]) marked[(sign.charCodeAt(0) << 8) | sign.charCodeAt(1)] = 1;

const starts = (bytes: Uint8Array, at: number, sign: string) => {
	for (let i = 0; i < sign.length; i++) if (bytes[at + i] !== sign.charCodeAt(i)) return false;
	return true;
};

interface Part extends FilePart {
	least: number;
}

/** Finds files inside of `blob`. `source` is the same file, for reading here and there at once. */
export async function fileParts(blob: Blob, source: PageSource, progress?: (done: number) => void): Promise<FileParts> {
	const file = new Reader(source);
	const parts: Part[] = [];
	let more = false;
	/** Up to where the pieces of a format belong to one that's known. */
	const until = new Map<string, number>();
	let zip: Part | undefined;
	let pdf: Part | undefined;

	const add = (format: Pick<Format, 'name' | 'ext' | 'sort'>, at: number, found: Exclude<Found, null>): Part | undefined => {
		if (parts.length >= PARTS_MOST) {
			more = true;
			return undefined;
		}
		const { name = format.name, ext = format.ext, sort = format.sort, end } = found;
		const exact = end !== undefined && end <= file.size;
		const part: Part = { at, length: exact ? end - at : file.size - at, exact, name, ext, sort, depth: 0, least: exact ? end - at : end ? file.size - at : (found.least ?? 1) };
		parts.push(part);
		return part;
	};
	const ZIP = { name: 'ZIP', ext: 'zip', sort: 'archive' } as const;
	/** The list at the end of a ZIP says where it starts, even if the first entries are gone. */
	const zipEnd = (at: number) => {
		const end = at + 22 + file.little(at + 20, 2);
		let [size, offset] = [file.little(at + 12, 4), file.little(at + 16, 4)];
		let list = at - size;
		if (at >= 76 && file.text(at - 20, 4) === 'PK\x06\x07' && file.text(at - 76, 4) === 'PK\x06\x06') {
			[size, offset] = [file.little(at - 36, 8), file.little(at - 28, 8)];
			list = at - 76 - size;
		}
		if (end > file.size) return;
		// Something may be between the list and its end.
		if (size && (list < 0 || file.text(list, 4) !== ZIP_LIST)) list = zip ? zip.at + offset : -1;
		if (list < 0 || (size && file.text(list, 4) !== ZIP_LIST)) return;
		const start = list - offset;
		const fits = start >= 0 && (!size || file.text(start, 4) === ZIP_ENTRY);
		if (zip && (!fits || zip.at === start)) Object.assign(zip, { length: end - zip.at, least: end - zip.at, exact: true });
		else if (fits) add(ZIP, start, { end });
		if (!fits || zip?.at === start) zip = undefined;
	};
	const look = (bytes: Uint8Array, i: number, at: number) => {
		if (starts(bytes, i, ZIP_ENTRY)) {
			if (!zip && file.little(at + 4, 1) < 64 && file.little(at + 8, 2) < 100 && file.little(at + 26, 2)) zip = add(ZIP, at, {});
			return;
		}
		if (starts(bytes, i, ZIP_END)) return zipEnd(at);
		if (starts(bytes, i, PDF_END)) {
			if (pdf) {
				const line = file.text(at + 5, Math.min(2, file.size - at - 5));
				const length = at + 5 + (/^\r?\n|^\r/.exec(line)?.[0].length ?? 0) - pdf.at;
				Object.assign(pdf, { length, least: length, exact: true });
			}
			return;
		}
		for (const format of byPair.get((bytes[i]! << 8) | bytes[i + 1]!) ?? []) {
			const start = i - (format.key ?? 0);
			const from = at - (format.key ?? 0) - (format.back ?? 0);
			if (from < 0 || start < 0 || !starts(bytes, start, format.sign) || (until.get(format.name) ?? 0) > from) continue;
			let found: Found;
			file.turn(format.name);
			try {
				found = format.read ? format.read(file, from) : {};
			} catch (error) {
				if (!(error instanceof Short)) throw error;
				// Its first bytes were right, and then it breaks off.
				found = format.sign.length > 3 && !format.weak ? { least: 1 } : null;
			}
			if (!found || (found.end !== undefined && found.end <= from)) continue;
			const part = add(format, from, found);
			if (part && format.name === 'PDF') pdf = part;
			if (part) for (const name of format.pieces ?? []) until.set(name, from + part.least);
		}
	};

	for await (const { at: zero, bytes, from, to } of windows(blob, { before: 1, after: AFTER, progress })) {
		if (more) break;
		const last = Math.min(to, bytes.length - 1);
		for (let i = from; i < last; i++) {
			if (!marked[(bytes[i]! << 8) | bytes[i + 1]!]) continue;
			file.turn();
			try {
				look(bytes, i, zero + i - from);
			} catch (error) {
				if (!(error instanceof Short)) throw error;
			}
		}
	}
	const out = settled(parts, file.size);
	file.turn();
	// What follows the file itself, and isn't any of the known ones. Fewer than four bytes between two of them only fill up.
	if (!more && out[0]?.at === 0 && out[0].exact)
		for (let i = 1, end = out[0].length; i <= out.length; i++) {
			const at = out[i]?.at ?? file.size;
			if (at - end > (i < out.length ? 3 : 0) && !empty(file, end, at)) out.splice(i++, 0, { at: end, length: at - end, exact: true, name: '', ext: 'bin', sort: 'rest', depth: 0 });
			end = Math.max(end, at + (out[i]?.length ?? 0));
		}
	return { parts: out, more: more || file.spent };
}

/** Whether there are only zeros, as where a disk or a tape is filled up. */
function empty(file: Reader, at: number, to: number): boolean {
	for (; at < to; at += 65_536) if (file.bytes(at, Math.min(65_536, to - at)).some((byte) => byte)) return false;
	return true;
}

/** Puts them in order, gives those without an end one, and finds out which is inside of which. */
function settled(parts: Part[], size: number): FilePart[] {
	parts.sort((a, b) => a.at - b.at || Number(b.exact) - Number(a.exact) || b.length - a.length);
	const around: Part[] = [];
	parts.forEach((part, i) => {
		while (around.length && around.at(-1)!.at + around.at(-1)!.length <= part.at) around.pop();
		const limit = Math.min(size, ...around.map(({ at, length }) => at + length));
		if (!part.exact) part.length = Math.min(limit, parts.slice(i + 1).find(({ at }) => at >= part.at + part.least)?.at ?? limit) - part.at;
		part.depth = around.length;
		around.push(part);
	});
	return parts.map(({ at, length, exact, name, ext, sort, depth }) => ({ at, length, exact, name, ext, sort, depth }));
}
