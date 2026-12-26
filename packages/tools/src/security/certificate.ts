/**
 * Reads X.509 certificates and signing requests, alone or in chains, from PEM, DER, PKCS #7 or bare Base64.
 * It shows what a certificate says and whether the signatures in a chain match. It never decides who to trust.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { base64ToBytes, bytesToBase64, htmlDecode } from '../lib/codec';

export const CERTIFICATE_LIMIT = 2 * 1024 * 1024;
export const MAX_CERTIFICATES = 200;
const MAX_DEPTH = 32;

// ── DER ───────────────────────────────────────────────────────────

interface Node {
	/** Identifier byte: 0x30 is SEQUENCE, 0xa0 is [0]. */
	tag: number;
	/** Contents without the identifier and length. */
	body: Uint8Array;
	/** The whole element. */
	all: Uint8Array;
}

const damaged = () => new ToolError('This certificate is damaged or cut short. Copy the whole block again.');
const [BOOLEAN, INTEGER, BITS, OCTETS, OID, SEQUENCE, SET] = [1, 2, 3, 4, 6, 0x30, 0x31] as const;
const context = (n: number, constructed = true) => (constructed ? 0xa0 : 0x80) + n;

/** With `whole` false, an element whose end is missing or left open runs to the end of the bytes. */
function readNode(bytes: Uint8Array, at = 0, whole = true): Node {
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

function children(node: Node): Node[] {
	const nodes: Node[] = [];
	for (let at = 0; at < node.body.length; ) {
		const child = readNode(node.body, at);
		nodes.push(child);
		at += child.all.length;
	}
	return nodes;
}

function expect(node: Node | undefined, tag: number): Node {
	if (node?.tag !== tag) throw damaged();
	return node;
}
const inside = (node: Node | undefined, tag: number) => children(expect(node, tag));

/** The first elements inside a SEQUENCE, as far as they can be read. The rest may be missing. */
function opening(bytes: Uint8Array): Node[] {
	const nodes: Node[] = [];
	try {
		const { tag, body } = readNode(bytes, 0, false);
		for (let at = 0; tag === SEQUENCE && nodes.length < 3; at += nodes.at(-1)!.all.length) nodes.push(readNode(body, at, false));
	} catch {
		// Nothing more to read.
	}
	return nodes;
}

function oid(node: Node | undefined): string {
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

export const hex = (bytes: Uint8Array, separator = ':') => [...bytes].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(separator);
const bitLength = (bytes: Uint8Array) => {
	const start = bytes.findIndex((b) => b !== 0);
	return start < 0 ? 0 : (bytes.length - start) * 8 - Math.clz32(bytes[start]!) + 24;
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

function bits(node: Node | undefined): Uint8Array {
	const { body } = expect(node, BITS);
	if (!body.length || body[0]! > 7) throw damaged();
	return body.subarray(1);
}

/** Characters that hide or reorder text are written out, so a name can't look like another one. */
export const visible = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}\uFFFD\u3164\u115F\u1160\uFFA0]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

function text(node: Node): string {
	const wide = (size: number) => {
		let out = '';
		for (let i = 0; i + size <= node.body.length; i += size) {
			let code = 0;
			for (let j = 0; j < size; j++) code = code * 256 + node.body[i + j]!;
			out += code <= 0x10ffff ? String.fromCodePoint(code) : '\uFFFD';
		}
		return out;
	};
	switch (node.tag & 0x1f) {
		// A byte order mark is one of the characters that can hide in a name, so it isn't dropped.
		case 12: return new TextDecoder('utf-8', { ignoreBOM: true }).decode(node.body);
		case 28: return wide(4);
		case 30: return new TextDecoder('utf-16be', { ignoreBOM: true }).decode(node.body);
		// Old T61String names are nearly always Latin-1.
		case 18: case 19: case 20: case 22: case 26: return Array.from(node.body, (b) => String.fromCharCode(b)).join('');
		default: return hex(node.all);
	}
}

/** Milliseconds, or null when the date can't be read. */
function time(node: Node | undefined): number | null {
	if (node?.tag !== 23 && node?.tag !== 24) throw damaged();
	const match = /^(\d{2}|\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?(Z|[+-]\d{4})$/.exec(text({ ...node, tag: 22 }));
	if (!match || match[1]!.length !== (node.tag === 23 ? 2 : 4)) return null;
	const [, y, month, day, hour, minute, second = '00', zone] = match;
	const year = y!.length === 4 ? y! : `${Number(y) < 50 ? 20 : 19}${y}`;
	const offset = zone === 'Z' ? 'Z' : `${zone!.slice(0, 3)}:${zone!.slice(3)}`;
	const value = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset}`);
	return Number.isNaN(value) ? null : value;
}

// ── Names people know ─────────────────────────────────────────────

const NAME_PARTS: Record<string, [short: string, label: string]> = {
	'2.5.4.3': ['CN', uiLabel('Common name')],
	'2.5.4.10': ['O', uiLabel('Organisation')],
	'2.5.4.11': ['OU', uiLabel('Department')],
	'2.5.4.9': ['STREET', uiLabel('Street')],
	'2.5.4.7': ['L', uiLabel('Town or city')],
	'2.5.4.8': ['ST', uiLabel('State or region')],
	'2.5.4.17': ['postalCode', uiLabel('Postal code')],
	'2.5.4.6': ['C', uiLabel('Country')],
	'2.5.4.4': ['SN', uiLabel('Surname')],
	'2.5.4.42': ['GN', uiLabel('Given name')],
	'2.5.4.12': ['title', uiLabel('Job title')],
	'2.5.4.5': ['serialNumber', uiLabel('Registration number')],
	'2.5.4.15': ['businessCategory', uiLabel('Type of organisation')],
	'2.5.4.97': ['organizationIdentifier', uiLabel('Registration number')],
	'1.2.840.113549.1.9.1': ['emailAddress', uiLabel('Email')],
	'0.9.2342.19200300.100.1.1': ['UID', uiLabel('User ID')],
	'0.9.2342.19200300.100.1.25': ['DC', uiLabel('Domain part')],
	'1.3.6.1.4.1.311.60.2.1.1': ['jurisdictionL', uiLabel('Registered in')],
	'1.3.6.1.4.1.311.60.2.1.2': ['jurisdictionST', uiLabel('Registered in')],
	'1.3.6.1.4.1.311.60.2.1.3': ['jurisdictionC', uiLabel('Registered in')]
};

const CURVES: Record<string, [name: string, bits: number]> = {
	'1.2.840.10045.3.1.1': ['P-192', 192], '1.3.132.0.33': ['P-224', 224], '1.2.840.10045.3.1.7': ['P-256', 256], '1.3.132.0.34': ['P-384', 384], '1.3.132.0.35': ['P-521', 521],
	'1.3.132.0.10': ['secp256k1', 256], '1.3.36.3.3.2.8.1.1.7': ['brainpoolP256r1', 256], '1.3.36.3.3.2.8.1.1.11': ['brainpoolP384r1', 384], '1.3.36.3.3.2.8.1.1.13': ['brainpoolP512r1', 512],
	'1.2.156.10197.1.301': ['SM2', 256]
};
/** Keys whose type also settles their size. */
const FIXED_KEYS: Record<string, string> = {
	'1.3.101.110': 'X25519', '1.3.101.111': 'X448', '1.3.101.112': 'Ed25519', '1.3.101.113': 'Ed448',
	'2.16.840.1.101.3.4.3.17': 'ML-DSA-44', '2.16.840.1.101.3.4.3.18': 'ML-DSA-65', '2.16.840.1.101.3.4.3.19': 'ML-DSA-87',
	'2.16.840.1.101.3.4.4.1': 'ML-KEM-512', '2.16.840.1.101.3.4.4.2': 'ML-KEM-768', '2.16.840.1.101.3.4.4.3': 'ML-KEM-1024'
};
const RSA = '1.2.840.113549.1.1';
const HASHES: Record<string, string> = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.4': 'SHA-224', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' };
const SIGNATURES: Record<string, [scheme: string, hash: string]> = {
	[`${RSA}.2`]: ['RSA', 'MD2'], [`${RSA}.4`]: ['RSA', 'MD5'], [`${RSA}.5`]: ['RSA', 'SHA-1'], '1.3.14.3.2.29': ['RSA', 'SHA-1'],
	[`${RSA}.14`]: ['RSA', 'SHA-224'], [`${RSA}.11`]: ['RSA', 'SHA-256'], [`${RSA}.12`]: ['RSA', 'SHA-384'], [`${RSA}.13`]: ['RSA', 'SHA-512'],
	'1.2.840.10045.4.1': ['ECDSA', 'SHA-1'], '1.2.840.10045.4.3.1': ['ECDSA', 'SHA-224'], '1.2.840.10045.4.3.2': ['ECDSA', 'SHA-256'], '1.2.840.10045.4.3.3': ['ECDSA', 'SHA-384'], '1.2.840.10045.4.3.4': ['ECDSA', 'SHA-512'],
	'1.2.840.10040.4.3': ['DSA', 'SHA-1'], '2.16.840.1.101.3.4.3.2': ['DSA', 'SHA-256'], '1.2.156.10197.1.501': ['SM2', 'SM3']
};

const KEY_USES = [
	uiLabel('Digital signature'), uiLabel('Non-repudiation'), uiLabel('Encrypting keys'), uiLabel('Encrypting data'), uiLabel('Key agreement'),
	uiLabel('Signing certificates'), uiLabel('Signing revocation lists')
];
const PURPOSES: Record<string, string> = {
	'1.3.6.1.5.5.7.3.1': uiLabel('Website or server'), '1.3.6.1.5.5.7.3.2': uiLabel('Signing in as a client'), '1.3.6.1.5.5.7.3.3': uiLabel('Signing software'),
	'1.3.6.1.5.5.7.3.4': uiLabel('Email'), '1.3.6.1.5.5.7.3.8': uiLabel('Signing timestamps'), '1.3.6.1.5.5.7.3.9': uiLabel('Signing status answers (OCSP)'),
	'1.3.6.1.5.5.7.3.36': uiLabel('Signing documents'), '1.3.6.1.4.1.311.10.3.12': uiLabel('Signing documents'), '1.3.6.1.4.1.311.20.2.2': uiLabel('Smart card sign-in'), '2.5.29.37.0': uiLabel('Any purpose')
};
/** What a certificate authority says it checked, from the CA/Browser Forum's rules. */
const CHECKS: Record<string, string> = {
	'2.23.140.1.2.1': uiLabel('Control of the domain (DV)'), '2.23.140.1.2.2': uiLabel('The organisation (OV)'), '2.23.140.1.2.3': uiLabel('A person (IV)'), '2.23.140.1.1': uiLabel('The organisation, in more depth (EV)')
};

// ── Results ───────────────────────────────────────────────────────

export interface NamePart {
	short: string;
	label: string;
	value: string;
}
export interface PublicKeyInfo {
	type: string;
	bits: number | null;
	curve: string | null;
	exponent: string | null;
	/** SubjectPublicKeyInfo, which identifies the key in any certificate or request that uses it. */
	der: Uint8Array;
}
export interface AltName {
	kind: 'dns' | 'ip' | 'email' | 'uri' | 'other';
	value: string;
}
interface SignatureKind {
	scheme: string;
	hash: string;
	/** The salt's length, for RSA-PSS. Null when it has settings that browsers can't check. */
	salt: number | null;
}
interface Signature extends SignatureKind {
	value: Uint8Array;
	/** The bytes that were signed. */
	over: Uint8Array;
	/** False when it's written in a way that all software refuses, and null when only some does. */
	sound: boolean | null;
}
interface Extensions {
	names: AltName[];
	ca: boolean | null;
	pathLength: number | null;
	uses: string[];
	purposes: string[];
	checks: string[];
	keyId: string | null;
	issuerKeyId: string | null;
	ocsp: string[];
	issuerUrls: string[];
	crl: string[];
	/** Entries from public certificate logs. */
	logs: number;
	mustStaple: boolean;
	/** Issued only to be logged, so no browser accepts it. */
	precertificate: boolean;
	others: { oid: string; critical: boolean; size: number }[];
}
export interface Certificate extends Extensions {
	kind: 'certificate' | 'request';
	der: Uint8Array;
	version: number;
	serial: Uint8Array;
	subject: NamePart[];
	issuer: NamePart[];
	/** For comparing, from comparable(). */
	subjectName: string;
	issuerName: string;
	from: number | null;
	to: number | null;
	key: PublicKeyInfo;
	signature: Signature;
	/** A request can carry a password for the certificate authority. */
	challenge: boolean;
}

export interface Inspection {
	items: Certificate[];
	/** The input had a private key, or a PKCS #12 file or Java keystore, which usually have one. It isn't returned or kept. */
	privateKey: boolean | 'keystore';
	/** Blocks that look like certificates but couldn't be read. */
	unread: number;
}

// ── Parts of a certificate ────────────────────────────────────────

function nameParts(node: Node | undefined): NamePart[] {
	return inside(node, SEQUENCE).flatMap((set) => inside(set, SET).map((pair) => {
		const [type, value] = inside(pair, SEQUENCE);
		const id = oid(type);
		if (!value) throw damaged();
		const known = NAME_PARTS[id];
		return { short: known?.[0] ?? id, label: known?.[1] ?? id, value: visible(text(value)) };
	}));
}

/** A name as OpenSSL compares it: the kind of text string, letter case and extra spaces don't matter. */
const comparable = (node: Node | undefined): string => JSON.stringify(inside(node, SEQUENCE).map((set) => inside(set, SET).map((pair) => {
	const [type, value] = inside(pair, SEQUENCE);
	if (!value) throw damaged();
	const isText = [12, 19, 20, 22, 26, 28, 30].includes(value.tag);
	return [oid(type), isText, isText ? text(value).replace(/[\t-\r ]+/g, ' ').replace(/^ | $/g, '').replace(/[A-Z]+/g, (s) => s.toLowerCase()) : hex(value.all)].join(' ');
}).sort()));

/** One line in the usual order, most specific first: CN=example.com, O=Example, C=IN. */
export const nameLine = (parts: NamePart[]) => [...parts].reverse().map((p) => `${p.short}=${p.value.replace(/[,+"\\<>;]/g, '\\$&')}`).join(', ');

function ipAddress(bytes: Uint8Array): string {
	if (bytes.length === 4) return bytes.join('.');
	if (bytes.length !== 16) return hex(bytes);
	const groups = Array.from({ length: 8 }, (_, i) => ((bytes[i * 2]! << 8) | bytes[i * 2 + 1]!).toString(16));
	return new URL(`http://[${groups.join(':')}]/`).hostname.slice(1, -1);
}

function altNames(nodes: Node[]): AltName[] {
	return nodes.map((node) => {
		const plain = () => visible(text({ ...node, tag: 22 }));
		switch (node.tag) {
			case context(1, false): return { kind: 'email', value: plain() };
			case context(2, false): return { kind: 'dns', value: plain() };
			case context(6, false): return { kind: 'uri', value: plain() };
			case context(7, false): return { kind: 'ip', value: ipAddress(node.body) };
			case context(4): return { kind: 'other', value: nameLine(nameParts(children(node)[0])) };
			case context(0): {
				// Microsoft sign-in names: an OID, then the text inside [0].
				const [type, value] = children(node);
				const inner = value && children(value)[0];
				return { kind: 'other', value: inner && [12, 22].includes(inner.tag) ? visible(text(inner)) : oid(type) };
			}
			default: return { kind: 'other', value: hex(node.all) };
		}
	});
}

function publicKey(node: Node | undefined): PublicKeyInfo {
	const [algorithm, value] = inside(node, SEQUENCE);
	const [type, params] = inside(algorithm, SEQUENCE);
	const id = oid(type);
	const bytes = bits(value);
	const info: PublicKeyInfo = { type: FIXED_KEYS[id] ?? id, bits: null, curve: null, exponent: null, der: node!.all };
	if (id === `${RSA}.1` || id === `${RSA}.10`) {
		const [modulus, exponent] = inside(readNode(bytes), SEQUENCE);
		const power = expect(exponent, INTEGER).body;
		// Nearly always 65,537. One far beyond real keys would take a long time to write out.
		return { ...info, type: id === `${RSA}.1` ? 'RSA' : 'RSA-PSS', bits: bitLength(expect(modulus, INTEGER).body), exponent: power.length > 64 ? null : BigInt(`0x${hex(power, '') || '0'}`).toString() };
	}
	if (id === '1.2.840.10045.2.1') {
		const curve = params?.tag === OID ? oid(params) : null;
		const known = curve ? CURVES[curve] : undefined;
		return { ...info, type: 'EC', curve: known?.[0] ?? curve, bits: known?.[1] ?? null };
	}
	if (id === '1.2.840.10040.4.1') return { ...info, type: 'DSA', bits: params?.tag === SEQUENCE ? bitLength(children(params)[0]?.body ?? new Uint8Array()) : null };
	return info;
}

/** RSASSA-PSS has a list of settings: its hash, how to make a mask, a salt length and a fixed trailer. Each is optional, but the list isn't. */
function pss(params: Node | undefined): SignatureKind {
	const result: SignatureKind = { scheme: 'RSA-PSS', hash: '', salt: null };
	try {
		const fields = inside(params, SEQUENCE);
		const field = (n: number) => fields.filter((f) => f.tag === context(n)).map((f) => children(f)[0])[0];
		const hashOf = (node: Node | undefined) => HASHES[oid(inside(node, SEQUENCE)[0])] ?? '';
		result.hash = field(0) ? hashOf(field(0)) : 'SHA-1';
		const [mask, by] = field(1) ? inside(field(1), SEQUENCE) : [];
		// Browsers always make the mask with the signature's own hash.
		const maskHash = !field(1) ? 'SHA-1' : oid(mask) === `${RSA}.8` ? hashOf(by) : '';
		if (maskHash === result.hash && (!field(3) || small(field(3)) === 1)) result.salt = field(2) ? small(field(2)) : 20;
	} catch {
		// The rest of the certificate can still be read.
	}
	return result;
}

function algorithmOf(node: Node | undefined): SignatureKind {
	const [type, params] = inside(node, SEQUENCE);
	const id = oid(type);
	if (id === `${RSA}.10`) return pss(params);
	const [scheme, hash] = SIGNATURES[id] ?? [FIXED_KEYS[id] ?? id, ''];
	return { scheme, hash, salt: null };
}

/** A certificate names its algorithm twice: beside the signature, and inside the part that's signed. */
function signature(outer: Node | undefined, value: Node | undefined, over: Uint8Array, inner = outer): Signature {
	const { scheme, hash, salt } = algorithmOf(outer);
	let sound: boolean | null = true;
	if (!same(expect(outer, SEQUENCE).all, expect(inner, SEQUENCE).all)) {
		const other = algorithmOf(inner);
		// Browsers accept the same algorithm written in two ways. OpenSSL doesn't.
		sound = scheme === other.scheme && hash === other.hash && salt === other.salt ? null : false;
	}
	// A signature is always whole bytes.
	if (expect(value, BITS).body[0] !== 0) sound = false;
	return { scheme, hash, salt, value: bits(value), over, sound };
}

/** A small number, or null. Certificates only use these for lengths. */
function small(node: Node | undefined): number | null {
	return node?.tag === INTEGER && node.body.length > 0 && node.body.length <= 3 && node.body[0]! < 0x80 ? node.body.reduce((n, b) => n * 256 + b, 0) : null;
}

const urls = (node: Node): string[] => {
	const found: string[] = [];
	const visit = (n: Node, depth: number) => {
		if (depth > MAX_DEPTH) throw damaged();
		if (n.tag === context(6, false)) found.push(visible(text({ ...n, tag: 22 })));
		else if (n.tag & 0x20) for (const child of children(n)) visit(child, depth + 1);
	};
	visit(node, 0);
	return found;
};

function extensions(node: Node | undefined): Extensions {
	const result: Extensions = {
		names: [], ca: null, pathLength: null, uses: [], purposes: [], checks: [], keyId: null, issuerKeyId: null, ocsp: [], issuerUrls: [], crl: [], logs: 0, mustStaple: false, precertificate: false, others: []
	};
	for (const extension of node ? inside(node, SEQUENCE) : []) {
		const parts = inside(extension, SEQUENCE);
		const id = oid(parts[0]);
		const critical = parts[1]?.tag === BOOLEAN && parts[1].body[0] !== 0;
		const { body } = expect(parts.at(-1), OCTETS);
		try {
			if (!read(id, body, result)) result.others.push({ oid: id, critical, size: body.length });
		} catch {
			// One unreadable extension shouldn't hide the rest of the certificate.
			result.others.push({ oid: id, critical, size: body.length });
		}
	}
	return result;
}

function read(id: string, body: Uint8Array, to: Extensions): boolean {
	const value = () => readNode(body);
	switch (id) {
		case '2.5.29.17': to.names = altNames(inside(value(), SEQUENCE)); return true;
		case '2.5.29.19': {
			const fields = inside(value(), SEQUENCE);
			to.ca = fields[0]?.tag === BOOLEAN && fields[0].body[0] !== 0;
			to.pathLength = small(fields.at(-1));
			return true;
		}
		case '2.5.29.15': {
			const flags = bits(value());
			to.uses = KEY_USES.filter((_, i) => ((flags[i >> 3] ?? 0) >> (7 - (i & 7))) & 1);
			return true;
		}
		case '2.5.29.37': to.purposes = inside(value(), SEQUENCE).map((n) => PURPOSES[oid(n)] ?? oid(n)); return true;
		// "Any policy" says nothing about what was checked.
		case '2.5.29.32': to.checks = inside(value(), SEQUENCE).map((n) => oid(inside(n, SEQUENCE)[0])).filter((id) => id !== '2.5.29.32.0').map((id) => CHECKS[id] ?? id); return true;
		case '2.5.29.14': to.keyId = hex(expect(value(), OCTETS).body); return true;
		case '2.5.29.35': {
			const key = inside(value(), SEQUENCE).find((n) => n.tag === context(0, false));
			to.issuerKeyId = key ? hex(key.body) : null;
			return true;
		}
		case '2.5.29.31': to.crl = urls(value()); return true;
		case '1.3.6.1.5.5.7.1.1':
			for (const access of inside(value(), SEQUENCE)) {
				const [method, place] = inside(access, SEQUENCE);
				const type = oid(method);
				if (place && type === '1.3.6.1.5.5.7.48.1') to.ocsp.push(...urls(place));
				else if (place && type === '1.3.6.1.5.5.7.48.2') to.issuerUrls.push(...urls(place));
			}
			return true;
		case '1.3.6.1.5.5.7.1.24': to.mustStaple = true; return true;
		case '1.3.6.1.4.1.11129.2.4.3': to.precertificate = true; return true;
		case '1.3.6.1.4.1.11129.2.4.2': {
			const list = expect(value(), OCTETS).body;
			for (let at = 2; at + 2 <= list.length; at += 2 + (list[at]! << 8) + list[at + 1]!) to.logs++;
			return true;
		}
		default: return false;
	}
}

const isKey = (node: Node | undefined) => node?.tag === SEQUENCE && children(node)[0]?.tag === SEQUENCE && children(node)[1]?.tag === BITS;

function certificate(root: Node): Certificate {
	const [tbs, algorithm, value] = inside(root, SEQUENCE);
	const parts = inside(tbs, SEQUENCE);
	const der = root.all.slice();
	if (parts[0]?.tag === INTEGER && isKey(parts[2])) {
		const attributes = parts[3] ? inside(parts[3], context(0)).map((a) => inside(a, SEQUENCE)) : [];
		const requested = attributes.find(([type]) => oid(type) === '1.2.840.113549.1.9.14');
		const subject = nameParts(parts[1]);
		return {
			...extensions(requested && inside(requested[1], SET)[0]), kind: 'request', der, version: (small(parts[0]) ?? 0) + 1, serial: new Uint8Array(),
			subject, issuer: [], subjectName: comparable(parts[1]), issuerName: '', from: null, to: null, key: publicKey(parts[2]), signature: signature(algorithm, value, tbs!.all),
			challenge: attributes.some(([type]) => oid(type) === '1.2.840.113549.1.9.7')
		};
	}
	const version = parts[0]?.tag === context(0) ? (small(children(parts.shift()!)[0]) ?? 0) + 1 : 1;
	const [serial, inner, issuer, validity, subject, key, ...rest] = parts;
	const [from, to] = inside(validity, SEQUENCE);
	const extra = rest.find((n) => n.tag === context(3));
	return {
		...extensions(extra && children(extra)[0]), kind: 'certificate', der, version, serial: expect(serial, INTEGER).body, subject: nameParts(subject), issuer: nameParts(issuer),
		subjectName: comparable(subject), issuerName: comparable(issuer), from: time(from), to: time(to), key: publicKey(key), signature: signature(algorithm, value, tbs!.all, inner), challenge: false
	};
}

// ── Finding private keys in what people paste ─────────────────────

/**
 * Text that only private keys have: PEM lines, even without their dashes, PuTTY and OpenSSH files, .NET's XML, and what
 * OpenSSL and GnuTLS print.
 */
const PRIVATE_TEXT = /\b(?:BEGIN|END)[A-Z\d\s+_]{1,60}PRIVATE[\s+_]{1,9}KEY|PuTTY-User-Key-File-|^Private-Lines:|\bb3BlbnNzaC1rZXktdjE|[Ii]nverseQ\W{1,9}[\w+/]{20}|\b(?:priv(?:ate[ +]?(?:[Ee]xponent|key))?|seed|dk):[\s+]+(?:[\da-f]{2}:){7}/m;
/** “PRIVATE KEY” in Base64, which looks different at each of its three possible places. */
const ENCODED_PRIVATE_TEXT = /UFJJVkFURSBLRV|BSSVZBVEUgS0VZ|QUklWQVRFIEtFW/;
/** The private part of a JSON web key. The newest kinds have it in priv, and a shared secret is in k. */
const PRIVATE_FIELD = /(?:^|[\s{,"'\\])(?:d|k|priv)["'\\]*[\s+]*[:=][\s+]*["'\\]*[\w-]{20}/i;
/** Base64 that starts like DER or a Java keystore. */
const KEY_BASE64 = /(?<![A-Za-z\d])(?:M[A-I]|[/_]u3[+-]7Q|zs7Ozg)[\w+/-]{40,1000}/g;
/** Hex that starts like those, with or without spaces, colons, commas, dashes and 0x between the bytes. */
const KEY_HEX = /(?<![\da-f])(?:0x|\\x)?(?:30|[cf]e)(?:[\s:,-]{0,20}(?:0x|\\x)?[\da-f]{2}){15,300}/gi;
/** Any hex, written in the same ways. A database can show a whole PEM file like that. */
const HEX = /(?<![\da-f])(?:0x|\\x)?[\da-f]{2}(?:[\s:,-]{0,20}(?:0x|\\x)?[\da-f]{2})*/gi;
/** One line of `openssl asn1parse`: offset, depth, lengths, type and often a value. */
const LISTED = /^ *\d+:d=\d+ +hl=([2-6]) +l= *(\d+|inf) +(cons|prim): +(SEQUENCE|INTEGER|OCTET STRING|OBJECT|cont \[ \d \])?(?:[^:\n]*:)?(.*)$/gm;
const LISTED_TAGS: Record<string, string> = { SEQUENCE: '30', INTEGER: '02', 'OCTET STRING': '04', OBJECT: '06' };

/** Undoes what links, web pages and JSON do to text, even twice, and drops the invisible characters that web pages and chats add. */
function unescaped(text: string): string {
	const ascii = (code: string) => String.fromCharCode(parseInt(code, 16));
	return htmlDecode(text.replace(/%(?:25)*([0-7][\dA-Fa-f])/g, (_, code: string) => ascii(code)).replace(/&(?:amp;)+/g, '&'))
		.replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
		.replace(/\\+(?:u00([0-7][\dA-Fa-f])|([nrt])|(["/]))?/g, (all, code?: string, space?: string, sign?: string) => (code ? ascii(code) : space ? '\n' : (sign ?? all)));
}

/** Decodes what it can. A copy that lost its last characters still shows what it is. */
function decode(source: string): Uint8Array {
	const clean = source.replace(/[^A-Za-z0-9+/_-]/g, '');
	return base64ToBytes(clean.length % 4 === 1 ? clean.slice(0, -1) : clean);
}
function fromHex(source: string): Uint8Array {
	const digits = source.replace(/0x|[^\da-f]+/gi, '');
	const bytes = new Uint8Array(digits.length >> 1);
	for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
	return bytes;
}

/** A line of a hex dump, as xxd, hexdump, od and PowerShell write it: where it is in the file, its bytes and often their text. */
const DUMPED = /^[ \t]*(?:0x)?([\da-f]{4,16})[: \t][ \t]*((?:[\da-f]{2}[ \t]*)+)/i;
/** How od writes every two bytes without options: as an octal number. */
const OCTAL = /^[0-7]{7,}(?:[ \t]+[0-7]{6})+\s*$/;
/**
 * The bytes of hex dumps as plain hex: as they are, and with every two or four in turn, since hexdump, od and xxd can show
 * them as numbers. Each dump starts anew, because a key only counts at the start of a file.
 */
function undumped(text: string): string {
	const rows = text.split('\n').map((line) => DUMPED.exec(OCTAL.test(line) ? line.replace(/\b[0-7]{6}\b/g, (word) => parseInt(word, 8).toString(16).padStart(4, '0')) : line));
	const at = (i: number) => parseInt(rows[i]?.[1] ?? '', 16);
	const dumps: string[] = [];
	let last = Infinity;
	rows.forEach((row, i) => {
		if (!row) return;
		if (at(i) <= last) dumps.push('');
		last = at(i);
		// The way to the next line says how many bytes are on this one. What follows them is text, which can look like hex too.
		const size = [at(i + 1) - at(i), at(i) - at(i - 1)].find((n) => n > 0 && n <= 64) ?? (at(i) === 0 ? 16 : 0);
		dumps.push(dumps.pop()! + row[2]!.replace(/[ \t]/g, '').slice(0, size * 2));
	});
	return dumps.flatMap((bytes) => [bytes, bytes.replace(/(..)(..)/g, '$2$1'), bytes.replace(/(..)(..)(..)(..)/g, '$4$3$2$1')]).join('\n.');
}

/** The hex of what `openssl asn1parse` listed. It gives algorithms by name and leaves some values out: those become zeros. */
const unlisted = (text: string) => text.replace(LISTED, (_, header: string, length: string, form: string, type = '', value = '') => {
	const extra = Number(header) - 2;
	const size = length === 'inf' ? '80' : (extra ? `8${extra}` : '') + Number(length).toString(16).padStart((extra || 1) * 2, '0');
	const start = (LISTED_TAGS[type] ?? (type ? `a${type[7]}` : '05')) + size;
	if (form === 'cons') return start;
	const known = type !== 'OBJECT' ? /^[\dA-F]*/.exec(value)![0] : /^PBES2|^pbe/.test(value) ? '2a864886f70d0105' : value.startsWith('pkcs7-') ? '2a864886f70d0107' : '';
	const digits = Math.min(Number(length) * 2, known.length + 128);
	return start + (type === 'INTEGER' ? known.padStart(digits, '0') : known.padEnd(digits, '0'));
});

/**
 * Whether bytes are a private key: PKCS #8, encrypted PKCS #8, SEC1, or the older RSA and DSA layouts. Only the start
 * counts, so one that was cut short is noticed too. Public keys, certificates and settings never start like these.
 */
function privateBytes(bytes: Uint8Array): Inspection['privateKey'] {
	if (/^(?:FEEDFEED|CECECECE)0000000[12]/.test(hex(bytes.subarray(0, 8), ''))) return 'keystore';
	const [a, b, c] = opening(bytes);
	const kind = (node: Node | undefined) => {
		const type = node?.tag === SEQUENCE ? opening(node.all)[0] : undefined;
		return type?.tag === OID && type.body.length ? hex(type.body, '') : '';
	};
	// Encrypted with a password: PKCS #5, or the older PKCS #12 way.
	if (/^2A864886F70D01(?:05|0C01)/.test(kind(a))) return true;
	const version = small(a);
	if (version === 3 && kind(b).startsWith('2A864886F70D0107')) return 'keystore';
	if (version !== 0 && version !== 1) return false;
	// PKCS #8 has the key third. Nothing public starts with a zero and an algorithm, so that's enough if the rest is missing.
	if (kind(b)) return c ? c.tag === OCTETS : version === 0;
	// The length it says it has counts. A short one is something else, such as the password in a network message.
	return ((version === 1 && b?.tag === OCTETS) || b?.tag === INTEGER) && b.all[1]! > 15;
}

function privateText(text: string): Inspection['privateKey'] {
	if (PRIVATE_TEXT.test(text) || ENCODED_PRIVATE_TEXT.test(text.replace(/\s+/g, ''))) return true;
	if (/kty/i.test(text) && text.split(/[{}]/).some((part) => /\bkty\b/i.test(part) && PRIVATE_FIELD.test(part))) return true;
	const kinds = [
		...Array.from(text.matchAll(KEY_BASE64), ([word]) => privateBytes(decode(word))),
		...[unlisted(text), undumped(text)].flatMap((hex) => Array.from(hex.matchAll(KEY_HEX), ([run]) => privateBytes(fromHex(run))))
	];
	return kinds.includes(true) || (kinds.includes('keystore') && 'keystore');
}

/** A private key matters more than a file that usually has one. */
function notice(found: Inspection, kind: Inspection['privateKey']): void {
	if (found.privateKey !== true && kind) found.privateKey = kind;
}

// ── Finding certificates in what people paste ─────────────────────

function fromDer(bytes: Uint8Array, found: Inspection): void {
	for (let at = 0; at < bytes.length && (at === 0 || bytes[at] === SEQUENCE); ) {
		const key = privateBytes(bytes.subarray(at));
		notice(found, key);
		// Nothing inside a private key is read. One that was cut short is taken to fill the rest of the file.
		const root = readNode(bytes, at, !key);
		const parts = key ? [] : inside(root, SEQUENCE);
		if (parts[0]?.tag === OID && oid(parts[0]) === '1.2.840.113549.1.7.2') {
			// PKCS #7 (.p7b): a signed message with no content, used to carry a chain.
			const data = inside(children(expect(parts[1], context(0)))[0], SEQUENCE);
			for (const node of data.find((n) => n.tag === context(0)) ? children(data.find((n) => n.tag === context(0))!) : []) add(node.all, found);
		} else if (!key) add(root.all, found);
		at += root.all.length;
		// OpenSSL's "trusted" files have settings after the certificate. Those start with SEQUENCE too, but aren't one.
		if (found.items.length && at < bytes.length && !looksSigned(bytes, at) && !privateBytes(bytes.subarray(at))) break;
	}
}

function looksSigned(bytes: Uint8Array, at: number): boolean {
	try {
		const parts = inside(readNode(bytes, at), SEQUENCE);
		return parts.length === 3 && parts[0]!.tag === SEQUENCE && parts[1]!.tag === SEQUENCE && parts[2]!.tag === BITS;
	} catch {
		return false;
	}
}

function add(der: Uint8Array, found: Inspection) {
	if (found.items.length + found.unread >= MAX_CERTIFICATES) throw new ToolError(phrase('Read up to {limit} certificates at a time.', { limit: MAX_CERTIFICATES }));
	try {
		found.items.push(certificate(readNode(der)));
	} catch {
		found.unread++;
	}
}

/** Reads one piece of Base64. If it can't be read, it counts when it's labelled as a certificate or starts like one. */
function fromBase64(source: string, found: Inspection, labelled = false): void {
	const bytes = decode(source);
	const before = found.items.length + found.unread;
	try {
		if (bytes[0] !== SEQUENCE) throw damaged();
		fromDer(bytes, found);
	} catch (error) {
		const count = found.items.length + found.unread;
		if (count >= MAX_CERTIFICATES) throw error;
		const start = opening(bytes)[0]?.tag;
		if (count === before && (labelled || start === SEQUENCE || start === OID)) found.unread++;
	}
}

/** PowerShell and Notepad write UTF-16, often without a mark. In plain text, every second byte of it is zero. */
function toText(bytes: Uint8Array): string {
	const start = bytes.subarray(0, 40);
	const zeros = (from: number) => start.length > 3 && start.every((byte, i) => i % 2 !== from || byte === 0);
	const little = (start[0] === 0xff && start[1] === 0xfe) || zeros(1);
	const big = (start[0] === 0xfe && start[1] === 0xff) || zeros(0);
	return new TextDecoder(little ? 'utf-16le' : big ? 'utf-16be' : 'utf-8').decode(bytes);
}
/** Base64 as one long word or as lines. The last line can be short. If that's really another word, it does no harm. */
const BASE64 = /(?<![A-Za-z\d+/])[A-Za-z\d+/][\w+/-]{59,}(?:\s+[\w+/-]{20,})*(?:\s+[\w+/-]+)?/g;
/** The whole text if it's nothing but Base64, however its lines are cut. Otherwise the parts that look like it. */
const base64In = (text: string, parts: RegExp): string[] => (/^[\w+/\s-]{40,}(?:=\s*){0,2}$/.test(text) ? [text] : (text.match(parts) ?? []));

/** The text, and any text inside it that's written as Base64 or hex. Kubernetes keeps whole PEM files that way. */
function texts(source: string, depth = 2): string[] {
	const input = unescaped(source);
	if (!depth) return [input];
	const runs = [input, undumped(input)].flatMap((text): string[] => text.match(HEX) ?? []);
	const inner = [...base64In(input, BASE64).map(decode), ...runs.filter((run) => run.length > 80).map(fromHex)].map(toText);
	// Text doesn't start with control characters. Nearly everything else has some there.
	return [input, ...inner.filter((text) => !/[\0-\x08\x0e-\x1f]/.test(text.slice(0, 40))).flatMap((text) => texts(text, depth - 1))];
}

function fromText(input: string, found: Inspection): void {
	let blocks = 0;
	for (const [, label, body] of input.matchAll(/-----BEGIN ([A-Z0-9 ]{1,40})-----([\s\S]*?)(?:-----END [A-Z0-9 ]{1,40}-----|(?=-----BEGIN )|$)/g)) {
		if (!/CERTIFICATE|^PKCS7$|^CMS$/.test(label!)) continue;
		blocks++;
		fromBase64(body!, found, true);
	}
	if (blocks) return;
	// Certificates as bare Base64, or inside XML or JSON, as in SAML metadata and x5c lists.
	for (const run of base64In(input, /(?<![A-Za-z0-9+/])MI[A-Za-z0-9+/][A-Za-z0-9+/\s]{200,}={0,2}/g)) fromBase64(run, found);
}

export const checkCertificateSize = (bytes: number) => {
	if (bytes > CERTIFICATE_LIMIT) throw new ToolError(phrase('Choose a certificate file of up to {limit} MB.', { limit: CERTIFICATE_LIMIT / 1024 / 1024 }));
};

export function readCertificates(input: string | Uint8Array): Inspection {
	checkCertificateSize(input.length);
	const found: Inspection = { items: [], privateKey: false, unread: 0 };
	try {
		const key = typeof input !== 'string' && privateBytes(input);
		notice(found, key);
		if (typeof input !== 'string' && input[0] === SEQUENCE && (input[1]! & 0x80 || input.length < 130 || key)) fromDer(input, found);
		else {
			const all = texts(typeof input === 'string' ? input : toText(input));
			for (const text of all) notice(found, privateText(text));
			for (const text of all) fromText(text, found);
		}
	} catch (error) {
		// A private key has to leave the page even when something else here can't be read.
		if (!found.privateKey) throw error;
		found.unread++;
	}
	if (!found.items.length && !found.privateKey) {
		if (found.unread) throw damaged();
		throw new ToolError('No certificate found. A certificate usually starts with -----BEGIN CERTIFICATE-----.');
	}
	return found;
}

/** Reads files as one set. People often add a chain and the files it was made from, so each certificate counts once. */
export function readAll(inputs: (string | Uint8Array)[]): Inspection {
	const all: Inspection = { items: [], privateKey: false, unread: 0 };
	let problem: unknown;
	for (const input of inputs)
		try {
			const { items, privateKey, unread } = readCertificates(input);
			for (const item of items) if (!all.items.some((other) => same(other.der, item.der))) all.items.push(item);
			notice(all, privateKey);
			all.unread += unread;
		} catch (error) {
			problem ??= error;
			all.unread++;
		}
	if (problem && !all.privateKey) throw problem;
	return all;
}

export const pemOf = (item: Certificate) => {
	const label = item.kind === 'request' ? 'CERTIFICATE REQUEST' : 'CERTIFICATE';
	return `-----BEGIN ${label}-----\n${bytesToBase64(item.der).replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;
};

// ── What it means ─────────────────────────────────────────────────

/** The most useful short name. */
export const titleOf = (item: Certificate): string =>
	item.subject.find((p) => p.short === 'CN')?.value ?? item.names[0]?.value ?? item.subject.find((p) => p.short === 'O')?.value ?? item.subject.at(-1)?.value ?? '';

export type Period = 'future' | 'valid' | 'soon' | 'expired' | 'unknown';
const DAY = 86_400_000;
export function periodOf({ from, to }: Pick<Certificate, 'from' | 'to'>, now: number): { state: Period; days: number } {
	if (from === null || to === null) return { state: 'unknown', days: 0 };
	if (now < from) return { state: 'future', days: Math.ceil((from - now) / DAY) };
	if (now > to) return { state: 'expired', days: Math.floor((now - to) / DAY) };
	const days = Math.floor((to - now) / DAY);
	return { state: days < 14 ? 'soon' : 'valid', days };
}

const BROKEN = ['MD2', 'MD5', 'SHA-1'];
/** Development certificates often have their authority's name, such as "localhost". The key IDs tell them apart. */
export const isSelfIssued = (item: Certificate) =>
	item.kind === 'certificate' && item.subjectName === item.issuerName && (!item.issuerKeyId || !item.keyId || item.issuerKeyId === item.keyId);

/** Things worth fixing or knowing. Nothing here means a certificate is trusted. */
export function concerns(item: Certificate): UiMessage[] {
	const found: UiMessage[] = [];
	const { key, signature: signed } = item;
	if (item.from !== null && item.to !== null && item.to < item.from) found.push(uiLabel('The end date is before the start date, so it’s never valid.'));
	if (item.kind === 'certificate' && (item.from === null || item.to === null)) found.push(uiLabel('A date in this certificate can’t be read.'));
	if (item.precertificate) found.push(uiLabel('This is a precertificate, made only for public logs. Servers can’t use it.'));
	// A root is trusted because it's on a device's list, so the hash in its own signature doesn't matter. Browsers never see a request.
	if (item.kind === 'certificate' && BROKEN.includes(signed.hash) && !isSelfIssued(item)) found.push(phrase('It’s signed with {hash}, which is broken. Browsers refuse it.', { hash: signed.hash }));
	if (/^RSA|^DSA/.test(key.type) && key.bits !== null && key.bits < 2048) found.push(phrase('Its {bits}-bit key is too short. Browsers expect at least 2,048 bits.', { bits: key.bits }));
	if (item.kind === 'certificate' && !item.ca && !item.names.length && (!item.purposes.length || item.purposes.includes(PURPOSES['1.3.6.1.5.5.7.3.1']!)))
		found.push(uiLabel('It has no alternative names. Browsers ignore the common name, so they won’t accept it for a website.'));
	if ([...item.subject, ...item.issuer, ...item.names].some((p) => /\\u\{[\da-f]+\}/.test(p.value))) found.push(uiLabel('A name has hidden or unusual characters, shown here as \\u{…}. That can be a trick.'));
	for (const other of item.others) if (other.critical) found.push(phrase('Software that doesn’t know extension {oid} must refuse this certificate.', { oid: other.oid }));
	if (item.challenge) found.push(uiLabel('This request contains a challenge password. Anyone with the file can read it.'));
	return found;
}

/** Whether a site name or IP address is in the certificate, by the rules browsers use. Null when the text isn't a name. */
export function coversName(item: Certificate, input: string): boolean | null {
	let host: string;
	try {
		const typed = input.trim();
		host = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed.replace(/^[^:]+/, 'https') : `https://${/^[\da-f:.]*:[\da-f:.]*:[\da-f:.]*$/i.test(typed) ? `[${typed}]` : typed}`).hostname.replace(/^\[|\]$|\.$/g, '').toLowerCase();
	} catch {
		return null;
	}
	if (!host || host.includes('*')) return null;
	const isIp = host.includes(':') || /^\d+(?:\.\d+){3}$/.test(host);
	return item.names.some(({ kind, value }) => {
		if (isIp) return kind === 'ip' && value === host;
		if (kind !== 'dns') return false;
		const name = value.toLowerCase().replace(/\.$/, '');
		// A star stands for exactly one label.
		return name === host || (name.startsWith('*.') && host.includes('.') && host.slice(host.indexOf('.')) === name.slice(1));
	});
}

// ── Signatures and chains ─────────────────────────────────────────

const CURVE_BYTES: Record<string, number> = { 'P-256': 32, 'P-384': 48, 'P-521': 66 };

/**
 * ECDSA signatures are two DER numbers in a certificate. WebCrypto wants them padded side by side. Null when they aren't
 * exactly that, such as a number that lost its leading zero and became negative: no such signature is valid.
 */
function joinedSignature(value: Uint8Array, size: number): Uint8Array<ArrayBuffer> | null {
	const out = new Uint8Array(size * 2);
	try {
		const pair = readNode(value);
		const numbers = inside(pair, SEQUENCE);
		const exact = [pair, ...numbers].every(({ all, body }) => all.length - body.length === (body.length < 128 ? 2 : 3));
		if (!exact || pair.all.length !== value.length || numbers.length !== 2) return null;
		for (const [i, number] of numbers.entries()) {
			const [first = 0, second = 0] = expect(number, INTEGER).body;
			const digits = number.body.subarray(first ? 0 : 1);
			if (first >= 0x80 || (first === 0 && second < 0x80) || digits.length > size) return null;
			out.set(digits, size * (i + 1) - digits.length);
		}
		return out;
	} catch {
		return null;
	}
}

/** True or false when this browser can check the signature, otherwise null. */
export async function signedBy(item: Certificate, key: PublicKeyInfo): Promise<boolean | null> {
	const { scheme, hash, salt, value, over, sound } = item.signature;
	if (!sound) return sound;
	try {
		let importing: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams;
		let checking: AlgorithmIdentifier | RsaPssParams | EcdsaParams;
		let bytes = value.slice();
		if (scheme === 'RSA' || scheme === 'RSA-PSS') {
			if (!key.type.startsWith('RSA')) return false;
			if (!/^SHA-(?:1|256|384|512)$/.test(hash) || key.type === 'RSA-PSS' || (scheme === 'RSA-PSS' && salt === null)) return null;
			importing = { name: scheme === 'RSA' ? 'RSASSA-PKCS1-v1_5' : 'RSA-PSS', hash };
			checking = scheme === 'RSA' ? { name: 'RSASSA-PKCS1-v1_5' } : { name: 'RSA-PSS', saltLength: salt! };
		} else if (scheme === 'ECDSA') {
			if (key.type !== 'EC') return false;
			const size = CURVE_BYTES[key.curve ?? ''];
			if (!size || hash === 'SHA-224') return null;
			importing = { name: 'ECDSA', namedCurve: key.curve! };
			checking = { name: 'ECDSA', hash };
			const joined = joinedSignature(value, size);
			if (!joined) return false;
			bytes = joined;
		} else if (scheme === 'Ed25519') {
			if (key.type !== 'Ed25519') return false;
			importing = checking = { name: 'Ed25519' };
		} else return null;
		const imported = await crypto.subtle.importKey('spki', key.der.slice(), importing, false, ['verify']);
		return await crypto.subtle.verify(checking, imported, bytes, over.slice());
	} catch {
		return null;
	}
}

export interface ChainLink {
	/** Index of the certificate that issued this one, if it's here. */
	issuer: number | null;
	/** Whether that certificate's key really made the signature. */
	signed: boolean | null;
}

export interface Chain {
	links: ChainLink[];
	/**
	 * Order a server should send them in, own certificate first. Null when they don't form one chain. An authority that's
	 * here in several forms, such as a root signed by itself and by an older root, is in it once.
	 */
	order: number[] | null;
}

export async function linkChain(items: Certificate[], now = Date.now()): Promise<Chain> {
	const links: ChainLink[] = [];
	for (const [i, item] of items.entries()) {
		if (item.kind === 'request') {
			links.push({ issuer: null, signed: await signedBy(item, item.key) });
			continue;
		}
		const possible = items.flatMap((other, j) =>
			other.kind === 'certificate' && other.subjectName === item.issuerName && (!item.issuerKeyId || !other.keyId || item.issuerKeyId === other.keyId) ? [j] : []);
		// A root issues itself. Otherwise another certificate with the same name may be a renewed or cross-signed copy.
		let link: ChainLink = { issuer: null, signed: null };
		for (const j of isSelfIssued(item) ? [i, ...possible.filter((p) => p !== i)] : possible) {
			const signed = await signedBy(item, items[j]!.key);
			if (link.issuer === null || (signed && !link.signed)) link = { issuer: j, signed };
			if (signed) break;
		}
		links.push(link);
	}
	const parent = (i: number) => (links[i]!.issuer === i ? null : links[i]!.issuer);
	const ids = items.map((item) => `${item.kind} ${item.subjectName} ${hex(item.key.der)}`);
	/** Every certificate for the same name and key. */
	const forms = (i: number | null) => (i === null ? [] : ids.flatMap((id, j) => (id === ids[i] ? [j] : [])));
	const bad = (i: number) => links[i]!.signed === false || /expired|future/.test(periodOf(items[i]!, now).state);
	/** One that leads to an older root helps old devices, unless that root has expired. A root's own copy helps nobody. */
	const rank = (i: number) => (bad(i) ? 4 : 0) + (parent(i) === null ? (isSelfIssued(items[i]!) ? 2 : 1) : forms(parent(i)).every(bad) ? 3 : 0);
	const best = (list: number[]) => list.sort((a, b) => rank(a) - rank(b) || (items[b]!.to ?? 0) - (items[a]!.to ?? 0))[0];
	const issuers = new Set(items.flatMap((_, i) => forms(parent(i))));
	const starts = items.flatMap((item, i) => (item.kind === 'certificate' && !issuers.has(i) ? [i] : []));
	const order: number[] = [];
	const used = new Set<number>();
	for (let at = starts.length === 1 ? starts[0] : undefined; at !== undefined && !used.has(at); at = best(forms(parent(at)))) {
		order.push(at);
		for (const i of forms(at)) used.add(i);
	}
	// Other forms, and whatever only those lead to, belong to the chain as well. Anything else makes it more than one.
	for (const i of used) for (const j of forms(parent(i))) used.add(j);
	return { links, order: order.length > 1 && used.size === items.length ? order : null };
}

export async function fingerprints(item: Certificate): Promise<{ sha256: string; sha1: string; key: string }> {
	const digest = async (algorithm: string, bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest(algorithm, bytes.slice()));
	return { sha256: hex(await digest('SHA-256', item.der)), sha1: hex(await digest('SHA-1', item.der)), key: bytesToBase64(await digest('SHA-256', item.key.der)) };
}

export const certificateError = (error: unknown): UiMessage => (error instanceof ToolError ? error.detail : damaged().detail);
