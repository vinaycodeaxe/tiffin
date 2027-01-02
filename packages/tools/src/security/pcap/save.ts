/** New captures: the packets that were filtered, and a copy without content and real addresses. */
import { ToolError } from '@tiffin/core';
import { rowWriter } from '../../lib/row-export';
import { keyBytes, keyMac, key4, key6, scopeOf, type Key } from './addresses';
import { u16, u32 } from './bytes';
import { range, type Capture, type Hooks, type Packets } from './capture';
import { decode, Frame } from './decode';
import { isoTime } from '../when';

/** Collects bytes in large pieces, which a browser can keep on disk. */
class Out {
	private readonly parts: Blob[] = [];
	private buffer = new Uint8Array(4 * 1024 * 1024);
	private view = new DataView(this.buffer.buffer);
	private at = 0;
	private room(bytes: number): void {
		if (this.at + bytes <= this.buffer.length) return;
		this.parts.push(new Blob([this.buffer.subarray(0, this.at)]));
		this.at = 0;
		if (bytes > this.buffer.length) {
			this.buffer = new Uint8Array(bytes);
			this.view = new DataView(this.buffer.buffer);
		}
	}
	u32(...values: number[]): void {
		this.room(values.length * 4);
		for (const value of values) {
			this.view.setUint32(this.at, value, true);
			this.at += 4;
		}
	}
	u16(...values: number[]): void {
		this.room(values.length * 2);
		for (const value of values) {
			this.view.setUint16(this.at, value, true);
			this.at += 2;
		}
	}
	bytes(b: Uint8Array, pad = 0): void {
		this.room(b.length + pad);
		this.buffer.set(b, this.at);
		this.buffer.fill(0, this.at + b.length, this.at + b.length + pad);
		this.at += b.length + pad;
	}
	end(): Blob {
		return new Blob([...this.parts, this.buffer.slice(0, this.at)], { type: 'application/vnd.tcpdump.pcap' });
	}
}

/** Writes packets with their times. A file with several kinds of interfaces needs the newer format. */
class Writer {
	readonly extension: 'pcap' | 'pcapng';
	private readonly out = new Out();
	private readonly start: bigint;
	private readonly fine: boolean;
	constructor(
		private readonly capture: Capture,
		links: { link: number; name: string; snap: number }[],
		list: Packets
	) {
		const { index } = capture;
		this.start = index.file.start;
		this.extension = links.length > 1 ? 'pcapng' : 'pcap';
		// Most programs only know microseconds, so nanoseconds are used only when they're there.
		let fine = this.start % 1000n !== 0n;
		for (let i = 0; !fine && i < list.length; i++) fine = index.time.get(list.at(i)!) % 1000 !== 0;
		this.fine = fine;
		const { out } = this;
		if (this.extension === 'pcap') {
			out.u32(fine ? 0xa1b23c4d : 0xa1b2c3d4);
			out.u16(2, 4);
			out.u32(0, 0, 262_144, links[0]?.link ?? 1);
			return;
		}
		out.u32(0x0a0d0d0a, 28, 0x1a2b3c4d);
		out.u16(1, 0);
		out.u32(0xffffffff, 0xffffffff, 28);
		for (const { link, name } of links) {
			const text = new TextEncoder().encode(name.slice(0, 200));
			const pad = (4 - (text.length % 4)) % 4;
			const size = 20 + 8 + (text.length ? 4 + text.length + pad : 0) + 4;
			out.u32(1, size);
			out.u16(link, 0);
			out.u32(262_144);
			if (text.length) {
				out.u16(2, text.length);
				out.bytes(text, pad);
			}
			// Nanoseconds.
			out.u16(9, 1);
			out.u32(9);
			out.u16(0, 0);
			out.u32(size);
		}
	}
	add(packet: number, b: Uint8Array, face: number): void {
		const { out } = this;
		const time = this.start + BigInt(Math.round(this.capture.index.time.get(packet)));
		const wire = this.capture.index.wire.get(packet);
		if (this.extension === 'pcap') {
			out.u32(Number(time / 1_000_000_000n), Number(time % 1_000_000_000n) / (this.fine ? 1 : 1000), b.length, wire);
			out.bytes(b);
			return;
		}
		const pad = (4 - (b.length % 4)) % 4;
		const size = 32 + b.length + pad;
		out.u32(6, size, face, Number(time >> 32n), Number(time & 0xffffffffn), b.length, wire);
		out.bytes(b, pad);
		out.u32(size);
	}
	end(): Blob {
		return this.out.end();
	}
}

