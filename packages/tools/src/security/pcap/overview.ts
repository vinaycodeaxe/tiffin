/** What a capture says at a glance, worked out from the index. Everything here can be sent to the page as it is. */
import { readLeaf } from './leaf';
import { isMac, keyBytes, keyText, scopeOf, type Key } from './addresses';
import type { NameSource, SignInFact } from './facts';
import { filterWord, P, protocols } from './protocols';
import { NOTE } from './notes';
import { KIND, STATE, type Index } from './scan';
import { hideSecrets } from './signin';
import { isOldVersion, isWeakSuite, suiteName, versionName } from './tls';

export interface Device {
	/** Empty when the recording has no hardware addresses. */
	mac: string;
	addresses: string[];
	names: string[];
	/** What it calls itself when it asks for an address, such as "MSFT 5.0" or "android-dhcp-14". */
	system: string;
	users: string[];
	router: boolean;
	/** Made up, as phones do so that nobody recognises them. */
	random: boolean;
	packets: number;
	bytes: number;
}
export interface Share {
	name: string;
	word: string;
	packets: number;
	bytes: number;
}
export interface Pair {
	a: Place;
	b: Place;
	packets: number;
	bytes: number;
	/** Bytes from the first to the second. */
	out: number;
	talks: number;
	protocols: string[];
}
export interface Place {
	address: string;
	name: string;
}
export interface Radio {
	name: string;
	station: string;
	channel: number;
	security: string;
	devices: number;
	times: number;
	packet: number;
}
export type Finding = { packets: string } & (
	| { kind: 'signIns'; count: number; list: { how: string; user: string; server: string; name: string }[] }
	| { kind: 'scan'; who: Place; target: Place; udp: boolean; ports: number; open: number[] }
	| { kind: 'sweep'; who: Place; port: number; targets: number; answered: number }
	| { kind: 'search'; who: string; targets: number }
	| { kind: 'claims'; address: string; macs: { mac: string; times: number }[]; back: boolean }
	/** An old version of TLS or SMB, or a cipher that can be broken. */
	| { kind: 'outdated'; what: string; count: number; servers: string[] }
	| { kind: 'certificate'; name: string; server: string; from: number; to: number }
	| { kind: 'program'; count: number; files: { name: string; host: string }[] }
	| { kind: 'dhcp'; servers: string[] }
	| { kind: 'thrownOut'; times: number; from: string }
	| { kind: 'regular'; who: Place; server: Place; port: number; times: number; every: number }
	| { kind: 'longNames'; domain: string; names: number; who: string[] }
	| { kind: 'noName'; count: number; names: string[] }
	| { kind: 'refused'; count: number; servers: string[] }
	| { kind: 'unanswered'; count: number; servers: string[] }
	| { kind: 'again'; percent: number }
);

export interface Overview {
	packets: number;
	/** As they went over the line, and as much as was recorded. */
	bytes: number;
	kept: number;
	/** Milliseconds since 1970, and after that. */
	start: number;
	length: number;
	links: string[];
	made: string[];
	talks: number;
	protocols: Share[];
	timeline: { step: number; bytes: number[] };
	pairs: Pair[];
	pairCount: number;
	devices: Device[];
	radios: Radio[];
	findings: Finding[];
	counts: { names: number; web: number; tls: number; signIns: number };
	file: { skipped: number; damaged: number; dropped: number; cut: boolean; more: boolean; snapped: number };
	/** Something couldn't be read, so nobody can say that it's harmless. */
	unseen: boolean;
}

