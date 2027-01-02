/** Makes certificates and signing requests (RFC 5280, RFC 2986) for servers, and a small authority of one's own. */
import { phrase, ToolError } from '@tiffin/core';
import { children, expect, inside, OCTETS, oid, readNode, SEQUENCE, write, type Bytes, type Node } from '../der';
import { signer, type KeyPair } from './keys';

export interface Name {
	kind: 'dns' | 'ip';
	value: string;
	/** The bytes of an IP address, or those and a mask for a whole network. */
	bytes?: Bytes;
}
/** Who it's for. Certificates in a browser only need the names. */
export interface Owner {
	organisation: string;
	department: string;
	town: string;
	state: string;
	/** Two letters. */
	country: string;
}
export const MOST_NAMES = 100;

// ── Names and addresses ──────────────────────────────────────────────

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/;
function ipBytes(text: string): Bytes | null {
	if (IPV4.test(text)) return Uint8Array.from(text.split('.').map(Number));
	if (!text.includes(':')) return null;
	try {
		const full = new URL(`http://[${text}]/`).hostname.slice(1, -1);
		const [left = '', right] = full.split('::');
		const groups = (part: string) => (part ? part.split(':').map((g) => parseInt(g, 16)) : []);
		const [a, b] = [groups(left), groups(right ?? '')];
		return Uint8Array.from([...a, ...Array<number>(8 - a.length - b.length).fill(0), ...b].flatMap((g) => [g >> 8, g & 255]));
	} catch {
		return null;
	}
}
function oneName(typed: string, networks: boolean): Name | null {
	// People paste addresses of pages, too.
	const text = typed.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/^\[([\da-f:.]+)\](?::\d+)?(?:\/(?!\d).*)?$/i, '$1');
	const [, base = text, size] = (networks && /^(.+)\/(\d{1,3})$/.exec(text)) || [];
	const address = ipBytes(base);
	if (address) {
		if (size === undefined) return { kind: 'ip', value: text.toLowerCase(), bytes: address };
		if (Number(size) > address.length * 8) return null;
		const mask = address.map((_, i) => 255 & ~(255 >> Math.max(0, Math.min(8, Number(size) - i * 8))));
		return { kind: 'ip', value: text, bytes: Uint8Array.from([...address.map((b, i) => b & mask[i]!), ...mask]) };
	}
	const host = text.replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
	const number = ipBytes(host);
	// A whole network isn't an address.
	if (number && !/^[^/]+\/\d{1,3}$/.test(text)) return { kind: 'ip', value: host, bytes: number };
	const star = host.startsWith('*.') ? '*.' : '';
	if (/[^\p{L}\p{M}\p{N}._-]/u.test(host.slice(star.length)) || /^[\d.]+$/.test(host)) return null;
	try {
		const value = new URL(`http://${host.slice(star.length)}/`).hostname;
		return value.length <= 253 && value.split('.').every((label) => label && label.length <= 63 && !/^-|-$/.test(label)) && !(star && !value.includes('.')) ? { kind: 'dns', value: star + value } : null;
	} catch {
		return null;
	}
}
/** Names and IP addresses, one in each line or with commas between them. */
export function readNames(text: string, networks = false): { names: Name[]; wrong: string[] } {
	const names = new Map<string, Name>();
	const wrong: string[] = [];
	for (const typed of text.split(/[\s,;]+/).filter(Boolean)) {
		const name = oneName(typed, networks);
		if (name) names.set(`${name.kind} ${name.bytes ?? name.value}`, name);
		else wrong.push(typed);
	}
	return { names: [...names.values()], wrong };
}

// ── Parts ───────────────────────────────────────────────────────────

