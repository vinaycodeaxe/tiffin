/** The long lists behind the overview, a page at a time, and as tables to save. */
import { Listing, sourceOf, type Listed as Found, type ListQuery as Query, type Source, type Sought } from '../listing';
import { keyText } from './addresses';
import { dnsType, DNS_CODES } from './dns';
import type { Leaf } from './leaf';
import { readLeaf } from './leaf';
import { couplesOf, ends, nameOf, pairOf, placeOf, type Pair, type Place } from './overview';
import { protocols } from './protocols';
import { KIND, STATE, type Index } from './scan';
import { hideSecrets } from './signin';
import { isoTime } from '../when';
import { suiteName, TLS_ALERTS, versionName } from './tls';

export type ListKind = 'talks' | 'pairs' | 'names' | 'web' | 'tls' | 'signIns';
export interface ListQuery extends Query {
	kind: ListKind;
}
export type TalkState = 'refused' | 'unanswered' | 'reset' | 'closed' | 'open' | '';
export interface TalkRow {
	id: number;
	kind: 'TCP' | 'UDP' | 'IP' | '';
	/** Wireshark's number for it, for TCP and UDP. */
	stream: number;
	protocol: string;
	client: Place;
	clientPort: number;
	server: Place;
	serverPort: number;
	packets: number;
	sent: number;
	got: number;
	/** Seconds after the first packet, and from first to last. */
	start: number;
	length: number;
	state: TalkState;
	/** What the server or client calls itself. */
	software: string;
}
export interface NameRow {
	name: string;
	source: string;
	types: string[];
	asked: number;
	answers: string[];
	/** "NXDOMAIN", and so on. Empty when it worked or wasn't answered. */
	failed: string;
	answered: boolean;
	who: string[];
	packet: number;
}
export interface WebRow {
	id: number;
	method: string;
	host: string;
	target: string;
	status: number;
	type: string;
	length: number;
	sent: number;
	client: string;
	server: string;
	agent: string;
	name: string;
	program: boolean;
	packet: number;
	talk: number;
	answered: boolean;
}
export interface TlsRow {
	name: string;
	servers: string[];
	times: number;
	versions: string[];
	ciphers: string[];
	ja4: string[];
	ja3: string[];
	alpn: string[];
	leaf?: Leaf;
	alert: string;
	quic: boolean;
	talk: number;
	packet: number;
}
export interface SignInRow {
	how: string;
	user: string;
	clear: boolean;
	worked: boolean | undefined;
	times: number;
	client: string;
	server: Place;
	port: number;
	packet: number;
	talk: number;
}
export interface Rows {
	talks: TalkRow;
	pairs: Pair;
	names: NameRow;
	web: WebRow;
	tls: TlsRow;
	signIns: SignInRow;
}
export type Listed<K extends ListKind> = Found<Rows[K]>;

export function talkRow(index: Index, id: number): TalkRow {
	const { talks, facts } = index;
	const kind = talks.kind.get(id);
	const side = talks.client(id);
	const [client, server, port] = ends(index, id);
	const [first, last] = [talks.span.get(2 * id), talks.span.get(2 * id + 1)];
	const software = facts.software.get(id);
	return {
		id,
		kind: kind === KIND.tcp ? 'TCP' : kind === KIND.udp ? 'UDP' : kind === KIND.ip ? 'IP' : '',
		stream: kind === KIND.tcp || kind === KIND.udp ? talks.number.get(id) : -1,
		protocol: protocols[talks.protocol(id)]!,
		client: placeOf(index, client),
		clientPort: kind >= KIND.tcp ? talks.port.get(2 * id + side) : -1,
		server: placeOf(index, server),
		serverPort: kind >= KIND.tcp ? port : -1,
		packets: talks.packets.get(2 * id) + talks.packets.get(2 * id + 1),
		sent: talks.bytes.get(2 * id + side),
		got: talks.bytes.get(2 * id + 1 - side),
		start: index.time.get(first) / 1e9,
		length: (index.time.get(last) - index.time.get(first)) / 1e9,
		state: stateOf(index, id),
		software: software ? software[1 - side]! || software[side]! : ''
	};
}
function stateOf({ talks }: Index, id: number): TalkState {
	const side = talks.client(id);
	if (talks.has(id, STATE.refused)) return 'refused';
	if (talks.kind.get(id) !== KIND.tcp) return '';
	const reset = talks.has(id, STATE.resetA | STATE.resetB);
	const data = talks.has(id, STATE.sentA | STATE.sentB);
	if (talks.has(id, STATE.syn) && !talks.has(id, STATE.synAck) && !data) return talks.has(id, side ? STATE.resetA : STATE.resetB) ? 'refused' : 'unanswered';
	if (talks.has(id, STATE.finA) && talks.has(id, STATE.finB)) return 'closed';
	return reset ? 'reset' : 'open';
}