const PRIORITY: NameSource[] = ['file', 'dhcp', 'mdns', 'nbns', 'ntlm', 'llmnr', 'dns', 'tls', 'http'];
const owners = new WeakMap<Index, Map<Key, Key>>();
/** Which address a device has in the network, as far as nobody else says the same. */
function addressOf(index: Index, mac: Key): Key | undefined {
	let known = owners.get(index);
	if (!known) {
		known = new Map();
		for (const [address, claims] of index.facts.claims) if (claims.every((claim) => claim.mac === claims[0]!.mac) && !known.has(claims[0]!.mac)) known.set(claims[0]!.mac, address);
		owners.set(index, known);
	}
	return known.get(mac);
}
/** The name that says most about an address. */
export function nameOf(index: Index, key: Key): string {
	if (isMac(key)) {
		if (index.devices.has(key)) return index.devices.get(key)!;
		const address = addressOf(index, key);
		return address === undefined ? '' : nameOf(index, address) || keyText(address);
	}
	const names = index.facts.names.get(key);
	if (!names) return '';
	let best = '';
	let rank = Infinity;
	for (const [name, source] of names) {
		const place = PRIORITY.indexOf(source);
		if (place < rank) [best, rank] = [name, place];
	}
	return best;
}
export const placeOf = (index: Index, key: Key): Place => ({ address: keyText(key), name: nameOf(index, key) });
export const ends = (index: Index, talk: number): [client: Key, server: Key, serverPort: number] => {
	const { talks, addresses } = index;
	const client = talks.client(talk);
	return [addresses[talks.address.get(2 * talk + client)]!, addresses[talks.address.get(2 * talk + 1 - client)]!, talks.port.get(2 * talk + 1 - client)];
};
/** How to see these packets, in the words of the filter. */
const only = (key: Key, ...rest: string[]) => [`${isMac(key) ? 'eth.addr' : typeof key === 'string' ? 'ipv6.addr' : 'ip.addr'} == ${keyText(key)}`, ...rest].join(' and ');

export function overview(index: Index): Overview {
	const { length, talks, facts, file } = index;
	let bytes = 0;
	let kept = 0;
	let first = 0;
	let last = 0;
	let snapped = 0;
	for (let i = 0; i < length; i++) {
		bytes += index.wire.get(i);
		kept += index.captured.get(i);
		const time = index.time.get(i);
		if (time < first) first = time;
		if (time > last) last = time;
		if (index.notes.get(i) & NOTE.cut) snapped++;
	}
	const step = Math.max(1e6, (last - first) / 120);
	const timeline = new Array<number>(length ? Math.min(121, Math.floor((last - first) / step) + 1) : 0).fill(0);
	const shares = new Map<number, Share>();
	for (let i = 0; i < length; i++) {
		timeline[Math.min(timeline.length - 1, Math.floor((index.time.get(i) - first) / step))]! += index.wire.get(i);
		const talk = index.talk.get(i);
		// An acknowledgment belongs to the web page it's for, so the conversation decides.
		const kind = talk < 0 ? -1 : talks.kind.get(talk);
		const own = index.proto.get(i);
		const proto = kind === KIND.tcp || (kind === KIND.udp && own === P.udp) ? talks.protocol(talk) : own;
		const share = shares.get(proto) ?? shares.set(proto, { name: protocols[proto]!, word: filterWord(proto), packets: 0, bytes: 0 }).get(proto)!;
		share.packets++;
		share.bytes += index.wire.get(i);
	}
	const pairs = couplesOf(index);
	return {
		packets: length,
		bytes,
		kept,
		start: Number(file.start / 1_000_000n) + first / 1e6,
		length: (last - first) / 1e6,
		links: [...new Set(file.interfaces.map((face) => face.name).filter(Boolean))].slice(0, 20),
		made: file.made,
		talks: talks.length,
		protocols: [...shares.values()].sort((a, b) => b.bytes - a.bytes),
		timeline: { step: step / 1e6, bytes: timeline },
		pairs: pairs.slice(0, 100).map((pair) => pairOf(index, pair)),
		pairCount: pairs.length,
		devices: devicesOf(index),
		radios: [...facts.radios.values()]
			.map((r) => ({ name: r.name, station: keyText(r.station), channel: r.channel, security: r.security, devices: r.devices.size, times: r.times, packet: r.packet }))
			.sort((a, b) => b.devices - a.devices || b.times - a.times)
			.slice(0, 500),
		findings: findingsOf(index),
		counts: { names: facts.dns.size, web: facts.web.length + facts.left.web, tls: facts.tls.length + facts.left.tls, signIns: facts.signIns.size },
		file: { skipped: file.skipped, damaged: file.damaged, dropped: file.dropped, cut: file.cut, more: file.more, snapped },
		unseen: file.more || file.damaged > 0 || facts.unread + facts.left.web + facts.left.tls > 0
	};
}

