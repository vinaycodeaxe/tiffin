/**
 * Capture files, read from start to end in slices: .pcap in both byte orders with microseconds or nanoseconds, and
 * .pcapng with several interfaces and sections. Only where each packet is and when it came is kept, never the packets.
 */
import { phrase, ToolError } from '@tiffin/core';
import { le16, le32, u16, u32, words } from './bytes';

export interface CaptureInterface {
	/** What the packets start with: a LINKTYPE number. */
	link: number;
	name: string;
	/** Packets are cut after this many bytes. 0 when they aren't. */
	snap: number;
}

export interface CaptureFile {
	format: 'pcap' | 'pcapng';
	interfaces: CaptureInterface[];
	/** The first packet's time, in nanoseconds since 1970. */
	start: bigint;
	/** The program and computer that made it, as far as the file says so. */
	made: string[];
	/** Packets that the recording program couldn't keep up with. */
	dropped: number;
	/** Names for addresses, which Wireshark can store in a .pcapng file. */
	names: [address: string, name: string][];
	/** Bytes that made no sense and were skipped, and at how many places. */
	skipped: number;
	damaged: number;
	/** It ends in the middle of a packet. */
	cut: boolean;
	/** There are more packets than were read. */
	more: boolean;
}

export interface PacketSink {
	/** Comes first. The list of interfaces can still grow. */
	open(file: CaptureFile): void;
	/** `at`: where the packet's bytes start in the file. `time`: nanoseconds after the first packet. */
	packet(bytes: Uint8Array, from: number, captured: number, wire: number, time: number, at: number, face: number): void;
}

interface Hooks {
	progress(fraction: number): void;
	signal?: AbortSignal;
	maxPackets: number;
}

const SLICE = 8 * 1024 * 1024;
/** No network card hands over more than this at once. Wireshark refuses larger packets too. */
const LARGEST = 262_144;
/** Comments and name lists can be long, but nothing in a block that matters here is. */
const LARGEST_BLOCK = 16 * 1024 * 1024;

const notCapture = (name: string) =>
	new ToolError(
		phrase('“{name}” isn’t a .pcap or .pcapng file.', { name }),
		'Record with Wireshark or tcpdump, or open the file in Wireshark and save it as .pcapng.'
	);

export async function readCapture(blob: Blob, name: string, sink: PacketSink, hooks: Hooks): Promise<CaptureFile> {
	const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
	const magic = u32(head, 0);
	const file: CaptureFile = { format: 'pcap', interfaces: [], start: 0n, made: [], dropped: 0, names: [], skipped: 0, damaged: 0, cut: false, more: false };
	if (magic === 0x0a0d0d0a) {
		file.format = 'pcapng';
		sink.open(file);
		await new NextGeneration(blob, file, sink, hooks).read();
	} else if (head.length >= 24 && [0xa1b2c3d4, 0xd4c3b2a1, 0xa1b23c4d, 0x4d3cb2a1, 0xa1b2cd34, 0x34cdb2a1].includes(magic)) {
		sink.open(file);
		await readClassic(blob, head, file, sink, hooks);
	} else throw notCapture(name);
	return file;
}

/** A window on the file that moves forward. */
class Window {
	bytes: Uint8Array = new Uint8Array();
	base = 0;
	constructor(
		private readonly blob: Blob,
		private readonly hooks: Hooks
	) {}
	/** Makes the window start at `at`, with at least `need` bytes unless the file ends. */
	async move(at: number, need = 0): Promise<void> {
		this.hooks.signal?.throwIfAborted();
		this.hooks.progress(at / this.blob.size);
		this.bytes = new Uint8Array(await this.blob.slice(at, at + Math.max(SLICE, need)).arrayBuffer());
		this.base = at;
	}
	get last(): boolean {
		return this.base + this.bytes.length >= this.blob.size;
	}
}

// ── .pcap ─────────────────────────────────────────────────────────

