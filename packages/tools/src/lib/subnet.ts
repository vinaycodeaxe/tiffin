/**
 * IPv4 and IPv6 networks: what belongs to one, splitting it, and lists of them. Addresses are whole numbers, so both
 * kinds work alike: a network is its first address and how many of the bits in front belong to all of it.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';

export type Family = 4 | 6;
export interface Network {
	family: Family;
	base: bigint;
	prefix: number;
}
export const bitsOf = (family: Family) => (family === 4 ? 32 : 128);
export const sizeOf = ({ family, prefix }: Network) => 1n << BigInt(bitsOf(family) - prefix);
export const lastOf = (network: Network) => network.base + sizeOf(network) - 1n;

// ── Reading ────────────────────────────────────────────────────────────────

const notAnAddress = (text: string) =>
	new ToolError(phrase('“{text}” isn’t an address. Write one like 192.168.1.10 or 2001:db8::1.', { text: text.slice(0, 60) }));

function readFour(text: string): bigint {
	const parts = text.split('.');
	if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) throw notAnAddress(text);
	// Some programs read 010 as 8.
	if (parts.some((part) => /^0\d/.test(part))) throw new ToolError(phrase('Leave out the zeros in front in “{text}”. Some programs read 010 as 8.', { text }));
	if (parts.some((part) => Number(part) > 255)) throw new ToolError(phrase('In “{text}”, a number is over 255.', { text }));
	return parts.reduce((sum, part) => sum * 256n + BigInt(part), 0n);
}
function readSix(text: string): bigint {
	// A name after % says which network card it is, and isn't part of the address.
	let plain = text.replace(/%.*$/, '').toLowerCase();
	const four = /(?<=:)\d+\.\d+\.\d+\.\d+$/.exec(plain)?.[0];
	if (four) plain = plain.slice(0, -four.length) + [readFour(four) >> 16n, readFour(four) & 0xffffn].map((half) => half.toString(16)).join(':');
	const halves = plain.split('::');
	const groups = halves.map((half) => (half ? half.split(':') : []));
	const given = groups.flat();
	if (halves.length > 2 || !given.every((group) => /^[\da-f]{1,4}$/.test(group)) || (halves.length === 2 ? given.length > 7 : given.length !== 8)) throw notAnAddress(text);
	const [front = [], back = []] = groups;
	return [...front, ...Array<string>(8 - given.length).fill('0'), ...back].reduce((sum, group) => (sum << 16n) + BigInt(`0x${group}`), 0n);
}
export interface Address {
	family: Family;
	value: bigint;
}
export function readAddress(text: string): Address {
	const plain = text.trim().replace(/^\[(.*)\]$/, '$1');
	return plain.includes(':') ? { family: 6, value: readSix(plain) } : { family: 4, value: readFour(plain) };
}

/** 255.255.255.0 is 24 ones and then zeros. Routers write it the other way round, as 0.0.0.255. */
function prefixOfMask(text: string): number {
	let mask = readFour(text);
	if (mask < 1n << 31n && mask !== 0n) mask ^= 0xffffffffn;
	const bits = mask.toString(2).padStart(32, '0');
	if (!/^1*0*$/.test(bits)) throw new ToolError(phrase('“{text}” isn’t a mask. In one, all ones come before all zeros.', { text }));
	return bits.replace(/0/g, '').length;
}

export const networkOf = ({ family, value }: Address, prefix: number): Network => {
	const rest = BigInt(bitsOf(family) - prefix);
	return { family, base: (value >> rest) << rest, prefix };
};

/** "192.168.1.10/24", "192.168.1.10 255.255.255.0" or just an address, which then is a network of its own. */
export function readNetwork(text: string): { network: Network; address: Address } {
	const [host = '', mask = ''] = text.trim().split(/\s*\/\s*|\s+/, 2);
	const address = readAddress(host);
	const most = bitsOf(address.family);
	const isMask = address.family === 4 && mask.includes('.');
	if (mask && !isMask && (!/^\d{1,3}$/.test(mask) || Number(mask) > most)) throw new ToolError(phrase('The number after the slash goes from 0 to {most}.', { most }));
	return { network: networkOf(address, isMask ? prefixOfMask(mask) : mask ? Number(mask) : most), address };
}

