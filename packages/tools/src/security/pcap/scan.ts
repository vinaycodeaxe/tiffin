/**
 * One pass over a capture. It keeps where each packet is, when it came and what it belongs to, about 30 bytes for each,
 * and notes what's worth telling on the way. The packets themselves are read again when somebody looks at them.
 */
import { key4, key6, keyMac, keyText, scopeOf, type Key } from './addresses';
import { Datagrams, Flow, transfer, transfers, type Ends, type Side } from './apps';
import { Column, hex, le16, u16, u32, words } from './bytes';
import { decode, Frame } from './decode';
import { Facts } from './facts';
import type { CaptureFile, PacketSink } from './file';
import { NOTE } from './notes';
import { guessByPort, P } from './protocols';

export const KIND = { mac: 0, ip: 1, tcp: 2, udp: 3 } as const;
/** What's known about a conversation. */
export const STATE = {
	/** The second side is the one that asks. */
	swapped: 1,
	syn: 2,
	synAck: 4,
	finA: 8,
	finB: 16,
	resetA: 32,
	resetB: 64,
	/** Recognised by what was said, not only by its port. */
	sure: 128,
	/** Nothing more to read from it. */
	read: 256,
	/** A router or the computer itself said that nobody is there. */
	refused: 512,
	sentA: 1024,
	sentB: 2048,
	/** The side's first number is known, because it opened the connection or answered that. */
	openA: 4096,
	openB: 8192,
	/** Its packets travel inside others. */
	tunnel: 16384,
	/** Given up for newer ones, and nothing came since. */
	dropped: 32768
} as const;

/** Conversations: two addresses, two ports and a protocol. Columns with two values for each have both sides in turn. */
export class Talks {
	length = 0;
	readonly address = new Column(Uint32Array);
	readonly port = new Column(Uint16Array);
	readonly kind = new Column(Uint8Array);
	readonly proto = new Column(Uint8Array);
	readonly state = new Column(Uint16Array);
	/** Its number among those of its kind, as Wireshark counts them. */
	readonly number = new Column(Uint32Array);
	readonly packets = new Column(Uint32Array);
	readonly bytes = new Column(Float64Array);
	/** The first and the last packet. */
	readonly span = new Column(Uint32Array);
	/** The next byte TCP should send, and the number before its first one. 0 until something tells it. */
	readonly next = new Column(Uint32Array);
	readonly start = new Column(Uint32Array);
	readonly mac = new Column(Float64Array);
	/** From Wireshark's numbers to ours. */
	readonly streams = { [KIND.tcp]: new Column(Uint32Array), [KIND.udp]: new Column(Uint32Array) };

	add(a: number, b: number, pa: number, pb: number, kind: number, packet: number): number {
		const id = this.length++;
		this.address.push(a);
		this.address.push(b);
		this.port.push(pa);
		this.port.push(pb);
		this.kind.push(kind);
		this.proto.push(0);
		this.state.push(0);
		const streams = kind === KIND.tcp || kind === KIND.udp ? this.streams[kind] : undefined;
		this.number.push(streams ? streams.push(id) : 0);
		for (const two of [this.packets, this.bytes, this.next, this.start]) {
			two.push(0);
			two.push(0);
		}
		this.mac.push(0);
		this.mac.push(0);
		this.span.push(packet);
		this.span.push(packet);
		return id;
	}
	/** Which side asks: 0 or 1. */
	client(id: number): Side {
		return (this.state.get(id) & 1) as Side;
	}
	/** What it is, as far as anything was said. A knock on a port tells nothing about who answers there. */
	protocol(id: number): number {
		const quiet = this.kind.get(id) === KIND.tcp && !this.has(id, STATE.sentA | STATE.sentB);
		return quiet ? P.tcp : this.proto.get(id);
	}
	has(id: number, state: number): boolean {
		return !!(this.state.get(id) & state);
	}
	set(id: number, state: number): void {
		this.state.set(id, this.state.get(id) | state);
	}
}

