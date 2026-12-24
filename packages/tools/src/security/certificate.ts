/**
 * Reads X.509 certificates and signing requests, alone or in chains, from PEM, DER, PKCS #7 or bare Base64.
 * It shows what a certificate says and whether the signatures in a chain match. It never decides who to trust.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { base64ToBytes, bytesToBase64 } from '../lib/codec';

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

function readNode(bytes: Uint8Array, at = 0): Node {
	const tag = bytes[at];
	const first = bytes[at + 1];
	// Certificates never use long tag numbers, and DER doesn't allow open-ended lengths.
	if (tag === undefined || first === undefined || (tag & 0x1f) === 0x1f || first === 0x80 || first > 0x84) throw damaged();
	let start = at + 2;
	let length = first;
	if (first > 0x80) {
		length = 0;
		for (let i = 0; i < first - 0x80; i++) length = length * 256 + (bytes[start++] ?? NaN);
	}
	if (!(start + length <= bytes.length)) throw damaged();
	return { tag, body: bytes.subarray(start, start + length), all: bytes.subarray(at, start + length) };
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
		case 12: return new TextDecoder().decode(node.body);
		case 28: return wide(4);
		case 30: return new TextDecoder('utf-16be').decode(node.body);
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
interface Signature {
	scheme: string;
	hash: string;
	salt: number;
	value: Uint8Array;
	/** The bytes that were signed. */
	over: Uint8Array;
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
	subjectDer: Uint8Array;
	issuerDer: Uint8Array;
	from: number | null;
	to: number | null;
	key: PublicKeyInfo;
	signature: Signature;
	/** A request can carry a password for the certificate authority. */
	challenge: boolean;
}