// ── Writing ────────────────────────────────────────────────────────────────

const groupsOf = (value: bigint) => Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(112 - 16 * i)) & 0xffffn));
/** As RFC 5952 wants it: small letters, no zeros in front, and the longest row of zero groups as "::". */
export function showAddress(family: Family, value: bigint): string {
	if (family === 4) return [24n, 16n, 8n, 0n].map((shift) => (value >> shift) & 255n).join('.');
	const groups = groupsOf(value);
	let [start, length] = [0, 1];
	for (let i = 0; i < 8; i++) {
		let end = i;
		while (end < 8 && groups[end] === 0) end++;
		if (end - i > length) [start, length] = [i, end - i];
	}
	const hex = (part: number[]) => part.map((group) => group.toString(16)).join(':');
	// An IPv4 address inside is easier to read as one.
	if (value >> 32n === 0xffffn) return `::ffff:${showAddress(4, value & 0xffffffffn)}`;
	return length > 1 ? `${hex(groups.slice(0, start))}::${hex(groups.slice(start + length))}` : hex(groups);
}
/** With all its zeros: 2001:0db8:0000:… */
export const showWhole = (value: bigint) => groupsOf(value).map((group) => group.toString(16).padStart(4, '0')).join(':');
export const showNetwork = ({ family, base, prefix }: Network) => `${showAddress(family, base)}/${prefix}`;
export const maskOf = (prefix: number) => (0xffffffffn << BigInt(32 - prefix)) & 0xffffffffn;

/** Its zone in the reverse DNS, where the prefix ends between two parts of a name. */
export function reverseZone({ family, base, prefix }: Network): string {
	const step = family === 4 ? 8 : 4;
	if (prefix % step || !prefix) return '';
	const all = family === 4 ? showAddress(4, base).split('.') : [...base.toString(16).padStart(32, '0')];
	return [...all.slice(0, prefix / step).reverse(), family === 4 ? 'in-addr.arpa' : 'ip6.arpa'].join('.');
}

// ── Kinds ──────────────────────────────────────────────────────────────────