/** The chosen packets, or all of them, as they are. */
export async function saveCapture(capture: Capture, list: Packets | undefined, hooks: Hooks): Promise<{ blob: Blob; extension: string }> {
	const { index } = capture;
	const chosen = list ?? range(0, index.length);
	const { interfaces } = index.file;
	// Interfaces of the same kind don't need to be told apart.
	const same = interfaces.every((face) => face.link === interfaces[0]?.link);
	const writer = new Writer(capture, same ? interfaces.slice(0, 1) : interfaces, chosen);
	await capture.read(chosen, (packet, b) => writer.add(packet, b, same || !index.face.length ? 0 : index.face.get(packet)), hooks);
	return { blob: writer.end(), extension: writer.extension };
}

// ── To share ──────────────────────────────────────────────────────

/** Gives every address another one of the same kind, always the same for the same one. */
class Masks {
	private readonly known = new Map<Key, Uint8Array>();
	private readonly next = { mac: 0, local: 0, public: 0, group: 0, link6: 0, local6: 0, public6: 0, group6: 0 };

	address(b: Uint8Array, at: number, version: 4 | 6): Uint8Array {
		const key = version === 4 ? key4(b, at) : key6(b, at);
		return this.known.get(key) ?? this.keep(key, version === 4 ? this.four(key as number) : this.six(key as string));
	}
	/** `to`: the new address the packet goes to, which decides the hardware address of a group. */
	mac(b: Uint8Array, at: number, to?: Uint8Array): Uint8Array {
		const key = keyMac(b, at);
		if (b[at]! & 1) {
			if (u32(b, at) >>> 8 === 0x01005e && to?.length === 4) return Uint8Array.of(1, 0, 0x5e, to[1]! & 127, to[2]!, to[3]!);
			if (u16(b, at) === 0x3333 && to?.length === 16) return Uint8Array.of(0x33, 0x33, ...to.subarray(12));
			// Broadcasts, and the fixed addresses of protocols between switches.
			return b.slice(at, at + 6);
		}
		const known = this.known.get(key);
		if (known) return known;
		const n = ++this.next.mac;
		return this.keep(key, Uint8Array.of(2, 0, 0, (n >> 16) & 255, (n >> 8) & 255, n & 255));
	}
	private keep(key: Key, bytes: Uint8Array): Uint8Array {
		this.known.set(key, bytes);
		return bytes;
	}
	private four(key: number): Uint8Array {
		const scope = scopeOf(key);
		if (scope === 'self' || key === 0xffffffff) return keyBytes(key);
		if (scope === 'group') {
			// Groups that everybody knows say nothing about a network.
			if (key >>> 8 === 0xe00000 || key === 0xeffffffa) return keyBytes(key);
			const n = ++this.next.group;
			return keyBytes(0xef010000 + (n & 0xffff));
		}
		if (scope === 'local') return keyBytes(0x0a000000 + (++this.next.local & 0xffffff));
		const n = ++this.next.public;
		// Kept free for tests, so nobody has them.
		return keyBytes(n < 131_072 ? 0xc6120000 + n : 0xf0000000 + n);
	}
	private six(key: string): Uint8Array {
		const old = keyBytes(key);
		const scope = scopeOf(key);
		const made = (...head: number[]) => {
			const bytes = new Uint8Array(16);
			bytes.set(head);
			return bytes;
		};
		const count = (bytes: Uint8Array, n: number) => {
			bytes.set([(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255], 12);
			return bytes;
		};
		if (key.startsWith('\0\0\0\0\0\uffff')) {
			const bytes = made();
			bytes.set([255, 255], 10);
			bytes.set(this.keepOr(u32(old, 12)), 12);
			return bytes;
		}
		if (scope === 'self' || (scope === 'group' && old.subarray(2, 13).every((n) => !n))) return old;
		if (scope === 'group') return count(made(old[0]!, old[1]!, ...(u16(old, 10) === 1 && old[12] === 0xff ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 1] : [])), u16(old, 10) === 1 && old[12] === 0xff ? 0xff000000 + (++this.next.group6 & 0xffffff) : ++this.next.group6 + 0x10000);
		if (scope === 'public') return count(made(0x20, 0x01, 0x0d, 0xb8), ++this.next.public6);
		return old[0] === 0xfe ? count(made(0xfe, 0x80), ++this.next.link6) : count(made(0xfd), ++this.next.local6);
	}
	private keepOr(key: number): Uint8Array {
		return this.known.get(key) ?? this.keep(key, this.four(key));
	}
}

