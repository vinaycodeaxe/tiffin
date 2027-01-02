/**
 * Where everything is in a packet: its addresses, ports and content. It runs for every packet of a capture, so it only
 * notes positions in a Frame that's used again and again. Nothing here trusts a length from the packet.
 */
import { le16, le32, u16, u32 } from './bytes';
import { ETHER_TO_PROTOCOL, IP_TO_PROTOCOL, P } from './protocols';

/** What one packet consists of. Positions are in `b`. -1 stands for "isn't there". */
export class Frame {
	b: Uint8Array = new Uint8Array();
	start = 0;
	end = 0;
	/** How the packet starts. Some kinds of captures wrap another kind. */
	link = 0;
	macDst = -1;
	macSrc = -1;
	vlan = -1;
	/** Ethertype, or the length in old Ethernet frames. */
	type = -1;
	/** Where the network layer starts. */
	net = -1;
	/** 4 or 6, and 0 for everything else. */
	ip = 0;
	ipEnd = 0;
	src = -1;
	dst = -1;
	/** The protocol inside IP. */
	inner = -1;
	/** 0: whole. 1: the first piece. 2: a later piece, which has no ports. */
	piece = 0;
	pieceAt = 0;
	pieceId = 0;
	pieceMore = false;
	/** Where the transport layer starts. */
	at = -1;
	sport = -1;
	dport = -1;
	flags = 0;
	seq = 0;
	ack = 0;
	/** What the transport layer carries. */
	data = -1;
	dataEnd = -1;
	/** How long that was when it was sent. The recording may have kept less. */
	size = 0;
	/** The most exact protocol that the headers alone tell. */
	proto: number = P.other;
	/** Another IP or Ethernet packet travels inside this one. Then the addresses are the inner ones. */
	tunnel = false;
	/** The recording was cut off before the headers ended. */
	short = false;
	/** A header contradicts itself. */
	bad = false;
	/** Wi-Fi: where the 802.11 header starts, and its first two bytes. */
	wifi = -1;
	control = 0;
	/** macOS: the program that sent or received it. */
	comm = -1;
	/** Set from outside: stay with the outermost packet. */
	flat = false;

	reset(b: Uint8Array, start: number, end: number, link: number): void {
		this.b = b;
		this.start = start;
		this.end = end;
		this.link = link;
		this.macDst = this.macSrc = this.vlan = this.type = this.net = this.src = this.dst = this.inner = this.at = this.sport = this.dport = this.data = this.dataEnd = this.wifi = this.comm = -1;
		this.ip = this.ipEnd = this.size = this.piece = this.pieceAt = this.pieceId = this.flags = this.seq = this.ack = this.control = 0;
		this.proto = P.other;
		this.tunnel = this.short = this.bad = this.pieceMore = false;
	}
}

/** Packets can be nested as often as somebody likes. Real ones aren't. */
const DEEPEST = 12;

export function decode(b: Uint8Array, start: number, end: number, link: number, f: Frame): Frame {
	f.reset(b, start, end, link);
	linkLayer(f, start, link, 0);
	return f;
}

/** `need` bytes have to follow. Otherwise the recording was cut here. */
function lacks(f: Frame, at: number, need: number): boolean {
	if (at + need <= f.end) return false;
	f.short = true;
	return true;
}

