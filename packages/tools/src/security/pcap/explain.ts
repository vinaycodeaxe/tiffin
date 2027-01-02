/**
 * One packet in full: a tree of everything its headers say, with the place of each value, and one line that sums it up.
 * Names of fields are those of the protocols, and `keys` are Wireshark's names for them in filters.
 */
import { key4, key6, keyMac, type Key } from './addresses';
import { bare, hex, hex16, hex32, ipv4Text, ipv6Text, le16, le32, macText, plain, startsWith, u16, u24, u32, words } from './bytes';
import { DHCP_MESSAGES, DHCP_OPTIONS, DHCPV6_MESSAGES, dnsType, DNS_CODES, DNS_OPCODES, isDns, looksLikeDns, NETBIOS_OPCODES, readDhcp, readDhcpv6, readDns } from './dns';
import { headEnd, looksLikeRequest, looksLikeResponse, readHead } from './http';
import { ETHERTYPES, filterWord, guessByPort, IP_PROTOCOLS, LINKS, P, protocols } from './protocols';
import { framesIn, initialKeys, looksLikeQuic, openInitial, QUIC_FRAMES, quicVersion, readQuic, Crypto } from './quic';
import { hideInLine, hideSecrets, snmp } from './signin';
import { isoTime } from '../when';
import { certificatesIn, isGrease, ja3, ja4, looksLikeDtls, looksLikeTls, readHello, suiteName, TLS_ALERTS, TLS_EXTENSIONS, TLS_GROUPS, TLS_HANDSHAKES, TLS_RECORDS, TLS_SIGNATURES, versionName } from './tls';

export type Raw = number | string;
export interface Detail {
	name: string;
	value: string;
	/** Where it is in the packet. What comes from elsewhere has -1, or lies behind the packet's end. */
	at: number;
	end: number;
	keys?: string[];
	raw?: Raw;
	inside?: Detail[];
}
export interface Context {
	/** What the index knows about the packet, and what can't be seen in it alone. */
	frame: Detail[];
	/** TCP's numbers count from here. */
	seq?: number;
	ack?: number;
	/** What the conversation is, which one packet doesn't always tell. */
	proto: number;
	/** It's from the side that asks. */
	asks?: boolean;
	/** Bytes of the next packets, when a message goes on there. */
	more?: Uint8Array;
	/** QUIC: the address the client chose first, and whether it sent this. */
	quic?: { dcid: Uint8Array; client: boolean };
}
export interface Explained {
	layers: Detail[];
	info: string;
	/** A message starts here and goes on in the next packets. */
	open: boolean;
}

/** A value that lies behind the end of a cut packet is neither shown nor found. */
const item = (name: string, value: string | number | undefined, at: number, size: number, keys?: string | string[], raw?: Raw, inside?: Detail[]): Detail => {
	const there = value !== undefined && !Number.isNaN(value);
	return {
		name,
		value: there ? String(value) : '–',
		at,
		end: at < 0 ? -1 : at + size,
		...(keys && there ? { keys: typeof keys === 'string' ? [keys] : keys, raw: raw ?? value } : {}),
		...(inside?.length ? { inside } : {})
	};
};
const yes = (bit: unknown): string => (bit ? '1' : '0');

export function explain(packet: Uint8Array, link: number, context: Context): Explained {
	const reader = new Reader(packet, context);
	reader.link(0, link, packet.length, 0);
	return { layers: [item('Frame', `${packet.length} bytes`, 0, packet.length, 'frame', 'frame', context.frame), ...reader.layers], info: reader.info, open: reader.open };
}

class Reader {
	readonly layers: Detail[] = [];
	info = '';
	open = false;
	constructor(
		private b: Uint8Array,
		private readonly context: Context
	) {}

	private layer(name: string, value: string, at: number, end: number, key: string, inside: Detail[]): Detail {
		const layer: Detail = { name, value, at, end: Math.min(end, Math.max(at, end)), keys: [key], raw: key, inside };
		this.layers.push(layer);
		return layer;
	}
	private rest(at: number, end: number, name = 'Data'): void {
		if (at < end) this.layer(name, `${end - at} bytes`, at, end, 'data', [item('Bytes', hex(this.b, at, Math.min(end, at + 64)) + (end - at > 64 ? '…' : ''), at, end - at)]);
	}

	// ── Link layer ────────────────────────────────────────────────

	link(at: number, link: number, end: number, depth: number): void {
		const { b } = this;
		if (depth > 12) return;
		this.info ||= LINKS[link] ?? `Link type ${link}`;
		switch (link) {
			case 1:
				return this.ethernet(at, end, depth);
			case 0:
			case 108: {
				const family = Math.min(le32(b, at), u32(b, at));
				this.layer('Loopback', '', at, at + 4, 'null', [item('Family', family, at, 4, 'null.type')]);
				return this.network(at + 4, end, family === 2 ? 0x0800 : 0x86dd, depth);
			}
			case 12:
			case 14:
			case 101:
			case 228:
			case 229:
				return this.raw(at, end, depth);
			case 113: {
				const type = u16(b, at + 14);
				const way = u16(b, at);
				this.layer('Linux cooked capture', '', at, at + 16, 'sll', [
					item('Direction', SLL_WAYS[way] ?? way, at, 2, 'sll.pkttype', way),
					item('Link layer address', hex(b, at + 6, at + 6 + Math.min(8, u16(b, at + 4)), ':'), at + 6, 8, u16(b, at + 4) === 6 ? 'sll.src.eth' : undefined, keyMac(b, at + 6)),
					item('Protocol', ETHERTYPES[type] ?? hex16(type), at + 14, 2, 'sll.etype', type)
				]);
				return type === 4 ? this.llc(at + 16, end, depth) : this.network(at + 16, end, type, depth);
			}
			case 276: {
				const type = u16(b, at);
				this.layer('Linux cooked capture v2', '', at, at + 20, 'sll', [
					item('Protocol', ETHERTYPES[type] ?? hex16(type), at, 2, 'sll.etype', type),
					item('Interface index', u32(b, at + 4), at + 4, 4, 'sll.ifindex'),
					item('Direction', SLL_WAYS[b[at + 10]!] ?? b[at + 10]!, at + 10, 1, 'sll.pkttype', b[at + 10]!),
					item('Link layer address', hex(b, at + 12, at + 12 + Math.min(8, b[at + 11]!), ':'), at + 12, 8, b[at + 11] === 6 ? 'sll.src.eth' : undefined, keyMac(b, at + 12))
				]);
				return type === 4 ? this.llc(at + 20, end, depth) : this.network(at + 20, end, type, depth);
			}
			case 9:
			case 50:
				return (b[at]! & 0x7f) === 0x0f ? this.hdlc(at, end, depth) : this.ppp(at, end, depth);
			case 51:
				return this.network(at, end, 0x8864, depth);
			case 104:
				return this.hdlc(at, end, depth);
			case 105:
				return this.wifi(at, end, end, false, depth);
			case 127: {
				const length = le16(b, at + 2);
				const has = le32(b, at + 4);
				const inside = [item('Length', length, at + 2, 2, 'radiotap.length'), item('Present flags', hex32(has), at + 4, 4, 'radiotap.present.word', has)];
				let words = 1;
				for (let word = has; word & 0x80000000 && words < 8; words++) word = le32(b, at + 4 + 4 * words);
				let p = at + 4 + 4 * words;
				const align = (size: number) => (p = at + ((p - at + size - 1) & ~(size - 1)));
				let flags = 0;
				if (has & 1) {
					align(8);
					inside.push(item('MAC timestamp', `${le32(b, p) + le32(b, p + 4) * 2 ** 32} µs`, p, 8));
					p += 8;
				}
				if (has & 2) {
					flags = b[p]!;
					inside.push(item('Flags', `0x${hex(b, p, p + 1)}`, p++, 1, 'radiotap.flags', flags));
				}
				if (has & 4) {
					inside.push(item('Data rate', `${b[p]! / 2} Mb/s`, p, 1, 'radiotap.datarate', b[p]! / 2));
					p++;
				}
				if (has & 8) {
					align(2);
					inside.push(item('Channel frequency', `${le16(b, p)} MHz`, p, 2, ['radiotap.channel.freq', 'wlan_radio.frequency'], le16(b, p)));
					p += 4;
				}
				if (has & 16) p += 2;
				if (has & 32) inside.push(item('Antenna signal', `${(b[p]! << 24) >> 24} dBm`, p, 1, ['radiotap.dbm_antsignal', 'wlan_radio.signal_dbm'], (b[p]! << 24) >> 24));
				this.layer('Radiotap header', '', at, at + length, 'radiotap', inside);
				return this.wifi(at + length, end - (flags & 16 ? 4 : 0), end, !!(flags & 32), depth);
			}
			case 119: {
				const length = u32(b, at) === 0x80211001 ? u32(b, at + 4) : Math.min(le32(b, at + 4), 144);
				this.layer('Prism header', '', at, at + length, 'prism', []);
				return this.wifi(at + length, end, end, false, depth);
			}
			case 163:
				this.layer('AVS header', '', at, at + u32(b, at + 4), 'wlancap', []);
				return this.wifi(at + u32(b, at + 4), end, end, false, depth);
			case 192: {
				const length = Math.max(8, le16(b, at + 2));
				this.layer('PPI header', '', at, at + length, 'ppi', [item('Link type', LINKS[le32(b, at + 4)] ?? le32(b, at + 4), at + 4, 4)]);
				return this.link(at + length, le32(b, at + 4) & 0xffff, end, depth + 1);
			}
			case 149:
			case 258: {
				const length = Math.max(73, le32(b, at));
				const inner = le32(b, at + 8) & 0xffff;
				const text = (p: number, size: number) => words(b, p, Math.max(p, Math.min(p + size, b.indexOf(0, p) < 0 ? p + size : b.indexOf(0, p))));
				this.layer('PKTAP header', text(at + 56, 20), at, at + length, 'pktap', [
					item('Interface', text(at + 12, 24), at + 12, 24, 'pktap.ifname'),
					item('Direction', b[at + 36]! & 1 ? 'in' : 'out', at + 36, 4),
					item('Process ID', le32(b, at + 52), at + 52, 4, ['pktap.pid', 'frame.darwin.process_info.pid']),
					item('Process', text(at + 56, 20), at + 56, 17, ['pktap.cmdname', 'frame.darwin.process_info.pname'])
				]);
				return this.link(at + length, inner, end, depth + 1);
			}
			case 239:
				this.layer('Linux netfilter log', '', at, at + 4, 'nflog', [item('Group', u16(b, at + 2), at + 2, 2, 'nflog.res_id')]);
				for (let p = at + 4; p + 4 <= end && le16(b, p) >= 4; p += (le16(b, p) + 3) & ~3) {
					const from = p + 4;
					const stop = Math.min(end, p + le16(b, p));
					if (le16(b, p + 2) === 10) this.layers.at(-1)!.inside!.push(item('Prefix', words(b, from, stop - 1), from, stop - from, 'nflog.prefix'));
					if (le16(b, p + 2) === 9) return this.raw(from, stop, depth);
				}
				return;
			case 117:
				return this.raw(at + ((b[at]! + 3) & ~3), end, depth);
		}
		this.rest(at, end, LINKS[link] ?? `Link type ${link}`);
	}