/** Two addresses by their numbers. There can be millions, so their names are only looked up for those that are shown. */
interface Couple {
	a: number;
	b: number;
	packets: number;
	bytes: number;
	out: number;
	talks: number;
	protocols: number[];
}
export const pairOf = (index: Index, { a, b, protocols: list, ...rest }: Couple): Pair => ({ a: placeOf(index, index.addresses[a]!), b: placeOf(index, index.addresses[b]!), ...rest, protocols: list.slice(0, 8).map((id) => protocols[id]!) });
/** Who talked with whom, the busiest first. */
export function couplesOf(index: Index): Couple[] {
	const { talks } = index;
	const found = new Map<number, Couple>();
	for (let t = 0; t < talks.length; t++) {
		const client = talks.client(t);
		const [a, b] = [talks.address.get(2 * t + client), talks.address.get(2 * t + 1 - client)];
		const turned = found.has(b * 2 ** 24 + a);
		const key = turned ? b * 2 ** 24 + a : a * 2 ** 24 + b;
		let pair = found.get(key);
		if (!pair) found.set(key, (pair = { a, b, packets: 0, bytes: 0, out: 0, talks: 0, protocols: [] }));
		const [sent, got] = [talks.bytes.get(2 * t + client), talks.bytes.get(2 * t + 1 - client)];
		pair.packets += talks.packets.get(2 * t) + talks.packets.get(2 * t + 1);
		pair.bytes += sent + got;
		pair.out += turned ? got : sent;
		pair.talks++;
		const protocol = talks.protocol(t);
		if (!pair.protocols.includes(protocol)) pair.protocols.push(protocol);
	}
	return [...found.values()].sort((a, b) => b.bytes - a.bytes);
}