const PARTS: [key: keyof Owner | 'name', oid: string, most: number][] = [['country', '2.5.4.6', 2], ['state', '2.5.4.8', 128], ['town', '2.5.4.7', 128], ['organisation', '2.5.4.10', 64], ['department', '2.5.4.11', 64], ['name', '2.5.4.3', 64]];
/** Country first, name last, as OpenSSL writes it. */
function subject(name: string, owner?: Partial<Owner>): Bytes {
	return write.sequence(
		...PARTS.flatMap(([key, id, most]) => {
			const value = (key === 'name' ? name : (owner?.[key] ?? '')).trim();
			if (!value) return [];
			// Longer names aren't allowed here. The list of names has them in full.
			if (key === 'name' && value.length > most) return [];
			if (key === 'country' && !/^[A-Za-z]{2}$/.test(value)) throw new ToolError('Write the country with two letters, such as IN or DE.');
			if (value.length > most) throw new ToolError(phrase('“{value}” is too long. Up to {count} characters are allowed.', { value: `${value.slice(0, 30)}…`, count: most }));
			return [write.set(write.sequence(write.oid(id), key === 'country' ? write.printable(value.toUpperCase()) : write.utf8(value)))];
		})
	);
}
const general = ({ kind, value, bytes }: Name) => (kind === 'ip' ? write.instead(7, bytes!) : write.instead(2, new TextEncoder().encode(value)));
const extension = (id: string, value: Bytes, critical = false) => write.sequence(write.oid(id), ...(critical ? [write.yes()] : []), write.octets(value));
const SERVER = '1.3.6.1.5.5.7.3.1';
/** From the public key: the first 160 bits of its SHA-256 (RFC 7093). */
async function keyId(open: Bytes): Promise<Bytes> {
	const [, key] = inside(readNode(open), SEQUENCE);
	return new Uint8Array(await crypto.subtle.digest('SHA-256', key!.body.slice(1))).slice(0, 20);
}
/** What an extension of a certificate says. */
export function extensionOf(der: Uint8Array, id: string): Node | null {
	const [content] = inside(readNode(der), SEQUENCE);
	const list = inside(content, SEQUENCE).find((n) => n.tag === 0xa3);
	const found = (list ? inside(children(list)[0], SEQUENCE) : []).map((e) => inside(e, SEQUENCE)).find(([type]) => oid(type) === id);
	return found ? readNode(expect(found.at(-1), OCTETS).body) : null;
}
const isRsa = (open: Bytes) => oid(inside(inside(readNode(open), SEQUENCE)[0], SEQUENCE)[0]) === '1.2.840.113549.1.1.1';

async function certificate(key: KeyPair, { names, critical, issuer, by, id }: { names: Bytes; critical: boolean; issuer: Bytes; by: KeyPair; id: Bytes }, days: number, owner: Bytes, now: number): Promise<Bytes> {
	// Signing, and for RSA also opening what somebody has locked for it. OpenSSL only takes a certificate for self-signed if
	// its key may sign certificates, or if nothing is said about that. So a self-signed one says nothing.
	const usage = key === by ? [] : [extension('2.5.29.15', isRsa(key.public) ? write.bits(Uint8Array.of(0xa0), 5) : write.bits(Uint8Array.of(0x80), 7), true)];
	return signed(by, owner, issuer, key.public, days, now, [
		extension('2.5.29.19', write.sequence(), true),
		...usage,
		extension('2.5.29.37', write.sequence(write.oid(SERVER))),
		extension('2.5.29.17', names, critical),
		extension('2.5.29.14', write.octets(await keyId(key.public))),
		extension('2.5.29.35', write.sequence(write.instead(0, id)))
	]);
}
const HOUR = 3_600_000;
async function signed(by: KeyPair, owner: Bytes, issuer: Bytes, open: Bytes, days: number, now: number, extensions: Bytes[]): Promise<Bytes> {
	const { algorithm, sign } = await signer(by);
	const serial = crypto.getRandomValues(new Uint8Array(16));
	// Always as long, and never negative.
	serial[0] = (serial[0]! & 0x3f) | 0x40;
	// Clocks in a test network can be a little behind.
	const from = Math.floor(now / 1000) * 1000 - HOUR;
	const content = write.sequence(
		write.tagged(0, write.integer(2)), write.integer(serial), algorithm, issuer,
		write.sequence(write.time(from), write.time(from + days * 24 * HOUR - 1000)),
		owner, open, write.tagged(3, write.sequence(...extensions))
	);
	return write.sequence(content, algorithm, write.bits(await sign(content)));
}