async function readClassic(blob: Blob, head: Uint8Array, file: CaptureFile, sink: PacketSink, hooks: Hooks): Promise<void> {
	const magic = u32(head, 0);
	const little = [0xd4c3b2a1, 0x4d3cb2a1, 0x34cdb2a1].includes(magic);
	const at32 = little ? le32 : u32;
	const unit = magic === 0xa1b23c4d || magic === 0x4d3cb2a1 ? 1 : 1000;
	// An old variant has eight more bytes before each packet.
	const header = magic === 0xa1b2cd34 || magic === 0x34cdb2a1 ? 24 : 16;
	const snap = at32(head, 16);
	// The upper bits can say how long a checksum after each packet is.
	file.interfaces.push({ link: at32(head, 20) & 0xffff, name: '', snap: snap > 0 && snap < LARGEST ? snap : 0 });
	const most = Math.min(Math.max(snap, LARGEST), LARGEST_BLOCK);
	const window = new Window(blob, hooks);
	let at = 24;
	let first: { seconds: number; fraction: number } | undefined;
	let count = 0;
	let lost = false;
	await window.move(at);

	/** Whether a packet can start here. Used only after something went wrong. */
	const likely = (b: Uint8Array, p: number): boolean => {
		const captured = at32(b, p + 8);
		const wire = at32(b, p + 12);
		const days = (at32(b, p) - (first?.seconds ?? at32(b, p))) / 86_400;
		return captured > 0 && captured <= most && wire >= captured && wire <= LARGEST && at32(b, p + 4) * unit < 1e9 && Math.abs(days) < 400;
	};

	for (;;) {
		const { bytes: b, base } = window;
		let p = at - base;
		while (p + header <= b.length) {
			const captured = at32(b, p + 8);
			if (lost || captured > most) {
				// Look for the next place where two packets follow one another.
				if (!lost) file.damaged++;
				lost = true;
				const from = p;
				for (; lost && p + header <= b.length; p += +lost) {
					const after = p + header + at32(b, p + 8);
					if (likely(b, p) && (after + header <= b.length ? likely(b, after) : window.last && after === b.length)) lost = false;
				}
				if (lost && window.last) p = b.length;
				file.skipped += p - from;
				continue;
			}
			if (p + header + captured > b.length) break;
			const seconds = at32(b, p);
			const fraction = at32(b, p + 4);
			if (!first) {
				first = { seconds, fraction };
				file.start = BigInt(seconds) * 1_000_000_000n + BigInt(fraction * unit);
			}
			if (count++ >= hooks.maxPackets) {
				file.more = true;
				return;
			}
			sink.packet(b, p + header, captured, Math.max(captured, at32(b, p + 12)), (seconds - first.seconds) * 1e9 + (fraction - first.fraction) * unit, base + p + header, 0);
			p += header + captured;
		}
		at = base + p;
		if (window.last) {
			file.cut = at < blob.size;
			return;
		}
		const need = p + header <= b.length ? header + at32(b, p + 8) : header;
		await window.move(at, need);
	}
}

// ── .pcapng ───────────────────────────────────────────────────────

interface Face {
	/** Its number among all interfaces of the file. */
	index: number;
	/** Nanoseconds for one step of its clock, and the same as whole numbers, because times since 1970 need all their digits. */
	unit: number;
	times: bigint;
	by: bigint;
	offset: bigint;
	/** The first time seen on it, as two halves, and how many nanoseconds after the file's first packet that was. */
	high: number;
	low: number;
	base: number;
	seen: boolean;
}

class NextGeneration {
	private little = true;
	private faces: Face[] = [];
	private count = 0;
	private started = false;

	constructor(
		private readonly blob: Blob,
		private readonly file: CaptureFile,
		private readonly sink: PacketSink,
		private readonly hooks: Hooks
	) {}

