/** An open capture: the index stays in memory, and packets are read from the file when somebody wants to see them. */
import { phrase, ToolError } from '@tiffin/core';
import { gunzipToBlob } from '../../lib/gunzip';
import { goneMessage } from '../../lib/row-export';
import { keyText } from './addresses';
import { decode, Frame } from './decode';
import { explain, type Context, type Detail, type Explained } from './explain';
import { readCapture } from './file';
import { parseFilter, passes, passesQuick, type Filter } from './filter';
import { Order } from './order';
import { overview, type Overview } from './overview';
import { P, protocols } from './protocols';
import { readQuic } from './quic';
import { NOTE } from './notes';
import { KIND, Scanner, type Index } from './scan';

export interface Hooks {
	progress(fraction: number): void;
	signal?: AbortSignal;
}
/** Numbers of packets, counted from 0: an array, or all of them. */
export interface Packets {
	length: number;
	at(i: number): number | undefined;
}
export interface Row {
	/** Counts from 1, as in Wireshark. */
	number: number;
	/** Seconds after the first packet. */
	time: number;
	from: string;
	to: string;
	/** -1 without one. */
	fromPort: number;
	toPort: number;
	protocol: string;
	size: number;
	info: string;
	/** NOTE flags. */
	notes: number;
	/** The conversation, or -1. */
	talk: number;
}
export interface PacketView {
	number: number;
	bytes: Uint8Array;
	layers: Detail[];
	info: string;
	talk: number;
	/** Milliseconds since 1970. */
	time: number;
	notes: number;
}

/** Packets this close to each other are read in one go. */
const NEAR = 256 * 1024;
const SLICE = 8 * 1024 * 1024;
/** Bytes of following packets that are read to complete a message. */
const MESSAGE = 128 * 1024;

export class Capture {
	private readonly frame = new Frame();
	private summary: Overview | undefined;
	private constructor(
		/** Without its .gz wrapper. */
		readonly blob: Blob,
		readonly index: Index,
		readonly name: string
	) {}

	static async open(file: Blob, name: string, limits: { packets: number; unpacked: number }, hooks: Hooks): Promise<Capture> {
		const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
		const packed = head[0] === 0x1f && head[1] === 0x8b;
		// Unpacking takes about as long as reading what was in it.
		const share = packed ? 0.4 : 0;
		let blob = file;
		let cut = false;
		if (packed) {
			const plain = await gunzipToBlob(file, limits.unpacked, {
				progress: (p) => {
					hooks.signal?.throwIfAborted();
					hooks.progress(p * share);
				},
				cut: () => (cut = true)
			});
			if (!plain) throw new ToolError(phrase('This file is larger than {size} GB, which is too much for this page.', { size: Math.round(limits.unpacked / 2 ** 30) }), 'Unpack it on your computer first, and split it with editcap.');
			blob = plain;
		}
		const scanner = new Scanner();
		try {
			const info = await readCapture(blob, name, scanner, { progress: (p) => hooks.progress(share + p * (1 - share)), signal: hooks.signal, maxPackets: limits.packets });
			info.cut ||= cut;
		} catch (error) {
			if (error instanceof DOMException && error.name === 'NotReadableError') throw new ToolError(goneMessage);
			throw error;
		}
		const index = scanner.finish();
		if (!index.length) throw new ToolError(phrase('There are no packets in “{name}”.', { name }));
		return new Capture(blob, index, name);
	}

	get overview(): Overview {
		return (this.summary ??= overview(this.index));
	}

	// ── Reading packets ───────────────────────────────────────────