const placeText = (place: Place) => `${place.address} ${place.name}`;
function pairSource(index: Index): Source<Pair> {
	const couples = couplesOf(index);
	const row = (i: number) => pairOf(index, couples[i]!);
	return {
		length: couples.length,
		row,
		text: (i) => {
			const { a, b, protocols } = row(i);
			return `${placeText(a)} ${placeText(b)} ${protocols.join(' ')}`;
		},
		key: (i, sort) => (sort === 'packets' ? couples[i]!.packets : couples[i]!.bytes)
	};
}
/** Everything of one kind, ready to be searched and sorted. */
function rowsOf(index: Index, kind: ListKind): Source<Rows[ListKind]> {
	const { facts, talks } = index;
	const from = <K extends ListKind>(list: Rows[K][], text: (row: Rows[K]) => string, key: (row: Rows[K], sort: string) => number | string) => sourceOf(list, text, key) as Source<Rows[ListKind]>;
	switch (kind) {
		case 'talks':
			return {
				length: talks.length,
				row: (i) => talkRow(index, i),
				text: (i) => {
					const [client, server, port] = ends(index, i);
					const to = placeOf(index, server);
					// As the page writes it: with the arrow, and the port behind the name.
					const ending = port < 0 ? '' : `:${port}`;
					const from = placeOf(index, client);
					return `${placeText(from)} → ${to.name || to.address}${ending} ${to.address}${ending} ${protocols[talks.protocol(i)]}`;
				},
				key: (i, sort) => (sort === 'packets' ? talks.packets.get(2 * i) + talks.packets.get(2 * i + 1) : sort === 'bytes' ? talks.bytes.get(2 * i) + talks.bytes.get(2 * i + 1) : sort === 'length' ? index.time.get(talks.span.get(2 * i + 1)) - index.time.get(talks.span.get(2 * i)) : i)
			};
		case 'pairs':
			return pairSource(index);
		case 'names':
			return from<'names'>(
				[...facts.dns.values()].map((fact) => ({
					name: fact.name,
					source: { dns: 'DNS', mdns: 'mDNS', llmnr: 'LLMNR', nbns: 'NBNS' }[fact.source as string] ?? fact.source,
					types: [...fact.types].map((type) => dnsType(type, fact.source === 'nbns')),
					asked: fact.asked,
					answers: [...fact.answers],
					failed: fact.code > 0 ? (DNS_CODES[fact.code] ?? String(fact.code)) : '',
					answered: fact.answered > 0,
					who: [...fact.who].slice(0, 20).map((id) => keyText(index.addresses[id]!)),
					packet: fact.packet
				})),
				(row) => `${row.name} ${row.answers.join(' ')} ${row.who.join(' ')} ${row.failed}`,
				(row, sort) => (sort === 'name' ? row.name.toLowerCase() : sort === 'first' ? row.packet : row.asked)
			);
		case 'web':
			return from<'web'>(
				facts.web.map((fact, id) => {
					const [client, server] = ends(index, fact.talk);
					return { id, method: fact.method, host: fact.host || nameOf(index, server) || keyText(server), target: hideSecrets(fact.target), status: fact.status, type: fact.type, length: fact.length, sent: fact.sent, client: keyText(client), server: keyText(server), agent: fact.agent, name: fact.name, program: fact.program, packet: fact.packet, talk: fact.talk, answered: fact.answer >= 0 };
				}),
				(row) => `${row.method} ${row.host}${row.target} ${row.status} ${row.type} ${row.client} ${row.server} ${row.agent}`,
				(row, sort) => (sort === 'size' ? row.length : sort === 'status' ? row.status : row.packet)
			);
		case 'tls': {
			const groups = new Map<string, TlsRow>();
			const put = (list: string[], text: string) => text && list.length < 8 && !list.includes(text) && list.push(text);
			for (const fact of facts.tls) {
				const [, server, port] = ends(index, fact.talk);
				const address = `${keyText(server)}:${port}`;
				const key = fact.name.toLowerCase() || address;
				const row = groups.get(key) ?? groups.set(key, { name: fact.name, servers: [], times: 0, versions: [], ciphers: [], ja4: [], ja3: [], alpn: [], alert: '', quic: false, talk: fact.talk, packet: fact.packet }).get(key)!;
				row.times++;
				put(row.servers, address);
				put(row.versions, fact.version ? versionName(fact.version) : '');
				put(row.ciphers, fact.cipher >= 0 ? suiteName(fact.cipher) : '');
				put(row.ja4, fact.ja4);
				put(row.ja3, fact.ja3);
				put(row.alpn, fact.alpn);
				if (fact.alert > 0) row.alert ||= TLS_ALERTS[fact.alert] ?? String(fact.alert);
				row.quic ||= fact.quic;
				if (!row.leaf && fact.certificates.length) {
					const leaf = readLeaf(facts.certificates[fact.certificates[0]!]!.der);
					if (leaf) row.leaf = leaf;
				}
			}
			return from<'tls'>([...groups.values()], (row) => [row.name, ...row.servers, ...row.versions, ...row.ciphers, ...row.ja4, ...row.ja3, row.leaf?.name, row.leaf?.issuer].join(' '), (row, sort) => (sort === 'name' ? row.name.toLowerCase() : sort === 'first' ? row.packet : row.times));
		}
		case 'signIns':
			return from<'signIns'>(
				[...facts.signIns.values()].map((fact) => {
					const [client, server, port] = ends(index, fact.talk);
					return { how: fact.how, user: fact.user, clear: fact.clear, worked: fact.worked, times: fact.times, client: keyText(client), server: placeOf(index, server), port, packet: fact.packet, talk: fact.talk };
				}),
				(row) => `${row.how} ${row.user} ${row.client} ${placeText(row.server)}`,
				(row, sort) => (sort === 'first' ? row.packet : row.times)
			);
	}
}