function linkLayer(f: Frame, at: number, link: number, depth: number): void {
	const { b } = f;
	switch (link) {
		case 1:
			return ethernet(f, at, depth);
		case 0: {
			if (lacks(f, at, 4)) return;
			// The family number is in the byte order of the computer that recorded it.
			const family = Math.min(le32(b, at), u32(b, at));
			return network(f, at + 4, family === 2 ? 0x0800 : [10, 24, 28, 30].includes(family) ? 0x86dd : 0, depth);
		}
		case 108:
			return lacks(f, at, 4) ? undefined : network(f, at + 4, u32(b, at) === 2 ? 0x0800 : 0x86dd, depth);
		case 12:
		case 14:
		case 101:
		case 228:
		case 229:
			return rawIp(f, at, depth);
		case 113:
			if (lacks(f, at, 16)) return;
			if (u16(b, at + 4) === 6) f.macSrc = at + 6;
			return cooked(f, at + 16, u16(b, at + 14), depth);
		case 276:
			if (lacks(f, at, 20)) return;
			if (b[at + 11] === 6) f.macSrc = at + 12;
			return cooked(f, at + 20, u16(b, at), depth);
		case 9:
		case 50:
			// Cisco's routers put their own framing on the same lines.
			if ((b[at]! & 0x7f) === 0x0f) return hdlc(f, at, depth);
			return ppp(f, at, depth);
		case 51:
			return network(f, at, 0x8864, depth);
		case 104:
			return hdlc(f, at, depth);
		case 105:
			return wifi(f, at, f.end, false, depth);
		case 127: {
			if (lacks(f, at, 8)) return;
			const length = le16(b, at + 2);
			// Flags come first, after the card's clock. They say whether a checksum follows and whether the header was padded.
			const has = le32(b, at + 4);
			let words = 1;
			for (let word = has; word & 0x80000000 && words < 8; words++) word = le32(b, at + 4 + 4 * words);
			let p = at + 4 + 4 * words;
			if (has & 1) p = at + ((p - at + 7) & ~7) + 8;
			const flags = has & 2 ? b[p]! : 0;
			return lacks(f, at, length) ? undefined : wifi(f, at + length, f.end - (flags & 0x10 ? 4 : 0), !!(flags & 0x20), depth);
		}
		case 119: {
			if (lacks(f, at, 24)) return;
			const length = u32(b, at) === 0x80211001 ? u32(b, at + 4) : Math.min(le32(b, at + 4), 144);
			return lacks(f, at, length) ? undefined : wifi(f, at + length, f.end, false, depth);
		}
		case 163:
			return lacks(f, at, 8) || lacks(f, at, u32(b, at + 4)) ? undefined : wifi(f, at + u32(b, at + 4), f.end, false, depth);
		case 192: {
			if (lacks(f, at, 8) || depth > DEEPEST) return;
			const next = at + Math.max(8, le16(b, at + 2));
			f.link = le32(b, at + 4) & 0xffff;
			return lacks(f, next, 0) ? undefined : linkLayer(f, next, f.link, depth + 1);
		}
		case 149:
		case 258: {
			if (lacks(f, at, 73) || depth > DEEPEST) return;
			const next = at + Math.max(73, le32(b, at));
			f.comm = at + 56;
			f.link = le32(b, at + 8) & 0xffff;
			return lacks(f, next, 0) ? undefined : linkLayer(f, next, f.link, depth + 1);
		}
		case 239:
			// Linux's packet filter logs: type, length and value, one after another. 9 is the packet.
			for (let p = at + 4; p + 4 <= f.end; ) {
				const length = le16(b, p);
				if (length < 4) break;
				if (le16(b, p + 2) === 9) return rawIp(f, p + 4, depth);
				p += (length + 3) & ~3;
			}
			return;
		case 117:
			return lacks(f, at, 4) ? undefined : rawIp(f, at + ((b[at]! + 3) & ~3), depth);
		case 189:
		case 220:
		case 249:
		case 266:
			f.proto = P.usb;
			return;
		case 187:
		case 201:
		case 251:
		case 254:
		case 256:
			f.proto = P.bluetooth;
			return;
		case 195:
		case 215:
		case 230:
			f.proto = P.zigbee;
			return;
		case 227:
			f.proto = P.can;
	}
}

function ethernet(f: Frame, at: number, depth: number): void {
	const { b } = f;
	if (lacks(f, at, 14)) {
		if (at + 12 <= f.end) {
			f.macDst = at;
			f.macSrc = at + 6;
		}
		f.proto = P.ethernet;
		return;
	}
	f.macDst = at;
	f.macSrc = at + 6;
	f.proto = P.ethernet;
	let type = u16(b, at + 12);
	let p = at + 14;
	for (let tags = 0; (type === 0x8100 || type === 0x88a8 || type === 0x9100) && tags < 8; tags++) {
		if (lacks(f, p, 4)) return;
		// With two tags, the inner one is the customer's own.
		f.vlan = u16(b, p) & 0xfff;
		type = u16(b, p + 2);
		p += 4;
	}
	f.type = type;
	if (type >= 0x600) return network(f, p, type, depth);
	llc(f, p, depth);
}

function cooked(f: Frame, at: number, type: number, depth: number): void {
	for (let tags = 0; (type === 0x8100 || type === 0x88a8 || type === 0x9100) && tags < 8; tags++, at += 4) {
		if (lacks(f, at, 4)) return;
		f.vlan = u16(f.b, at) & 0xfff;
		type = u16(f.b, at + 2);
	}
	f.type = type;
	if (type === 4) return llc(f, at, depth);
	network(f, at, type, depth);
}