function prepared(names: Name[], owner?: Partial<Owner>, first: Name | undefined = names.find((n) => n.kind === 'dns') ?? names[0]) {
	if (!names.length) throw new ToolError('Enter at least one name or IP address.');
	if (names.length > MOST_NAMES) throw new ToolError(phrase('Up to {count} names fit into one certificate here.', { count: MOST_NAMES }));
	const who = subject(first?.value ?? '', owner);
	// Without a subject, the list of names is all there is, and has to be understood.
	return { who, names: write.sequence(...names.map(general)), critical: who.length === 2 };
}

// ── The three ways ───────────────────────────────────────────────────

/** Signed with its own key, and no authority: it can't be used to make certificates for other names. */
export async function selfSigned(key: KeyPair, names: Name[], days: number, owner?: Partial<Owner>, now = Date.now()): Promise<Bytes> {
	const { who, ...rest } = prepared(names, owner);
	return certificate(key, { ...rest, issuer: who, by: key, id: await keyId(key.public) }, days, who, now);
}

/** PKCS #10. An authority checks it, and makes a certificate from it. */
export async function signingRequest(key: KeyPair, names: Name[], owner?: Partial<Owner>): Promise<Bytes> {
	const { who, names: list, critical } = prepared(names, owner);
	const { algorithm, sign } = await signer(key);
	const wishes = write.sequence(write.oid('1.2.840.113549.1.9.14'), write.set(write.sequence(extension('2.5.29.17', list, critical))));
	const content = write.sequence(write.integer(0), who, key.public, write.tagged(0, wishes));
	return write.sequence(content, algorithm, write.bits(await sign(content)));
}

/**
 * An authority that can only make certificates for servers, and only for the names in `limits`. Whoever steals its key can't
 * pretend to be a bank.
 */
export async function authority(key: KeyPair, name: string, days: number, limits: Name[], now = Date.now()): Promise<Bytes> {
	const who = subject(name.trim() || 'Test authority');
	const trees = (list: Bytes[]) => list.map((entry) => write.sequence(entry));
	const all = (kind: Name['kind']) => limits.filter((l) => l.kind === kind);
	const allowed = [...all('dns').map((l) => write.instead(2, new TextEncoder().encode(l.value.replace(/^\*\./, '')))), ...all('ip').map((l) => write.instead(7, l.bytes!.length % 8 ? Uint8Array.from([...l.bytes!, 255, 255, 255, 255]) : l.bytes!.length === 16 ? Uint8Array.from([...l.bytes!, ...Array<number>(16).fill(255)]) : l.bytes!))];
	// What isn't named at all stays open otherwise. Nothing, and a mask of zeros, stand for everything.
	const refused = [...(all('dns').length ? [] : [write.instead(2, new Uint8Array(0))]), ...(all('ip').length ? [] : [write.instead(7, new Uint8Array(8)), write.instead(7, new Uint8Array(32))])];
	return signed(key, who, who, key.public, days, now, [
		extension('2.5.29.19', write.sequence(write.yes(), write.integer(0)), true),
		extension('2.5.29.15', write.bits(Uint8Array.of(0x06), 1), true),
		extension('2.5.29.37', write.sequence(write.oid(SERVER))),
		...(limits.length ? [extension('2.5.29.30', write.sequence(write.tagged(0, ...trees(allowed)), ...(refused.length ? [write.tagged(1, ...trees(refused))] : [])), true)] : []),
		extension('2.5.29.14', write.octets(await keyId(key.public)))
	]);
}

/** A certificate from an authority. Its own certificate says what it's called. */
export async function issued(by: { key: KeyPair; certificate: Uint8Array }, key: KeyPair, names: Name[], days: number, owner?: Partial<Owner>, now = Date.now()): Promise<Bytes> {
	const [content] = inside(readNode(by.certificate), SEQUENCE);
	const parts = inside(content, SEQUENCE);
	// Programs take the name in the subject for a domain, and an authority for addresses alone doesn't allow any. So they're only in the list.
	const { who, ...rest } = prepared(names, owner, names.find((n) => n.kind === 'dns') ?? { kind: 'ip', value: '' });
	// Others number their key in another way, and both have to be the same.
	const id = extensionOf(by.certificate, '2.5.29.14')?.body.slice() ?? (await keyId(by.key.public));
	return certificate(key, { ...rest, issuer: parts[parts[0]!.tag === 0xa0 ? 5 : 4]!.all.slice(), by: by.key, id }, days, who, now);
}
