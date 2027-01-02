/** DER, the binary form of certificates and keys (X.690): a strict reader, and a writer. */
import { ToolError } from '@tiffin/core';

export type Bytes = Uint8Array<ArrayBuffer>;
export const [BOOLEAN, INTEGER, BITS, OCTETS, OID, SEQUENCE, SET] = [1, 2, 3, 4, 6, 0x30, 0x31] as const;
export const hex = (bytes: Uint8Array, separator = ':') => [...bytes].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(separator);

// ── Reading ──────────────────────────────────────────────────────────

export interface Node {
	/** Identifier byte: 0x30 is SEQUENCE, 0xa0 is [0]. */
	tag: number;
	/** Contents without the identifier and length. */
	body: Uint8Array;
	/** The whole element. */
	all: Uint8Array;
}

const damaged = () => new ToolError('This certificate is damaged or cut short. Copy the whole block again.');

/** With `whole` false, an element whose end is missing or left open runs to the end of the bytes. */
export function readNode(bytes: Uint8Array, at = 0, whole = true): Node {
	const tag = bytes[at];
	const first = bytes[at + 1];
	// Certificates never use long tag numbers, and DER doesn't allow open-ended lengths.
	if (tag === undefined || first === undefined || (tag & 0x1f) === 0x1f || (whole && first === 0x80) || first > 0x84) throw damaged();
	let start = at + 2;
	let length = first === 0x80 ? Infinity : first;
	if (first > 0x80) {
		length = 0;
		for (let i = 0; i < first - 0x80; i++) length = length * 256 + (bytes[start++] ?? NaN);
	}
	if (whole && !(start + length <= bytes.length)) throw damaged();
	const end = start + length <= bytes.length ? start + length : bytes.length;
	return { tag, body: bytes.subarray(start, end), all: bytes.subarray(at, end) };
}

export function children(node: Node): Node[] {
	const nodes: Node[] = [];
	for (let at = 0; at < node.body.length; ) {
		const child = readNode(node.body, at);
		nodes.push(child);
		at += child.all.length;
	}
	return nodes;
}

export function expect(node: Node | undefined, tag: number): Node {
	if (node?.tag !== tag) throw damaged();
	return node;
}
export const inside = (node: Node | undefined, tag: number) => children(expect(node, tag));

/** The first elements inside a SEQUENCE, as far as they can be read. The rest may be missing. */
export function opening(bytes: Uint8Array): Node[] {
	const nodes: Node[] = [];
	try {
		const { tag, body } = readNode(bytes, 0, false);
		for (let at = 0; tag === SEQUENCE && nodes.length < 3; at += nodes.at(-1)!.all.length) nodes.push(readNode(body, at, false));
	} catch {
		// Nothing more to read.
	}
	return nodes;
}

export function oid(node: Node | undefined): string {
	const { body } = expect(node, OID);
	const parts: bigint[] = [];
	let value = 0n;
	if (!body.length || body.length > 128 || body.at(-1)! & 0x80) throw damaged();
	for (const byte of body) {
		value = (value << 7n) | BigInt(byte & 0x7f);
		if (byte & 0x80) continue;
		if (parts.length) parts.push(value);
		else {
			const top = value < 80n ? value / 40n : 2n;
			parts.push(top, value - top * 40n);
		}
		value = 0n;
	}
	return parts.join('.');
}

export function bits(node: Node | undefined): Uint8Array {
	const { body } = expect(node, BITS);
	if (!body.length || body[0]! > 7) throw damaged();
	return body.subarray(1);
}

// ── Writing ──────────────────────────────────────────────────────────

export function concat(...parts: Uint8Array[]): Bytes {
	const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

/** One element: what it is, how long it is, and what's in it. */
export function element(tag: number, ...parts: Uint8Array[]): Bytes {
	const body = concat(...parts);
	const length = [];
	for (let n = body.length; n; n = Math.floor(n / 256)) length.unshift(n % 256);
	return concat(Uint8Array.of(tag, ...(body.length < 128 ? [body.length] : [0x80 + length.length, ...length])), body);
}

const ascii = (text: string) => new TextEncoder().encode(text);
export const write = {
	sequence: (...parts: Uint8Array[]) => element(SEQUENCE, ...parts),
	/** In a SET, DER wants a fixed order. */
	set: (...parts: Uint8Array[]) => element(SET, ...parts.sort((a, b) => compare(a, b))),
	octets: (bytes: Uint8Array) => element(OCTETS, bytes),
	/** `unused` are the bits at the end that don't count. */
	bits: (bytes: Uint8Array, unused = 0) => element(BITS, Uint8Array.of(unused), bytes),
	/** A whole number that isn't negative, which a first bit of 1 would say. */
	integer(value: number | Uint8Array) {
		let bytes = typeof value === 'number' ? Uint8Array.from(value.toString(16).padStart(Math.ceil(value.toString(16).length / 2) * 2, '0').match(/../g)!, (b) => parseInt(b, 16)) : value;
		while (bytes.length > 1 && !bytes[0]) bytes = bytes.subarray(1);
		return element(INTEGER, ...(bytes[0]! & 0x80 ? [Uint8Array.of(0)] : []), bytes);
	},
	oid(id: string) {
		const [first = 0, second = 0, ...rest] = id.split('.').map(Number);
		return element(OID, Uint8Array.from([first * 40 + second, ...rest].flatMap((n) => {
			const bytes = [n % 128];
			while ((n = Math.floor(n / 128))) bytes.unshift((n % 128) + 128);
			return bytes;
		})));
	},
	yes: () => element(BOOLEAN, Uint8Array.of(255)),
	nothing: () => element(5),
	utf8: (text: string) => element(12, ascii(text)),
	printable: (text: string) => element(19, ascii(text)),
	/** Text with two bytes for each letter. */
	bmp: (bytes: Uint8Array) => element(30, bytes),
	/** Two digits for the year until 2049, then four. */
	time(ms: number) {
		const text = new Date(ms).toISOString().replace(/[-:T]|\.\d+/g, '');
		return ms < Date.UTC(2050, 0) ? element(23, ascii(text.slice(2))) : element(24, ascii(text));
	},
	/** [n] around another element, or instead of its own tag. */
	tagged: (n: number, ...parts: Uint8Array[]) => element(0xa0 + n, ...parts),
	instead: (n: number, bytes: Uint8Array) => element(0x80 + n, bytes)
};

function compare(a: Uint8Array, b: Uint8Array): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
	return a.length - b.length;
}