/** 802.3 frames with a length instead of a type, and the content of Wi-Fi frames. */
function llc(f: Frame, at: number, depth: number): void {
	const { b } = f;
	f.net = at;
	f.proto = P.llc;
	if (lacks(f, at, 3)) return;
	const service = u16(b, at);
	if (service === 0xaaaa) {
		if (lacks(f, at, 8)) return;
		const maker = (b[at + 3]! << 16) | u16(b, at + 4);
		const type = u16(b, at + 6);
		f.type = type;
		if (maker === 0x00000c && type === 0x2000) {
			f.proto = P.cdp;
			f.net = at + 8;
		} else if (maker === 0x00000c && type === 0x010b) {
			f.proto = P.stp;
			f.net = at + 8;
		} else if (maker === 0 || maker === 0x0000f8) network(f, at + 8, type, depth);
	} else if (service === 0x4242) {
		f.proto = P.stp;
		f.net = at + 3;
	} else if (service === 0xffff || service === 0xe0e0) f.proto = P.ipx;
	else if (service === 0xf0f0) f.proto = P.nbds;
}

function rawIp(f: Frame, at: number, depth: number): void {
	if (lacks(f, at, 1)) return;
	const version = f.b[at]! >> 4;
	network(f, at, version === 4 ? 0x0800 : version === 6 ? 0x86dd : 0, depth);
}

function hdlc(f: Frame, at: number, depth: number): void {
	if (lacks(f, at, 4)) return;
	const type = u16(f.b, at + 2);
	// Cisco uses this number to ask whether the line still works.
	network(f, at + 4, type === 0x8035 ? 0 : type, depth);
}

function ppp(f: Frame, at: number, depth: number): void {
	const { b } = f;
	f.proto = P.ppp;
	let p = at;
	if (b[p] === 0xff && b[p + 1] === 0x03) p += 2;
	if (lacks(f, p, 2)) return;
	// The first byte can be left out when it's 0.
	const short = b[p]! & 1;
	const type = short ? b[p]! : u16(b, p);
	p += short ? 1 : 2;
	f.net = p;
	if (type === 0x21) network(f, p, 0x0800, depth);
	else if (type === 0x57) network(f, p, 0x86dd, depth);
	else if (type === 0x281) network(f, p, 0x8847, depth);
}

function network(f: Frame, at: number, type: number, depth: number): void {
	const { b } = f;
	f.net = at;
	if (depth > DEEPEST) {
		f.bad = true;
		return;
	}
	f.proto = ETHER_TO_PROTOCOL[type] ?? f.proto;
	if (type === 0x0800) return ipv4(f, at, depth);
	if (type === 0x86dd) return ipv6(f, at, depth);
	if (type === 0x8847 || type === 0x8848) {
		let p = at;
		// The last label has a mark.
		for (let labels = 0; labels < 16; labels++, p += 4) {
			if (lacks(f, p, 4)) return;
			if (b[p + 2]! & 1) break;
		}
		p += 4;
		const version = b[p]! >> 4;
		if (p < f.end && (version === 4 || version === 6)) rawIp(f, p, depth + 1);
		// Ethernet over MPLS starts with a control word.
		else if (version === 0 && p + 18 <= f.end && u32(b, p) === 0 && !f.flat) {
			f.tunnel = true;
			ethernet(f, p + 4, depth + 1);
		}
		return;
	}
	if (type === 0x8864) return lacks(f, at, 6) ? undefined : ppp(f, at + 6, depth + 1);
	// 802.1ah: a whole Ethernet frame behind a service number.
	if (type === 0x88e7 && !f.flat && !lacks(f, at, 18)) {
		f.tunnel = true;
		ethernet(f, at + 4, depth + 1);
	}
}

function ipv4(f: Frame, at: number, depth: number): void {
	const { b } = f;
	f.proto = P.ipv4;
	if (lacks(f, at, 20)) return;
	const header = (b[at]! & 15) * 4;
	if (b[at]! >> 4 !== 4 || header < 20) {
		f.bad = true;
		return;
	}
	f.ip = 4;
	f.src = at + 12;
	f.dst = at + 16;
	f.inner = b[at + 9]!;
	const total = u16(b, at + 2);
	// When the network card does the splitting, the length is still 0. Anything shorter than the header is wrong.
	if (total && total < header) f.bad = true;
	f.ipEnd = total >= header ? Math.min(f.end, at + total) : f.end;
	f.size = total >= header ? at + total : f.end;
	const pieces = u16(b, at + 6);
	f.pieceId = u16(b, at + 4);
	f.pieceAt = (pieces & 0x1fff) * 8;
	f.pieceMore = !!(pieces & 0x2000);
	f.piece = f.pieceAt ? 2 : f.pieceMore ? 1 : 0;
	if (lacks(f, at, header)) return;
	transport(f, at + header, depth);
}