const PRIVATE = uiLabel('Private');
const DOCUMENTATION = uiLabel('For examples in documents');
const TESTS = uiLabel('For speed tests');
const SPECIAL = uiLabel('For special protocols');
const TUNNEL = uiLabel('For tunnels between IPv4 and IPv6');
/** Blocks with a purpose of their own, from IANA's registries of special addresses (read on 2 January 2027), and where each is described. */
const BLOCKS: [network: string, kind: UiMessage, source: string][] = [
	['0.0.0.0/8', uiLabel('This network'), 'RFC 791'],
	['10.0.0.0/8', PRIVATE, 'RFC 1918'],
	['100.64.0.0/10', uiLabel('Shared by a provider’s customers (CGNAT)'), 'RFC 6598'],
	['127.0.0.0/8', uiLabel('This device itself (loopback)'), 'RFC 1122'],
	['169.254.0.0/16', uiLabel('Only on one cable or Wi-Fi (link-local)'), 'RFC 3927'],
	['172.16.0.0/12', PRIVATE, 'RFC 1918'],
	['192.0.0.0/24', SPECIAL, 'RFC 6890'],
	['192.0.2.0/24', DOCUMENTATION, 'RFC 5737'],
	['192.31.196.0/24', SPECIAL, 'RFC 7535'],
	['192.52.193.0/24', SPECIAL, 'RFC 7450'],
	['192.88.99.0/24', TUNNEL, 'RFC 7526'],
	['192.168.0.0/16', PRIVATE, 'RFC 1918'],
	['192.175.48.0/24', SPECIAL, 'RFC 7534'],
	['198.18.0.0/15', TESTS, 'RFC 2544'],
	['198.51.100.0/24', DOCUMENTATION, 'RFC 5737'],
	['203.0.113.0/24', DOCUMENTATION, 'RFC 5737'],
	['224.0.0.0/4', uiLabel('To many devices at once (multicast)'), 'RFC 5771'],
	['255.255.255.255/32', uiLabel('To every device nearby (broadcast)'), 'RFC 919'],
	['240.0.0.0/4', uiLabel('Reserved'), 'RFC 1112'],
	['::/128', uiLabel('No address yet'), 'RFC 4291'],
	['::1/128', uiLabel('This device itself (loopback)'), 'RFC 4291'],
	['::ffff:0:0/96', uiLabel('An IPv4 address inside IPv6'), 'RFC 4291'],
	['64:ff9b::/96', TUNNEL, 'RFC 6052'],
	['64:ff9b:1::/48', TUNNEL, 'RFC 8215'],
	['100::/64', SPECIAL, 'RFC 6666'],
	['100:0:0:1::/64', SPECIAL, 'RFC 9780'],
	['2001::/32', TUNNEL, 'RFC 4380'],
	['2001:2::/48', TESTS, 'RFC 5180'],
	['2001:db8::/32', DOCUMENTATION, 'RFC 3849'],
	['2001::/23', SPECIAL, 'RFC 2928'],
	['2002::/16', TUNNEL, 'RFC 3056'],
	['2620:4f:8000::/48', SPECIAL, 'RFC 7534'],
	['3fff::/20', DOCUMENTATION, 'RFC 9637'],
	['5f00::/16', SPECIAL, 'RFC 9602'],
	['fc00::/7', uiLabel('Private (unique local)'), 'RFC 4193'],
	['fe80::/10', uiLabel('Only on one cable or Wi-Fi (link-local)'), 'RFC 4291'],
	['ff00::/8', uiLabel('To many devices at once (multicast)'), 'RFC 4291'],
	['2000::/3', uiLabel('Public'), 'RFC 4291']
];
const blocks = BLOCKS.map(([text, kind, source]) => ({ network: readNetwork(text).network, kind, source }));
/** What a network is for. One that reaches beyond a special block has several kinds of addresses in it. */
export function kindOf(network: Network): { kind: UiMessage; source: string } {
	const own = blocks.find((block) => contains(block.network, network));
	if (own && own.source) return own;
	if (blocks.some((block) => contains(network, block.network))) return { kind: uiLabel('Several kinds'), source: '' };
	return network.family === 4 ? { kind: uiLabel('Public'), source: '' } : { kind: uiLabel('Reserved'), source: 'RFC 4291' };
}
/** Before 1993, the first bits said how large a network is. Courses still ask for it. */
export const classOf = ({ family, base }: Network) => (family === 4 ? (['A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'C', 'C', 'D', 'E'] as const)[Number(base >> 28n)]! : '');

// ── Clouds ─────────────────────────────────────────────────────────────────

export interface Cloud {
	name: string;
	/** How many addresses it keeps, at the start and at the end of every subnet. */
	front: number;
	back: number;
	/** The largest and smallest subnet, as prefixes. */
	sizes: Record<Family, [largest: number, smallest: number]>;
	/** AWS only takes every fourth size of IPv6. */
	step?: number;
}
/** From the clouds' own documents, read on 2 January 2027: AWS "Subnet CIDR blocks", Azure "Virtual Network FAQ", Google Cloud "Subnets". */
export const CLOUDS: Record<string, Cloud> = {
	aws: { name: 'AWS', front: 4, back: 1, sizes: { 4: [16, 28], 6: [44, 64] }, step: 4 },
	azure: { name: 'Azure', front: 4, back: 1, sizes: { 4: [2, 29], 6: [64, 64] } },
	google: { name: 'Google Cloud', front: 2, back: 2, sizes: { 4: [4, 29], 6: [64, 64] } }
};
/** How many addresses at the start and end of a network no device can have. */
function kept({ family, prefix }: Network, cloud?: Cloud): [front: number, back: number] {
	if (cloud && (family === 4 || cloud.name === 'AWS')) return [cloud.front, cloud.back];
	// A link between two devices needs no broadcast (RFC 3021), and IPv6 has none.
	return family === 4 && prefix < 31 ? [1, 1] : [0, 0];
}

export interface Facts {
	/** The first and last address for a device. */
	first: bigint;
	last: bigint;
	usable: bigint;
	total: bigint;
	/** What nobody can use, as a cloud keeps it. */
	taken: bigint[];
	/** What the cloud allows, where this network is larger or smaller. */
	allowed?: [largest: number, smallest: number];
}
export function factsOf(network: Network, cloud?: Cloud): Facts {
	const total = sizeOf(network);
	const [front, back] = kept(network, cloud).map(BigInt) as [bigint, bigint];
	const usable = total > front + back ? total - front - back : 0n;
	const [largest, smallest] = cloud?.sizes[network.family] ?? [0, 128];
	const taken = cloud && usable ? [...Array.from({ length: Number(front) }, (_, i) => network.base + BigInt(i)), ...Array.from({ length: Number(back) }, (_, i) => lastOf(network) - BigInt(back) + 1n + BigInt(i))] : [];
	return {
		first: network.base + front, last: lastOf(network) - back, usable, total, taken,
		...(network.prefix < largest || network.prefix > smallest ? { allowed: [largest, smallest] } : {})
	};
}

// ── Splitting ──────────────────────────────────────────────────────────────

/** More parts than this fill no table that anybody reads. */
export const MOST_PARTS = 65_536;
/** How often a network can be halved, for parts that the cloud takes as well. */
export function halvingsOf({ family, prefix }: Network, cloud?: Cloud): number[] {
	const [largest, smallest] = cloud?.sizes[family] ?? [0, 128];
	const isTaken = (size: number) => size >= largest && size <= smallest && (family === 4 || size % (cloud?.step ?? 1) === 0);
	return Array.from({ length: Math.min(Math.log2(MOST_PARTS), bitsOf(family) - prefix) }, (_, i) => i + 1).filter((count) => isTaken(prefix + count));
}
/** Equal parts, each with this prefix. */
export function split({ family, base }: Network, prefix: number, count: number): Network[] {
	const step = 1n << BigInt(bitsOf(family) - prefix);
	return Array.from({ length: count }, (_, i) => ({ family, base: base + BigInt(i) * step, prefix }));
}

export interface Need {
	name: string;
	devices: number;
}
/** "50, 20, 10" or "Office 50, Guests: 20", one after the other or one on each line. */
export function readNeeds(text: string): Need[] {
	// "Office 1,500" has one number in it, but "100,200,300" three.
	const isPlain = /^[\d,]*$/.test(text.trim());
	const plain = isPlain ? text : text.replace(/(?<![\d,.])\d{1,3}(?:,\d{2,3})*,\d{3}(?!\d|,\d)/g, (number) => number.replaceAll(',', ''));
	return plain.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean).map((item) => {
		// Not the 1 of "1st floor", unless there's nothing else.
		const numbers = [/(?<![\d.\p{L}])\d{1,9}(?![\d.\p{L}])/gu, /(?<![\d.])\d{1,9}(?![\d.])/g].map((number) => [...item.matchAll(number)]);
		const found = numbers.find((list) => list.length) ?? [];
		// "Floor 2: 50" means 50, but in "50 on floor 2", the first number counts.
		const match = found[0]?.index === 0 ? found[0] : found.at(-1);
		if (!match || !Number(match[0])) throw new ToolError(phrase('How many devices are there in “{text}”? Write it like this: Office 50.', { text: item.slice(0, 60) }));
		const name = (item.slice(0, match.index) + item.slice(match.index + match[0].length)).replace(/^[\s:=–-]+|[\s:=–-]+$/g, '');
		return { name: name.slice(0, 80), devices: Number(match[0]) };
	});
}
/** The smallest network with room for this many devices. */
export function prefixFor(devices: number, cloud?: Cloud): number {
	const needed = BigInt(devices) + BigInt(cloud ? cloud.front + cloud.back : 2);
	let prefix = cloud?.sizes[4][1] ?? 30;
	while (prefix > 0 && 1n << BigInt(32 - prefix) < needed) prefix--;
	return prefix;
}
/**
 * A part for each need (VLSM). The largest come first: then every part starts where it has to, without gaps. Returns what's
 * left over as well, or the prefix it would take if there isn't enough room.
 */
export function fit(network: Network, needs: Need[], cloud?: Cloud): { parts: (Need & { network: Network })[]; free: Network[] } | { needed: number } {
	const sorted = needs.map((need) => ({ ...need, prefix: prefixFor(need.devices, cloud) })).sort((a, b) => a.prefix - b.prefix);
	let next = network.base;
	const parts = sorted.map(({ name, devices, prefix }) => {
		const part = { name, devices, network: { family: network.family, base: next, prefix } };
		next += sizeOf(part.network);
		return part;
	});
	const taken = next - network.base;
	if (taken > sizeOf(network)) {
		let needed = network.prefix;
		while (needed > 0 && 1n << BigInt(32 - needed) < taken) needed--;
		return { needed: 1n << BigInt(32 - needed) < taken ? -1 : needed };
	}
	return { parts, free: next > lastOf(network) ? [] : blocksOf({ family: network.family, first: next, last: lastOf(network) }) };
}

// ── Ranges and lists ───────────────────────────────────────────────────────

export interface Range {
	family: Family;
	first: bigint;
	last: bigint;
}
const contains = (outer: Network, inner: Network) => outer.family === inner.family && outer.base <= inner.base && lastOf(outer) >= lastOf(inner);

/** The networks that cover a range exactly, as few as possible. */
export function blocksOf({ family, first, last }: Range): Network[] {
	const found: Network[] = [];
	const bits = bitsOf(family);
	for (let at = first; at <= last; ) {
		let rest = 0;
		// Twice as large, as long as it starts where one of that size can, and doesn't reach too far.
		while (rest < bits && !(at & (1n << BigInt(rest))) && at + (2n << BigInt(rest)) - 1n <= last) rest++;
		found.push({ family, base: at, prefix: bits - rest });
		at += 1n << BigInt(rest);
	}
	return found;
}
export interface Item extends Range {
	/** As it was written. */
	text: string;
}
/** More than this, and comparing all with all would take long. */
export const MOST_ITEMS = 5000;
/** One network, address or range on each line, or with commas between them. */
export function readList(text: string): Item[] {
	// Several networks can stand on one line, with blanks between them.
	const lines = text.split(/[\n,;]+|(?<=\/\d{1,3})\s+(?=\d{1,3}\.\d|[\da-f]{0,4}:[\da-f:])/i).map((line) => line.trim()).filter(Boolean);
	if (lines.length > MOST_ITEMS) throw new ToolError(phrase('The list has over {count} lines. Split it up.', { count: MOST_ITEMS }));
	return lines.map((line) => {
		const [from = '', to] = line.split(/\s*(?:-|–|\bto\b|\.\.+)\s*(?=[\d:a-f])/i, 2);
		if (to !== undefined && !from.includes('/')) {
			const first = readAddress(from);
			// "10.0.0.5-20" is short for the last number.
			const end = readAddress(first.family === 4 && /^\d+$/.test(to) ? from.replace(/\d+$/, to) : to);
			if (first.family !== end.family) throw new ToolError(phrase('“{text}” mixes IPv4 and IPv6.', { text: line.slice(0, 90) }));
			if (first.value > end.value) throw new ToolError(phrase('In “{text}”, the end comes before the start.', { text: line.slice(0, 90) }));
			return { text: line, family: first.family, first: first.value, last: end.value };
		}
		const { network } = readNetwork(line);
		return { text: line, family: network.family, first: network.base, last: lastOf(network) };
	});
}
/** Everything in the list once, with neighbours put together. */
export function merge(items: Range[]): Range[] {
	const found: Range[] = [];
	for (const { family, first, last } of [...items].sort((a, b) => a.family - b.family || (a.first < b.first ? -1 : a.first > b.first ? 1 : 0))) {
		const before = found.at(-1);
		if (before?.family === family && first <= before.last + 1n) before.last = last > before.last ? last : before.last;
		else found.push({ family, first, last });
	}
	return found;
}
export interface Overlap {
	a: Item;
	b: Item;
	/** Whether they're the same, `b` lies inside `a`, or they only share a part. */
	how: 'same' | 'inside' | 'part';
}
/** Which ones share addresses, up to `most`. */
export function overlapsIn(items: Item[], most = 200): Overlap[] {
	const found: Overlap[] = [];
	const sorted = [...items].sort((a, b) => a.family - b.family || (a.first < b.first ? -1 : a.first > b.first ? 1 : a.last > b.last ? -1 : 1));
	let open: Item[] = [];
	for (const b of sorted) {
		open = open.filter((a) => a.family === b.family && a.last >= b.first);
		for (const a of open) {
			if (found.length >= most) return found;
			found.push({ a, b, how: a.first === b.first && a.last === b.last ? 'same' : a.last >= b.last ? 'inside' : 'part' });
		}
		open.push(b);
	}
	return found;
}