function devicesOf(index: Index): Device[] {
	const { talks, addresses, facts } = index;
	const claimed = new Map<Key, Set<Key>>();
	for (const [address, claims] of facts.claims) for (const { mac } of claims) (claimed.get(mac) ?? claimed.set(mac, new Set()).get(mac)!).add(address);
	/** Somebody else's addresses that came from a device: each one of the older kind, and the networks of the newer kind. */
	type Far = [Set<Key>, Set<Key>];
	const found = new Map<Key, { packets: number; bytes: number; from: Map<Key, number>; far: Far }>();
	const device = (mac: Key) => found.get(mac) ?? found.set(mac, { packets: 0, bytes: 0, from: new Map(), far: [new Set(), new Set()] }).get(mac)!;
	for (let t = 0; t < talks.length; t++)
		for (const side of [0, 1]) {
			const packets = talks.packets.get(2 * t + side);
			const key = addresses[talks.address.get(2 * t + side)]!;
			// Without hardware addresses, as on a VPN, a device is what has an address of its own in the network.
			const mac = isMac(key) ? key : talks.mac.get(2 * t + side) || (scopeOf(key) === 'local' ? key : 0);
			if (!packets || !mac || scopeOf(mac) === 'group' || mac === -1) continue;
			const entry = device(mac);
			entry.packets += packets;
			entry.bytes += talks.bytes.get(2 * t + side);
			if (isMac(key)) continue;
			if (scopeOf(key) === 'public') {
				// A computer can have such an address itself. Whoever passes on others has at least two.
				const far = entry.far[typeof key === 'string' ? 1 : 0];
				if (far.size < 2 && !claimed.get(mac)?.has(key)) far.add(typeof key === 'string' ? key.slice(0, 4) : key);
			} else if (scopeOf(key) === 'local') entry.from.set(key, (entry.from.get(key) ?? 0) + packets);
		}
	const people = new Map([...facts.users].map(([id, names]) => [addresses[id]!, names]));
	return [...found]
		.map(([mac, entry]): Device => {
			// Whoever passes on packets from the internet, or from many other devices, is a router.
			const passes = index.routers.has(mac) || entry.far.some((far) => far.size > 1);
			const router = passes || entry.from.size > 12;
			// Saying that an address is yours doesn't make it so when somebody else says the same.
			const own = [...(claimed.get(mac) ?? [])].filter((key) => entry.from.has(key) || facts.claims.get(key)!.every((claim) => claim.mac === mac) || passes);
			const list = router ? (own.length ? own : [...entry.from].sort((a, b) => b[1] - a[1]).slice(0, 1).map(([key]) => key)) : [...new Set([...own, ...[...entry.from].sort((a, b) => b[1] - a[1]).map(([key]) => key)])];
			const lease = facts.leases.get(mac);
			const names = new Set<string>();
			if (index.devices.has(mac)) names.add(index.devices.get(mac)!);
			if (lease?.host) names.add(lease.host);
			const users = new Set<string>();
			for (const key of list.slice(0, 20)) {
				// What others call a server in the network is a name too, when it has none of its own.
				for (const own of [true, false]) for (const [name, source] of facts.names.get(key) ?? []) if (['dns', 'tls', 'http'].includes(source) !== own && (own || !names.size) && ![...names].some((n) => same(n, name))) names.add(name);
				for (const user of people.get(key) ?? []) users.add(user);
			}
			return { mac: isMac(mac) ? keyText(mac) : '', addresses: list.slice(0, 12).map(keyText), names: [...names].slice(0, 6), system: lease?.vendor ?? '', users: [...users].slice(0, 6), router, random: isMac(mac) && !!(keyBytes(mac)[0]! & 2), packets: entry.packets, bytes: entry.bytes };
		})
		.sort((a, b) => +b.router - +a.router || b.bytes - a.bytes)
		.slice(0, 1000);
}
/** "anna-pc", "ANNA-PC" and "anna-pc.local" are one name. */
const same = (a: string, b: string): boolean => a.toLowerCase().split('.')[0] === b.toLowerCase().split('.')[0];

// ── Worth a look ──────────────────────────────────────────────────

/** From this many on, trying ports or addresses isn't by chance. */
const MANY = 20;
const few = (list: Iterable<string>, most = 6): string[] => [...new Set(list)].slice(0, most);