/** The lists of one recording. */
export class Lists {
	private readonly all = new Map<ListKind, Listing<Rows[ListKind]>>();
	constructor(private readonly index: Index) {}

	private of(kind: ListKind): Listing<Rows[ListKind]> {
		let list = this.all.get(kind);
		if (!list) this.all.set(kind, (list = new Listing(rowsOf(this.index, kind), COLUMNS[kind], (row) => cells(kind, row))));
		return list;
	}
	page<K extends ListKind>(query: ListQuery & { kind: K }): Listed<K> {
		return this.of(query.kind).page(query) as Listed<K>;
	}
	/** All rows that fit, as CSV. */
	table(query: Sought & { kind: ListKind }, safe: boolean): Blob {
		return this.of(query.kind).table(query, safe);
	}
}

const seconds = (value: number) => value.toFixed(3);
const day = (ms = NaN) => isoTime(ms).slice(0, 10);
const port = (n: number) => (n < 0 ? '' : n);
/** In English everywhere, because other programs read these tables. */
const COLUMNS: Record<ListKind, string[]> = {
	talks: ['Protocol', 'Client', 'Client port', 'Client name', 'Server', 'Server port', 'Server name', 'Packets', 'Bytes sent', 'Bytes received', 'Start (s)', 'Duration (s)'],
	pairs: ['Address A', 'Name A', 'Address B', 'Name B', 'Packets', 'Bytes', 'Bytes A to B', 'Bytes B to A', 'Conversations', 'Protocols'],
	names: ['Name', 'Protocol', 'Types', 'Times asked', 'Answers', 'Asked by'],
	web: ['Method', 'Host', 'Target', 'Status', 'Type', 'Bytes', 'Client', 'Server', 'User agent'],
	tls: ['Name', 'Servers', 'Connections', 'Versions', 'Cipher suites', 'JA4', 'JA3', 'Certificate', 'Issuer', 'Valid until'],
	signIns: ['Protocol', 'User', 'Client', 'Server', 'Server port', 'Server name', 'Times']
};
function cells(kind: ListKind, row: Rows[ListKind]): unknown[] {
	switch (kind) {
		case 'talks': {
			const r = row as TalkRow;
			return [r.protocol, r.client.address, port(r.clientPort), r.client.name, r.server.address, port(r.serverPort), r.server.name, r.packets, r.sent, r.got, seconds(r.start), seconds(r.length)];
		}
		case 'pairs': {
			const r = row as Pair;
			return [r.a.address, r.a.name, r.b.address, r.b.name, r.packets, r.bytes, r.out, r.bytes - r.out, r.talks, r.protocols.join(' ')];
		}
		case 'names': {
			const r = row as NameRow;
			return [r.name, r.source, r.types.join(' '), r.asked, r.failed || r.answers.join(' '), r.who.join(' ')];
		}
		case 'web': {
			const r = row as WebRow;
			return [r.method, r.host, r.target, r.status || '', r.type, r.length, r.client, r.server, r.agent];
		}
		case 'tls': {
			const r = row as TlsRow;
			return [r.name, r.servers.join(' '), r.times, r.versions.join(' '), r.ciphers.join(' '), r.ja4.join(' '), r.ja3.join(' '), r.leaf?.name ?? '', r.leaf?.issuer ?? '', day(r.leaf?.to)];
		}
		case 'signIns': {
			const r = row as SignInRow;
			return [r.how, r.user, r.client, r.server.address, port(r.port), r.server.name, r.times];
		}
	}
}