	private ethernet(at: number, end: number, depth: number): void {
		const { b } = this;
		if (end - at < 14) return this.rest(at, end, 'Ethernet');
		const type = u16(b, at + 12);
		this.layer('Ethernet', `${macText(b, at + 6)} → ${macText(b, at)}`, at, at + 14, 'eth', [
			item('Destination', macText(b, at), at, 6, ['eth.dst', 'eth.addr'], keyMac(b, at)),
			item('Source', macText(b, at + 6), at + 6, 6, ['eth.src', 'eth.addr'], keyMac(b, at + 6)),
			type >= 0x600 ? item('Type', `${ETHERTYPES[type] ?? 'Unknown'} (${hex16(type)})`, at + 12, 2, 'eth.type', type) : item('Length', type, at + 12, 2, 'eth.len')
		]);
		this.info = `${macText(b, at + 6)} → ${macText(b, at)}`;
		if (type >= 0x600) return this.network(at + 14, end, type, depth);
		this.llc(at + 14, Math.min(end, at + 14 + type), depth);
	}

	private llc(at: number, end: number, depth: number): void {
		const { b } = this;
		const service = u16(b, at);
		const snap = service === 0xaaaa;
		const type = u16(b, at + 6);
		const maker = u24(b, at + 3);
		this.layer('Logical link control', '', at, at + (snap ? 8 : 3), 'llc', [
			item('DSAP', `0x${hex(b, at, at + 1)}`, at, 1, 'llc.dsap', b[at]!),
			item('SSAP', `0x${hex(b, at + 1, at + 2)}`, at + 1, 1, 'llc.ssap', b[at + 1]!),
			item('Control', `0x${hex(b, at + 2, at + 3)}`, at + 2, 1, 'llc.control', b[at + 2]!),
			...(snap ? [item('Organization code', hex(b, at + 3, at + 6, ':'), at + 3, 3, 'llc.oui', maker), item('Protocol', ETHERTYPES[type] ?? hex16(type), at + 6, 2, maker === 0x00000c ? 'llc.cisco_pid' : ['llc.type', 'eth.type'], type)] : [])
		]);
		if (snap && maker === 0x00000c) return type === 0x2000 ? this.cdp(at + 8, end) : type === 0x010b ? this.stp(at + 8, end) : this.rest(at + 8, end);
		if (snap) return this.network(at + 8, end, type, depth);
		if (service === 0x4242) return this.stp(at + 3, end);
		this.rest(at + 3, end);
	}

	private raw(at: number, end: number, depth: number): void {
		const version = this.b[at]! >> 4;
		this.network(at, end, version === 4 ? 0x0800 : version === 6 ? 0x86dd : 0, depth);
	}

	private hdlc(at: number, end: number, depth: number): void {
		const type = u16(this.b, at + 2);
		const name = type === 0x8035 ? 'SLARP' : (ETHERTYPES[type] ?? hex16(type));
		this.layer('Cisco HDLC', name, at, at + 4, 'chdlc', [item('Protocol', name, at + 2, 2, 'chdlc.protocol', type)]);
		this.info = name;
		if (type === 0x8035) this.rest(at + 4, end, name);
		else this.network(at + 4, end, type, depth);
	}

	private ppp(at: number, end: number, depth: number): void {
		const { b } = this;
		let p = at;
		if (b[p] === 0xff && b[p + 1] === 0x03) p += 2;
		const short = b[p]! & 1;
		const type = short ? b[p]! : u16(b, p);
		const size = short ? 1 : 2;
		const names: Record<number, string> = { 0x21: 'IPv4', 0x57: 'IPv6', 0x281: 'MPLS', 0xc021: 'LCP', 0xc023: 'PAP', 0xc223: 'CHAP', 0x8021: 'IPCP', 0x8057: 'IPV6CP', 0xfd: 'Compressed' };
		this.layer('PPP', names[type] ?? hex16(type), at, p + size, 'ppp', [item('Protocol', names[type] ?? hex16(type), p, size, 'ppp.protocol', type)]);
		this.info = `PPP ${names[type] ?? hex16(type)}`;
		p += size;
		const next = type === 0x21 ? 0x0800 : type === 0x57 ? 0x86dd : type === 0x281 ? 0x8847 : 0;
		if (next) this.network(p, end, next, depth);
		else this.rest(p, end, names[type]);
	}

	// ── Network layer ─────────────────────────────────────────────

	private network(at: number, end: number, type: number, depth: number): void {
		const { b } = this;
		if (depth > 12 || at > end) return;
		switch (type) {
			case 0x0800:
				return this.ipv4(at, end, depth);
			case 0x86dd:
				return this.ipv6(at, end, depth);
			case 0x0806:
			case 0x8035:
				return this.arp(at, end);
			case 0x8100:
			case 0x88a8:
			case 0x9100: {
				const tag = u16(b, at);
				const next = u16(b, at + 2);
				this.layer('VLAN', `ID ${tag & 0xfff}`, at, at + 4, 'vlan', [
					item('Priority', tag >> 13, at, 2, 'vlan.priority'),
					item('ID', tag & 0xfff, at, 2, 'vlan.id'),
					item('Type', ETHERTYPES[next] ?? hex16(next), at + 2, 2, 'vlan.etype', next)
				]);
				return next >= 0x600 ? this.network(at + 4, end, next, depth + 1) : this.llc(at + 4, end, depth + 1);
			}
			case 0x8847:
			case 0x8848: {
				let p = at;
				for (let last = false; !last && p + 4 <= end && p < at + 64; p += 4) {
					last = !!(b[p + 2]! & 1);
					const label = u24(b, p) >> 4;
					this.layer('MPLS', `Label ${label}`, p, p + 4, 'mpls', [item('Label', label, p, 3, 'mpls.label'), item('Experimental bits', (b[p + 2]! >> 1) & 7, p + 2, 1, 'mpls.exp'), item('Bottom of stack', yes(last), p + 2, 1, 'mpls.bottom', +last), item('TTL', b[p + 3]!, p + 3, 1, 'mpls.ttl')]);
				}
				const version = b[p]! >> 4;
				if (version === 4 || version === 6) return this.raw(p, end, depth + 1);
				if (!version && !u32(b, p)) return this.ethernet(p + 4, end, depth + 1);
				return this.rest(p, end);
			}
			case 0x8863:
			case 0x8864: {
				const codes: Record<number, string> = { 0: 'Session data', 7: 'Offer', 9: 'Initiation', 0x19: 'Request', 0x65: 'Session confirmation', 0xa7: 'Terminate' };
				this.layer('PPPoE', codes[b[at + 1]!] ?? '', at, at + 6, type === 0x8863 ? 'pppoed' : 'pppoes', [item('Code', codes[b[at + 1]!] ?? b[at + 1]!, at + 1, 1, 'pppoe.code', b[at + 1]!), item('Session ID', hex16(u16(b, at + 2)), at + 2, 2, 'pppoe.session_id', u16(b, at + 2)), item('Payload length', u16(b, at + 4), at + 4, 2, 'pppoe.payload_length')]);
				this.info = `PPPoE ${codes[b[at + 1]!] ?? ''}`;
				return type === 0x8864 ? this.ppp(at + 6, end, depth + 1) : this.rest(at + 6, end, 'PPPoE tags');
			}
			case 0x888e: {
				const kinds: Record<number, string> = { 0: 'EAP packet', 1: 'Start', 2: 'Logoff', 3: 'Key' };
				this.info = `EAPOL ${kinds[b[at + 1]!] ?? ''}`;
				return void this.layer('802.1X authentication', kinds[b[at + 1]!] ?? '', at, end, 'eapol', [item('Version', b[at]!, at, 1, 'eapol.version'), item('Type', kinds[b[at + 1]!] ?? b[at + 1]!, at + 1, 1, 'eapol.type', b[at + 1]!), item('Length', u16(b, at + 2), at + 2, 2, 'eapol.len')]);
			}
			case 0x88cc:
				return this.lldp(at, end);
			case 0x88e7:
				this.layer('Provider backbone bridge', '', at, at + 4, 'ieee8021ah', []);
				return this.ethernet(at + 4, end, depth + 1);
			case 0x2000:
				return this.cdp(at, end);
		}
		if (ETHERTYPES[type]) this.info = ETHERTYPES[type];
		this.rest(at, end, ETHERTYPES[type] ?? 'Data');
	}

	private arp(at: number, end: number): void {
		const { b } = this;
		const op = u16(b, at + 6);
		const plainArp = u16(b, at + 2) === 0x0800 && b[at + 4] === 6 && b[at + 5] === 4;
		const ops: Record<number, string> = { 1: 'request', 2: 'reply', 3: 'reverse request', 4: 'reverse reply' };
		const inside = [item('Hardware type', u16(b, at), at, 2, 'arp.hw.type'), item('Protocol type', hex16(u16(b, at + 2)), at + 2, 2, 'arp.proto.type', u16(b, at + 2)), item('Operation', ops[op] ?? op, at + 6, 2, 'arp.opcode', op)];
		if (plainArp) {
			const [from, to] = [ipv4Text(b, at + 14), ipv4Text(b, at + 24)];
			const mac = macText(b, at + 8);
			inside.push(
				item('Sender MAC address', mac, at + 8, 6, 'arp.src.hw_mac', keyMac(b, at + 8)),
				item('Sender IP address', from, at + 14, 4, 'arp.src.proto_ipv4', key4(b, at + 14)),
				item('Target MAC address', macText(b, at + 18), at + 18, 6, 'arp.dst.hw_mac', keyMac(b, at + 18)),
				item('Target IP address', to, at + 24, 4, 'arp.dst.proto_ipv4', key4(b, at + 24))
			);
			this.info = op === 1 ? (from === to ? `${from} announces itself` : from === '0.0.0.0' ? `Who has ${to}? (Probe)` : `Who has ${to}? Tell ${from}`) : op === 2 ? `${from} is at ${mac}` : `ARP ${ops[op] ?? op}`;
		} else this.info = `ARP ${ops[op] ?? op}`;
		this.layer('Address resolution protocol', ops[op] ?? '', at, Math.min(end, at + 28), 'arp', inside);
	}

	private ipv4(at: number, end: number, depth: number): void {
		const { b } = this;
		const header = (b[at]! & 15) * 4;
		const total = u16(b, at + 2);
		const pieces = u16(b, at + 6);
		const inner = b[at + 9]!;
		const [from, to] = [ipv4Text(b, at + 12), ipv4Text(b, at + 16)];
		const offset = (pieces & 0x1fff) * 8;
		const inside = [
			item('Version', b[at]! >> 4, at, 1, 'ip.version'),
			item('Header length', `${header} bytes`, at, 1, 'ip.hdr_len', header),
			item('Differentiated services', `0x${hex(b, at + 1, at + 2)} (DSCP ${b[at + 1]! >> 2}, ECN ${b[at + 1]! & 3})`, at + 1, 1, 'ip.dsfield', b[at + 1]!),
			item('Total length', total, at + 2, 2, 'ip.len'),
			item('Identification', hex16(u16(b, at + 4)), at + 4, 2, 'ip.id', u16(b, at + 4)),
			item('Don’t fragment', yes(pieces & 0x4000), at + 6, 1, 'ip.flags.df', +!!(pieces & 0x4000)),
			item('More fragments', yes(pieces & 0x2000), at + 6, 1, 'ip.flags.mf', +!!(pieces & 0x2000)),
			item('Fragment offset', offset, at + 6, 2, 'ip.frag_offset', offset / 8),
			item('Time to live', b[at + 8]!, at + 8, 1, 'ip.ttl'),
			item('Protocol', `${IP_PROTOCOLS[inner] ?? 'Unknown'} (${inner})`, at + 9, 1, 'ip.proto', inner),
			item('Header checksum', hex16(u16(b, at + 10)), at + 10, 2, 'ip.checksum', u16(b, at + 10)),
			item('Source', from, at + 12, 4, ['ip.src', 'ip.addr'], key4(b, at + 12)),
			item('Destination', to, at + 16, 4, ['ip.dst', 'ip.addr'], key4(b, at + 16))
		];
		if (header > 20) inside.push(item('Options', hex(b, at + 20, at + header), at + 20, header - 20));
		this.layer('Internet Protocol 4', `${from} → ${to}`, at, at + Math.max(20, header), 'ip', inside);
		this.info = `${IP_PROTOCOLS[inner] ?? `IP protocol ${inner}`} ${from} → ${to}`;
		const stop = total >= header ? Math.min(end, at + total) : end;
		if (header < 20) return;
		if (offset || pieces & 0x2000) {
			this.info = `Fragment of a packet, ${offset}–${offset + stop - at - header - 1} (ID ${hex16(u16(b, at + 4))})`;
			if (offset) return this.rest(at + header, stop, 'Fragment');
		}
		this.transport(at + header, stop, inner, depth, !!(pieces & 0x2000), total >= header ? total - header : stop - at - header);
	}