function ipv6(f: Frame, at: number, depth: number): void {
	const { b } = f;
	f.proto = P.ipv6;
	if (lacks(f, at, 40)) return;
	if (b[at]! >> 4 !== 6) {
		f.bad = true;
		return;
	}
	f.ip = 6;
	f.src = at + 8;
	f.dst = at + 24;
	f.piece = f.pieceAt = f.pieceId = 0;
	f.pieceMore = false;
	const length = u16(b, at + 4);
	f.ipEnd = length ? Math.min(f.end, at + 40 + length) : f.end;
	f.size = length ? at + 40 + length : f.end;
	let next = b[at + 6]!;
	let p = at + 40;
	for (let headers = 0; headers < 12; headers++) {
		f.inner = next;
		if (![0, 43, 44, 51, 60, 135, 139, 140].includes(next)) break;
		if (lacks(f, p, 8)) return;
		next = b[p]!;
		if (f.inner === 44) {
			const pieces = u16(b, p + 2);
			f.pieceId = u32(b, p + 4);
			f.pieceAt = pieces & 0xfff8;
			f.pieceMore = !!(pieces & 1);
			f.piece = f.pieceAt ? 2 : f.pieceMore ? 1 : 0;
			p += 8;
			if (f.piece === 2) {
				f.inner = next;
				break;
			}
		} else p += f.inner === 51 ? (b[p + 1]! + 2) * 4 : (b[p + 1]! + 1) * 8;
	}
	transport(f, p, depth);
}

function transport(f: Frame, at: number, depth: number): void {
	const { b, inner } = f;
	// Until here, this was where the packet ended when it was sent.
	const sentEnd = f.size;
	f.at = at;
	f.proto = IP_TO_PROTOCOL[inner] ?? f.proto;
	f.data = Math.min(at, f.ipEnd);
	f.dataEnd = f.ipEnd;
	f.size = Math.max(0, sentEnd - at);
	if (f.piece === 2) {
		f.at = -1;
		f.proto = f.ip === 4 ? P.ipv4 : P.ipv6;
		return;
	}
	const room = f.ipEnd - at;
	if (inner === 6) {
		if (room < 4) {
			f.short = true;
			return;
		}
		f.sport = u16(b, at);
		f.dport = u16(b, at + 2);
		if (room < 20) {
			f.short = true;
			f.data = f.ipEnd;
			return;
		}
		f.seq = u32(b, at + 4);
		f.ack = u32(b, at + 8);
		f.flags = u16(b, at + 12) & 0xfff;
		const header = (b[at + 12]! >> 4) * 4;
		if (header < 20) f.bad = true;
		f.data = Math.min(at + Math.max(header, 20), f.ipEnd);
		f.size = Math.max(0, sentEnd - at - Math.max(header, 20));
		return;
	}
	if (inner === 17 || inner === 136) {
		if (room < 8) {
			f.short = true;
			if (room >= 4) {
				f.sport = u16(b, at);
				f.dport = u16(b, at + 2);
			}
			f.data = f.ipEnd;
			return;
		}
		f.sport = u16(b, at);
		f.dport = u16(b, at + 2);
		const length = u16(b, at + 4);
		if (length && length < 8) f.bad = true;
		f.data = at + 8;
		f.size = length >= 8 ? length - 8 : Math.max(0, sentEnd - f.data);
		// A piece says how long the whole is.
		if (length >= 8 && !f.piece) f.dataEnd = Math.min(f.ipEnd, at + length);
		if (f.piece) return;
		if (f.dport === 4789 && b[f.data]! & 8 && f.dataEnd - f.data >= 22) return inside(f, f.data + 8, 1, depth, P.vxlan);
		if (f.dport === 6081 && f.dataEnd - f.data >= 22) {
			const next = f.data + 8 + (b[f.data]! & 0x3f) * 4;
			if (u16(b, f.data + 2) === 0x6558) return inside(f, next, 1, depth, P.geneve);
			if ([0x0800, 0x86dd].includes(u16(b, f.data + 2))) return inside(f, next, 101, depth, P.geneve);
		}
		// Phone networks: a user's own packets.
		if (f.dport === 2152 && f.dataEnd - f.data >= 28 && b[f.data + 1] === 255 && (b[f.data]! & 0xf0) === 0x30) {
			let next = f.data + 8 + (b[f.data]! & 7 ? 4 : 0);
			for (let more = b[f.data]! & 4 ? b[next - 1]! : 0, n = 0; more && n < 8; n++) {
				const size = b[next]! * 4;
				if (!size) return;
				next += size;
				more = b[next - 1]!;
			}
			if ([4, 6].includes(b[next]! >> 4)) return inside(f, next, 101, depth, P.gtp);
		}
		return;
	}
	if (inner === 132) {
		if (room < 12) f.short = true;
		if (room >= 4) {
			f.sport = u16(b, at);
			f.dport = u16(b, at + 2);
		}
		f.data = Math.min(at + 12, f.ipEnd);
		return;
	}
	if (f.piece) return;
	if (inner === 4 || inner === 41) return inside(f, at, 101, depth, f.proto);
	if (inner === 97 && room >= 16) return inside(f, at + 2, 1, depth, f.proto);
	if (inner === 137 && !f.flat) {
		f.tunnel = true;
		return network(f, at, 0x8847, depth + 1);
	}
	if (inner === 47 && room >= 4) {
		const has = u16(b, at);
		const type = u16(b, at + 2);
		// Checksum, routing, key and sequence number are there only when they're announced. PPTP has its own version.
		const pptp = (has & 7) === 1;
		const next = at + 4 + (has & 0xc000 ? 4 : 0) + (has & 0x2000 ? 4 : 0) + (has & 0x1000 ? 4 : 0) + (pptp && has & 0x80 ? 4 : 0);
		f.data = Math.min(next, f.ipEnd);
		if (next >= f.ipEnd || has & 0x4000) return;
		if (type === 0x6558) return inside(f, next, 1, depth, P.gre);
		// Cisco's ERSPAN puts eight or twelve more bytes before the frame.
		if (type === 0x88be) return inside(f, next + (has & 0x1000 ? 8 : 0), 1, depth, P.gre);
		if (type === 0x22eb) return inside(f, next + 12, 1, depth, P.gre);
		if (f.flat) return;
		if (type === 0x880b) {
			f.tunnel = true;
			return ppp(f, next, depth + 1);
		}
		if (ETHER_TO_PROTOCOL[type]) {
			f.tunnel = true;
			network(f, next, type, depth + 1);
		}
	}
}