	async bytes(i: number): Promise<Uint8Array> {
		const at = this.index.at.get(i);
		return this.slice(at, at + this.index.captured.get(i));
	}
	private async slice(from: number, to: number): Promise<Uint8Array> {
		try {
			return new Uint8Array(await this.blob.slice(from, to).arrayBuffer());
		} catch {
			throw new ToolError(goneMessage);
		}
	}
	/** Reads many packets in their order, with as few reads as possible. `each` can return false to stop. */
	async read(list: Packets, each: (packet: number, bytes: Uint8Array) => boolean | void, hooks?: Hooks): Promise<void> {
		const { at, captured } = this.index;
		for (let i = 0; i < list.length; ) {
			hooks?.signal?.throwIfAborted();
			hooks?.progress(i / list.length);
			const from = at.get(list.at(i)!);
			let to = from + captured.get(list.at(i)!);
			let last = i + 1;
			while (last < list.length) {
				const start = at.get(list.at(last)!);
				const end = start + captured.get(list.at(last)!);
				if (start < to || start - to > NEAR || end - from > SLICE) break;
				to = end;
				last++;
			}
			const b = await this.slice(from, to);
			for (; i < last; i++) {
				const packet = list.at(i)!;
				const start = at.get(packet) - from;
				if (each(packet, b.subarray(start, start + captured.get(packet))) === false) return;
			}
		}
	}

	private context(i: number): Context {
		const { index } = this;
		const talk = index.talk.get(i);
		const wire = index.wire.get(i);
		const captured = index.captured.get(i);
		const frame: Detail[] = [
			{ name: 'Packet number', value: String(i + 1), at: -1, end: -1, keys: ['frame.number'], raw: i + 1 },
			{ name: 'Length', value: `${wire} bytes`, at: -1, end: -1, keys: ['frame.len'], raw: wire },
			...(captured < wire ? [{ name: 'Captured length', value: `${captured} bytes`, at: -1, end: -1, keys: ['frame.cap_len'], raw: captured }] : []),
			{ name: 'Time since the first packet', value: `${(index.time.get(i) / 1e9).toFixed(6)} s`, at: -1, end: -1, keys: ['frame.time_relative'], raw: index.time.get(i) / 1e9 }
		];
		const context: Context = { frame, proto: talk < 0 ? 0 : index.talks.proto.get(talk) };
		const side = index.notes.get(i) & NOTE.reply ? 1 : 0;
		if (talk >= 0) context.asks = index.talks.client(talk) === side;
		if (talk >= 0 && index.talks.kind.get(talk) === KIND.tcp) {
			context.seq = index.talks.start.get(2 * talk + side);
			context.ack = index.talks.start.get(2 * talk + 1 - side);
			frame.push({ name: 'TCP stream', value: String(index.talks.number.get(talk)), at: -1, end: -1, keys: ['tcp.stream'], raw: index.talks.number.get(talk) });
		} else if (talk >= 0 && index.talks.kind.get(talk) === KIND.udp) frame.push({ name: 'UDP stream', value: String(index.talks.number.get(talk)), at: -1, end: -1, keys: ['udp.stream'], raw: index.talks.number.get(talk) });
		return context;
	}
	private explain(i: number, bytes: Uint8Array): Explained {
		return explain(bytes, this.index.link(i), this.context(i));
	}
	/** The same, with what follows in the next packets. */
	private async complete(i: number, bytes: Uint8Array): Promise<Explained> {
		const context = this.context(i);
		const talk = this.index.talk.get(i);
		if (this.index.proto.get(i) === P.quic && talk >= 0) {
			// Both sides' first packets open with the address that the very first one was sent to.
			const first = await this.bytes(this.index.talks.span.get(2 * talk));
			const f = decode(first, 0, first.length, this.index.link(this.index.talks.span.get(2 * talk)), this.frame);
			const header = f.data >= 0 ? readQuic(f.b, f.data, f.dataEnd) : undefined;
			if (header && !header.kind) context.quic = { dcid: header.dcid, client: !(this.index.notes.get(i) & NOTE.reply) };
		}
		const found = explain(bytes, this.index.link(i), context);
		if (!found.open) return found;
		context.more = await this.following(i, bytes);
		return context.more.length ? explain(bytes, this.index.link(i), context) : found;
	}
	/** What this side of a TCP connection sends next. */
	private async following(i: number, bytes: Uint8Array): Promise<Uint8Array> {
		const { index } = this;
		const talk = index.talk.get(i);
		const side = index.notes.get(i) & NOTE.reply;
		const next: number[] = [];
		for (let k = i + 1, size = 0; k < index.length && next.length < 120 && size < MESSAGE && k < i + 200_000; k++) {
			if (index.talk.get(k) !== talk || (index.notes.get(k) & NOTE.reply) !== side) continue;
			next.push(k);
			size += index.captured.get(k);
		}
		const parts: Uint8Array[] = [];
		let size = 0;
		let whole = true;
		const order = new Order(
			(b, from, to) => {
				if (!whole) return;
				parts.push(b.slice(from, to));
				size += to - from;
			},
			() => (whole = false),
			MESSAGE
		);
		const f = decode(bytes, 0, bytes.length, index.link(i), this.frame);
		order.expect(f.seq + f.size);
		await this.read(next, (packet, b) => {
			const g = decode(b, 0, b.length, index.link(packet), this.frame);
			if (g.data >= 0 && g.inner === 6) order.push(g.seq, g.b, g.data, g.dataEnd, packet, g.size);
			return whole && size < MESSAGE;
		});
		const out = new Uint8Array(size);
		let at = 0;
		for (const part of parts) {
			out.set(part, at);
			at += part.length;
		}
		return out;
	}