	private ipv6(at: number, end: number, depth: number): void {
		const { b } = this;
		const [from, to] = [ipv6Text(b, at + 8), ipv6Text(b, at + 24)];
		const length = u16(b, at + 4);
		let next = b[at + 6]!;
		const inside = [
			item('Version', b[at]! >> 4, at, 1, ['ipv6.version', 'ip.version']),
			item('Traffic class', `0x${hex(Uint8Array.of((u16(b, at) >> 4) & 255))}`, at, 2, 'ipv6.tclass', (u16(b, at) >> 4) & 255),
			item('Flow label', `0x${(u24(b, at + 1) & 0xfffff).toString(16).padStart(5, '0')}`, at + 1, 3, 'ipv6.flow', u24(b, at + 1) & 0xfffff),
			item('Payload length', length, at + 4, 2, 'ipv6.plen'),
			item('Next header', `${IP_PROTOCOLS[next] ?? 'Unknown'} (${next})`, at + 6, 1, 'ipv6.nxt', next),
			item('Hop limit', b[at + 7]!, at + 7, 1, 'ipv6.hlim'),
			item('Source', from, at + 8, 16, ['ipv6.src', 'ipv6.addr'], key6(b, at + 8)),
			item('Destination', to, at + 24, 16, ['ipv6.dst', 'ipv6.addr'], key6(b, at + 24))
		];
		const layer = this.layer('Internet Protocol 6', `${from} → ${to}`, at, at + 40, 'ipv6', inside);
		const stop = length ? Math.min(end, at + 40 + length) : end;
		let p = at + 40;
		let more = false;
		for (let headers = 0; headers < 12 && [0, 43, 44, 51, 60, 135, 139, 140].includes(next) && p + 8 <= stop; headers++) {
			const kind = next;
			next = b[p]!;
			const size = kind === 44 ? 8 : kind === 51 ? (b[p + 1]! + 2) * 4 : (b[p + 1]! + 1) * 8;
			const offset = kind === 44 ? u16(b, p + 2) & 0xfff8 : 0;
			more = kind === 44 && !!(b[p + 3]! & 1);
			inside.push(
				item(IP_PROTOCOLS[kind] ?? `Header ${kind}`, '', p, size, undefined, undefined, [
					item('Next header', `${IP_PROTOCOLS[next] ?? 'Unknown'} (${next})`, p, 1),
					...(kind === 44 ? [item('Offset', offset, p + 2, 2, 'ipv6.fraghdr.offset', offset / 8), item('More fragments', yes(more), p + 3, 1, 'ipv6.fraghdr.more', +more), item('Identification', hex32(u32(b, p + 4)), p + 4, 4, 'ipv6.fraghdr.ident', u32(b, p + 4))] : [])
				])
			);
			p += size;
			if (offset || more) this.info = `Fragment of a packet, ${offset}–${offset + stop - p - 1}`;
			if (offset) return this.rest(p, stop, 'Fragment');
		}
		layer.end = Math.min(stop, p);
		if (!more) this.info = `${IP_PROTOCOLS[next] ?? `IP protocol ${next}`} ${from} → ${to}`;
		this.transport(p, stop, next, depth, more, length ? length - (p - at - 40) : stop - p);
	}

	// ── Transport ─────────────────────────────────────────────────

	private transport(at: number, end: number, inner: number, depth: number, piece: boolean, sent: number): void {
		const { b } = this;
		if (at > end) return;
		switch (inner) {
			case 6:
				return this.tcp(at, end, sent);
			case 17:
			case 136:
				return this.udp(at, end, inner, depth, piece);
			case 1:
				return this.icmp(at, end, depth);
			case 58:
				return this.icmpv6(at, end, depth);
			case 4:
				return this.network(at, end, 0x0800, depth + 1);
			case 41:
				return this.network(at, end, 0x86dd, depth + 1);
			case 137:
				return this.network(at, end, 0x8847, depth + 1);
			case 97:
				return this.ethernet(at + 2, end, depth + 1);
			case 47: {
				const has = u16(b, at);
				const type = u16(b, at + 2);
				const pptp = (has & 7) === 1;
				let p = at + 4;
				const inside = [item('Flags and version', hex16(has), at, 2, 'gre.flags_and_version', has), item('Protocol', ETHERTYPES[type] ?? { 0x6558: 'Ethernet', 0x880b: 'PPP', 0x88be: 'ERSPAN', 0x22eb: 'ERSPAN III' }[type] ?? hex16(type), at + 2, 2, 'gre.proto', type)];
				if (has & 0xc000) p += 4;
				if (has & 0x2000) {
					inside.push(pptp ? item('Call ID', u16(b, p + 2), p + 2, 2, 'gre.key.call_id') : item('Key', hex32(u32(b, p)), p, 4, 'gre.key', u32(b, p)));
					p += 4;
				}
				if (has & 0x1000) {
					inside.push(item('Sequence number', u32(b, p), p, 4, 'gre.sequence_number'));
					p += 4;
				}
				if (pptp && has & 0x80) p += 4;
				this.layer('Generic routing encapsulation', '', at, p, 'gre', inside);
				if (type === 0x6558) return this.ethernet(p, end, depth + 1);
				if (type === 0x88be) return this.ethernet(p + (has & 0x1000 ? 8 : 0), end, depth + 1);
				if (type === 0x22eb) return this.ethernet(p + 12, end, depth + 1);
				if (type === 0x880b) return p < end ? this.ppp(p, end, depth + 1) : undefined;
				return this.network(p, end, type, depth + 1);
			}
			case 50:
				this.info = `ESP (SPI ${hex32(u32(b, at))})`;
				return void this.layer('Encapsulating security payload', 'encrypted', at, end, 'esp', [item('SPI', hex32(u32(b, at)), at, 4, 'esp.spi', u32(b, at)), item('Sequence number', u32(b, at + 4), at + 4, 4, 'esp.sequence')]);
			case 132: {
				const [from, to] = [u16(b, at), u16(b, at + 2)];
				const chunks: Record<number, string> = { 0: 'DATA', 1: 'INIT', 2: 'INIT ACK', 3: 'SACK', 4: 'HEARTBEAT', 5: 'HEARTBEAT ACK', 6: 'ABORT', 7: 'SHUTDOWN', 8: 'SHUTDOWN ACK', 9: 'ERROR', 10: 'COOKIE ECHO', 11: 'COOKIE ACK', 14: 'SHUTDOWN COMPLETE' };
				const inside = [item('Source port', from, at, 2, ['sctp.srcport', 'sctp.port']), item('Destination port', to, at + 2, 2, ['sctp.dstport', 'sctp.port']), item('Verification tag', hex32(u32(b, at + 4)), at + 4, 4, 'sctp.verification_tag', u32(b, at + 4))];
				const names: string[] = [];
				for (let p = at + 12; p + 4 <= end && u16(b, p + 2) >= 4; p += (u16(b, p + 2) + 3) & ~3) {
					names.push(chunks[b[p]!] ?? String(b[p]));
					inside.push(item('Chunk', names.at(-1)!, p, Math.min(u16(b, p + 2), end - p), 'sctp.chunk_type', b[p]!));
				}
				this.layer('SCTP', `${from} → ${to}`, at, end, 'sctp', inside);
				this.info = `${from} → ${to} ${names.join(', ')}`;
				return;
			}
		}
		const names: Record<number, string> = { 2: 'igmp', 51: 'ah', 88: 'eigrp', 89: 'ospf', 103: 'pim', 112: 'vrrp', 115: 'l2tp' };
		const name = IP_PROTOCOLS[inner];
		if (!name || !names[inner]) return this.rest(at, end, name);
		const inside: Detail[] = [];
		if (inner === 2) {
			const kinds: Record<number, string> = { 0x11: 'Membership query', 0x12: 'Membership report v1', 0x16: 'Membership report v2', 0x17: 'Leave group', 0x22: 'Membership report v3' };
			const group = b[at] === 0x22 ? (u16(b, at + 6) ? ipv4Text(b, at + 12) : '') : ipv4Text(b, at + 4);
			inside.push(item('Type', kinds[b[at]!] ?? b[at]!, at, 1, 'igmp.type', b[at]!), ...(group ? [item('Group', group, b[at] === 0x22 ? at + 12 : at + 4, 4, 'igmp.maddr', key4(b, b[at] === 0x22 ? at + 12 : at + 4))] : []));
			this.info = `${kinds[b[at]!] ?? 'IGMP'} ${group}`;
		} else if (inner === 89) {
			const kinds: Record<number, string> = { 1: 'Hello', 2: 'Database description', 3: 'Link state request', 4: 'Link state update', 5: 'Link state acknowledgment' };
			inside.push(item('Type', kinds[b[at + 1]!] ?? b[at + 1]!, at + 1, 1, 'ospf.msg', b[at + 1]!), item('Router', ipv4Text(b, at + 4), at + 4, 4, 'ospf.srcrouter', key4(b, at + 4)), item('Area', ipv4Text(b, at + 8), at + 8, 4, 'ospf.area_id', key4(b, at + 8)));
			this.info = `OSPF ${kinds[b[at + 1]!] ?? ''}`;
		} else if (inner === 112) {
			inside.push(item('Virtual router', b[at + 1]!, at + 1, 1, 'vrrp.virt_rtr_id'), item('Priority', b[at + 2]!, at + 2, 1, 'vrrp.prio'));
			this.info = `VRRP router ${b[at + 1]}, priority ${b[at + 2]}`;
		}
		this.layer(name, '', at, end, names[inner], inside);
	}