function findingsOf(index: Index): Finding[] {
	const { talks, facts } = index;
	const found: Finding[] = [];
	const serverOf = (talk: number) => {
		const [, server, port] = ends(index, talk);
		return { text: nameOf(index, server) || keyText(server), address: keyText(server), port, key: server };
	};
	const stream = (talk: number) => `${talks.kind.get(talk) === KIND.udp ? 'udp' : 'tcp'}.stream == ${talks.number.get(talk)}`;
	const streams = (list: number[]) => list.slice(0, 40).map(stream).join(' or ');

	const clear = [...facts.signIns.values()].filter((s) => s.clear);
	if (clear.length) found.push({ kind: 'signIns', count: clear.length, list: clear.slice(0, 5).map((s) => ({ how: s.how, user: s.user, server: serverOf(s.talk).address, name: nameOf(index, serverOf(s.talk).key) })), packets: streams([...new Set(clear.map((s) => s.talk))]) });

	for (const [address, claims] of facts.claims) {
		const macs = new Map<Key, number>();
		for (const claim of claims) macs.set(claim.mac, (macs.get(claim.mac) ?? 0) + claim.times);
		// Two routers that stand in for each other share an address on purpose, with a hardware address made for that.
		const real = [...macs.keys()].filter((mac) => !/^(?:00:00:5e:00:0[12]|00:00:0c:(?:07:ac|9f:f)|02:bf|03:bf)/.test(keyText(mac)));
		if (real.length < 2) continue;
		found.push({ kind: 'claims', address: keyText(address), macs: [...macs].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([mac, times]) => ({ mac: keyText(mac), times })), back: claims.length > macs.size, packets: typeof address === 'number' ? `arp.src.proto_ipv4 == ${keyText(address)}` : `icmpv6.nd.na.target_address == ${keyText(address)}` });
	}
	scans(index, found);

	const files = facts.programs;
	if (files.length) found.push({ kind: 'program', count: files.length + facts.left.programs, files: files.slice(0, 5).map((w) => ({ name: w.name || hideSecrets(w.target).slice(0, 80), host: w.host || serverOf(w.talk).address })), packets: streams([...new Set(files.map((w) => w.talk))]) });

	const old = new Map<string, { talks: number[]; servers: string[] }>();
	const weak = new Map<string, { talks: number[]; servers: string[] }>();
	for (const fact of facts.tls) {
		const put = (map: typeof old, key: string) => {
			const entry = map.get(key) ?? map.set(key, { talks: [], servers: [] }).get(key)!;
			entry.talks.push(fact.talk);
			if (entry.servers.length < 50) entry.servers.push(fact.name || serverOf(fact.talk).text);
		};
		if (fact.version && isOldVersion(fact.version)) put(old, versionName(fact.version));
		else if (fact.cipher >= 0 && isWeakSuite(fact.cipher)) put(weak, suiteName(fact.cipher));
	}
	for (const [version, entry] of old) found.push({ kind: 'outdated', what: version, count: entry.talks.length, servers: few(entry.servers), packets: streams([...new Set(entry.talks)]) });
	for (const [cipher, entry] of weak) found.push({ kind: 'outdated', what: cipher, count: entry.talks.length, servers: few(entry.servers), packets: streams([...new Set(entry.talks)]) });

	const now = Number(index.file.start / 1_000_000n);
	const told = new Set<number>();
	for (const fact of facts.tls) {
		const number = fact.certificates[0];
		if (number === undefined || told.has(number) || told.size > 500) continue;
		told.add(number);
		const leaf = readLeaf(facts.certificates[number]!.der);
		if (leaf && (leaf.to < now || leaf.from > now)) found.push({ kind: 'certificate', name: leaf.name, server: fact.name || serverOf(fact.talk).text, from: leaf.from, to: leaf.to, packets: stream(fact.talk) });
	}

	if (facts.smb1.size) found.push({ kind: 'outdated', what: 'SMB 1', count: facts.smb1.size, servers: few([...facts.smb1].map((t) => serverOf(t).text)), packets: 'smb' });
	if (facts.dhcpServers.size > 1) found.push({ kind: 'dhcp', servers: [...facts.dhcpServers.keys()].slice(0, 6), packets: 'dhcp.type == 2' });
	const out = [...index.thrownOut].filter(([, entry]) => entry.times > 25).sort((a, b) => b[1].times - a[1].times)[0];
	if (out) found.push({ kind: 'thrownOut', times: out[1].times, from: keyText(out[0]), packets: 'wlan.fc.type_subtype in {10, 12}' });
	regular(index, found);
	names(index, found);

	let again = 0;
	let sent = 0;
	for (let i = 0; i < index.length; i++) {
		const talk = index.talk.get(i);
		if (talk < 0 || talks.kind.get(talk) !== KIND.tcp) continue;
		sent++;
		if (index.notes.get(i) & NOTE.again) again++;
	}
	if (again > 50 && again / sent > 0.02) found.push({ kind: 'again', percent: Math.round((1000 * again) / sent) / 10, packets: 'tcp.analysis.retransmission' });
	return found;
}

