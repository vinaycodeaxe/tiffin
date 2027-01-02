/**
 * A small part of Wireshark's filter language: fields, protocols, comparing, "and", "or", "not" and brackets. Anything
 * else is looked for as text. Most questions are answered from the index, so packets are only read when it can't tell.
 */
import { phrase, ToolError } from '@tiffin/core';
import { isMac, keyBytes, parseAddress, type Key } from './addresses';
import type { Detail, Raw } from './explain';
import { P, protocolsNamed } from './protocols';
import { NOTE } from './notes';
import { KIND, STATE, type Index } from './scan';

type Compare = '==' | '!=' | '<' | '>' | '<=' | '>=' | 'contains' | 'matches';
type Value = { text: string; number?: number; key?: Key; bits?: number; upTo?: number };
export type Filter =
	| { kind: 'and' | 'or'; parts: Filter[] }
	| { kind: 'not'; part: Filter }
	| { kind: 'has'; field: string }
	| { kind: 'is'; field: string; compare: Compare; values: Value[] }
	| { kind: 'text'; text: string };

// ── Reading what somebody typed ───────────────────────────────────

const TOKEN = /\s*(?:("(?:[^"\\]|\\.)*"|“[^”]*”)|(==|!=|<=|>=|&&|\|\||~=|[<>!(){},~=])|([^\s"“(){},<>=!~&|]+))/y;
const WORDS = new Map(Object.entries({ '&&': 'and', '||': 'or', '!': 'not', eq: '==', ne: '!=', lt: '<', gt: '>', le: '<=', ge: '>=', '=': '==', '~': 'matches', '~=': 'matches' }));
const COMPARES = new Set(['==', '!=', '<', '>', '<=', '>=', 'contains', 'matches']);

const wrong = (text: string) => new ToolError(phrase('The filter doesn’t work at “{text}”.', { text }), 'For example: ip.addr == 10.0.0.5 and tcp.port == 443');