	private tcp(at: number, end: number, sent: number): void {
		const { b, context } = this;
		const [from, to] = [u16(b, at), u16(b, at + 2)];
		const ports = [item('Source port', from, at, 2, ['tcp.srcport', 'tcp.port']), item('Destination port', to, at + 2, 2, ['tcp.dstport', 'tcp.port'])];
		if (end - at < 20) {
			this.layer('Transmission Control Protocol', `${from} → ${to}`, at, end, 'tcp', ports);
			this.info = `${from} → ${to}`;
			return;
		}
		const flags = u16(b, at + 12) & 0xfff;
		const header = Math.max(20, (b[at + 12]! >> 4) * 4);
		const data = Math.min(end, at + header);
		const size = Math.max(0, sent - header);
		const names = FLAGS.filter(([bit]) => flags & bit).map(([, name]) => name);
		const [seq, ack] = [u32(b, at + 4), u32(b, at + 8)];
		const relative = (n: number, base: number | undefined) => (base === undefined ? n : (n - base) >>> 0);
		const mine = relative(seq, context.seq);
		const theirs = flags & 16 ? relative(ack, context.ack) : 0;
		const inside = [
			...ports,
			item('Sequence number', mine, at + 4, 4, 'tcp.seq'),
			item('Sequence number (raw)', seq, at + 4, 4, 'tcp.seq_raw'),
			item('Acknowledgment number', theirs, at + 8, 4, 'tcp.ack'),
			item('Acknowledgment number (raw)', ack, at + 8, 4, 'tcp.ack_raw'),
			item('Header length', `${header} bytes`, at + 12, 1, 'tcp.hdr_len', header),
			item(
				'Flags',
				names.join(', ') || '–',
				at + 12,
				2,
				'tcp.flags',
				flags,
				FLAGS.map(([bit, name, key]) => item(name, yes(flags & bit), at + (bit > 255 ? 12 : 13), 1, `tcp.flags.${key}`, +!!(flags & bit)))
			),
			item('Window', u16(b, at + 14), at + 14, 2, 'tcp.window_size_value'),
			item('Checksum', hex16(u16(b, at + 16)), at + 16, 2, 'tcp.checksum', u16(b, at + 16)),
			...(flags & 32 ? [item('Urgent pointer', u16(b, at + 18), at + 18, 2, 'tcp.urgent_pointer')] : []),
			item('Payload', `${size} bytes`, data, end - data, 'tcp.len', size)
		];
		const options: Detail[] = [];
		for (let p = at + 20; p < data && b[p] && options.length < 40; ) {
			const kind = b[p]!;
			const length = kind === 1 ? 1 : b[p + 1]!;
			if (kind !== 1 && length < 2) break;
			if (kind === 2) options.push(item('Maximum segment size', u16(b, p + 2), p, length, 'tcp.options.mss_val'));
			else if (kind === 3) options.push(item('Window scale', `×${2 ** b[p + 2]!}`, p, length, 'tcp.options.wscale.shift', b[p + 2]!));
			else if (kind === 4) options.push(item('Selective acknowledgment allowed', '', p, length, 'tcp.options.sack_perm', u16(b, p)));
			else if (kind === 5) options.push(item('Selective acknowledgment', Array.from({ length: (length - 2) >> 3 }, (_, i) => `${relative(u32(b, p + 2 + 8 * i), context.ack)}–${relative(u32(b, p + 6 + 8 * i), context.ack)}`).join(', '), p, length));
			else if (kind === 8) options.push(item('Timestamps', `${u32(b, p + 2)}, echo ${u32(b, p + 6)}`, p, length, 'tcp.options.timestamp.tsval', u32(b, p + 2)));
			else if (kind !== 1) options.push(item(({ 19: 'MD5 signature', 28: 'User timeout', 29: 'Authentication', 30: 'Multipath TCP', 34: 'Fast open' } as Record<number, string>)[kind] ?? `Option ${kind}`, hex(b, p + 2, p + length), p, length));
			p += length;
		}
		if (options.length) inside.splice(-1, 0, item('Options', '', at + 20, data - at - 20, undefined, undefined, options));
		this.layer('Transmission Control Protocol', `${from} → ${to}`, at, data, 'tcp', inside);
		this.info = `${from} → ${to} [${names.join(', ')}] Seq=${mine}${flags & 16 ? ` Ack=${theirs}` : ''} Win=${u16(b, at + 14)} Len=${size}`;
		if (data >= end || flags & 4) return;
		if (context.more?.length) {
			// Goes on in the next packets, so the message is read as a whole.
			const whole = new Uint8Array(end + context.more.length);
			whole.set(b.subarray(0, end));
			whole.set(context.more, end);
			this.b = whole;
			this.app(data, whole.length, false, from, to, end);
			return;
		}
		this.app(data, end, false, from, to, end);
	}

	private udp(at: number, end: number, inner: number, depth: number, piece: boolean): void {
		const { b } = this;
		const [from, to] = [u16(b, at), u16(b, at + 2)];
		const length = u16(b, at + 4);
		this.layer(inner === 17 ? 'User Datagram Protocol' : 'UDP-Lite', `${from} → ${to}`, at, Math.min(end, at + 8), inner === 17 ? 'udp' : 'udplite', [
			item('Source port', from, at, 2, ['udp.srcport', 'udp.port']),
			item('Destination port', to, at + 2, 2, ['udp.dstport', 'udp.port']),
			item('Length', length, at + 4, 2, 'udp.length'),
			item('Checksum', hex16(u16(b, at + 6)), at + 6, 2, 'udp.checksum', u16(b, at + 6))
		]);
		const data = at + 8;
		const stop = length >= 8 && !piece ? Math.min(end, at + length) : end;
		if (!piece) this.info = `${from} → ${to} Len=${length >= 8 ? length - 8 : stop - data}`;
		if (data >= stop) return;
		if (piece) return this.rest(data, stop);
		if (to === 4789 && b[data]! & 8) {
			this.layer('VXLAN', `Network ${u24(b, data + 4)}`, data, data + 8, 'vxlan', [item('Network identifier', u24(b, data + 4), data + 4, 3, 'vxlan.vni')]);
			return this.ethernet(data + 8, stop, depth + 1);
		}
		if (to === 6081) {
			const next = data + 8 + (b[data]! & 0x3f) * 4;
			const type = u16(b, data + 2);
			this.layer('Geneve', `Network ${u24(b, data + 4)}`, data, next, 'geneve', [item('Protocol', ETHERTYPES[type] ?? hex16(type), data + 2, 2, 'geneve.proto_type', type), item('Network identifier', u24(b, data + 4), data + 4, 3, 'geneve.vni')]);
			return type === 0x6558 ? this.ethernet(next, stop, depth + 1) : this.network(next, stop, type, depth + 1);
		}
		if (to === 2152 && b[data + 1] === 255 && (b[data]! & 0xf0) === 0x30) {
			let next = data + 8 + (b[data]! & 7 ? 4 : 0);
			for (let more = b[data]! & 4 ? b[next - 1]! : 0, n = 0; more && n < 8 && b[next]; n++) {
				next += b[next]! * 4;
				more = b[next - 1]!;
			}
			this.layer('GTP', `Tunnel ${hex32(u32(b, data + 4))}`, data, next, 'gtp', [item('Tunnel endpoint', hex32(u32(b, data + 4)), data + 4, 4, 'gtp.teid', u32(b, data + 4))]);
			if ([4, 6].includes(b[next]! >> 4)) return this.raw(next, stop, depth + 1);
			return this.rest(next, stop);
		}
		this.app(data, stop, true, from, to, stop);
	}

	private icmp(at: number, end: number, depth: number): void {
		const { b } = this;
		const [type, code] = [b[at]!, b[at + 1]!];
		const names: Record<number, string> = { 0: 'Echo reply', 3: 'Destination unreachable', 4: 'Source quench', 5: 'Redirect', 8: 'Echo request', 9: 'Router advertisement', 10: 'Router solicitation', 11: 'Time exceeded', 12: 'Parameter problem', 13: 'Timestamp request', 14: 'Timestamp reply', 17: 'Address mask request', 18: 'Address mask reply' };
		const why: Record<number, string> = { 0: 'network unreachable', 1: 'host unreachable', 2: 'protocol unreachable', 3: 'port unreachable', 4: 'fragmentation needed', 5: 'source route failed', 6: 'network unknown', 7: 'host unknown', 9: 'network prohibited', 10: 'host prohibited', 13: 'administratively prohibited' };
		const name = names[type] ?? `Type ${type}`;
		const reason = type === 3 ? (why[code] ?? '') : type === 11 ? (code ? 'fragment reassembly' : 'in transit') : type === 5 ? `gateway ${ipv4Text(b, at + 4)}` : '';
		const echo = type === 8 || type === 0;
		const inside = [item('Type', `${type} (${name})`, at, 1, 'icmp.type', type), item('Code', `${code}${reason && type !== 5 ? ` (${reason})` : ''}`, at + 1, 1, 'icmp.code', code), item('Checksum', hex16(u16(b, at + 2)), at + 2, 2, 'icmp.checksum', u16(b, at + 2))];
		if (echo) inside.push(item('Identifier', u16(b, at + 4), at + 4, 2, 'icmp.ident'), item('Sequence number', u16(b, at + 6), at + 6, 2, 'icmp.seq'));
		if (type === 5) inside.push(item('Gateway', ipv4Text(b, at + 4), at + 4, 4, 'icmp.redir_gw', key4(b, at + 4)));
		if (type === 3 && code === 4) inside.push(item('MTU of next hop', u16(b, at + 6), at + 6, 2, 'icmp.mtu'));
		this.layer('Internet Control Message Protocol', name, at, Math.min(end, at + 8), 'icmp', inside);
		const info = `${name}${reason ? ` (${reason})` : ''}${echo ? ` id=${u16(b, at + 4)} seq=${u16(b, at + 6)}` : ''}`;
		if ([3, 4, 5, 11, 12].includes(type) && end - at > 28) this.quoted(at + 8, end, 0x0800, depth, info);
		else this.rest(at + 8, end);
		this.info = info;
	}

	private icmpv6(at: number, end: number, depth: number): void {
		const { b } = this;
		const [type, code] = [b[at]!, b[at + 1]!];
		const names: Record<number, string> = { 1: 'Destination unreachable', 2: 'Packet too big', 3: 'Time exceeded', 4: 'Parameter problem', 128: 'Echo request', 129: 'Echo reply', 130: 'Multicast listener query', 131: 'Multicast listener report', 132: 'Multicast listener done', 133: 'Router solicitation', 134: 'Router advertisement', 135: 'Neighbor solicitation', 136: 'Neighbor advertisement', 137: 'Redirect', 143: 'Multicast listener report v2' };
		const why: Record<number, string> = { 0: 'no route', 1: 'administratively prohibited', 2: 'beyond scope', 3: 'address unreachable', 4: 'port unreachable', 5: 'source address failed policy', 6: 'reject route' };
		const name = names[type] ?? `Type ${type}`;
		const inside = [item('Type', `${type} (${name})`, at, 1, 'icmpv6.type', type), item('Code', `${code}${type === 1 && why[code] ? ` (${why[code]})` : ''}`, at + 1, 1, 'icmpv6.code', code), item('Checksum', hex16(u16(b, at + 2)), at + 2, 2, 'icmpv6.checksum', u16(b, at + 2))];
		let info = name + (type === 1 && why[code] ? ` (${why[code]})` : '');
		if (type === 128 || type === 129) {
			inside.push(item('Identifier', u16(b, at + 4), at + 4, 2, 'icmpv6.echo.identifier'), item('Sequence number', u16(b, at + 6), at + 6, 2, 'icmpv6.echo.sequence_number'));
			info += ` id=${u16(b, at + 4)} seq=${u16(b, at + 6)}`;
		}
		if (type >= 133 && type <= 137) {
			const starts: Record<number, number> = { 133: 8, 134: 16, 135: 24, 136: 24, 137: 40 };
			if (type >= 135) {
				const target = ipv6Text(b, at + 8);
				inside.push(item('Target address', target, at + 8, 16, type === 135 ? 'icmpv6.nd.ns.target_address' : type === 136 ? 'icmpv6.nd.na.target_address' : 'icmpv6.nd.rd.target_address', key6(b, at + 8)));
				info += ` ${target}`;
			} else if (type === 134) inside.push(item('Router lifetime', `${u16(b, at + 6)} s`, at + 6, 2, 'icmpv6.nd.ra.router_lifetime', u16(b, at + 6)));
			for (let p = at + starts[type]!; p + 8 <= end && b[p + 1]; p += b[p + 1]! * 8) {
				const size = b[p + 1]! * 8;
				if (b[p] === 1 || b[p] === 2) inside.push(item(b[p] === 1 ? 'Source link-layer address' : 'Target link-layer address', macText(b, p + 2), p, size, ['icmpv6.opt.linkaddr', 'eth.addr'], keyMac(b, p + 2)));
				else if (b[p] === 3) inside.push(item('Prefix', `${ipv6Text(b, p + 16)}/${b[p + 2]}`, p, size, 'icmpv6.opt.prefix', key6(b, p + 16)));
				else if (b[p] === 5) inside.push(item('MTU', u32(b, p + 4), p, size, 'icmpv6.opt.mtu'));
				else if (b[p] === 25) inside.push(item('DNS server', ipv6Text(b, p + 8), p, size, 'icmpv6.opt.rdnss', key6(b, p + 8)));
				else if (b[p] === 31) inside.push(item('DNS search list', bare(words(b, p + 9, p + size)), p, size));
			}
		}
		this.layer('ICMP for IPv6', name, at, type < 128 ? Math.min(end, at + 8) : end, 'icmpv6', inside);
		if (type >= 1 && type <= 4 && end - at > 48) this.quoted(at + 8, end, 0x86dd, depth, info);
		this.info = info;
	}