function checksum(b: Uint8Array, at: number, end: number): void {
	b[at + 10] = b[at + 11] = 0;
	let sum = 0;
	for (let p = at; p < end; p += 2) sum += u16(b, p);
	while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
	b[at + 10] = (~sum >> 8) & 255;
	b[at + 11] = ~sum & 255;
}

/**
 * A copy to show somebody: only headers, with other addresses. Names, pages, passwords and everything else that was
 * said are left out, and so are packets that consist of nothing else. Ports, sizes and times stay.
 */
export async function shareCapture(capture: Capture, list: Packets | undefined, hooks: Hooks): Promise<{ blob: Blob; extension: string; packets: number }> {
	const { index } = capture;
	const chosen = list ?? range(0, index.length);
	// Everything but Ethernet has more in its headers than can be replaced, so only what's inside is kept.
	const ethernet = index.file.interfaces.every((face) => face.link === 1);
	const writer = new Writer(capture, [{ link: ethernet ? 1 : 101, name: '', snap: 0 }], chosen);
	const masks = new Masks();
	const frame = new Frame();
	frame.flat = true;
	let packets = 0;
	await capture.read(
		chosen,
		(packet, b) => {
			const f = decode(b, 0, b.length, index.link(packet), frame);
			const inner = header(b, f, masks);
			if (!ethernet) {
				if (!f.ip || !inner) return;
				writer.add(packet, inner.bytes, 0);
				packets++;
				return;
			}
			if (b.length < 14) return;
			const net = inner ? f.net : 14;
			const out = new Uint8Array(net + (inner?.bytes.length ?? 0));
			out.set(masks.mac(b, 0, inner?.to));
			out.set(masks.mac(b, 6), 6);
			out.set(b.subarray(12, net), 12);
			if (inner) out.set(inner.bytes, net);
			writer.add(packet, out, 0);
			packets++;
		},
		hooks
	);
	if (!packets) throw new ToolError('There’s nothing left to share from these packets once their content is removed.');
	return { blob: writer.end(), extension: writer.extension, packets };
}