/** What's known about a capture after one pass. */
export class Index {
	length = 0;
	readonly at = new Column(Float64Array);
	readonly captured = new Column(Uint32Array);
	readonly wire = new Column(Uint32Array);
	/** Nanoseconds after the first packet. */
	readonly time = new Column(Float64Array);
	/** Its conversation, or -1. */
	readonly talk = new Column(Int32Array);
	readonly proto = new Column(Uint8Array);
	readonly notes = new Column(Uint16Array);
	/** Only filled when there's more than one interface. */
	readonly face = new Column(Uint16Array);
	readonly addresses: Key[] = [];
	readonly talks = new Talks();
	readonly facts = new Facts();
	/** Packets that throw devices out of a Wi-Fi network, by who sent them. */
	readonly thrownOut = new Map<Key, { times: number; packet: number }>();
	/** Devices that hand packets on for others. */
	readonly routers = new Set<Key>();
	/** Names that switches and access points give themselves. */
	readonly devices = new Map<Key, string>();
	/** Addresses whose packets came from another device before. */
	readonly moved: [address: number, mac: number, packet: number][] = [];
	file!: CaptureFile;

	link(packet: number): number {
		return this.file.interfaces[this.face.length ? this.face.get(packet) : 0]?.link ?? 1;
	}
}

/** 00:00:00:00:00:00 */
const NOBODY = -1;
/** Map can't hold more than this, and no list of conversations is useful long before. */
const MOST_TALKS = 2 ** 21;
const MOST_FLOWS = 20_000;
/** All connections together may keep this much in memory. */
const MOST_HELD = 96 * 1024 * 1024;

export class Scanner implements PacketSink {
	readonly index = new Index();
	private readonly frame = new Frame();
	private readonly second = new Frame();
	private readonly ids = new Map<Key, number>();
	private readonly pairs = new Map<number, number>();
	private readonly talks = new Map<number, number>();
	private readonly flows = new Map<number, Flow>();
	private readonly datagrams = new Datagrams(this.index.facts);
	private readonly pieces = new Pieces();
	private readonly files = new Set<string>();
	private held = 0;
	private ends: [number, Ends] | undefined;

	open(file: CaptureFile): void {
		this.index.file = file;
		transfers.set(this.index.facts, this.files);
	}

	packet(b: Uint8Array, from: number, captured: number, wire: number, time: number, at: number, face: number): void {
		const { index, frame: f } = this;
		const i = index.length++;
		index.at.push(at);
		index.captured.push(captured);
		index.wire.push(wire);
		index.time.push(time);
		if (face && !index.face.length) for (let k = 0; k < i; k++) index.face.push(0);
		if (face || index.face.length) index.face.push(face);
		decode(b, from, from + captured, index.file.interfaces[face]?.link ?? 1, f);
		let notes = (captured < wire ? NOTE.cut : 0) | (f.bad || (f.short && captured >= wire) ? NOTE.broken : 0);
		index.proto.push(f.proto);
		index.notes.push(notes);
		let talk = -1;
		if (f.ip) {
			const read = f.ip === 4 ? key4 : key6;
			const src = this.id(read(b, f.src));
			const dst = this.id(read(b, f.dst));
			if (f.piece) notes |= NOTE.piece;
			const ports = f.sport >= 0 && f.inner !== 132;
			const kind = ports ? (f.inner === 6 ? KIND.tcp : KIND.udp) : KIND.ip;
			if (f.piece === 2) talk = this.pieces.talkOf(f);
			if (talk < 0) talk = this.talk(src, dst, ports ? f.sport : f.inner, ports ? f.dport : f.inner, kind, i, f);
			if (f.piece === 1) this.pieces.open(f, talk);
			const side = this.side(talk, src, ports ? f.sport : -1);
			if (side) notes |= NOTE.reply;
			this.count(talk, side, wire, i);
			if (f.tunnel && talk >= 0) index.talks.set(talk, STATE.tunnel);
			if (!f.tunnel && f.macSrc >= 0) this.hardware(talk, side, keyMac(b, f.macSrc), i);
			if (f.piece) {
				const whole = this.pieces.add(f);
				if (whole) {
					decode(whole, 0, whole.length, 101, this.second);
					if (this.second.sport >= 0) this.content(this.second, talk, side, i, 0);
				}
			} else if (ports) notes |= this.content(f, talk, side, i, notes);
			else if (f.proto === P.icmp || f.proto === P.icmpv6) this.control(f);
		} else if (f.macSrc >= 0) {
			const src = this.id(keyMac(b, f.macSrc));
			// Recordings of all interfaces of a Linux computer don't say who a packet was for.
			const dst = this.id(f.macDst < 0 ? NOBODY : keyMac(b, f.macDst));
			talk = this.talk(src, dst, f.proto, f.proto, KIND.mac, i, f);
			const side = this.side(talk, src, -1);
			if (side) notes |= NOTE.reply;
			this.count(talk, side, wire, i);
			if (f.proto === P.arp) this.arp(f, i);
			else if (f.proto === P.lldp || f.proto === P.cdp) this.neighbour(f, keyMac(b, f.macSrc));
		}
		if (f.wifi >= 0) this.radio(f, i);
		index.talk.push(talk);
		index.notes.set(i, index.notes.get(i) | notes);
	}