/** Somebody trying ports on one computer, or one port on many. */
function scans(index: Index, found: Finding[]): void {
	const { talks, facts } = index;
	const byTarget = new Map<number, { client: Key; server: Key; udp: boolean; ports: Set<number>; open: Set<number> }>();
	const byPort = new Map<number, { client: Key; port: number; targets: Set<number>; answered: number }>();
	/** Conversations without content. Only who has many of them gets lists of ports and targets, as there can be millions. */
	const empties: { t: number; target: number; reach: number; answered: boolean }[] = [];
	const often = new Map<number, number>();
	const count = (key: number) => void often.set(key, (often.get(key) ?? 0) + 1);
	const refused: number[] = [];
	const silent: number[] = [];
	for (let t = 0; t < talks.length; t++) {
		const kind = talks.kind.get(t);
		if (kind !== KIND.tcp && kind !== KIND.udp) continue;
		const udp = kind === KIND.udp;
		const side = talks.client(t);
		const [client, server, port] = ends(index, t);
		if (scopeOf(server) === 'group' || (typeof server === 'number' && server % 256 === 255)) continue;
		const answer = talks.packets.get(2 * t + 1 - side);
		const answered = talks.has(t, STATE.synAck);
		const empty = udp ? !answer : !talks.has(t, side ? STATE.sentB : STATE.sentA) && talks.has(t, STATE.syn);
		if (!empty) continue;
		const closed = talks.has(t, STATE.refused) || (!answered && talks.has(t, side ? STATE.resetA : STATE.resetB));
		if (!udp && !answered) (closed ? refused : silent).push(t);
		const [from, to] = [talks.address.get(2 * t + side), talks.address.get(2 * t + 1 - side)];
		// The numbers of addresses have 23 bits. Below zero are ports, each with who knocked there.
		const one = { t, target: (+udp * 2 ** 23 + from) * 2 ** 23 + to, reach: udp ? 0 : -1 - (from * 65_536 + port), answered };
		empties.push(one);
		count(one.target);
		if (one.reach) count(one.reach);
	}
	for (const { t, target, reach, answered } of empties) {
		const [client, server, port] = ends(index, t);
		if (often.get(target)! >= MANY) {
			const udp = !reach;
			const one = byTarget.get(target) ?? byTarget.set(target, { client, server, udp, ports: new Set(), open: new Set() }).get(target)!;
			one.ports.add(port);
			if (answered) one.open.add(port);
		}
		if (!reach || often.get(reach)! < MANY) continue;
		const many = byPort.get(reach) ?? byPort.set(reach, { client, port, targets: new Set(), answered: 0 }).get(reach)!;
		many.targets.add(talks.address.get(2 * t + 1 - talks.client(t)));
		if (answered) many.answered++;
	}
	const scanned = new Set<string>();
	for (const one of [...byTarget.values()].filter((s) => s.ports.size >= MANY).sort((a, b) => b.ports.size - a.ports.size)) {
		// Following a route uses one port after another too, but always the same ones.
		if (one.udp && [...one.ports].every((port) => port >= 33_434 && port <= 33_700)) continue;
		scanned.add(keyText(one.client));
		if (found.filter((f) => f.kind === 'scan').length < 10) found.push({ kind: 'scan', who: placeOf(index, one.client), target: placeOf(index, one.server), udp: one.udp, ports: one.ports.size, open: [...one.open].sort((a, b) => a - b).slice(0, 60), packets: `${only(one.client)} and ${only(one.server)}` });
	}
	for (const one of [...byPort.values()].filter((s) => s.targets.size >= MANY).sort((a, b) => b.targets.size - a.targets.size).slice(0, 5)) {
		scanned.add(keyText(one.client));
		found.push({ kind: 'sweep', who: placeOf(index, one.client), port: one.port, targets: one.targets.size, answered: one.answered, packets: only(one.client, `tcp.port == ${one.port}`) });
	}
	for (const [mac, { asked }] of [...facts.sought].sort((a, b) => b[1].asked.size - a[1].asked.size).slice(0, 3)) if (asked.size >= 60) found.push({ kind: 'search', who: keyText(mac), targets: asked.size, packets: `arp.opcode == 1 and eth.src == ${keyText(mac)}` });

	for (const [kind, list] of [['refused', refused], ['unanswered', silent]] as const) {
		const rest = list.filter((t) => !scanned.has(keyText(ends(index, t)[0])));
		if (rest.length < 3) continue;
		const servers = new Map<string, number>();
		for (const t of rest) {
			const [, server, port] = ends(index, t);
			const text = `${nameOf(index, server) || keyText(server)}:${port}`;
			servers.set(text, (servers.get(text) ?? 0) + 1);
		}
		found.push({ kind, count: rest.length, servers: [...servers].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([text]) => text), packets: rest.slice(0, 40).map((t) => `tcp.stream == ${talks.number.get(t)}`).join(' or ') });
	}
}