	/** The start of the packet that caused an error message. */
	private quoted(at: number, end: number, type: number, depth: number, info: string): void {
		const context = this.context;
		const inner = new Reader(this.b.subarray(0, end), { frame: [], proto: P.other });
		inner.network(at, end, type, depth + 1);
		this.layers.push(...inner.layers.filter((layer) => layer.keys?.[0] !== 'data'));
		this.info = info;
		void context;
	}

	// ── Wi-Fi ─────────────────────────────────────────────────────

	private wifi(at: number, end: number, all: number, padded: boolean, depth: number): void {
		const { b } = this;
		const kind = (b[at]! >> 2) & 3;
		const sub = b[at]! >> 4;
		const flags = b[at + 1]!;
		const name = WIFI[kind * 16 + sub] ?? ['Management frame', 'Control frame', 'Data', 'Extension'][kind]!;
		const mac = (label: string, p: number, ...keys: string[]) => item(label, macText(b, p), p, 6, [...keys, 'wlan.addr'], keyMac(b, p));
		const inside = [
			item('Type', `${name} (${kind}/${sub})`, at, 1, 'wlan.fc.type_subtype', kind * 16 + sub),
			item('Kind', kind, at, 1, 'wlan.fc.type'),
			item('To access point', yes(flags & 1), at + 1, 1, 'wlan.fc.tods', flags & 1),
			item('From access point', yes(flags & 2), at + 1, 1, 'wlan.fc.fromds', +!!(flags & 2)),
			item('Sent again', yes(flags & 8), at + 1, 1, 'wlan.fc.retry', +!!(flags & 8)),
			item('Protected', yes(flags & 0x40), at + 1, 1, 'wlan.fc.protected', +!!(flags & 0x40)),
			item('Duration', `${le16(b, at + 2)} µs`, at + 2, 2, 'wlan.duration', le16(b, at + 2))
		];
		this.info = name;
		if (kind === 1) {
			inside.push(mac('Receiver', at + 4, 'wlan.ra'));
			if (sub !== 12 && sub !== 13 && at + 16 <= end) inside.push(mac('Transmitter', at + 10, 'wlan.ta'));
			return void this.layer('Wi-Fi (802.11)', name, at, end, 'wlan', inside);
		}
		const [to, from] = [flags & 1, flags & 2];
		const four = to && from;
		if (kind === 0) inside.push(mac('Destination', at + 4, 'wlan.da', 'wlan.ra'), mac('Source', at + 10, 'wlan.sa', 'wlan.ta'), mac('Network (BSSID)', at + 16, 'wlan.bssid'));
		else {
			inside.push(mac('Receiver', at + 4, 'wlan.ra', ...(to ? (from ? [] : ['wlan.bssid']) : ['wlan.da'])), mac('Transmitter', at + 10, 'wlan.ta', ...(from ? (to ? [] : ['wlan.bssid']) : ['wlan.sa'])));
			inside.push(mac(four ? 'Destination' : to ? 'Destination' : from ? 'Source' : 'Network (BSSID)', at + 16, ...(to ? ['wlan.da'] : from ? ['wlan.sa'] : ['wlan.bssid'])));
			if (four) inside.push(mac('Source', at + 24, 'wlan.sa'));
		}
		inside.push(item('Sequence number', le16(b, at + 22) >> 4, at + 22, 2, 'wlan.seq'));
		let p = at + 24 + (four ? 6 : 0);
		const qos = kind === 2 && sub & 8;
		if (qos) p += flags & 0x80 ? 6 : 2;
		if (padded) p = at + ((p - at + 3) & ~3);
		this.layer('Wi-Fi (802.11)', name, at, Math.min(end, p), 'wlan', inside);
		if (kind === 0) return this.management(p, end, sub, name);
		if (sub & 4 || p >= end) return;
		if (flags & 0x40) {
			this.info = `${name}, encrypted`;
			return this.rest(p, all, 'Encrypted data');
		}
		if (u16(b, p) === 0xaaaa) return this.llc(p, end, depth);
		this.rest(p, end);
	}

	private management(at: number, end: number, sub: number, name: string): void {
		const { b } = this;
		const inside: Detail[] = [];
		const skip: Record<number, number> = { 0: 4, 1: 6, 2: 10, 3: 6, 5: 12, 8: 12, 11: 6 };
		if (sub === 12 || sub === 10) {
			const reasons: Record<number, string> = { 1: 'unspecified', 2: 'authentication no longer valid', 3: 'the station is leaving', 4: 'inactivity', 5: 'too many stations', 6: 'not authenticated', 7: 'not associated', 8: 'the station is leaving', 15: '4-way handshake timeout' };
			const why = reasons[le16(b, at)] ?? String(le16(b, at));
			this.info = `${name}: ${why}`;
			return void this.layer('Wi-Fi management', '', at, end, 'wlan.mgt', [item('Reason', why, at, 2, 'wlan.fixed.reason_code', le16(b, at))]);
		}
		if (skip[sub] === undefined && sub !== 4) return this.rest(at, end);
		const start = at + (skip[sub] ?? 0);
		for (let p = start; p + 2 <= end && inside.length < 60; p += 2 + b[p + 1]!) {
			const size = b[p + 1]!;
			const from = p + 2;
			if (from + size > end) break;
			const tag = b[p]!;
			if (tag === 0) {
				const ssid = b[from] ? words(b, from, from + size) : '';
				inside.push(item('Network name (SSID)', ssid || '(hidden)', p, 2 + size, 'wlan.ssid', ssid));
				this.info = `${name}, ${ssid || 'hidden name'}`;
			} else if (tag === 3) inside.push(item('Channel', b[from]!, p, 2 + size, 'wlan.ds.current_channel'));
			else if (tag === 1 || tag === 50) inside.push(item('Supported rates', Array.from(b.subarray(from, from + size), (r) => `${(r & 127) / 2}`).join(', ') + ' Mb/s', p, 2 + size));
			else if (tag === 7) inside.push(item('Country', words(b, from, from + 2), p, 2 + size, 'wlan.country_info.code'));
			else if (tag === 48) inside.push(item('Security (RSN)', hex(b, from, from + size), p, 2 + size));
			else if (tag === 45) inside.push(item('802.11n', '', p, 2 + size));
			else if (tag === 191) inside.push(item('802.11ac', '', p, 2 + size));
			else if (tag === 255 && b[from] === 35) inside.push(item('802.11ax', '', p, 2 + size));
			else if (tag === 221) inside.push(item('Vendor-specific', hex(b, from, from + 3, ':'), p, 2 + size, 'wlan.tag.oui', u24(b, from)));
			else inside.push(item(`Tag ${tag}`, `${size} bytes`, p, 2 + size));
		}
		this.layer('Wi-Fi management', '', at, end, 'wlan.mgt', inside);
	}

	// ── Switches ──────────────────────────────────────────────────

	private stp(at: number, end: number): void {
		const { b } = this;
		const bridge = (p: number) => `${u16(b, p) & 0xf000}/${u16(b, p) & 0xfff}/${macText(b, p + 2)}`;
		const inside = [item('Version', b[at + 2]!, at + 2, 1, 'stp.version'), item('Type', b[at + 3]!, at + 3, 1, 'stp.type')];
		if (b[at + 3] !== 0x80) inside.push(item('Root bridge', bridge(at + 5), at + 5, 8, 'stp.root.hw', keyMac(b, at + 7)), item('Cost to root', u32(b, at + 13), at + 13, 4, 'stp.root.cost'), item('Bridge', bridge(at + 17), at + 17, 8, 'stp.bridge.hw', keyMac(b, at + 19)), item('Port', hex16(u16(b, at + 25)), at + 25, 2, 'stp.port', u16(b, at + 25)));
		this.layer('Spanning tree protocol', '', at, end, 'stp', inside);
		this.info = b[at + 3] === 0x80 ? 'Topology change' : `Root ${bridge(at + 5)}, cost ${u32(b, at + 13)}`;
	}

	private lldp(at: number, end: number): void {
		const { b } = this;
		const names: Record<number, string> = { 1: 'Chassis ID', 2: 'Port ID', 3: 'Time to live', 4: 'Port description', 5: 'System name', 6: 'System description', 7: 'Capabilities', 8: 'Management address' };
		const keys: Record<number, string> = { 1: 'lldp.chassis.id', 2: 'lldp.port.id', 3: 'lldp.time_to_live', 4: 'lldp.port.desc', 5: 'lldp.tlv.system.name', 6: 'lldp.tlv.system.desc', 7: 'lldp.tlv.enable_system_cap', 8: 'lldp.mgn.addr.ip4' };
		const inside: Detail[] = [];
		for (let p = at; p + 2 <= end && b[p] && inside.length < 60; ) {
			const head = u16(b, p);
			const kind = head >> 9;
			const from = p + 2;
			const stop = Math.min(end, from + (head & 511));
			let value = '';
			if (kind === 1 || kind === 2) value = (kind === 1 ? b[from] === 4 : b[from] === 3) ? macText(b, from + 1) : b[from] === 5 && b[from + 1] === 1 ? ipv4Text(b, from + 2) : words(b, from + 1, stop);
			else if (kind === 3) value = `${u16(b, from)} s`;
			else if (kind >= 4 && kind <= 6) value = words(b, from, stop);
			else if (kind === 8) value = b[from + 1] === 1 ? ipv4Text(b, from + 2) : b[from + 1] === 2 ? ipv6Text(b, from + 2) : hex(b, from + 2, from + 1 + b[from]!, ':');
			else value = hex(b, from, Math.min(stop, from + 32));
			inside.push(item(names[kind] ?? `TLV ${kind}`, value, p, stop - p, keys[kind]));
			if (kind === 5) this.info = value;
			p = stop;
		}
		this.layer('Link layer discovery', '', at, end, 'lldp', inside);
		this.info = ['LLDP', ...inside.filter((i) => i.name === 'System name' || i.name === 'Port ID').map((i) => i.value)].join(' ');
	}