	/** Everything was read. */
	finish(): Index {
		for (const flow of this.flows.values()) {
			flow.finish(0);
			flow.finish(1);
		}
		this.flows.clear();
		const { facts, file } = this.index;
		for (const [bytes, name] of file.names) {
			const b = Uint8Array.from(bytes, (c) => c.charCodeAt(0));
			facts.name(b.length === 4 ? key4(b, 0) : key6(b, 0), name, 'file');
		}
		return this.index;
	}

	private id(key: Key): number {
		let id = this.ids.get(key);
		if (id === undefined) {
			if (this.ids.size >= 2 ** 23) return 0;
			this.ids.set(key, (id = this.index.addresses.push(key) - 1));
		}
		return id;
	}

	private talk(src: number, dst: number, sport: number, dport: number, kind: number, packet: number, f: Frame): number {
		const { talks, facts } = this.index;
		const none = () => (facts.unread++, -1);
		const forward = src < dst || (src === dst && sport <= dport);
		const pairKey = ((forward ? src * 2 ** 23 + dst : dst * 2 ** 23 + src) * 4) + kind;
		let pair = this.pairs.get(pairKey);
		if (pair === undefined) {
			if (this.pairs.size >= MOST_TALKS) return none();
			this.pairs.set(pairKey, (pair = this.pairs.size));
		}
		const key = pair * 2 ** 32 + (forward ? sport * 65_536 + dport : dport * 65_536 + sport);
		const known = this.talks.get(key);
		// The same ports can be used again for a new connection, which then starts with another number.
		const opens = kind === KIND.tcp && !!(f.flags & 2);
		if (known !== undefined) {
			if (!opens) return known;
			const side = this.side(known, src, sport);
			const start = talks.start.get(2 * known + side);
			if (!start || start === f.seq) return known;
			this.close(known);
		}
		if (talks.length >= MOST_TALKS) return known ?? none();
		const id = talks.add(src, dst, sport, dport, kind, packet);
		this.talks.set(key, id);
		if (kind === KIND.tcp || kind === KIND.udp) {
			const udp = kind === KIND.udp;
			const guess = guessByPort(udp, sport, dport);
			const { addresses } = this.index;
			const [from, to] = [addresses[src]!, addresses[dst]!];
			// Each announcement is for one file. What comes is read all the same, because strangers can announce anything.
			if (this.files.size && (this.files.delete(transfer(udp, dport, to, from)) || this.files.delete(transfer(udp, sport, from, to)))) {
				talks.proto.set(id, udp ? P.tftp : P.ftpData);
				talks.set(id, STATE.sure);
			} else talks.proto.set(id, guess ?? (udp ? P.udp : P.tcp));
			// Who opens a connection asks. Without that, it's whoever has the higher port.
			const answers = kind === KIND.tcp && f.flags & 2 ? (f.flags & 0x12) === 0x12 : sport < dport && (guess !== undefined || sport < 1024);
			if (answers) talks.set(id, STATE.swapped);
		} else talks.proto.set(id, f.proto);
		return id;
	}
	private side(talk: number, src: number, port: number): Side {
		if (talk < 0) return 0;
		const { address, port: ports } = this.index.talks;
		if (address.get(2 * talk) !== src) return 1;
		return address.get(2 * talk + 1) === src && port >= 0 && ports.get(2 * talk) !== port ? 1 : 0;
	}
	private count(talk: number, side: Side, wire: number, packet: number): void {
		if (talk < 0) return;
		const { talks } = this.index;
		talks.packets.add(2 * talk + side, 1);
		talks.bytes.add(2 * talk + side, wire);
		talks.span.set(2 * talk + 1, packet);
	}
	private hardware(talk: number, side: Side, mac: number, packet: number): void {
		if (talk < 0) return;
		const { mac: macs, address } = this.index.talks;
		const known = macs.get(2 * talk + side);
		if (known === mac) return;
		macs.set(2 * talk + side, mac);
		if (known && this.index.moved.length < 10_000) this.index.moved.push([address.get(2 * talk + side), known, packet]);
	}