	private at16 = (b: Uint8Array, at: number) => (this.little ? le16(b, at) : u16(b, at));
	private at32 = (b: Uint8Array, at: number) => (this.little ? le32(b, at) : u32(b, at));

	async read(): Promise<void> {
		const { blob, file, hooks } = this;
		const window = new Window(blob, hooks);
		let at = 0;
		await window.move(0);
		for (;;) {
			const { bytes: b, base } = window;
			let p = at - base;
			while (p + 12 <= b.length) {
				const isSection = u32(b, p) === 0x0a0d0d0a;
				if (isSection) this.little = u32(b, p + 8) !== 0x1a2b3c4d;
				const type = this.at32(b, p);
				const length = this.at32(b, p + 4);
				const whole = Math.ceil(length / 4) * 4;
				if (length < 12 || (isSection && this.at32(b, p + 8) !== 0x1a2b3c4d) || (length > LARGEST_BLOCK && base + p + length > blob.size)) {
					const next = this.nextBlock(b, p + 4);
					const found = next >= 0;
					if (found || window.last) file.damaged++;
					const stop = found ? next : window.last ? b.length : b.length - 12;
					file.skipped += stop - p;
					p = stop;
					if (!found) break;
					continue;
				}
				if (p + whole > b.length) {
					// Nothing that matters is this large, so there's no need to load it.
					if (length > LARGEST_BLOCK) {
						p += whole;
						break;
					}
					if (!window.last || p + length > b.length) break;
				}
				if (this.count >= hooks.maxPackets) {
					file.more = true;
					return;
				}
				this.block(type, b, p + 8, p + length - 4, base);
				p += whole;
			}
			at = base + p;
			if (at >= blob.size) return;
			if (window.last) {
				file.cut = true;
				return;
			}
			const rest = at - base;
			await window.move(at, rest + 8 <= b.length && rest >= 0 ? Math.min(LARGEST_BLOCK, this.at32(b, rest + 4)) + 4 : 12);
		}
	}

	/** Blocks start every four bytes, and have their length at both ends. */
	private nextBlock(b: Uint8Array, from: number): number {
		for (let p = from; p + 12 <= b.length; p += 4) {
			const type = this.at32(b, p);
			if (u32(b, p) === 0x0a0d0d0a && [0x1a2b3c4d, 0x4d3c2b1a].includes(u32(b, p + 8))) return p;
			if (type < 1 || type > 10) continue;
			const length = this.at32(b, p + 4);
			if (length >= 12 && length <= LARGEST && !(length & 3) && p + length <= b.length && this.at32(b, p + length - 4) === length) return p;
		}
		return -1;
	}