	private cdp(at: number, end: number): void {
		const { b } = this;
		const names: Record<number, string> = { 1: 'Device ID', 2: 'Addresses', 3: 'Port ID', 4: 'Capabilities', 5: 'Software version', 6: 'Platform', 9: 'VTP domain', 10: 'Native VLAN', 11: 'Duplex' };
		const keys: Record<number, string> = { 1: 'cdp.deviceid', 3: 'cdp.portid', 5: 'cdp.software_version', 6: 'cdp.platform', 10: 'cdp.native_vlan' };
		const inside: Detail[] = [];
		for (let p = at + 4; p + 4 <= end && u16(b, p + 2) >= 4 && inside.length < 60; p += u16(b, p + 2)) {
			const kind = u16(b, p);
			const stop = Math.min(end, p + u16(b, p + 2));
			const value = [1, 3, 5, 6, 9].includes(kind) ? words(b, p + 4, stop) : kind === 10 ? String(u16(b, p + 4)) : kind === 2 && u32(b, p + 4) ? ipv4Text(b, p + 13) : hex(b, p + 4, Math.min(stop, p + 36));
			inside.push(item(names[kind] ?? `TLV ${kind}`, value, p, stop - p, keys[kind], kind === 10 ? u16(b, p + 4) : undefined));
		}
		this.layer('Cisco discovery protocol', '', at, end, 'cdp', inside);
		this.info = ['CDP', ...inside.filter((i) => i.name === 'Device ID' || i.name === 'Port ID').map((i) => i.value)].join(' ');
	}

	// ── What programs say ─────────────────────────────────────────

	/** `own`: where this packet ends, when `end` includes bytes of the next ones. */
	private app(at: number, end: number, udp: boolean, from: number, to: number, own: number): void {
		const { b, context } = this;
		const proto = context.proto || guessByPort(udp, from, to) || 0;
		const port = (...ports: number[]) => ports.includes(from) || ports.includes(to);
		if (udp) {
			if (port(53, 5353, 5355, 137) ? looksLikeDns(b, at, end, true) : proto === P.dns && isDns(b, at, end)) return this.dns(at, end, port(137), false, port(5353) ? 'mDNS' : port(5355) ? 'LLMNR' : port(137) ? 'NetBIOS name service' : 'Domain name system', port(5353) ? 'mdns' : port(5355) ? 'llmnr' : port(137) ? 'nbns' : 'dns');
			if (port(67, 68) && readDhcp(b, at, end)) return this.dhcp(at, end);
			if (port(546, 547) && readDhcpv6(b, at, end)) return this.dhcpv6(at, end);
			if (looksLikeQuic(b, at, end) || (proto === P.quic && b[at]! & 0x40)) return this.quic(at, end);
			if (looksLikeDtls(b, at, end)) return this.dtls(at, end);
			if (proto === P.snmp || port(161, 162)) return this.snmp(at, end);
			if (proto === P.ssdp || proto === P.sip || proto === P.syslog || proto === P.wsd) return this.lines(at, end, proto);
			if (proto === P.ntp) return this.ntp(at, end);
			if (proto === P.stun) return u32(b, at + 4) === 0x2112a442 ? this.stun(at, end) : b[at]! >> 6 === 2 ? this.named(at, end, P.rtp) : this.named(at, end, P.stun);
			if (port(4500) && end - at > 8 && u32(b, at)) return this.transport(at, end, 50, 0, false, end - at);
			if (proto === P.tftp) return this.tftp(at, end);
			if (proto && proto !== P.udp) return this.named(at, end, proto);
			return this.rest(at, end);
		}
		if (looksLikeTls(b, at, end)) return this.tls(at, end, own);
		if (looksLikeRequest(b, at, end) || looksLikeResponse(b, at)) return this.http(at, end, own);
		if (proto === P.dns && looksLikeDns(b, at + 2, end, true)) {
			this.open = end < at + 2 + u16(b, at);
			return this.dns(at + 2, Math.min(end, at + 2 + u16(b, at)), false, true, 'Domain name system', 'dns');
		}
		if ([P.ssh, P.ftp, P.smtp, P.pop3, P.imap, P.irc, P.nntp, P.telnet, P.sip, P.rtsp, P.redis, P.ftpData, P.whois, P.memcached, P.xmpp, P.rsync, P.finger].includes(proto as never)) return this.lines(at, end, proto);
		if (proto === P.smb && end - at > 8) return this.smb(at, end);
		if (proto && proto !== P.tcp && proto !== P.http) return this.named(at, end, proto);
		if (proto === P.http) {
			this.rest(at, own, 'Content of an HTTP message');
			return;
		}
		this.rest(at, own);
	}

	private named(at: number, end: number, proto: number): void {
		const name = protocols[proto]!;
		this.layer(name, `${end - at} bytes`, at, end, filterWord(proto), [item('Bytes', hex(this.b, at, Math.min(end, at + 64)) + (end - at > 64 ? '…' : ''), at, end - at)]);
		this.info = `${name}, ${end - at} bytes`;
	}

	private lines(at: number, end: number, proto: number): void {
		const { b } = this;
		const name = protocols[proto]!;
		const inside: Detail[] = [];
		for (let p = at; p < end && inside.length < 200; ) {
			const line = b.indexOf(10, p);
			const next = line < 0 || line >= end ? end : line + 1;
			const text = bare(words(b, p, Math.min(next, p + 2000)));
			if (text) inside.push(item('Line', text, p, next - p, `${filterWord(proto)}.line`));
			p = next;
		}
		this.layer(name, '', at, end, filterWord(proto), inside);
		// A password is the last thing that should be in a table or in a list somebody copies.
		this.info = hideInLine(proto, this.context.asks !== false, inside[0]?.value ?? '').slice(0, 300) || `${name}, ${end - at} bytes`;
	}

	private dns(at: number, end: number, netbios: boolean, tcp: boolean, name: string, key: string): void {
		const { b } = this;
		const message = readDns(b, at, end, netbios);
		if (!message) return this.rest(at, end, name);
		const { flags, response, opcode, code } = message;
		// Wireshark's fields are called after the protocol.
		const own = (name: string) => (netbios ? `nbns.${name}` : `dns.${name}`);
		const op = (netbios ? NETBIOS_OPCODES : DNS_OPCODES)[opcode] ?? String(opcode);
		const inside = [
			...(tcp ? [item('Length', end - at, at - 2, 2, 'dns.length')] : []),
			item('Transaction ID', hex16(message.id), at, 2, own('id'), message.id),
			item('Flags', hex16(flags), at + 2, 2, own('flags'), flags, [
				item('Response', yes(response), at + 2, 1, own('flags.response'), +response),
				item('Operation', op, at + 2, 1, own('flags.opcode'), opcode),
				item('Authoritative', yes(flags & 0x400), at + 2, 1, own('flags.authoritative'), +!!(flags & 0x400)),
				item('Truncated', yes(flags & 0x200), at + 2, 1, own('flags.truncated'), +!!(flags & 0x200)),
				item('Recursion desired', yes(flags & 0x100), at + 2, 1, own('flags.recdesired'), +!!(flags & 0x100)),
				...(response ? [item('Recursion available', yes(flags & 0x80), at + 3, 1, own('flags.recavail'), +!!(flags & 0x80)), item('Authenticated data', yes(flags & 0x20), at + 3, 1, 'dns.flags.authenticated', +!!(flags & 0x20)), item('Result', DNS_CODES[code] ?? code, at + 3, 1, own('flags.rcode'), code & 15)] : [])
			]),
			item('Questions', u16(b, at + 4), at + 4, 2, own('count.queries')),
			item('Answers', u16(b, at + 6), at + 6, 2, own('count.answers')),
			item('Authority records', u16(b, at + 8), at + 8, 2, own('count.auth_rr')),
			item('Additional records', u16(b, at + 10), at + 10, 2, own('count.add_rr'))
		];
		for (const q of message.questions) {
			const type = dnsType(q.type, netbios);
			inside.push(item('Question', `${q.name} ${type}`, q.at, q.end - q.at, undefined, undefined, [item('Name', q.name, q.at, q.end - 4 - q.at, netbios ? 'nbns.name' : 'dns.qry.name'), item('Type', type, q.end - 4, 2, own(netbios ? 'type' : 'qry.type'), q.type), item('Class', q.class & 0x7fff, q.end - 2, 2, own(netbios ? 'class' : 'qry.class'))]));
		}
		const keys: Record<number, string> = { 1: 'dns.a', 2: 'dns.ns', 5: 'dns.cname', 12: 'dns.ptr.domain_name', 16: 'dns.txt', 28: 'dns.aaaa' };
		for (const r of message.records) {
			const type = dnsType(r.type, netbios);
			const size = r.end - r.dataAt;
			const raw = r.type === 1 && size === 4 ? key4(b, r.dataAt) : r.type === 28 && size === 16 ? key6(b, r.dataAt) : r.text;
			const label = { answer: 'Answer', authority: 'Authority', additional: 'Additional' }[r.section];
			inside.push(
				item(label, `${r.name} ${type} ${r.text}`, r.at, r.end - r.at, undefined, undefined, [
					item('Name', r.name, r.at, r.dataAt - 10 - r.at, netbios ? 'nbns.name' : 'dns.resp.name'),
					item('Type', type, r.dataAt - 10, 2, own(netbios ? 'type' : 'resp.type'), r.type),
					...(r.type === 41 ? [] : [item('Time to live', `${r.ttl} s`, r.dataAt - 6, 4, own(netbios ? 'ttl' : 'resp.ttl'), r.ttl)]),
					item('Data', r.text, r.dataAt, size, netbios ? undefined : keys[r.type], raw)
				])
			);
		}
		this.layer(name, `${response ? 'answer' : 'question'}`, at, end, key, inside);
		const q = message.questions[0];
		const asked = message.questions.map((q) => `${dnsType(q.type, netbios)} ${q.name}`).join(', ');
		const answers = message.records.filter((r) => r.section === 'answer');
		const said = answers.map((r) => (r.name === q?.name ? '' : `${r.name} `) + `${dnsType(r.type, netbios)} ${r.text}`).join(', ');
		const label = opcode ? `${op} ` : '';
		if (!response) this.info = `${label}Query ${asked || said}`;
		else this.info = `${label}Answer ${asked}${asked ? ': ' : ''}${code ? (DNS_CODES[code] ?? code) : said || 'nothing'}`;
		this.info = this.info.slice(0, 400);
	}

	private dhcp(at: number, end: number): void {
		const { b } = this;
		const m = readDhcp(b, at, end)!;
		const keys: Record<number, string> = { 1: 'dhcp.option.subnet_mask', 3: 'dhcp.option.router', 6: 'dhcp.option.domain_name_server', 12: 'dhcp.option.hostname', 15: 'dhcp.option.domain_name', 50: 'dhcp.option.requested_ip_address', 51: 'dhcp.option.ip_address_lease_time', 53: 'dhcp.option.dhcp', 54: 'dhcp.option.dhcp_server_id', 60: 'dhcp.option.vendor_class_id' };
		const inside = [
			item('Message', m.op === 1 ? 'from a client' : 'from a server', at, 1, 'dhcp.type', m.op),
			item('Transaction ID', hex32(m.id), at + 4, 4, 'dhcp.id', m.id),
			item('Client address', m.client, at + 12, 4, 'dhcp.ip.client', key4(b, at + 12)),
			item('Your address', m.yours, at + 16, 4, 'dhcp.ip.your', key4(b, at + 16)),
			item('Relay agent', m.relay, at + 24, 4, 'dhcp.ip.relay', key4(b, at + 24)),
			...(m.mac >= 0 ? [item('Client MAC address', macText(b, m.mac), m.mac, 6, 'dhcp.hw.mac_addr', keyMac(b, m.mac))] : []),
			...m.options.map((o) => {
				const raw = [1, 50, 54, 3, 6].includes(o.code) && o.end - o.dataAt >= 4 ? key4(b, o.dataAt) : o.code === 53 ? m.type : o.code === 51 ? m.lease : o.text;
				return item(DHCP_OPTIONS[o.code] ?? `Option ${o.code}`, o.text, o.at, o.end - o.at, keys[o.code], raw);
			})
		];
		const kind = DHCP_MESSAGES[m.type] ?? (m.op === 1 ? 'Request' : 'Reply');
		this.layer('DHCP', kind, at, end, 'dhcp', inside);
		const address = m.type === 2 || m.type === 5 ? m.yours : m.requested || (m.client === '0.0.0.0' ? '' : m.client);
		this.info = [`DHCP ${kind}`, address, m.host && `“${m.host}”`].filter(Boolean).join(' ');
	}