	private endsOf(talk: number): Ends {
		if (this.ends?.[0] === talk) return this.ends[1];
		const { addresses, talks } = this.index;
		const address: [number, number] = [talks.address.get(2 * talk), talks.address.get(2 * talk + 1)];
		const port: [number, number] = [talks.port.get(2 * talk), talks.port.get(2 * talk + 1)];
		const key: [Key, Key] = [addresses[address[0]]!, addresses[address[1]]!];
		const ends: Ends = { talk, address, key, port, server: (client) => `${keyText(key[1 - client]!)}|${port[1 - client]}` };
		this.ends = [talk, ends];
		return ends;
	}

	/** TCP and UDP. Returns what to note about the packet. */
	private content(f: Frame, talk: number, side: Side, packet: number, known: number): number {
		if (talk < 0) return 0;
		const { index } = this;
		const { talks } = index;
		if (f.inner !== 6) {
			const guess = talks.proto.get(talk);
			const sure = talks.has(talk, STATE.sure);
			const ends = this.endsOf(talk);
			const found = known & NOTE.broken ? undefined : this.datagrams.read(f.b, f.data, f.dataEnd, f.size, packet, side, ends, f.macSrc >= 0 ? keyMac(f.b, f.macSrc) : 0, sure ? guess : 0);
			if (found && (!sure || (found === P.rtp && guess === P.stun))) {
				talks.proto.set(talk, found);
				talks.set(talk, STATE.sure);
			}
			const proto = found ?? guess;
			// Names and settings are asked for by whoever doesn't have the well-known port.
			if (proto !== P.udp) index.proto.set(packet, proto);
			return 0;
		}
		let notes = f.flags & 0xff;
		const { flags, seq, size } = f;
		const mine = 2 * talk + side;
		const first = talks.packets.get(mine) === 1;
		if (first) {
			if (!talks.start.get(mine)) talks.start.set(mine, flags & 2 ? seq : seq - 1);
			talks.next.set(mine, seq);
		}
		const theirs = 2 * talk + 1 - side;
		if (flags & 16 && !talks.start.get(theirs)) talks.start.set(theirs, f.ack - 1);
		if (flags & 2) talks.set(talk, (flags & 16 ? STATE.synAck : STATE.syn) | (side ? STATE.openB : STATE.openA));
		const next = talks.next.get(mine);
		const long = size + (flags & 2 ? 1 : 0) + (flags & 1 ? 1 : 0);
		const ahead = (seq - next) | 0;
		// Programs ask whether the other side is still there by sending the last byte once more.
		const probe = size <= 1 && ahead === -1 && !(flags & 7);
		if (!first && long && !probe) {
			if (ahead > 0) notes |= NOTE.missing;
			else if (ahead < 0 && ((seq + long - next) | 0) <= 0) notes |= this.holes.has(mine) ? NOTE.late : NOTE.again;
		}
		if (notes & NOTE.missing) this.holes.set(mine, (this.holes.get(mine) ?? 0) + ahead);
		else if (notes & NOTE.late) {
			const left = this.holes.get(mine)! - long;
			if (left > 0) this.holes.set(mine, left);
			else this.holes.delete(mine);
		}
		if (((seq + long - next) | 0) > 0) talks.next.set(mine, (seq + long) >>> 0);

		const to = f.dataEnd;
		if (f.data < to && !(flags & 4)) {
			talks.set(talk, side ? STATE.sentB : STATE.sentA);
			let flow = this.flows.get(talk);
			if (!flow && !talks.has(talk, STATE.read)) {
				flow = this.follow(talk);
				if (talks.has(talk, STATE.openA)) flow.expect(0, talks.start.get(2 * talk) + 1);
				if (talks.has(talk, STATE.openB)) flow.expect(1, talks.start.get(2 * talk + 1) + 1);
			} else if (!flow && talks.has(talk, STATE.dropped)) {
				index.facts.unread++;
				talks.state.set(talk, talks.state.get(talk) & ~STATE.dropped);
			}
			if (flow) {
				const before = flow.held;
				// Only this packet, so that nobody looks for the end of a line in all that comes after it.
				flow.push(side, seq + (flags & 2 ? 1 : 0), f.b.subarray(0, to), f.data, to, packet, size);
				this.held += flow.held - before;
				if (this.held > MOST_HELD) {
					this.held -= flow.held;
					flow.give();
				}
				if (flow.over) this.forget(talk);
			}
			// Only where a message of HTTP starts is it called that, as in Wireshark. The rest is its content.
			const proto = talks.proto.get(talk);
			if (proto !== P.tcp && proto !== P.http && proto !== P.ipp) index.proto.set(packet, proto);
		}
		if (flags & 5) {
			talks.set(talk, flags & 4 ? (side ? STATE.resetB : STATE.resetA) : side ? STATE.finB : STATE.finA);
			const flow = this.flows.get(talk);
			if (flow) {
				this.held -= flow.held;
				flow.finish(side);
				if (flags & 4) flow.finish((1 - side) as Side);
				this.held += flow.held;
				if (flow.over || flags & 4 || (talks.has(talk, STATE.finA) && talks.has(talk, STATE.finB))) this.forget(talk);
			}
		}
		return notes;
	}
	/** Bytes that are missing so far in a direction of a connection. */
	private readonly holes = new Map<number, number>();