	private block(type: number, b: Uint8Array, from: number, end: number, base: number): void {
		const { file } = this;
		if (type === 0x0a0d0d0a) {
			this.faces = [];
			this.options(b, from + 16, end, (code, at, stop) => {
				if (code >= 2 && code <= 4) this.made(words(b, at, stop));
			});
		} else if (type === 1) {
			const face: Face = { index: file.interfaces.length, unit: 1000, times: 1000n, by: 1n, offset: 0n, high: 0, low: 0, base: 0, seen: false };
			const snap = this.at32(b, from + 4);
			const found: CaptureInterface = { link: this.at16(b, from), name: '', snap: snap > 0 && snap < LARGEST ? snap : 0 };
			let described = '';
			this.options(b, from + 8, end, (code, at, stop) => {
				if (code === 2) found.name = words(b, at, stop);
				else if (code === 3) described = words(b, at, stop);
				else if (code === 9) {
					// The steps in a second: a power of ten, or of two.
					const power = b[at]! & 0x7f;
					if (b[at]! & 0x80) [face.times, face.by] = [1_000_000_000n, 2n ** BigInt(power)];
					else [face.times, face.by] = power > 9 ? [1n, 10n ** BigInt(power - 9)] : [10n ** BigInt(9 - power), 1n];
					face.unit = b[at]! & 0x80 ? 1e9 / 2 ** power : 10 ** (9 - power);
				} else if (code === 12) this.made(words(b, at, stop));
				else if (code === 14) {
					const [high, low] = this.little ? [this.at32(b, at + 4), this.at32(b, at)] : [this.at32(b, at), this.at32(b, at + 4)];
					face.offset = BigInt.asIntN(64, (BigInt(high) << 32n) | BigInt(low)) * 1_000_000_000n;
				}
			});
			// Windows gives its interfaces names that nobody knows, such as \Device\NPF_{…}.
			if (described && (!found.name || found.name.startsWith('\\'))) found.name = described;
			this.faces.push(face);
			file.interfaces.push(found);
		} else if (type === 6) this.packet(b, this.at32(b, from), this.at32(b, from + 4), this.at32(b, from + 8), this.at32(b, from + 12), this.at32(b, from + 16), from + 20, end, base);
		else if (type === 2) this.packet(b, this.at16(b, from), this.at32(b, from + 4), this.at32(b, from + 8), this.at32(b, from + 12), this.at32(b, from + 16), from + 20, end, base);
		else if (type === 3) {
			// A simple packet has no time and no interface of its own.
			const wire = this.at32(b, from);
			const face = this.faces[0]?.index ?? 0;
			const snap = file.interfaces[face]?.snap || Infinity;
			this.hand(b, from + 4, Math.max(0, Math.min(wire, snap, end - from - 4)), wire, 0, base, face);
		} else if (type === 4) this.resolved(b, from, end);
		else if (type === 5)
			this.options(b, from + 12, end, (code, at) => {
				// Dropped by the system, and by the interface.
				if (code === 5 || code === 7) file.dropped += this.little ? this.at32(b, at) : this.at32(b, at + 4);
			});
	}

	private made(text: string): void {
		const { made } = this.file;
		if (text.trim() && !made.includes(text) && made.length < 6) made.push(text.trim().slice(0, 200));
	}

	private packet(b: Uint8Array, id: number, high: number, low: number, captured: number, wire: number, from: number, end: number, base: number): void {
		const face = this.faces[id];
		if (!face || captured > end - from) {
			this.file.damaged++;
			this.file.skipped += Math.max(0, end - from);
			return;
		}
		if (!face.seen) {
			face.seen = true;
			[face.high, face.low] = [high, low];
			const ticks = (BigInt(high) << 32n) | BigInt(low);
			const time = (ticks * face.times) / face.by + face.offset;
			if (!this.started) {
				this.started = true;
				this.file.start = time;
			}
			face.base = Number(time - this.file.start);
		}
		this.hand(b, from, captured, wire, face.base + ((high - face.high) * 2 ** 32 + (low - face.low)) * face.unit, base, face.index);
	}

	private hand(b: Uint8Array, from: number, captured: number, wire: number, time: number, base: number, face: number): void {
		this.count++;
		this.sink.packet(b, from, captured, Math.max(captured, wire), time, base + from, face);
	}

	private options(b: Uint8Array, from: number, end: number, each: (code: number, at: number, stop: number) => void): void {
		for (let p = from; p + 4 <= end; ) {
			const code = this.at16(b, p);
			const length = this.at16(b, p + 2);
			if (!code || p + 4 + length > end) return;
			each(code, p + 4, p + 4 + length);
			p += 4 + ((length + 3) & ~3);
		}
	}

	private resolved(b: Uint8Array, from: number, end: number): void {
		const { names } = this.file;
		this.options(b, from, end, (code, at, stop) => {
			const size = code === 1 ? 4 : code === 2 ? 16 : 0;
			if (!size || stop - at <= size || names.length >= 10_000) return;
			let close = at + size;
			while (close < stop && b[close]) close++;
			names.push([String.fromCharCode(...b.subarray(at, at + size)), words(b, at + size, close)]);
		});
	}
}