	private dhcpv6(at: number, end: number): void {
		const m = readDhcpv6(this.b, at, end)!;
		const kind = DHCPV6_MESSAGES[m.type]!;
		this.layer('DHCP for IPv6', kind, at, end, 'dhcpv6', [item('Message', kind, at, 1, 'dhcpv6.msgtype', m.type), item('Transaction ID', `0x${m.id.toString(16)}`, at + 1, 3, 'dhcpv6.xid', m.id), ...(m.host ? [item('Client name', m.host, -1, 0, 'dhcpv6.client_domain')] : [])]);
		this.info = `DHCPv6 ${kind}${m.host ? ` “${m.host}”` : ''}`;
	}

	private http(at: number, end: number, own: number): void {
		const { b } = this;
		const stop = headEnd(b, at, end);
		this.open = stop < 0;
		const head = readHead(b, at, stop < 0 ? end : stop);
		if (!head) return this.rest(at, own);
		const line = b.indexOf(10, at);
		const size = (line < 0 ? end : line + 1) - at;
		const host = head.headers.find((h) => h.name.toLowerCase() === 'host')?.value ?? '';
		const inside = head.request
			? [item('Method', head.method, at, head.method.length, 'http.request.method'), item('Address', head.target, at + head.method.length + 1, head.target.length, 'http.request.uri'), item('Version', head.version, at + size - 2 - head.version.length, head.version.length, 'http.request.version'), item('Request', '', -1, 0, 'http.request', 1)]
			: [item('Version', head.version, at, head.version.length, 'http.response.version'), item('Status', head.status, at + head.version.length + 1, 3, 'http.response.code'), item('Reason', head.reason, at + head.version.length + 5, head.reason.length, 'http.response.phrase'), item('Response', '', -1, 0, 'http.response', 1)];
		if (head.request && host) inside.push(item('Full address', /^https?:/i.test(head.target) ? head.target : `http://${host}${head.target}`, -1, 0, 'http.request.full_uri'));
		const keys = new Map(Object.entries({ host: 'http.host', 'user-agent': 'http.user_agent', 'content-type': 'http.content_type', 'content-length': 'http.content_length', server: 'http.server', referer: 'http.referer', cookie: 'http.cookie', 'set-cookie': 'http.set_cookie', location: 'http.location', authorization: 'http.authorization', 'transfer-encoding': 'http.transfer_encoding', connection: 'http.connection', accept: 'http.accept', date: 'http.date' }));
		for (const h of head.headers) inside.push(item(h.name, h.value, h.at, h.end - h.at, keys.get(h.name.toLowerCase()) ?? `http.header.${h.name.toLowerCase()}`, h.name.toLowerCase() === 'content-length' ? Number(h.value) : h.value));
		this.layer('Hypertext Transfer Protocol', head.request ? 'request' : 'response', at, stop < 0 ? end : stop, 'http', inside);
		const type = head.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value.split(';')[0];
		this.info = head.request ? `${head.method} ${hideSecrets(head.target).slice(0, 300)} ${head.version}` : `${head.version} ${head.status} ${head.reason}${type ? ` (${type})` : ''}`;
		if (stop >= 0 && stop < own) this.rest(stop, own, 'Content');
	}

	private tls(at: number, end: number, own: number): void {
		const { b } = this;
		const said: string[] = [];
		let p = at;
		for (let records = 0; records < 40 && p < own && looksLikeTls(b, p, end); records++) {
			const size = u16(b, p + 3);
			const kind = b[p]!;
			const from = p + 5;
			const stop = Math.min(end, from + size);
			const inside = [item('Content type', `${TLS_RECORDS[kind]} (${kind})`, p, 1, 'tls.record.content_type', kind), item('Version', versionName(u16(b, p + 1)), p + 1, 2, 'tls.record.version', u16(b, p + 1)), item('Length', size, p + 3, 2, 'tls.record.length')];
			let title = TLS_RECORDS[kind]!;
			if (kind === 22) {
				if (from + size > end) this.open = true;
				const names = this.handshakes(from, stop, inside, false);
				// After the keys are agreed on, even the type of a message is encrypted.
				if (!names.length) title = 'Encrypted handshake message';
				else title = names.join(', ');
			} else if (kind === 21 && size === 2) {
				const reason = TLS_ALERTS[b[from + 1]!] ?? String(b[from + 1]);
				inside.push(item('Level', b[from] === 2 ? 'fatal' : 'warning', from, 1, 'tls.alert_message.level', b[from]!), item('Description', reason, from + 1, 1, 'tls.alert_message.desc', b[from + 1]!));
				title = `Alert (${reason})`;
			} else if (kind === 21) title = 'Encrypted alert';
			said.push(title);
			this.layer('Transport Layer Security', title, p, stop, 'tls', inside);
			p = from + size;
		}
		const groups = said.filter((title, i) => title !== said[i - 1]);
		this.info = groups.join(', ').slice(0, 300) || 'TLS';
	}