	private follow(talk: number): Flow {
		const { index } = this;
		const { talks } = index;
		if (this.flows.size >= MOST_FLOWS) {
			const oldest = this.flows.keys().next().value!;
			this.forget(oldest);
			talks.set(oldest, STATE.dropped);
		}
		const flow = new Flow(
			{ ...this.endsOf(talk) },
			talks.client(talk),
			index.facts,
			(proto, client) => {
				talks.proto.set(talk, proto);
				talks.state.set(talk, (talks.state.get(talk) & ~STATE.swapped) | STATE.sure | client);
			},
			(packet) => {
				index.notes.set(packet, index.notes.get(packet) | NOTE.starts);
				index.proto.set(packet, talks.proto.get(talk));
			}
		);
		this.flows.set(talk, flow);
		return flow;
	}
	private forget(talk: number): void {
		const flow = this.flows.get(talk);
		if (flow) this.held -= flow.held;
		this.flows.delete(talk);
		this.index.talks.set(talk, STATE.read);
	}
	/** Another connection takes its place. */
	private close(talk: number): void {
		const flow = this.flows.get(talk);
		flow?.finish(0);
		flow?.finish(1);
		if (flow) this.forget(talk);
	}

	/** Messages about other packets: who can't be reached, and who has which address in IPv6. */
	private control(f: Frame): void {
		const { b, at } = f;
		if (at < 0 || at + 8 > f.ipEnd) return;
		const kind = b[at]!;
		const { index, second } = this;
		if (f.proto === P.icmp ? kind === 3 : kind === 1) {
			// The packet that couldn't be delivered comes along.
			decode(b.slice(at + 8, f.ipEnd), 0, f.ipEnd - at - 8, 101, second);
			if (second.sport < 0 || second.inner === 132) return;
			const read = second.ip === 4 ? key4 : key6;
			const src = this.ids.get(read(second.b, second.src));
			const dst = this.ids.get(read(second.b, second.dst));
			if (src === undefined || dst === undefined) return;
			const { sport, dport } = second;
			const forward = src < dst || (src === dst && sport <= dport);
			const pair = this.pairs.get((forward ? src * 2 ** 23 + dst : dst * 2 ** 23 + src) * 4 + (second.inner === 6 ? KIND.tcp : KIND.udp));
			const talk = pair === undefined ? undefined : this.talks.get(pair * 2 ** 32 + (forward ? sport * 65_536 + dport : dport * 65_536 + sport));
			if (talk !== undefined) index.talks.set(talk, STATE.refused);
			return;
		}
		if (f.proto !== P.icmpv6) return;
		if (kind === 134 && f.macSrc >= 0) index.routers.add(keyMac(b, f.macSrc));
		if (kind !== 136 || at + 24 > f.ipEnd) return;
		for (let p = at + 24; p + 8 <= f.ipEnd && b[p + 1]; p += b[p + 1]! * 8) if (b[p] === 2) index.facts.claim(key6(b, at + 8), keyMac(b, p + 2), index.length - 1);
	}