export function parseFilter(source: string): Filter | undefined {
	const tokens: { text: string; quoted: boolean }[] = [];
	TOKEN.lastIndex = 0;
	if (source.length > 10_000) throw wrong(`${source.slice(0, 40)}…`);
	while (TOKEN.lastIndex < source.trimEnd().length) {
		const from = TOKEN.lastIndex;
		const match = TOKEN.exec(source);
		if (!match) {
			// A single quotation mark or sign: it can only be part of a text.
			if (/[&|"“]/.test(source.slice(from).trim()[0]!)) throw wrong(source.slice(from).trim().slice(0, 40));
			break;
		}
		const quoted = match[1];
		tokens.push(quoted ? { text: quoted.slice(1, -1).replace(/\\(.)/g, '$1'), quoted: true } : { text: match[2] ?? match[3]!, quoted: false });
	}
	let at = 0;
	const word = (i = at) => {
		const token = tokens[i];
		if (!token || token.quoted) return '';
		return WORDS.get(token.text.toLowerCase()) ?? token.text.toLowerCase();
	};
	const take = (expected: string) => {
		if (word() !== expected) return false;
		at++;
		return true;
	};
	let depth = 0;
	function either(): Filter {
		const parts = [both()];
		while (take('or')) parts.push(both());
		return parts.length > 1 ? { kind: 'or', parts } : parts[0]!;
	}
	function both(): Filter {
		const parts = [one()];
		// Two things next to each other both have to be true, as in any search.
		while (at < tokens.length && word() !== 'or' && word() !== ')') {
			take('and');
			parts.push(one());
		}
		return parts.length > 1 ? { kind: 'and', parts } : parts[0]!;
	}
	function one(): Filter {
		if (++depth > 200) throw wrong(tokens[at]?.text ?? '');
		try {
			if (take('not')) return { kind: 'not', part: one() };
			if (take('(')) {
				const inner = either();
				if (!take(')')) throw wrong(tokens[at]?.text ?? '(');
				return inner;
			}
			const token = tokens[at];
			if (!token || ['and', 'or', ')', '}', '{', ',', ...COMPARES].includes(word())) throw wrong(token?.text ?? tokens.at(-1)?.text ?? source);
			at++;
			if (token.quoted) return { kind: 'text', text: token.text };
			const compare = word();
			if (COMPARES.has(compare)) {
				at++;
				return { kind: 'is', field: fieldOf(token.text), compare: compare as Compare, values: [value()] };
			}
			if (compare === 'in' && word(at + 1) === '{') {
				at += 2;
				const values = [value()];
				while (!take('}')) {
					take(',');
					values.push(value());
				}
				return { kind: 'is', field: fieldOf(token.text), compare: '==', values };
			}
			return single(token.text);
		} finally {
			depth--;
		}
	}
	function value(): Value {
		const token = tokens[at];
		if (!token || (!token.quoted && ['(', ')', '{', '}', ','].includes(token.text))) throw wrong(token?.text ?? tokens.at(-1)!.text);
		at++;
		return token.quoted ? { text: token.text } : literal(token.text);
	}
	if (!tokens.length) return undefined;
	const filter = either();
	if (at < tokens.length) throw wrong(tokens[at]!.text);
	return filter;
}

const ALIASES = new Map(Object.entries({ ip: 'ip.addr', host: 'ip.addr', port: 'tcp.port', mac: 'eth.addr', 'ssl.handshake.extensions_server_name': 'tls.handshake.extensions_server_name', 'bootp.option.hostname': 'dhcp.option.hostname' }));
const fieldOf = (text: string): string => {
	const field = text.toLowerCase();
	return ALIASES.get(field) ?? field.replace(/^ssl\./, 'tls.').replace(/^bootp\./, 'dhcp.');
};

/** 443, 0x1bb, 10.0.0.0/8, a MAC address, 1000..2000, true, or any word. */
function literal(text: string): Value {
	const value: Value = { text };
	const range = /^(\d+)\.\.(\d+)$/.exec(text);
	if (range) return { text, number: Number(range[1]), upTo: Number(range[2]) };
	if (/^-?\d+(?:\.\d+)?$/.test(text)) value.number = Number(text);
	else if (/^0x[0-9a-f]{1,12}$/i.test(text)) value.number = parseInt(text, 16);
	else if (/^(?:true|false)$/i.test(text)) value.number = +(text.toLowerCase() === 'true');
	const [address = '', bits] = text.split('/');
	const key = parseAddress(address);
	if (key !== undefined) {
		value.key = key;
		const most = typeof key === 'string' ? 128 : 32;
		if (bits !== undefined && /^\d{1,3}$/.test(bits) && Number(bits) <= most) value.bits = Number(bits);
	}
	return value;
}

/** A word without a comparison: a protocol, a field, an address or port, or just text. */
function single(text: string): Filter {
	const field = text.toLowerCase();
	if (GROUPS.get(field) || protocolsNamed(field) || (/^[a-z][a-z0-9_]*(?:\.[a-z0-9_-]+)+$/.test(field) && PREFIXES.has(field.split('.')[0]!))) return { kind: 'has', field: fieldOf(field === 'ip' ? 'ip.version' : field) === 'ip.version' ? 'ip' : field };
	const value = literal(text);
	if (value.key !== undefined) return { kind: 'is', field: 'any.addr', compare: '==', values: [value] };
	if (/^\d{1,5}$/.test(text) && value.number! < 65_536) return { kind: 'is', field: 'any.port', compare: '==', values: [value] };
	return { kind: 'text', text };
}
const PREFIXES = new Set(['frame', 'eth', 'sll', 'vlan', 'arp', 'ip', 'ipv6', 'icmp', 'icmpv6', 'tcp', 'udp', 'sctp', 'dns', 'dhcp', 'bootp', 'dhcpv6', 'http', 'tls', 'ssl', 'dtls', 'quic', 'wlan', 'wlan_radio', 'radiotap', 'gre', 'mpls', 'vxlan', 'geneve', 'gtp', 'igmp', 'ospf', 'vrrp', 'stp', 'lldp', 'cdp', 'nbns', 'snmp', 'ntp', 'stun', 'tftp', 'smb', 'smb2', 'esp', 'pktap', 'eapol', 'pppoe', 'ppp', 'llc', 'nflog', 'data', 'ftp', 'smtp', 'ssh', 'telnet', 'pop', 'imap', 'sip', 'rtsp', 'irc', 'redis']);

/** In words, for showing how a filter was understood. */
export function filterText(filter: Filter): string {
	const inner = (part: Filter) => (part.kind === 'and' || part.kind === 'or' ? `(${filterText(part)})` : filterText(part));
	switch (filter.kind) {
		case 'and':
		case 'or':
			return filter.parts.map(inner).join(` ${filter.kind} `);
		case 'not':
			return `not ${inner(filter.part)}`;
		case 'has':
			return filter.field;
		case 'text':
			return `"${filter.text}"`;
		case 'is': {
			const shown = (v: Value) => (v.number !== undefined || v.key !== undefined ? v.text : `"${v.text}"`);
			return filter.values.length > 1 ? `${filter.field} in {${filter.values.map(shown).join(', ')}}` : `${filter.field} ${filter.compare} ${shown(filter.values[0]!)}`;
		}
	}
}

// ── Comparing ─────────────────────────────────────────────────────

const inNetwork = (key: Key, net: Key, bits: number): boolean => {
	if (typeof key !== typeof net || isMac(key)) return false;
	const [a, b] = [keyBytes(key), keyBytes(net)];
	for (let i = 0; i < a.length && i * 8 < bits; i++) if ((a[i]! ^ b[i]!) & (0xff00 >> Math.min(8, bits - i * 8)) & 0xff) return false;
	return true;
};
/** Fields whose numbers are addresses, so that "10.0.0.5" and the number 167772165 aren't the same thing. */
const ADDRESS = /(?:addr|\.src|\.dst|_ipv4|hw_mac|mac_addr|\.sa|\.da|\.ta|\.ra|bssid|subnet_mask|router|server_id|ip_address|domain_name_server|dns\.a|dns\.aaaa|\.your|\.client|\.relay|_address|linkaddr|maddr|\.hw|redir_gw|srcrouter|area_id|prefix|rdnss|sll\.src\.eth)$/;

function test(raw: Raw, shown: string, field: string, compare: Compare, value: Value): boolean {
	if (compare === 'contains') return (typeof raw === 'string' && !ADDRESS.test(field) ? raw : shown).toLowerCase().includes(value.text.toLowerCase());
	if (compare === 'matches') return pattern(value.text).test(typeof raw === 'string' && !ADDRESS.test(field) ? raw : shown);
	const order = (a: number | string, b: number | string) => (compare === '==' ? a === b : compare === '<' ? a < b : compare === '>' ? a > b : compare === '<=' ? a <= b : a >= b);
	if (ADDRESS.test(field)) {
		if (value.key === undefined) return compare === '==' && shown.toLowerCase() === value.text.toLowerCase();
		if (value.bits !== undefined && compare === '==') return inNetwork(raw, value.key, value.bits);
		return typeof raw === typeof value.key && isMac(raw) === isMac(value.key) && order(raw, value.key);
	}
	if (value.upTo !== undefined) return typeof raw === 'number' && raw >= value.number! && raw <= value.upTo;
	if (typeof raw === 'number' && value.number !== undefined) return order(raw, value.number);
	// Names don't care about capital letters, and numbers can be given by their names, such as "Client hello".
	const [a, b] = [String(raw).toLowerCase(), value.text.toLowerCase()];
	return order(a, b) || (compare === '==' && shown.toLowerCase().replace(/ \(.*\)$/, '') === b);
}
const patterns = new Map<string, RegExp>();
function pattern(text: string): RegExp {
	let found = patterns.get(text);
	if (!found) {
		try {
			found = new RegExp(text, 'i');
		} catch {
			throw wrong(text);
		}
		if (patterns.size > 50) patterns.clear();
		patterns.set(text, found);
	}
	return found;
}

/** All values of a field in a packet's tree. */
function collect(details: Detail[], fields: readonly string[], into: Detail[]): void {
	for (const detail of details) {
		if (detail.keys?.some((key) => fields.includes(key))) into.push(detail);
		if (detail.inside) collect(detail.inside, fields, into);
	}
}

// ── From the index ────────────────────────────────────────────────

/** Words that stand for several protocols or fields. */
const GROUPS = new Map<string, readonly string[]>(Object.entries({
	'any.addr': ['ip.addr', 'ipv6.addr', 'eth.addr', 'wlan.addr', 'arp.src.proto_ipv4', 'arp.dst.proto_ipv4'],
	'any.port': ['tcp.port', 'udp.port', 'sctp.port'],
	dns: ['dns', 'mdns', 'llmnr'],
	pppoe: ['pppoed', 'pppoes'],
	smb: ['smb', 'smb2']
}));
/** Which protocols can have a field that starts like this. */
const OWNERS = new Map<string, readonly number[]>(Object.entries({
	dns: [P.dns, P.mdns, P.llmnr], mdns: [P.mdns], llmnr: [P.llmnr], nbns: [P.nbns], http: [P.http, P.ipp], tls: [P.tls, P.quic, P.dtls], dtls: [P.dtls], quic: [P.quic], dhcp: [P.dhcp], dhcpv6: [P.dhcpv6], arp: [P.arp], lldp: [P.lldp], cdp: [P.cdp], stp: [P.stp], snmp: [P.snmp], ntp: [P.ntp], stun: [P.stun], tftp: [P.tftp],
	smb: [P.smb], smb2: [P.smb], ftp: [P.ftp], smtp: [P.smtp], ssh: [P.ssh], telnet: [P.telnet], pop: [P.pop3], imap: [P.imap], sip: [P.sip], rtsp: [P.rtsp], irc: [P.irc], redis: [P.redis], igmp: [P.igmp], ospf: [P.ospf], vrrp: [P.vrrp], esp: [P.esp, P.ipsec], eapol: [P.eapol]
}));
/** Packets that carry another one, in which the index only knows the inner or the outer addresses. */
const unclear = (index: Index, i: number): boolean => {
	const proto = index.proto.get(i);
	const talk = index.talk.get(i);
	return proto === P.icmp || proto === P.icmpv6 || !!(index.notes.get(i) & (NOTE.piece | NOTE.broken)) || (talk >= 0 && index.talks.has(talk, STATE.tunnel));
};

/** True, false, or undefined when the packet has to be read. */
function quick(index: Index, filter: Filter, i: number): boolean | undefined {
	switch (filter.kind) {
		case 'and': {
			let sure: boolean | undefined = true;
			for (const part of filter.parts) {
				const found = quick(index, part, i);
				if (found === false) return false;
				if (found === undefined) sure = undefined;
			}
			return sure;
		}
		case 'or': {
			let sure: boolean | undefined = false;
			for (const part of filter.parts) {
				const found = quick(index, part, i);
				if (found) return true;
				if (found === undefined) sure = undefined;
			}
			return sure;
		}
		case 'not': {
			const found = quick(index, filter.part, i);
			return found === undefined ? undefined : !found;
		}
		case 'text':
			return undefined;
		case 'has':
			return has(index, filter.field, i);
		case 'is': {
			const known = lookUp(index, filter.field, i);
			if (!known) return undefined;
			if (!known.length) return false;
			if (filter.compare === '!=') return known.every((detail) => !filter.values.some((value) => test(detail.raw!, detail.value, filter.field, '==', value)));
			return known.some((detail) => filter.values.some((value) => test(detail.raw!, detail.value, filter.field, filter.compare, value)));
		}
	}
}

function has(index: Index, field: string, i: number): boolean | undefined {
	const talk = index.talk.get(i);
	const kind = talk < 0 ? -1 : index.talks.kind.get(talk);
	const proto = index.proto.get(i);
	if (field === 'frame') return true;
	if (unclear(index, i)) return field === 'icmp' ? (proto === P.icmp ? true : undefined) : field === 'icmpv6' ? (proto === P.icmpv6 ? true : undefined) : undefined;
	if (field === 'tcp') return kind === KIND.tcp;
	if (field === 'udp') return kind === KIND.udp;
	if (field === 'ip' || field === 'ipv6') {
		const key = kind > 0 ? index.addresses[index.talks.address.get(2 * talk)]! : undefined;
		return field === 'ip' ? typeof key === 'number' : typeof key === 'string';
	}
	const notes: Record<string, number> = { 'tcp.analysis.retransmission': NOTE.again, 'tcp.analysis.out_of_order': NOTE.late, 'tcp.analysis.lost_segment': NOTE.missing };
	if (notes[field]) return kind === KIND.tcp && !!(index.notes.get(i) & notes[field]);
	const owners = protocolsNamed(field);
	if (owners && !['eth', 'vlan', 'sll', 'gre', 'vxlan', 'mpls', 'data', 'wlan', 'ppp', 'pppoe', 'llc', 'ah', 'esp', 'geneve', 'gtp'].includes(field)) return owners.includes(proto);
	const own = OWNERS.get(field.split('.')[0]!);
	if (own && !own.includes(proto)) return false;
	return undefined;
}

const value = (raw: Raw, shown = String(raw)): Detail => ({ name: '', value: shown, at: -1, end: -1, raw });
/** What the index knows about a field. Undefined: nothing. An empty list: the packet doesn't have it. */
function lookUp(index: Index, field: string, i: number): Detail[] | undefined {
	switch (field) {
		case 'frame.number':
			return [value(i + 1)];
		case 'frame.len':
			return [value(index.wire.get(i))];
		case 'frame.cap_len':
			return [value(index.captured.get(i))];
		case 'frame.time_relative':
			return [value(index.time.get(i) / 1e9)];
	}
	const talk = index.talk.get(i);
	const { talks, addresses } = index;
	const kind = talk < 0 ? -1 : talks.kind.get(talk);
	const own = OWNERS.get(field.split('.')[0]!);
	if (own && !own.includes(index.proto.get(i)) && !unclear(index, i)) return [];
	if (unclear(index, i)) return undefined;
	const reply = index.notes.get(i) & NOTE.reply ? 1 : 0;
	const [protocol, name] = field.split('.');
	if (field === 'any.addr' || protocol === 'ip' || protocol === 'ipv6') {
		if (kind < 1) return field === 'any.addr' ? undefined : [];
		const key = (side: number) => value(addresses[talks.address.get(2 * talk + side)]!, '');
		const both = name === 'addr';
		if (!both && name !== 'src' && name !== 'dst') return protocol === (typeof key(0).raw === 'number' ? 'ip' : 'ipv6') ? undefined : [];
		if (protocol !== 'any' && (protocol === 'ip') !== (typeof key(0).raw === 'number')) return [];
		// Text has to be compared with text, which takes longer to make.
		return both ? [key(0), key(1)] : [key(name === 'src' ? reply : 1 - reply)];
	}
	if (field === 'any.port' || protocol === 'tcp' || protocol === 'udp') {
		if (protocol !== 'any' && kind !== (protocol === 'tcp' ? KIND.tcp : KIND.udp)) return [];
		if (field === 'any.port' && kind !== KIND.tcp && kind !== KIND.udp) return [];
		const port = (side: number) => value(talks.port.get(2 * talk + side));
		if (name === 'port') return [port(0), port(1)];
		if (name === 'srcport') return [port(reply)];
		if (name === 'dstport') return [port(1 - reply)];
		if (name === 'stream') return [value(talks.number.get(talk))];
		const bits: Record<string, number> = { 'tcp.flags.fin': 1, 'tcp.flags.syn': 2, 'tcp.flags.reset': 4, 'tcp.flags.push': 8, 'tcp.flags.ack': 16, 'tcp.flags.urg': 32, 'tcp.flags.ece': 64, 'tcp.flags.cwr': 128 };
		if (bits[field]) return [value(+!!(index.notes.get(i) & bits[field]))];
	}
	return undefined;
}

// ── From the packet ───────────────────────────────────────────────

const lower = new TextEncoder();
/** Whether a text is in the bytes, in small or capital letters. */
function inBytes(b: Uint8Array, needle: Uint8Array): boolean {
	const first = needle[0]!;
	const other = first >= 97 && first <= 122 ? first - 32 : first;
	const last = b.length - needle.length;
	for (let i = 0; i <= last; i++) {
		if (b[i] !== first && b[i] !== other) continue;
		let k = 1;
		for (; k < needle.length; k++) {
			const c = b[i + k]!;
			if ((c >= 65 && c <= 90 ? c + 32 : c) !== needle[k]) break;
		}
		if (k === needle.length) return true;
	}
	return false;
}
const anyValue = (details: Detail[], text: string): boolean => details.some((detail) => detail.value.toLowerCase().includes(text) || (detail.inside && anyValue(detail.inside, text)));

/** The answer for one packet. `tree` is only called when it's needed. */
function full(index: Index, filter: Filter, i: number, bytes: Uint8Array, tree: () => { layers: Detail[]; info: string }): boolean {
	switch (filter.kind) {
		case 'and':
			return filter.parts.every((part) => quick(index, part, i) ?? full(index, part, i, bytes, tree));
		case 'or':
			return filter.parts.some((part) => quick(index, part, i) ?? full(index, part, i, bytes, tree));
		case 'not':
			return !(quick(index, filter.part, i) ?? full(index, filter.part, i, bytes, tree));
		case 'text': {
			const text = filter.text.toLowerCase();
			if (!text) return true;
			if (inBytes(bytes, lower.encode(text))) return true;
			const { layers, info } = tree();
			return info.toLowerCase().includes(text) || anyValue(layers.slice(1), text);
		}
		case 'has': {
			const found: Detail[] = [];
			collect(tree().layers, GROUPS.get(filter.field) ?? [filter.field], found);
			return found.some((detail) => filter.field !== 'http.request' || detail.raw === 1) && found.length > 0;
		}
		case 'is': {
			const found: Detail[] = [];
			collect(tree().layers, GROUPS.get(filter.field) ?? [filter.field], found);
			if (!found.length) return false;
			const match = (detail: Detail, compare: Compare) => filter.values.some((v) => test(detail.raw ?? detail.value, detail.value, filter.field === 'any.addr' ? 'ip.addr' : filter.field, compare, v));
			return filter.compare === '!=' ? found.every((detail) => !match(detail, '==')) : found.some((detail) => match(detail, filter.compare));
		}
	}
}

export const passesQuick = quick;
export const passes = full;