	// ── What the page shows ───────────────────────────────────────

	row(i: number, bytes: Uint8Array): Row {
		const { index } = this;
		const { talks, addresses } = index;
		const talk = index.talk.get(i);
		const notes = index.notes.get(i);
		const side = notes & NOTE.reply ? 1 : 0;
		const kind = talk < 0 ? -1 : talks.kind.get(talk);
		const ports = (kind === KIND.tcp || kind === KIND.udp) && !(notes & NOTE.piece && index.proto.get(i) === P.ipv4);
		const end = (which: number) => (talk < 0 ? '' : keyText(addresses[talks.address.get(2 * talk + which)]!));
		const port = (which: number) => (ports ? talks.port.get(2 * talk + which) : -1);
		return { number: i + 1, time: index.time.get(i) / 1e9, from: end(side), to: end(1 - side), fromPort: port(side), toPort: port(1 - side), protocol: protocols[index.proto.get(i)]!, size: index.wire.get(i), info: this.explain(i, bytes).info, notes, talk };
	}
	async rows(list: Packets): Promise<Row[]> {
		const rows: Row[] = [];
		await this.read(list, (i, bytes) => void rows.push(this.row(i, bytes)));
		return rows;
	}
	async view(i: number): Promise<PacketView> {
		const { index } = this;
		const bytes = await this.bytes(i);
		const { layers, info } = await this.complete(i, bytes);
		return { number: i + 1, bytes, layers, info, talk: index.talk.get(i), time: Number(index.file.start) / 1e6 + index.time.get(i) / 1e6, notes: index.notes.get(i) };
	}

	/** The numbers of all packets that fit, or undefined when everything does. */
	async filter(text: string, hooks: Hooks): Promise<Uint32Array | undefined> {
		const filter = parseFilter(text);
		if (!filter) return undefined;
		const { length } = this.index;
		const unsure: number[] = [];
		const fits = new Uint8Array(length);
		for (let i = 0; i < length; i++) {
			const found = passesQuick(this.index, filter, i);
			if (found) fits[i] = 1;
			else if (found === undefined) unsure.push(i);
			if (!(i & 0x3ffff)) await pause(hooks);
		}
		const later: number[] = [];
		await this.read(
			unsure,
			(i, bytes) => {
				let tree: Explained | undefined;
				if (passes(this.index, filter, i, bytes, () => (tree ??= this.explain(i, bytes)))) fits[i] = 1;
				else if (tree?.open && later.length < 5000) later.push(i);
			},
			hooks
		);
		// A message that goes on in the next packets may have it there.
		for (const i of later) {
			hooks.signal?.throwIfAborted();
			const bytes = await this.bytes(i);
			const tree = await this.complete(i, bytes);
			if (passes(this.index, filter, i, bytes, () => tree)) fits[i] = 1;
		}
		let count = 0;
		for (const fit of fits) count += fit;
		const list = new Uint32Array(count);
		for (let i = 0, n = 0; i < length; i++) if (fits[i]) list[n++] = i;
		return list;
	}
}
export type { Filter };

/** Lets a message from the page through, such as the one that says stop. */
const pause = async (hooks: Hooks): Promise<void> => {
	await new Promise((resolve) => setTimeout(resolve));
	hooks.signal?.throwIfAborted();
};
/** All packets from one on, as a list. */
export const range = (from: number, length: number): Packets => ({ length, at: (i) => from + i });