	private arp(f: Frame, packet: number): void {
		const { b, net } = f;
		if (net + 28 > f.end || u16(b, net + 2) !== 0x0800 || b[net + 4] !== 6 || b[net + 5] !== 4) return;
		const { facts } = this.index;
		const address = key4(b, net + 14);
		if (address) facts.claim(address, keyMac(b, net + 8), packet);
		if (u16(b, net + 6) === 1 && key4(b, net + 24) !== address) facts.seek(keyMac(b, net + 8), key4(b, net + 24), packet);
	}

	/** Switches and access points introduce themselves to whoever is at the other end of the cable. */
	private neighbour(f: Frame, mac: Key): void {
		const { b } = f;
		if (f.proto === P.lldp) {
			for (let p = f.net; p + 2 <= f.end && b[p]; ) {
				const head = u16(b, p);
				if (head >> 9 === 5) this.index.devices.set(mac, words(b, p + 2, Math.min(f.end, p + 2 + (head & 511))));
				p += 2 + (head & 511);
			}
			return;
		}
		for (let p = f.net + 4; p + 4 <= f.end && u16(b, p + 2) >= 4; p += u16(b, p + 2)) if (u16(b, p) === 1) this.index.devices.set(mac, words(b, p + 4, Math.min(f.end, p + u16(b, p + 2))));
	}

	private radio(f: Frame, packet: number): void {
		const { b, wifi: at } = f;
		const { facts, thrownOut } = this.index;
		const kind = (b[at]! >> 2) & 3;
		const sub = b[at]! >> 4;
		if (kind === 2) {
			// Which device belongs to which network.
			const ways = b[at + 1]! & 3;
			if (at + 24 > f.end || (ways !== 1 && ways !== 2)) return;
			const radio = facts.radios.get(keyMac(b, at + (ways === 1 ? 4 : 10)));
			const device = keyMac(b, at + (ways === 1 ? 10 : 4));
			if (radio && radio.devices.size < 2000 && scopeOf(device) !== 'group') radio.devices.add(device);
			return;
		}
		if (kind || at + 24 > f.end) return;
		if (sub === 12 || sub === 10) {
			const key = keyMac(b, at + 10);
			const known = thrownOut.get(key);
			if (known) known.times++;
			else if (thrownOut.size < 10_000) thrownOut.set(key, { times: 1, packet });
			return;
		}
		if (sub !== 8 && sub !== 5) return;
		const station = keyMac(b, at + 16);
		let radio = facts.radios.get(station);
		if (radio) {
			radio.times++;
			if (radio.name || radio.times > 50) return;
		} else if (facts.radios.size >= 20_000) return;
		const known = radio;
		radio ??= { station, name: '', channel: 0, security: '', times: 1, packet, devices: new Set() };
		let security = b[at + 34]! & 16 ? 'WEP' : '';
		for (let p = at + 36; p + 2 <= f.end; p += 2 + b[p + 1]!) {
			const size = b[p + 1]!;
			const end = p + 2 + size;
			if (end > f.end) break;
			if (b[p] === 0 && size && b[p + 2]) radio.name = words(b, p + 2, end);
			else if (b[p] === 3) radio.channel = b[p + 2]!;
			else if (b[p] === 61) radio.channel ||= b[p + 2]!;
			else if (b[p] === 48) security = rsn(b, p + 2, end);
			else if (b[p] === 221 && u32(b, p + 2) === 0x0050f201 && !security.startsWith('WPA')) security = 'WPA';
		}
		radio.security = security;
		if (!known) facts.radios.set(station, radio);
	}
}