	/** Notes the handshake messages and returns their names. None: it's encrypted. */
	private handshakes(at: number, end: number, into: Detail[], dtls: boolean, b = this.b, outside = false): string[] {
		const names: string[] = [];
		const place = (p: number) => (outside ? -1 : p);
		for (let p = at; p + 4 <= end && names.length < 20; ) {
			const kind = b[p]!;
			const size = u24(b, p + 1);
			const head = dtls ? 12 : 4;
			const from = p + head;
			const stop = Math.min(end, from + size);
			if (!TLS_HANDSHAKES[kind] || (size > 262_144)) return p === at ? [] : names;
			let name = TLS_HANDSHAKES[kind]!;
			const inside = [item('Type', `${name} (${kind})`, place(p), 1, 'tls.handshake.type', kind), item('Length', size, place(p + 1), 3, 'tls.handshake.length')];
			if (kind === 1 || kind === 2) {
				const client = kind === 1;
				const hello = readHello(b, from, stop, client, dtls);
				if (!hello) return p === at && !client ? [] : [...names, name];
				const whole = from + size <= end && !hello.short;
				inside.push(
					item('Version', versionName(hello.version), place(from), 2, 'tls.handshake.version', hello.version),
					item('Random', hex(b, hello.random, hello.random + 32), place(hello.random), 32, 'tls.handshake.random'),
					item('Session ID', hex(b, hello.session, hello.sessionEnd), place(hello.session), hello.sessionEnd - hello.session, 'tls.handshake.session_id'),
					client
						? item('Cipher suites', hello.ciphers.length, place(hello.ciphersAt), hello.ciphers.length * 2, undefined, undefined, hello.ciphers.map((c, i) => item('Cipher suite', suiteName(c), place(hello.ciphersAt + 2 * i), 2, 'tls.handshake.ciphersuite', c)))
						: item('Cipher suite', suiteName(hello.ciphers[0]!), place(hello.ciphersAt), 2, 'tls.handshake.ciphersuite', hello.ciphers[0]!)
				);
				for (const e of hello.extensions) {
					const more: Detail[] = [];
					const list = (label: string, numbers: number[], key: string, name: (n: number) => string) => numbers.forEach((n) => more.push(item(label, name(n), -1, 0, key, n)));
					let value = `${e.end - e.at} bytes`;
					if (e.type === 0 && hello.name) {
						value = hello.name;
						more.push(item('Server name', hello.name, place(e.at + 5), e.end - e.at - 5, 'tls.handshake.extensions_server_name'));
					} else if (e.type === 16) {
						value = hello.alpn.join(', ');
						hello.alpn.forEach((a) => more.push(item('Protocol', a, -1, 0, 'tls.handshake.extensions_alpn_str')));
					} else if (e.type === 10) list('Group', hello.groups, 'tls.handshake.extensions_supported_group', (n) => TLS_GROUPS[n] ?? (isGrease(n) ? 'GREASE' : hex16(n)));
					else if (e.type === 13) list('Algorithm', hello.signatures, 'tls.handshake.sig_hash_alg', (n) => TLS_SIGNATURES[n] ?? (isGrease(n) ? 'GREASE' : hex16(n)));
					else if (e.type === 43) {
						list('Version', hello.versions, 'tls.handshake.extensions.supported_version', versionName);
						value = hello.versions.filter((n) => !isGrease(n)).map(versionName).join(', ');
					} else if (e.type === 51) list('Group', hello.shares, 'tls.handshake.extensions_key_share_group', (n) => TLS_GROUPS[n] ?? (isGrease(n) ? 'GREASE' : hex16(n)));
					inside.push(item('Extension', `${TLS_EXTENSIONS[e.type] ?? (isGrease(e.type) ? 'GREASE' : e.type)}: ${value}`, place(e.at - 4), e.end - e.at + 4, 'tls.handshake.extension.type', e.type, more));
				}
				if (whole && client) {
					const print = ja3(hello);
					inside.push(item('JA4', ja4(hello, outside ? 'q' : dtls ? 'd' : 't'), -1, 0, 'tls.handshake.ja4'), item('JA3', print.hash, -1, 0, 'tls.handshake.ja3'), item('JA3 in full', print.text, -1, 0, 'tls.handshake.ja3_full'));
				} else if (whole) inside.push(item('JA3S', ja3(hello).hash, -1, 0, 'tls.handshake.ja3s'));
				if (hello.retry) name = 'Hello retry request';
				name += hello.name ? ` (${hello.name})` : client ? '' : ` (${versionName(hello.best)})`;
			} else if (kind === 11) {
				const list = certificatesIn(b, from, stop);
				list.forEach(([a, z]) => inside.push(item('Certificate', `${z - a} bytes`, place(a), z - a, 'tls.handshake.certificate_length', z - a)));
			}
			names.push(name);
			into.push(item(name.replace(/ \(.*/, ''), '', place(p), stop - p, undefined, undefined, inside));
			p = from + size;
		}
		return names;
	}

	private dtls(at: number, end: number): void {
		const { b } = this;
		const said: string[] = [];
		for (let p = at; looksLikeDtls(b, p, end) && said.length < 20; ) {
			const size = u16(b, p + 11);
			const kind = b[p]!;
			const from = p + 13;
			const stop = Math.min(end, from + size);
			const inside = [item('Content type', `${TLS_RECORDS[kind] ?? kind} (${kind})`, p, 1, 'dtls.record.content_type', kind), item('Version', versionName(u16(b, p + 1)), p + 1, 2, 'dtls.record.version', u16(b, p + 1)), item('Epoch', u16(b, p + 3), p + 3, 2, 'dtls.record.epoch'), item('Length', size, p + 11, 2, 'dtls.record.length')];
			let title = TLS_RECORDS[kind] ?? `Record ${kind}`;
			if (kind === 22 && !u16(b, p + 3)) title = this.handshakes(from, stop, inside, true).join(', ') || title;
			said.push(title);
			this.layer('Datagram TLS', title, p, stop, 'dtls', inside);
			p = stop;
		}
		this.info = said.join(', ') || 'DTLS';
	}

	private quic(at: number, end: number): void {
		const { b, context } = this;
		const kinds = ['Initial', '0-RTT', 'Handshake', 'Retry'];
		const said: string[] = [];
		for (let p = at; p < end && said.length < 10; ) {
			const header = readQuic(b, p, end);
			if (!header) {
				if (!(b[p]! & 0x80) && b[p]! & 0x40) {
					said.push('Protected payload');
					this.layer('QUIC', 'encrypted', p, end, 'quic', [item('Header form', 'short', p, 1, 'quic.header_form', 0)]);
				} else if (p === at) this.named(at, end, P.quic);
				break;
			}
			const kind = header.kind < 0 ? 'Version negotiation' : kinds[header.kind]!;
			const dcidAt = p + 6;
			const scidAt = dcidAt + header.dcid.length + 1;
			const inside = [
				item('Header form', 'long', p, 1, 'quic.header_form', 1),
				...(header.kind >= 0 ? [item('Packet type', kind, p, 1, 'quic.long.packet_type', header.kind)] : []),
				item('Version', quicVersion(header.version), p + 1, 4, 'quic.version', header.version),
				item('Destination connection ID', hex(header.dcid), dcidAt, header.dcid.length, 'quic.dcid'),
				item('Source connection ID', hex(header.scid), scidAt, header.scid.length, 'quic.scid')
			];
			let title = kind;
			if (!header.kind) {
				const tries = context.quic ? [[context.quic.dcid, context.quic.client] as const, [header.dcid, true] as const] : [[header.dcid, true] as const];
				for (const [dcid, client] of tries) {
					const keys = initialKeys(header.version, dcid, client);
					const open = keys && openInitial(b, header, keys);
					if (!open) continue;
					inside.push(item('Packet number', open.number, -1, 0, 'quic.packet_number'));
					const crypto = new Crypto();
					const frames: string[] = [];
					for (const f of framesIn(open.data)) {
						if (f.type === 6) crypto.add(f.offset, open.data.slice(f.dataAt, f.end));
						frames.push(QUIC_FRAMES[f.type] ?? String(f.type));
					}
					inside.push(item('Frames', frames.filter((f, i) => f !== frames[i - 1]).join(', '), -1, 0));
					const start = crypto.start;
					if (start.length > 4) {
						const names = this.handshakes(0, start.length, inside, false, start, true);
						if (names.length) title = `${kind}: ${names.join(', ')}`;
					}
					break;
				}
			}
			said.push(title);
			this.layer('QUIC', title, p, header.end, 'quic', inside);
			if (header.kind < 0 || header.end <= p) break;
			p = header.end;
			if (p < end && !b[p]) break;
		}
		this.info = said.filter((t, i) => t !== said[i - 1]).join(', ') || 'QUIC';
	}

	private snmp(at: number, end: number): void {
		const found = snmp(this.b, at, end);
		if (!found) return this.named(at, end, P.snmp);
		this.layer('SNMP', `version ${found.version}`, at, end, 'snmp', [item('Version', found.version, -1, 0), item('Community', found.community, -1, 0, 'snmp.community')]);
		this.info = `SNMP ${found.version}`;
	}

	private ntp(at: number, end: number): void {
		const { b } = this;
		const modes = ['reserved', 'symmetric active', 'symmetric passive', 'client', 'server', 'broadcast', 'control', 'private'];
		const mode = b[at]! & 7;
		const seconds = u32(b, at + 40);
		this.layer('Network Time Protocol', modes[mode]!, at, end, 'ntp', [
			item('Version', (b[at]! >> 3) & 7, at, 1, 'ntp.flags.vn'),
			item('Mode', modes[mode]!, at, 1, 'ntp.flags.mode', mode),
			...(end - at >= 48 && mode < 6 ? [item('Stratum', b[at + 1]!, at + 1, 1, 'ntp.stratum'), item('Transmit timestamp', seconds ? isoTime((seconds - 2_208_988_800) * 1000) : '–', at + 40, 8)] : [])
		]);
		this.info = `NTP version ${(b[at]! >> 3) & 7}, ${modes[mode]}`;
	}

	private stun(at: number, end: number): void {
		const { b } = this;
		const type = u16(b, at);
		const names: Record<number, string> = { 0x0001: 'Binding request', 0x0101: 'Binding response', 0x0111: 'Binding error', 0x0003: 'Allocate request', 0x0103: 'Allocate response', 0x0113: 'Allocate error', 0x0004: 'Refresh request', 0x0104: 'Refresh response', 0x0008: 'Create permission request', 0x0108: 'Create permission response', 0x0009: 'Channel bind request', 0x0109: 'Channel bind response', 0x0016: 'Send indication', 0x0017: 'Data indication', 0x0011: 'Binding indication' };
		const inside = [item('Type', names[type] ?? hex16(type), at, 2, 'stun.type', type), item('Transaction ID', hex(b, at + 8, at + 20), at + 8, 12, 'stun.id')];
		let shown = '';
		for (let p = at + 20; p + 4 <= end; p += 4 + ((u16(b, p + 2) + 3) & ~3)) {
			const kind = u16(b, p);
			const masked = kind === 0x0020;
			if ((masked || kind === 1) && b[p + 5] === 1) {
				// The address is mixed with a fixed number, so that routers don't change it on the way.
				const address = b.slice(p + 8, p + 12);
				if (masked) for (let i = 0; i < 4; i++) address[i]! ^= [0x21, 0x12, 0xa4, 0x42][i]!;
				shown = `${ipv4Text(address, 0)}:${u16(b, p + 6) ^ (masked ? 0x2112 : 0)}`;
				inside.push(item('Public address', shown, p, 12));
			} else if (kind === 0x8022) inside.push(item('Software', words(b, p + 4, p + 4 + u16(b, p + 2)), p, 4 + u16(b, p + 2), 'stun.att.software'));
			else if (kind === 6) inside.push(item('User name', words(b, p + 4, p + 4 + u16(b, p + 2)), p, 4 + u16(b, p + 2), 'stun.att.username'));
		}
		this.layer('STUN', names[type] ?? '', at, end, 'stun', inside);
		this.info = `${names[type] ?? 'STUN'}${shown ? ` ${shown}` : ''}`;
	}

	private tftp(at: number, end: number): void {
		const { b } = this;
		const names: Record<number, string> = { 1: 'Read request', 2: 'Write request', 3: 'Data', 4: 'Acknowledgment', 5: 'Error', 6: 'Option acknowledgment' };
		const op = u16(b, at);
		const file = op === 1 || op === 2 ? plain(b, at + 2, Math.max(at + 2, b.indexOf(0, at + 2))) : '';
		this.layer('TFTP', names[op] ?? '', at, end, 'tftp', [item('Operation', names[op] ?? op, at, 2, 'tftp.opcode', op), ...(file ? [item('File', file, at + 2, file.length, op === 1 ? 'tftp.source_file' : 'tftp.destination_file')] : op === 3 || op === 4 ? [item('Block', u16(b, at + 2), at + 2, 2, 'tftp.block')] : [])]);
		this.info = `TFTP ${names[op] ?? op}${file ? ` ${file}` : op === 3 || op === 4 ? ` ${u16(b, at + 2)}` : ''}`;
	}

	private smb(at: number, end: number): void {
		const { b } = this;
		const head = at + 4;
		const old = b[head] === 0xff && startsWith(b, head + 1, 'SMB');
		if (!old && !(b[head] === 0xfe && startsWith(b, head + 1, 'SMB'))) return this.named(at, end, P.smb);
		const commands = ['Negotiate', 'Session setup', 'Logoff', 'Tree connect', 'Tree disconnect', 'Create', 'Close', 'Flush', 'Read', 'Write', 'Lock', 'Ioctl', 'Cancel', 'Echo', 'Query directory', 'Change notify', 'Query info', 'Set info', 'Break'];
		const command = old ? b[head + 4]! : le16(b, head + 12);
		const answer = old ? b[head + 9]! & 0x80 : b[head + 16]! & 1;
		const name = old ? `command 0x${command.toString(16).padStart(2, '0')}` : (commands[command] ?? String(command));
		const status = old ? le32(b, head + 5) : le32(b, head + 8);
		const inside = [item('Version', old ? '1' : '2 or 3', head, 4), item('Command', name, old ? head + 4 : head + 12, old ? 1 : 2, old ? 'smb.cmd' : 'smb2.cmd', command), item('Response', yes(answer), old ? head + 9 : head + 16, 1, old ? 'smb.flags.response' : 'smb2.flags.response', +!!answer)];
		if (answer) inside.push(item('Status', STATUS[status] ?? hex32(status), old ? head + 5 : head + 8, 4, old ? 'smb.nt_status' : 'smb2.nt_status', status));
		const utf16 = (p: number, size: number) => (p + size <= end ? new TextDecoder('utf-16le').decode(b.subarray(p, p + size)).replace(/[\p{Cc}\p{Cf}]/gu, '·') : '');
		let what = '';
		if (!old && !answer && command === 3) what = utf16(head + le16(b, head + 68), le16(b, head + 70));
		if (!old && !answer && command === 5) what = utf16(head + le16(b, head + 108), le16(b, head + 110));
		if (what) inside.push(item(command === 3 ? 'Share' : 'File', what, head + le16(b, head + (command === 3 ? 68 : 108)), what.length * 2, command === 3 ? 'smb2.tree' : 'smb2.filename'));
		this.layer(old ? 'SMB version 1' : 'SMB', name, at, end, old ? 'smb' : 'smb2', inside);
		this.info = `${old ? 'SMB1' : 'SMB2'} ${name} ${answer ? 'response' : 'request'}${what ? ` ${what}` : ''}${answer && status ? `, ${STATUS[status] ?? hex32(status)}` : ''}`;
	}
}

const SLL_WAYS: Record<number, string> = { 0: 'to us', 1: 'broadcast', 2: 'multicast', 3: 'to another host', 4: 'from us' };
const FLAGS: [bit: number, name: string, key: string][] = [
	[2, 'SYN', 'syn'],
	[1, 'FIN', 'fin'],
	[4, 'RST', 'reset'],
	[8, 'PSH', 'push'],
	[16, 'ACK', 'ack'],
	[32, 'URG', 'urg'],
	[64, 'ECE', 'ece'],
	[128, 'CWR', 'cwr'],
	[256, 'AE', 'ae']
];
const WIFI: Record<number, string> = {
	0: 'Association request', 1: 'Association response', 2: 'Reassociation request', 3: 'Reassociation response', 4: 'Probe request', 5: 'Probe response', 8: 'Beacon', 9: 'ATIM', 10: 'Disassociation', 11: 'Authentication', 12: 'Deauthentication', 13: 'Action', 14: 'Action without acknowledgment',
	24: 'Block acknowledgment request', 25: 'Block acknowledgment', 26: 'Power save poll', 27: 'Request to send', 28: 'Clear to send', 29: 'Acknowledgment', 30: 'End of contention-free period', 32: 'Data', 36: 'Null data', 40: 'QoS data', 44: 'QoS null data'
};
const STATUS: Record<number, string> = { 0: 'success', 0xc0000016: 'more processing required', 0xc000006d: 'logon failure', 0xc0000022: 'access denied', 0xc0000034: 'object name not found', 0xc000006a: 'wrong password', 0xc0000064: 'no such user', 0xc0000234: 'account locked out', 0xc00000cc: 'bad network name', 0x80000006: 'no more files', 0x103: 'pending', 0xc0000011: 'end of file', 0xc0000203: 'user session deleted', 0xc0000072: 'account disabled' };
export type { Key };
