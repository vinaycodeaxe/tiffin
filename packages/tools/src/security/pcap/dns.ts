/** DNS messages, which mDNS, LLMNR and Windows' old NetBIOS names use too. */
import { bare, clean, hex, ipv4Text, ipv6Text, u16, u24, u32, words } from './bytes';

export const DNS_TYPES: Record<number, string> = {
	1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 13: 'HINFO', 15: 'MX', 16: 'TXT', 17: 'RP', 18: 'AFSDB', 24: 'SIG', 25: 'KEY', 28: 'AAAA', 29: 'LOC', 33: 'SRV', 35: 'NAPTR', 37: 'CERT', 39: 'DNAME', 41: 'OPT', 43: 'DS', 44: 'SSHFP', 45: 'IPSECKEY', 46: 'RRSIG', 47: 'NSEC', 48: 'DNSKEY', 50: 'NSEC3', 51: 'NSEC3PARAM',
	52: 'TLSA', 53: 'SMIMEA', 55: 'HIP', 59: 'CDS', 60: 'CDNSKEY', 61: 'OPENPGPKEY', 62: 'CSYNC', 63: 'ZONEMD', 64: 'SVCB', 65: 'HTTPS', 99: 'SPF', 108: 'EUI48', 109: 'EUI64', 249: 'TKEY', 250: 'TSIG', 251: 'IXFR', 252: 'AXFR', 255: 'ANY', 256: 'URI', 257: 'CAA'
};
const NETBIOS_TYPES: Record<number, string> = { 1: 'A', 2: 'NS', 10: 'NULL', 32: 'NB', 33: 'NBSTAT' };
export const DNS_CODES: Record<number, string> = { 0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED', 6: 'YXDOMAIN', 7: 'YXRRSET', 8: 'NXRRSET', 9: 'NOTAUTH', 10: 'NOTZONE', 16: 'BADVERS' };
export const DNS_OPCODES: Record<number, string> = { 0: 'QUERY', 1: 'IQUERY', 2: 'STATUS', 4: 'NOTIFY', 5: 'UPDATE', 6: 'DSO' };
export const NETBIOS_OPCODES: Record<number, string> = { 0: 'QUERY', 5: 'REGISTRATION', 6: 'RELEASE', 7: 'WACK', 8: 'REFRESH', 9: 'REFRESH', 15: 'MULTIHOMED REGISTRATION' };

export interface DnsQuestion {
	name: string;
	type: number;
	class: number;
	at: number;
	end: number;
}
export interface DnsRecord extends DnsQuestion {
	section: 'answer' | 'authority' | 'additional';
	ttl: number;
	dataAt: number;
	/** What it says, as text. */
	text: string;
}
export interface DnsMessage {
	id: number;
	flags: number;
	response: boolean;
	opcode: number;
	code: number;
	questions: DnsQuestion[];
	records: DnsRecord[];
	/** It ends too early or contradicts itself. */
	bad: boolean;
}

/** More than any real answer has in it. */
const MOST = 2000;

/** Whether this can be a DNS message, judged by its first bytes. `cut`: the recording kept only a part. */
export function looksLikeDns(b: Uint8Array, at: number, end: number, cut = false): boolean {
	if (end - at < 12) return false;
	const flags = u16(b, at + 2);
	const counts = [u16(b, at + 4), u16(b, at + 6), u16(b, at + 8), u16(b, at + 10)];
	const room = end - at - 12;
	return !(flags & 0x40) && [0, 1, 2, 4, 5, 6].includes((flags >> 11) & 15) && counts[0]! <= 64 && (cut || counts[0]! * 5 + (counts[1]! + counts[2]! + counts[3]!) * 11 <= room) && (counts[0]! > 0 || counts[1]! > 0 || !!(flags & 0x8000));
}

/** The same where nobody expects DNS, so everything has to fit. */
export function isDns(b: Uint8Array, at: number, end: number): boolean {
	if (!looksLikeDns(b, at, end) || u16(b, at + 4) !== 1 || b[at + 3]! & 0x40) return false;
	const message = readDns(b, at, end);
	const question = message?.questions[0];
	const last = message?.records.at(-1)?.end ?? question?.end;
	return !!question && !message!.bad && last === end && question.class === 1 && !!DNS_TYPES[question.type] && /^[\w.*-]+$/.test(question.name);
}

export function readDns(b: Uint8Array, at: number, end: number, netbios = false): DnsMessage | undefined {
	if (end - at < 12) return undefined;
	const flags = u16(b, at + 2);
	const message: DnsMessage = { id: u16(b, at), flags, response: !!(flags & 0x8000), opcode: (flags >> 11) & 15, code: flags & 15, questions: [], records: [], bad: false };
	const reader = new Names(b, at, end);
	let p = at + 12;
	const name = (): string | undefined => {
		const text = reader.read(p);
		if (text === undefined) return undefined;
		p = reader.after;
		return netbios ? netbiosName(text) : text;
	};
	for (let i = u16(b, at + 4); i > 0 && message.questions.length < MOST; i--) {
		const from = p;
		const text = name();
		if (text === undefined || p + 4 > end) {
			message.bad = true;
			return message;
		}
		message.questions.push({ name: text, type: u16(b, p), class: u16(b, p + 2), at: from, end: p + 4 });
		p += 4;
	}
	for (const [section, count] of [['answer', u16(b, at + 6)], ['authority', u16(b, at + 8)], ['additional', u16(b, at + 10)]] as const)
		for (let i = count; i > 0 && message.records.length < MOST; i--) {
			const from = p;
			const text = name();
			if (text === undefined || p + 10 > end || p + 10 + u16(b, p + 8) > end) {
				message.bad = true;
				return message;
			}
			const type = u16(b, p);
			const dataAt = p + 10;
			const stop = dataAt + u16(b, p + 8);
			const record: DnsRecord = { section, name: text, type, class: u16(b, p + 2), ttl: u32(b, p + 4), at: from, dataAt, end: stop, text: '' };
			record.text = netbios ? netbiosText(b, type, dataAt, stop) : recordText(reader, record);
			if (type === 41) message.code |= (b[p + 4]! << 4) & 0xff0;
			message.records.push(record);
			p = stop;
		}
	return message;
}

/** Names are lists of labels, and can go on at an earlier place of the message. */
class Names {
	/** Where the name that was just read ends. */
	after = 0;
	constructor(
		readonly b: Uint8Array,
		private readonly start: number,
		readonly end: number
	) {}
	read(at: number): string | undefined {
		const { b, start, end } = this;
		const labels: string[] = [];
		let size = 0;
		let p = at;
		let jumped = false;
		// A pointer must lead backwards, so no two of them can send each other round and round.
		let lowest = at;
		let jumps = 0;
		for (;;) {
			if (p >= end) return undefined;
			const length = b[p]!;
			if (length >= 0xc0) {
				if (p + 2 > end) return undefined;
				if (!jumped) this.after = p + 2;
				jumped = true;
				const to = start + (((length & 0x3f) << 8) | b[p + 1]!);
				// A name has at most 127 labels, and none needs a pointer of its own twice.
				if (to >= lowest || ++jumps > 128) return undefined;
				lowest = p = to;
				continue;
			}
			if (length > 63 || p + 1 + length > end) return undefined;
			if (!length) {
				if (!jumped) this.after = p + 1;
				return labels.join('.') || '.';
			}
			if ((size += length + 1) > 255) return undefined;
			labels.push(words(b, p + 1, p + 1 + length));
			p += 1 + length;
		}
	}
}

/** One or more short texts, each with its length before it. */
function texts(b: Uint8Array, at: number, end: number): string[] {
	const list: string[] = [];
	for (let p = at; p < end; p += b[p]! + 1) list.push(words(b, p + 1, Math.min(end, p + 1 + b[p]!)));
	return list;
}

const SERVICE_KEYS = ['mandatory', 'alpn', 'no-default-alpn', 'port', 'ipv4hint', 'ech', 'ipv6hint', 'dohpath'];

function recordText(names: Names, { type, dataAt: at, end, class: kind, ttl }: DnsRecord): string {
	const { b } = names;
	const size = end - at;
	const name = (p: number) => (p < end ? names.read(p) : undefined) ?? '?';
	switch (type) {
		case 1:
			return size === 4 ? ipv4Text(b, at) : hex(b, at, end);
		case 28:
			return size === 16 ? ipv6Text(b, at) : hex(b, at, end);
		case 2:
		case 5:
		case 12:
		case 39:
			return name(at);
		case 15:
		case 18:
			return `${u16(b, at)} ${name(at + 2)}`;
		case 33:
			return `${name(at + 6)}:${u16(b, at + 4)}`;
		case 6: {
			const primary = name(at);
			const mail = name(names.after);
			return `${primary} ${mail} ${u32(b, names.after)}`;
		}
		case 13:
		case 16:
		case 99:
			return texts(b, at, end).join(' · ');
		case 41: {
			const parts = [`UDP ${kind}`];
			if (ttl & 0x8000) parts.push('DO');
			for (let p = at; p + 4 <= end; p += 4 + u16(b, p + 2))
				if (u16(b, p) === 8 && u16(b, p + 2) >= 4) {
					// The part of the asker's address that the resolver passed on.
					const address = new Uint8Array(16);
					address.set(b.subarray(p + 8, Math.min(end, p + 4 + u16(b, p + 2), p + 24)));
					parts.push(`client subnet ${u16(b, p + 4) === 1 ? ipv4Text(address, 0) : ipv6Text(address, 0)}/${b[p + 6]}`);
				}
			return parts.join(', ');
		}
		case 43:
			return `${u16(b, at)} ${b[at + 2]} ${b[at + 3]} ${hex(b, at + 4, end)}`;
		case 46:
			return `${DNS_TYPES[u16(b, at)] ?? u16(b, at)} ${name(at + 18)}`;
		case 47:
			return name(at);
		case 48:
			return `${u16(b, at)} ${b[at + 3]}`;
		case 64:
		case 65: {
			const parts = [String(u16(b, at)), name(at + 2)];
			let p = names.after;
			for (let n = 0; p + 4 <= end && n < 32; n++) {
				const key = u16(b, p);
				const from = p + 4;
				const stop = Math.min(end, from + u16(b, p + 2));
				const list: string[] = [];
				if (key === 1) list.push(...texts(b, from, stop));
				else if (key === 3) list.push(String(u16(b, from)));
				else if (key === 4) for (let q = from; q + 4 <= stop; q += 4) list.push(ipv4Text(b, q));
				else if (key === 6) for (let q = from; q + 16 <= stop; q += 16) list.push(ipv6Text(b, q));
				else if (key === 7) list.push(words(b, from, stop));
				parts.push((SERVICE_KEYS[key] ?? `key${key}`) + (list.length ? `=${list.join(',')}` : ''));
				p = stop;
			}
			return parts.join(' ');
		}
		case 257: {
			const tag = Math.min(end, at + 2 + b[at + 1]!);
			return `${b[at]} ${words(b, at + 2, tag)} ${words(b, tag, end)}`;
		}
	}
	return hex(b, at, Math.min(end, at + 64)) + (size > 64 ? '…' : '');
}

// ── NetBIOS ───────────────────────────────────────────────────────

/** Fifteen letters and a number that says what it is, each byte written as two letters. */
function netbiosName(text: string): string {
	const first = text.split('.', 1)[0]!;
	if (!/^[A-P]{32}$/.test(first)) return text;
	const codes = Array.from({ length: 16 }, (_, i) => ((first.charCodeAt(2 * i) - 65) << 4) | (first.charCodeAt(2 * i + 1) - 65));
	const scope = text.slice(33);
	return netbiosLabel(codes) + (scope ? `.${scope}` : '');
}
const netbiosLabel = (codes: number[]): string =>
	`${clean(
		String.fromCharCode(...codes.slice(0, 15))
			.replace(/\0/g, ' ')
			.trimEnd()
	)}<${codes[15]!.toString(16).padStart(2, '0')}>`;

/** The name without the number, when it's the name of a computer or a group of computers. */
export const netbiosHost = (name: string): { name: string; group: boolean } | undefined => {
	const match = /^([^<*·]+)<(00|20|1c|1d|1e|1b)>/.exec(name);
	return match ? { name: match[1]!, group: !['00', '20'].includes(match[2]!) } : undefined;
};

function netbiosText(b: Uint8Array, type: number, at: number, end: number): string {
	const list: string[] = [];
	if (type === 32) for (let p = at; p + 6 <= end; p += 6) list.push(ipv4Text(b, p + 2) + (b[p]! & 0x80 ? ' (group)' : ''));
	else if (type === 33) for (let i = 0, p = at + 1; i < b[at]! && p + 18 <= end; i++, p += 18) list.push(netbiosLabel([...b.subarray(p, p + 16)]) + (b[p + 16]! & 0x80 ? ' (group)' : ''));
	return list.join(', ') || hex(b, at, Math.min(end, at + 64));
}
export const dnsType = (type: number, netbios = false): string => (netbios ? NETBIOS_TYPES : DNS_TYPES)[type] ?? `TYPE${type}`;

// ── DHCP ──────────────────────────────────────────────────────────

export const DHCP_MESSAGES: Record<number, string> = { 1: 'Discover', 2: 'Offer', 3: 'Request', 4: 'Decline', 5: 'ACK', 6: 'NAK', 7: 'Release', 8: 'Inform' };
export const DHCP_OPTIONS: Record<number, string> = {
	1: 'Subnet mask', 2: 'Time offset', 3: 'Router', 4: 'Time server', 5: 'Name server', 6: 'DNS server', 7: 'Log server', 12: 'Host name', 15: 'Domain name', 23: 'Default TTL', 26: 'Interface MTU', 28: 'Broadcast address', 31: 'Router discovery', 33: 'Static route', 35: 'ARP timeout', 42: 'NTP server', 43: 'Vendor-specific', 44: 'NetBIOS name server', 46: 'NetBIOS node type', 47: 'NetBIOS scope',
	50: 'Requested address', 51: 'Lease time', 52: 'Option overload', 53: 'Message type', 54: 'Server', 55: 'Parameters asked for', 56: 'Message', 57: 'Maximum message size', 58: 'Renewal time', 59: 'Rebinding time', 60: 'Vendor class', 61: 'Client identifier', 66: 'TFTP server', 67: 'Boot file', 77: 'User class', 80: 'Rapid commit', 81: 'Client name (FQDN)', 82: 'Relay agent', 90: 'Authentication',
	93: 'Client architecture', 94: 'Client network interface', 97: 'Client machine identifier', 100: 'Time zone', 101: 'Time zone name', 108: 'IPv6-only preferred', 114: 'Captive portal', 116: 'Auto-configuration', 118: 'Subnet selection', 119: 'Domain search', 121: 'Classless routes', 125: 'Vendor-identifying', 138: 'CAPWAP controller', 150: 'TFTP server address', 224: 'Private', 249: 'Classless routes (Microsoft)', 252: 'Proxy autodiscovery'
};

export interface DhcpOption {
	code: number;
	at: number;
	dataAt: number;
	end: number;
	text: string;
}
export interface DhcpMessage {
	/** 1: from a computer that asks. 2: from a server. */
	op: number;
	id: number;
	type: number;
	/** Where the address of the asking network card is, and how long it is. */
	mac: number;
	yours: string;
	client: string;
	relay: string;
	host: string;
	vendor: string;
	server: string;
	requested: string;
	routers: string[];
	resolvers: string[];
	domain: string;
	lease: number;
	options: DhcpOption[];
}

const addresses = (b: Uint8Array, at: number, end: number): string[] => {
	const list: string[] = [];
	for (let p = at; p + 4 <= end; p += 4) list.push(ipv4Text(b, p));
	return list;
};

export function readDhcp(b: Uint8Array, at: number, end: number): DhcpMessage | undefined {
	if (end - at < 236 || (b[at] !== 1 && b[at] !== 2)) return undefined;
	const message: DhcpMessage = { op: b[at]!, id: u32(b, at + 4), type: 0, mac: b[at + 1] === 1 && b[at + 2] === 6 ? at + 28 : -1, client: ipv4Text(b, at + 12), yours: ipv4Text(b, at + 16), relay: ipv4Text(b, at + 24), host: '', vendor: '', server: '', requested: '', routers: [], resolvers: [], domain: '', lease: 0, options: [] };
	if (u32(b, at + 236) !== 0x63825363) return message;
	for (let p = at + 240; p + 2 <= end && b[p] !== 255; ) {
		if (!b[p]) {
			p++;
			continue;
		}
		const code = b[p]!;
		const from = p + 2;
		const stop = Math.min(end, from + b[p + 1]!);
		const size = stop - from;
		let text = '';
		if ([12, 15, 56, 60, 66, 67, 77, 100, 101, 114, 252].includes(code)) text = bare(words(b, from, stop));
		else if ([1, 3, 4, 5, 6, 7, 28, 42, 44, 50, 54, 118, 138, 150].includes(code)) text = addresses(b, from, stop).join(', ');
		else if ([51, 58, 59, 2, 35, 108].includes(code)) text = size === 4 ? `${u32(b, from)} s` : '';
		else if (code === 53) text = DHCP_MESSAGES[b[from]!] ?? String(b[from]);
		else if (code === 55) text = Array.from(b.subarray(from, stop), (n) => DHCP_OPTIONS[n] ?? String(n)).join(', ');
		else if (code === 61) text = b[from] === 1 && size === 7 ? hex(b, from + 1, stop, ':') : hex(b, from, stop);
		else if (code === 81) text = b[from]! & 4 ? wireName(b, from + 3, stop) : words(b, from + 3, stop);
		else if (code === 57 || code === 26) text = String(u16(b, from));
		else if (code === 119) text = new Names(b, from, stop).read(from) ?? '';
		else if (code === 121 || code === 249)
			for (let q = from; q < stop; ) {
				const bits = b[q]!;
				const bytes = Math.min(4, Math.ceil(bits / 8));
				if (bits > 32 || q + 1 + bytes + 4 > stop) break;
				const net = new Uint8Array(4);
				net.set(b.subarray(q + 1, q + 1 + bytes));
				text += `${text ? ', ' : ''}${ipv4Text(net, 0)}/${bits} → ${ipv4Text(b, q + 1 + bytes)}`;
				q += 5 + bytes;
			}
		message.options.push({ code, at: p, dataAt: from, end: stop, text: text || hex(b, from, Math.min(stop, from + 48)) });
		if (code === 53) message.type = b[from]!;
		else if (code === 12) message.host = text;
		else if (code === 81 && !message.host) message.host = text;
		else if (code === 60) message.vendor = text;
		else if (code === 54) message.server = text;
		else if (code === 50) message.requested = text;
		else if (code === 3) message.routers = addresses(b, from, stop);
		else if (code === 6) message.resolvers = addresses(b, from, stop);
		else if (code === 15) message.domain = text;
		else if (code === 51) message.lease = u32(b, from);
		p = stop;
	}
	return message;
}

const wireName = (b: Uint8Array, at: number, end: number): string => {
	const labels: string[] = [];
	for (let p = at; p < end && b[p]; p += b[p]! + 1) labels.push(words(b, p + 1, Math.min(end, p + 1 + b[p]!)));
	return labels.join('.');
};

export const DHCPV6_MESSAGES: Record<number, string> = { 1: 'Solicit', 2: 'Advertise', 3: 'Request', 4: 'Confirm', 5: 'Renew', 6: 'Rebind', 7: 'Reply', 8: 'Release', 9: 'Decline', 10: 'Reconfigure', 11: 'Information request', 12: 'Relay forward', 13: 'Relay reply' };
/** The name a computer gives itself when it asks for an IPv6 address. */
export function readDhcpv6(b: Uint8Array, at: number, end: number): { type: number; id: number; host: string } | undefined {
	if (end - at < 4 || !DHCPV6_MESSAGES[b[at]!]) return undefined;
	let host = '';
	if (b[at]! < 12)
		for (let p = at + 4; p + 4 <= end; p += 4 + u16(b, p + 2)) if (u16(b, p) === 39 && p + 5 < end) host = wireName(b, p + 5, Math.min(end, p + 4 + u16(b, p + 2)));
	return { type: b[at]!, id: u24(b, at + 1), host };
}