/** WPA2 or WPA3, by how keys are agreed on. */
function rsn(b: Uint8Array, at: number, end: number): string {
	const pairs = at + 8 + 4 * le16(b, at + 6);
	const kinds: number[] = [];
	for (let i = 0; i < le16(b, pairs) && pairs + 6 + 4 * i <= end; i++) if (hex(b, pairs + 2 + 4 * i, pairs + 5 + 4 * i) === '000fac') kinds.push(b[pairs + 5 + 4 * i]!);
	const three = kinds.some((n) => [8, 9, 12, 13, 24, 25].includes(n));
	const two = kinds.some((n) => [1, 2, 3, 4, 5, 6].includes(n));
	return kinds.includes(18) ? 'OWE' : (three && two ? 'WPA2/WPA3' : three ? 'WPA3' : 'WPA2') + (kinds.some((n) => [1, 3, 5, 12, 13].includes(n)) ? ' Enterprise' : '');
}

// ── Packets in pieces ─────────────────────────────────────────────

interface Puzzle {
	talk: number;
	parts: [at: number, bytes: Uint8Array][];
	size: number;
	total: number;
}

/** Puts the pieces of large packets together. Old or strange ones are given up. */
class Pieces {
	private readonly open_ = new Map<string, Puzzle>();
	private key(f: Frame): string {
		const size = f.ip === 4 ? 4 : 16;
		return `${hex(f.b, f.src, f.src + size)}${hex(f.b, f.dst, f.dst + size)}${f.pieceId}|${f.inner}`;
	}
	private puzzle(f: Frame): Puzzle {
		const key = this.key(f);
		let puzzle = this.open_.get(key);
		if (!puzzle) {
			if (this.open_.size >= 256) this.open_.delete(this.open_.keys().next().value!);
			this.open_.set(key, (puzzle = { talk: -1, parts: [], size: 0, total: 0 }));
		}
		return puzzle;
	}
	talkOf(f: Frame): number {
		return this.open_.get(this.key(f))?.talk ?? -1;
	}
	open(f: Frame, talk: number): void {
		this.puzzle(f).talk = talk;
	}
	/** Returns the whole packet once its last piece is there. */
	add(f: Frame): Uint8Array | undefined {
		const puzzle = this.puzzle(f);
		const from = f.at >= 0 ? f.at : f.data;
		const size = f.ipEnd - from;
		if (size <= 0 || puzzle.parts.length > 2000 || f.pieceAt + size > 65_515) return undefined;
		if (!puzzle.parts.some(([at]) => at === f.pieceAt)) {
			puzzle.parts.push([f.pieceAt, f.b.slice(from, f.ipEnd)]);
			puzzle.size += size;
		}
		if (!f.pieceMore) puzzle.total = f.pieceAt + size;
		if (!puzzle.total || puzzle.size < puzzle.total) return undefined;
		this.open_.delete(this.key(f));
		const header = f.ip === 4 ? 20 : 40;
		const whole = new Uint8Array(header + puzzle.total);
		for (const [at, bytes] of puzzle.parts) if (at < puzzle.total) whole.set(bytes.subarray(0, puzzle.total - at), header + at);
		if (f.ip === 4) {
			whole.set([0x45, 0, whole.length >> 8, whole.length & 255, 0, 0, 0, 0, 64, f.inner]);
			whole.set(f.b.subarray(f.src, f.src + 8), 12);
		} else {
			whole.set([0x60, 0, 0, 0, puzzle.total >> 8, puzzle.total & 255, f.inner, 64]);
			whole.set(f.b.subarray(f.src, f.src + 32), 8);
		}
		return whole;
	}
}