/** Goes on with the packet inside this one. If that isn't one after all, the outer packet stands. */
function inside(f: Frame, at: number, link: number, depth: number, proto: number): void {
	const { ip, src, dst, inner, sport, dport, data, dataEnd, size, ipEnd, end, net, at: transport, macDst, macSrc, type } = f;
	f.proto = proto;
	if (at >= ipEnd || depth > DEEPEST || f.flat) return;
	f.end = ipEnd;
	f.ip = 0;
	f.sport = f.dport = f.data = f.dataEnd = f.at = -1;
	linkLayer(f, at, link, depth + 1);
	f.tunnel = true;
	// The outer frame has the hardware addresses that were really there.
	if (macDst >= 0) [f.macDst, f.macSrc] = [macDst, macSrc];
	f.end = end;
	if (f.ip) return;
	Object.assign(f, { ip, src, dst, inner, sport, dport, data, dataEnd, size, ipEnd, net, at: transport, type, proto });
}

// ── Wi-Fi ─────────────────────────────────────────────────────────

function wifi(f: Frame, at: number, end: number, padded: boolean, depth: number): void {
	const { b } = f;
	f.proto = P.wifi;
	f.wifi = at;
	if (lacks(f, at, 10)) return;
	// Kind, subkind and eight flags, the first byte first.
	f.control = u16(b, at);
	const kind = (b[at]! >> 2) & 3;
	const sub = b[at]! >> 4;
	const flags = b[at + 1]!;
	f.macDst = at + 4;
	if (kind === 1) {
		// A short answer names only who it's for. The others name the sender too.
		if (sub !== 12 && sub !== 13 && at + 16 <= f.end) f.macSrc = at + 10;
		return;
	}
	if (lacks(f, at, 24)) return;
	const to = flags & 1;
	const from = flags & 2;
	f.macSrc = at + 10;
	if (kind !== 2) return;
	if (to) f.macDst = at + 16;
	if (from) f.macSrc = to ? at + 24 : at + 16;
	let p = at + 24 + (to && from ? 6 : 0);
	if (sub & 8) {
		// Several packets in one: only the outer addresses are known.
		if (b[p]! & 0x80) return;
		p += 2;
		if (flags & 0x80) p += 4;
	}
	if (padded) p = at + ((p - at + 3) & ~3);
	// No content, or nobody without the key can read it.
	if (sub & 4 || flags & 0x40 || p + 8 > end) return;
	if (u16(b, p) !== 0xaaaa || b[p + 2] !== 3) return;
	const whole = f.end;
	f.end = Math.min(end, whole);
	llc(f, p, depth);
	f.end = whole;
	if (f.proto === P.llc) f.proto = P.wifi;
}