export interface Inspection {
	items: Certificate[];
	/** The input had a private key. It isn't decoded, returned or kept. */
	privateKey: boolean;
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

function signature(algorithm: Node | undefined, value: Node | undefined, over: Uint8Array): Signature {
	const [type, params] = inside(algorithm, SEQUENCE);
	const id = oid(type);
	const result = { value: bits(value), over, salt: 20 };
	if (id === `${RSA}.10`) {
		// RSASSA-PSS puts the hash and salt length in its parameters, both optional.
		const fields = params?.tag === SEQUENCE ? children(params) : [];
		const field = (n: number) => fields.find((f) => f.tag === context(n));
		const hash = field(0) ? HASHES[oid(inside(children(field(0)!)[0], SEQUENCE)[0])] : 'SHA-1';
		const salt = field(2) ? small(children(field(2)!)[0]) : 20;
		return { ...result, scheme: 'RSA-PSS', hash: hash ?? '', salt: salt ?? 20 };
	}
	const [scheme, hash] = SIGNATURES[id] ?? [FIXED_KEYS[id] ?? id, ''];
	return { ...result, scheme, hash };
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
	const signed = signature(algorithm, value, tbs!.all);
	const der = root.all.slice();
	if (parts[0]?.tag === INTEGER && isKey(parts[2])) {
		const attributes = parts[3] ? inside(parts[3], context(0)).map((a) => inside(a, SEQUENCE)) : [];
		const requested = attributes.find(([type]) => oid(type) === '1.2.840.113549.1.9.14');
		const subject = nameParts(parts[1]);
		return {
			...extensions(requested && inside(requested[1], SET)[0]), kind: 'request', der, version: (small(parts[0]) ?? 0) + 1, serial: new Uint8Array(),
			subject, issuer: [], subjectDer: parts[1]!.all, issuerDer: new Uint8Array(), from: null, to: null, key: publicKey(parts[2]), signature: signed,
			challenge: attributes.some(([type]) => oid(type) === '1.2.840.113549.1.9.7')
		};
	}
	const version = parts[0]?.tag === context(0) ? (small(children(parts.shift()!)[0]) ?? 0) + 1 : 1;
	const [serial, , issuer, validity, subject, key, ...rest] = parts;
	const [from, to] = inside(validity, SEQUENCE);
	const extra = rest.find((n) => n.tag === context(3));
	return {
		...extensions(extra && children(extra)[0]), kind: 'certificate', der, version, serial: expect(serial, INTEGER).body, subject: nameParts(subject), issuer: nameParts(issuer),
		subjectDer: subject!.all, issuerDer: issuer!.all, from: time(from), to: time(to), key: publicKey(key), signature: signed, challenge: false
	};
}

// ── Finding certificates in what people paste ─────────────────────

const PRIVATE_PEM = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;

/** PKCS #8, encrypted PKCS #8, SEC1, and the older RSA and DSA layouts. Public keys never look like these. */
function isPrivateKey(parts: Node[]): boolean {
	const [a, b, c] = parts.map((n) => n.tag);
	if (parts.length === 2 && a === SEQUENCE && b === OCTETS) return true;
	if (a !== INTEGER) return false;
	return (b === SEQUENCE && c === OCTETS) || (parts.length >= 6 && parts.slice(0, 6).every((n) => n.tag === INTEGER)) || b === OCTETS;
}

function fromDer(bytes: Uint8Array, found: Inspection): void {
	for (let at = 0; at < bytes.length && (at === 0 || bytes[at] === SEQUENCE); ) {
		const root = readNode(bytes, at);
		const parts = inside(root, SEQUENCE);
		if (isPrivateKey(parts)) found.privateKey = true;
		else if (parts[0]?.tag === INTEGER && parts[1]?.tag === SEQUENCE && children(parts[1])[0]?.tag === OID)
			throw new ToolError('This is a PKCS #12 file (.pfx or .p12). It usually holds a private key, so this tool doesn’t open it. Export only the certificate.');
		else if (parts[0]?.tag === OID && oid(parts[0]) === '1.2.840.113549.1.7.2') {
			// PKCS #7 (.p7b): a signed message with no content, used to carry a chain.
			const data = inside(children(expect(parts[1], context(0)))[0], SEQUENCE);
			for (const node of data.find((n) => n.tag === context(0)) ? children(data.find((n) => n.tag === context(0))!) : []) add(node.all, found);
		} else add(root.all, found);
		at += root.all.length;
		// OpenSSL's "trusted" files have settings after the certificate. Those start with SEQUENCE too, but aren't one.
		if (found.items.length && at < bytes.length && !looksSigned(bytes, at)) break;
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

function fromBase64(source: string, found: Inspection): boolean {
	let bytes: Uint8Array;
	try {
		bytes = base64ToBytes(source.replace(/[^A-Za-z0-9+/_-]/g, ''));
	} catch {
		return false;
	}
	if (bytes[0] !== SEQUENCE) return false;
	fromDer(bytes, found);
	return true;
}

function fromText(source: string, found: Inspection, nested = false): void {
	// Settings files and JSON often write line breaks as \n.
	const input = source.replace(/\\r|\\n/g, '\n');
	if (PRIVATE_PEM.test(input)) found.privateKey = true;
	let blocks = 0;
	for (const [, label, body] of input.matchAll(/-----BEGIN ([A-Z0-9 ]{1,40})-----([\s\S]*?)(?:-----END [A-Z0-9 ]{1,40}-----|(?=-----BEGIN )|$)/g)) {
		if (!/CERTIFICATE|^PKCS7$|^CMS$/.test(label!)) continue;
		blocks++;
		const before = found.items.length + found.unread;
		try {
			if (!fromBase64(body!, found)) found.unread++;
		} catch (error) {
			if (found.items.length + found.unread >= MAX_CERTIFICATES) throw error;
			if (found.items.length + found.unread === before) found.unread++;
		}
	}
	if (blocks || found.privateKey) return;
	const bare = input.replace(/\s+/g, '');
	if (/^[A-Za-z0-9+/_-]{40,}={0,2}$/.test(bare)) {
		let decoded = '';
		try {
			// Kubernetes stores a whole PEM file as Base64.
			decoded = new TextDecoder().decode(base64ToBytes(bare));
		} catch {
			// Not Base64 after all.
		}
		if (!nested && decoded.includes('-----BEGIN ')) fromText(decoded, found, true);
		else fromBase64(bare, found);
		return;
	}
	// Certificates inside XML or JSON, as in SAML metadata and x5c lists.
	for (const [run] of input.matchAll(/MI[A-Za-z0-9+/][A-Za-z0-9+/\s]{200,}={0,2}/g))
		try {
			fromBase64(run, found);
		} catch (error) {
			if (found.items.length + found.unread >= MAX_CERTIFICATES) throw error;
			found.unread++;
		}
}

export const checkCertificateSize = (bytes: number) => {
	if (bytes > CERTIFICATE_LIMIT) throw new ToolError(phrase('Choose a certificate file of up to {limit} MB.', { limit: CERTIFICATE_LIMIT / 1024 / 1024 }));
};

export function readCertificates(input: string | Uint8Array): Inspection {
	checkCertificateSize(input.length);
	const found: Inspection = { items: [], privateKey: false, unread: 0 };
	if (typeof input === 'string') fromText(input, found);
	else if (input[0] === SEQUENCE && (input[1]! & 0x80 || input.length < 130)) fromDer(input, found);
	else fromText(new TextDecoder(input[0] === 0xff && input[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(input), found);
	if (!found.items.length && !found.privateKey) {
		if (found.unread) throw damaged();
		throw new ToolError('No certificate found. A certificate usually starts with -----BEGIN CERTIFICATE-----.');
	}
	return found;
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
export const isSelfIssued = (item: Certificate) => item.kind === 'certificate' && same(item.subjectDer, item.issuerDer);

/** Things worth fixing or knowing. Nothing here means a certificate is trusted. */
export function concerns(item: Certificate): UiMessage[] {
	const found: UiMessage[] = [];
	const { key, signature: signed } = item;
	if (item.from !== null && item.to !== null && item.to < item.from) found.push(uiLabel('The end date is before the start date, so it’s never valid.'));
	if (item.kind === 'certificate' && (item.from === null || item.to === null)) found.push(uiLabel('A date in this certificate can’t be read.'));
	if (item.precertificate) found.push(uiLabel('This is a precertificate, made only for public logs. Servers can’t use it.'));
	// A root is trusted because it's on a device's list, so the hash in its own signature doesn't matter.
	if (BROKEN.includes(signed.hash) && !isSelfIssued(item)) found.push(phrase('It’s signed with {hash}, which is broken. Browsers refuse it.', { hash: signed.hash }));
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

/** ECDSA signatures are two DER numbers in a certificate. WebCrypto wants them padded side by side. */
function joinedSignature(value: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(size * 2);
	inside(readNode(value), SEQUENCE).slice(0, 2).forEach((node, i) => {
		const number = expect(node, INTEGER).body;
		const start = number.findIndex((b) => b !== 0);
		const digits = start < 0 ? new Uint8Array() : number.subarray(start);
		if (digits.length > size) throw damaged();
		out.set(digits, size * (i + 1) - digits.length);
	});
	return out;
}

/** True or false when this browser can check the signature, otherwise null. */
export async function signedBy(item: Certificate, key: PublicKeyInfo): Promise<boolean | null> {
	const { scheme, hash, salt, value, over } = item.signature;
	try {
		let importing: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams;
		let checking: AlgorithmIdentifier | RsaPssParams | EcdsaParams;
		let bytes = value.slice();
		if (scheme === 'RSA' || scheme === 'RSA-PSS') {
			if (!key.type.startsWith('RSA')) return false;
			if (!/^SHA-(?:1|256|384|512)$/.test(hash) || key.type === 'RSA-PSS') return null;
			importing = { name: scheme === 'RSA' ? 'RSASSA-PKCS1-v1_5' : 'RSA-PSS', hash };
			checking = scheme === 'RSA' ? { name: 'RSASSA-PKCS1-v1_5' } : { name: 'RSA-PSS', saltLength: salt };
		} else if (scheme === 'ECDSA') {
			if (key.type !== 'EC') return false;
			const size = CURVE_BYTES[key.curve ?? ''];
			if (!size || hash === 'SHA-224') return null;
			importing = { name: 'ECDSA', namedCurve: key.curve! };
			checking = { name: 'ECDSA', hash };
			bytes = joinedSignature(value, size);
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
	/** Order a server should send them in, own certificate first. Null when they don't form one chain. */
	order: number[] | null;
}

export async function linkChain(items: Certificate[]): Promise<Chain> {
	const links: ChainLink[] = [];
	for (const [i, item] of items.entries()) {
		if (item.kind === 'request') {
			links.push({ issuer: null, signed: await signedBy(item, item.key) });
			continue;
		}
		const possible = items.flatMap((other, j) =>
			other.kind === 'certificate' && same(other.subjectDer, item.issuerDer) && (!item.issuerKeyId || !other.keyId || item.issuerKeyId === other.keyId) ? [j] : []);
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
	const parents = new Set(items.map((_, i) => parent(i)));
	const starts = items.flatMap((item, i) => (item.kind === 'certificate' && !parents.has(i) ? [i] : []));
	const order: number[] = [];
	for (let at: number | null = starts.length === 1 ? starts[0]! : null; at !== null && !order.includes(at); at = parent(at)) order.push(at);
	return { links, order: order.length > 1 && order.length === items.length ? order : null };
}

export async function fingerprints(item: Certificate): Promise<{ sha256: string; sha1: string; key: string }> {
	const digest = async (algorithm: string, bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest(algorithm, bytes.slice()));
	return { sha256: hex(await digest('SHA-256', item.der)), sha1: hex(await digest('SHA-1', item.der)), key: bytesToBase64(await digest('SHA-256', item.key.der)) };
}

export const certificateError = (error: unknown): UiMessage => (error instanceof ToolError ? error.detail : damaged().detail);