/** The headers from the network layer on, rebuilt without anything that could tell who it was. */
function header(b: Uint8Array, f: Frame, masks: Masks): { bytes: Uint8Array; to?: Uint8Array } | undefined {
	if (f.type === 0x0806 && f.net + 28 <= b.length && b[f.net + 4] === 6 && b[f.net + 5] === 4) {
		const bytes = b.slice(f.net, f.net + 28);
		bytes.set(masks.mac(b, f.net + 8), 8);
		bytes.set(masks.address(b, f.net + 14, 4), 14);
		// Empty when it's asked for.
		if (b.subarray(f.net + 18, f.net + 24).some((n) => n)) bytes.set(masks.mac(b, f.net + 18), 18);
		bytes.set(masks.address(b, f.net + 24, 4), 24);
		return { bytes };
	}
	if (!f.ip || f.net < 0) return undefined;
	const v4 = f.ip === 4;
	const start = v4 ? Math.max(20, (b[f.net]! & 15) * 4) : 40;
	if (f.net + start > b.length) return undefined;
	const to = masks.address(b, f.dst, f.ip as 4 | 6);
	const head = b.slice(f.net, f.net + start);
	head.set(masks.address(b, f.src, f.ip as 4 | 6), v4 ? 12 : 8);
	head.set(to, v4 ? 16 : 24);
	if (v4) {
		// Options can list the routers on the way.
		head.fill(1, 20);
		checksum(head, 0, start);
	}
	const at = f.at;
	// Between IPv6 and TCP there can be more headers. Only that of a fragment is harmless.
	const plain = at === f.net + start || (!v4 && b[f.net + 6] === 44 && at === f.net + 48);
	let rest: Uint8Array = new Uint8Array();
	if (at >= 0 && plain && f.ipEnd > at) {
		if (f.inner === 6 && f.ipEnd - at >= 20) {
			rest = b.slice(at, Math.min(f.ipEnd, at + Math.max(20, (b[at + 12]! >> 4) * 4)));
			rest[16] = rest[17] = 0;
			let p = 20;
			while (p < rest.length && rest[p]) {
				const kind = rest[p]!;
				const size = kind === 1 ? 1 : Math.max(2, rest[p + 1] ?? 2);
				// With any other size, somebody could hide words in these.
				const usual = kind === 1 || (kind === 2 && size === 4) || (kind === 3 && size === 3) || (kind === 4 && size === 2) || (kind === 5 && size % 8 === 2);
				if (!usual) rest.fill(1, p, p + size);
				p += size;
			}
			rest.fill(0, p);
		} else if (f.inner === 17 && f.ipEnd - at >= 8) {
			rest = b.slice(at, at + 8);
			rest[6] = rest[7] = 0;
		} else if ((f.inner === 1 || f.inner === 58) && f.ipEnd - at >= 8) {
			rest = b.slice(at, at + 8);
			rest[2] = rest[3] = 0;
			// Only for the two halves of a ping are these numbers, not addresses.
			if (![0, 8, 128, 129].includes(rest[0]!)) rest.fill(0, 4);
		}
		if (rest.length && at > f.net + start) {
			const joined = new Uint8Array(at - f.net - start + rest.length);
			joined.set(b.subarray(f.net + start, at));
			joined.set(rest, at - f.net - start);
			rest = joined;
		}
	}
	const bytes = new Uint8Array(head.length + rest.length);
	bytes.set(head);
	bytes.set(rest, head.length);
	return { bytes, to };
}

// ── As a table ────────────────────────────────────────────────────

export async function packetTable(capture: Capture, list: Packets | undefined, safe: boolean, hooks: Hooks): Promise<Blob> {
	const writer = rowWriter('csv', { safe });
	writer.head(['Number', 'Time', 'Seconds', 'Source', 'Source port', 'Destination', 'Destination port', 'Protocol', 'Bytes', 'Info']);
	const start = Number(capture.index.file.start) / 1e6;
	await capture.read(
		list ?? range(0, capture.index.length),
		(i, b) => {
			const row = capture.row(i, b);
			writer.row([row.number, isoTime(start + row.time * 1000), row.time.toFixed(6), row.from, row.fromPort < 0 ? '' : row.fromPort, row.to, row.toPort < 0 ? '' : row.toPort, row.protocol, row.size, row.info]);
		},
		hooks
	);
	return writer.end();
}