/** Programs that call home at the same interval again and again. */
function regular(index: Index, found: Finding[]): void {
	const { talks } = index;
	const starts = new Map<string, { client: Key; server: Key; port: number; times: number[] }>();
	for (let t = 0; t < talks.length; t++) {
		if (talks.kind.get(t) !== KIND.tcp || !talks.has(t, STATE.syn) || !talks.has(t, STATE.synAck)) continue;
		const [client, server, port] = ends(index, t);
		if (scopeOf(server) !== 'public') continue;
		const key = `${keyText(client)}|${keyText(server)}|${port}`;
		const entry = starts.get(key) ?? starts.set(key, { client, server, port, times: [] }).get(key)!;
		if (entry.times.length < 5000) entry.times.push(index.time.get(talks.span.get(2 * t)) / 1e9);
	}
	const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1]!;
	const hits: Extract<Finding, { kind: 'regular' }>[] = [];
	for (const { client, server, port, times } of starts.values()) {
		if (times.length < 12) continue;
		const gaps = times.slice(1).map((time, i) => time - times[i]!);
		const every = median(gaps);
		if (every < 5 || median(gaps.map((gap) => Math.abs(gap - every))) > every * 0.1) continue;
		hits.push({ kind: 'regular', who: placeOf(index, client), server: placeOf(index, server), port, times: times.length, every, packets: `${only(client)} and ${only(server)} and tcp.port == ${port} and tcp.flags.syn == 1` });
	}
	found.push(...hits.sort((a, b) => b.times - a.times).slice(0, 5));
}

/** Names that don't exist, and names so long that somebody may be sending data in them. */
function names(index: Index, found: Finding[]): void {
	const { facts, addresses } = index;
	const long = new Map<string, { names: number; who: Set<number> }>();
	const missing: string[] = [];
	for (const fact of facts.dns.values()) {
		if (fact.source !== 'dns') continue;
		if (fact.code === 3 && !fact.name.endsWith('.arpa')) missing.push(fact.name);
		const labels = fact.name.split('.');
		if (fact.name.endsWith('.arpa') || (!labels.some((label) => label.length >= 30) && fact.name.length < 70)) continue;
		const domain = labels.slice(/^(?:co|com|net|org|gov|ac|edu)$/.test(labels.at(-2) ?? '') && labels.at(-1)!.length === 2 ? -3 : -2).join('.');
		const entry = long.get(domain) ?? long.set(domain, { names: 0, who: new Set() }).get(domain)!;
		entry.names++;
		for (const id of fact.who) entry.who.add(id);
	}
	for (const [domain, { names, who }] of [...long].filter(([, entry]) => entry.names >= 30).sort((a, b) => b[1].names - a[1].names).slice(0, 3)) found.push({ kind: 'longNames', domain, names, who: few([...who].map((id) => keyText(addresses[id]!)), 4), packets: `dns.qry.name contains "${domain}"` });
	if (missing.length >= 10) found.push({ kind: 'noName', count: missing.length, names: missing.slice(0, 5), packets: 'dns.flags.rcode == 3' });
}

export type { SignInFact };
