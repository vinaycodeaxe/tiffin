/** From what somebody typed to finished files: a key with its certificate or request, perhaps with an authority. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { bytesToBase64 } from '../../lib/codec';
import { readCertificates, titleOf, type Certificate } from '../certificate';
import { children, hex, inside, SEQUENCE } from '../der';
import { commands, type Order } from './commands';
import { keyFile, Locked, makeKey, pem, readKey, withoutPrivate, type KeyKind, type KeyPair } from './keys';
import { authority, extensionOf, issued, readNames, selfSigned, signingRequest, type Name, type Owner } from './make';

/** Apple's devices refuse certificates that are good for longer. */
export const MOST_DAYS = 825;
const DAY = 86_400_000;

export interface Wish {
	way: Order['way'];
	kind: KeyKind;
	/** As typed. */
	names: string;
	days: number;
	owner: Partial<Owner>;
	passphrase: string;
	authority: { name: string; days: number; limits: string; again: Authority | null };
}
/** One that somebody made before, to use it again. */
export interface Authority {
	key: KeyPair;
	certificate: Certificate;
	limits: Name[] | null;
}
export interface MadeFile {
	name: string;
	text: string;
	type: string;
	/** What it's for. */
	use: UiMessage;
	/** Nobody else may have it. */
	secret: boolean;
}
export interface Made {
	way: Order['way'];
	/** What the files are called, without their ending. */
	file: string;
	files: MadeFile[];
	commands: string;
	key: KeyPair;
	/** The server's own first. */
	certificates: Uint8Array[];
	/** Of the certificate that devices trust: the authority's, or the server's own. To compare it, and to find it again. */
	fingerprints: { sha256: string; sha1: string } | null;
	/** SHA-1 of the server's own, which Windows calls its thumbprint. */
	thumbprint: string;
	locked: boolean;
	/** When the server's certificate ends, or its authority, if that's sooner. */
	until: number | null;
}

const TYPES = { key: 'application/x-pem-file', crt: 'application/x-x509-ca-cert', csr: 'application/pkcs10' };

function listed(text: string, networks = false): Name[] {
	const { names, wrong } = readNames(text, networks);
	if (wrong.length) throw new ToolError(phrase('These aren’t names or IP addresses: {list}', { list: wrong.slice(0, 5).join(', ') }));
	return names;
}
/** Programs read other letters in different ways, and then the passphrase doesn't fit. */
export function checkPassphrase(text: string): void {
	if (/[^\x20-\x7e]/.test(text)) throw new ToolError('Use only letters from A to Z, digits and signs in the passphrase. Other programs read the rest in different ways.');
}
const whole = (days: number, most: number): number => {
	if (!Number.isInteger(days) || days < 1 || days > most) throw new ToolError(phrase('Enter 1 to {count} days.', { count: most }));
	return days;
};

/** A name for files, without their ending. */
export const fileName = (name: string) => name.replace(/^\*\./, 'wildcard.').replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '').slice(0, 100) || 'server';

export async function make(wish: Wish): Promise<Made> {
	const { way, kind, owner, passphrase } = wish;
	const names = listed(wish.names);
	const days = way === 'request' ? 1 : whole(wish.days, MOST_DAYS);
	checkPassphrase(passphrase);
	const main = names.find((n) => n.kind === 'dns') ?? names[0];
	const own = fileName(main?.value ?? '');
	// The authority's own files are called that.
	const file = way === 'authority' && own === 'authority' ? 'server' : own;
	const again = way === 'authority' ? wish.authority.again : null;
	const limits = way === 'authority' && !again ? listed(wish.authority.limits, true) : [];
	const allowed = again ? again.limits : limits.length ? limits : null;
	for (const name of way === 'authority' ? names : [])
		if (allowed && !isWithin(name, allowed)) throw new ToolError(phrase('{name} isn’t among the names that the authority is limited to: {list}', { name: name.value, list: allowed.map((l) => l.value).join(', ') }));
	const order: Order = { way, kind, names, days, owner, file, locked: !!passphrase, authority: { name: wish.authority.name.trim() || 'Test authority', days: wish.authority.days, limits, again: !!again } };

	const key = await makeKey(kind);
	const secret: MadeFile = { name: `${file}.key`, text: await keyFile(key, passphrase), type: TYPES.key, use: uiLabel('The private key. Only the server needs it.'), secret: true };
	const done = async (files: MadeFile[], certificates: Uint8Array[]): Promise<Made> => {
		const trusted = certificates.at(-1);
		const print = async (hash: string, of = trusted!) => hex(new Uint8Array(await crypto.subtle.digest(hash, of.slice())));
		return {
			way, file, files, commands: commands(order), key, certificates, locked: !!passphrase,
			fingerprints: trusted ? { sha256: await print('SHA-256'), sha1: await print('SHA-1') } : null,
			thumbprint: trusted ? (await print('SHA-1', certificates[0])).replaceAll(':', '') : '',
			until: trusted ? Math.min(Date.now() + days * DAY, way === 'authority' ? (again ? (again.certificate.to ?? Infinity) : Date.now() + wish.authority.days * DAY) : Infinity) : null
		};
	};
	const certificate = (name: string, list: Uint8Array[], use: UiMessage): MadeFile => ({ name, text: list.map((c) => pem('CERTIFICATE', c)).join(''), type: TYPES.crt, use, secret: false });

	if (way === 'request') {
		const request = pem('CERTIFICATE REQUEST', await signingRequest(key, names, owner));
		return done([{ name: `${file}.csr`, text: request, type: TYPES.csr, use: uiLabel('The request. Send this one to the authority.'), secret: false }, secret], []);
	}
	if (way === 'self') {
		const made = await selfSigned(key, names, days, owner);
		return done([certificate(`${file}.crt`, [made], uiLabel('The certificate, for the server and for devices that should trust it.')), secret], [made]);
	}
	const by = again ? again.key : await makeKey(kind === 'ed25519' ? 'p256' : kind);
	const root = again ? again.certificate.der : await authority(by, order.authority.name, whole(wish.authority.days, 7300), limits);
	const made = await issued({ key: by, certificate: root }, key, names, days, owner);
	return done([
		certificate(`${file}.crt`, [made, root], uiLabel('The certificate, with the authority’s below it. For the server.')), secret,
		...(again ? [] : [certificate('authority.crt', [root], uiLabel('Install this one on each device that should trust your servers.')), { name: 'authority.key', text: await keyFile(by, passphrase), type: TYPES.key, use: uiLabel('Makes more certificates later. Keep it in a safe place, not on the server.'), secret: true }])
	], [made, root]);
}

/** All files in one ZIP. */
export async function zipOf(files: MadeFile[]): Promise<Uint8Array<ArrayBuffer>> {
	const { zipSync, strToU8 } = await import('fflate');
	return zipSync(Object.fromEntries(files.map((f) => [f.name, strToU8(f.text)])));
}

// ── What an authority should be limited to ─────────────────────────────

/** Endings that only exist in one's own network. */
const PRIVATE = new Set(['home.arpa', 'local', 'localhost', 'localdomain', 'lan', 'home', 'internal', 'intranet', 'private', 'corp', 'test', 'example', 'invalid']);
/** The network or the domain around each name: enough for the next servers too, and no more than that. */
export function around(names: Name[]): string[] {
	return [...new Set(names.map(({ kind, value, bytes }) => (kind === 'dns' ? domainOf(value.replace(/^\*\./, '')) : networkOf(value, bytes!))))];
}
function domainOf(name: string): string {
	const labels = name.split('.');
	for (const size of [2, 1]) if (PRIVATE.has(labels.slice(-size).join('.'))) return labels.slice(-size).join('.');
	// shop.example.com is for example.com. But example.co.uk isn't for co.uk, which belongs to others.
	const rest = labels.slice(1);
	return rest.length < 2 || (rest.length === 2 && rest[1]!.length === 2 && rest[0]!.length < 4) ? name : rest.join('.');
}
function networkOf(value: string, [a, b, c, ...rest]: Uint8Array): string {
	if (rest.length > 1) return a === 0xfd ? `${network(Uint8Array.from([a, b!, c!, ...rest.slice(0, 3), ...Array<number>(10).fill(0), ...Array<number>(6).fill(255), ...Array<number>(10).fill(0)]))}` : value;
	if (a === 192 && b === 168) return `192.168.${c}.0/24`;
	if (a === 10 || a === 127) return `${a}.0.0.0/8`;
	return a === 172 && b! >= 16 && b! < 32 ? '172.16.0.0/12' : value;
}

// ── An authority from before ────────────────────────────────────────────

const text = (data: string | Uint8Array) => (typeof data === 'string' ? data : new TextDecoder().decode(data));
/** From its two files, in any order. */
export async function readAuthority(files: (string | Uint8Array)[], passphrase: string): Promise<Authority> {
	let key: KeyPair | undefined;
	const certificates: Certificate[] = [];
	let locked: Locked | undefined;
	for (const data of files) {
		const isText = text(data).includes('-----BEGIN');
		if (!isText || /PRIVATE KEY-----/.test(text(data))) {
			try {
				key = await readKey(isText ? text(data) : data, passphrase);
				if (!isText) continue;
			} catch (error) {
				if (error instanceof Locked) locked = error;
				else if (isText) throw error;
			}
		}
		// Both can be in one file.
		const rest = isText ? withoutPrivate(text(data)) : data;
		if (typeof rest === 'string' ? rest.includes('CERTIFICATE-----') : !locked) certificates.push(...readCertificates(rest).items);
	}
	if (locked && !key) throw locked;
	const found = certificates.find((c) => c.ca && key && bytesToBase64(c.key.der) === bytesToBase64(key.public));
	if (!key || !found) throw new ToolError('Add both files of the authority: its certificate and the private key that belongs to it.');
	if (found.to !== null && found.to < Date.now()) throw new ToolError(phrase('“{name}” has expired. Make a new authority.', { name: titleOf(found) }));
	return { key, certificate: found, limits: limitsOf(found.der) };
}

/** What an authority may make certificates for. Null when it isn't limited. */
export function limitsOf(der: Uint8Array): Name[] | null {
	const limits = extensionOf(der, '2.5.29.30');
	if (!limits) return null;
	const permitted = inside(limits, SEQUENCE).find((n) => n.tag === 0xa0);
	return (permitted ? children(permitted) : []).flatMap((tree): Name[] => {
		const [base] = inside(tree, SEQUENCE);
		if (base?.tag === 0x82) return [{ kind: 'dns', value: new TextDecoder().decode(base.body) }];
		return base?.tag === 0x87 && (base.body.length === 8 || base.body.length === 32) ? [{ kind: 'ip', value: network(base.body), bytes: base.body.slice() }] : [];
	});
}
function network(bytes: Uint8Array): string {
	const size = bytes.length / 2;
	const address = bytes.subarray(0, size);
	const width = [...bytes.subarray(size)].reduce((n, b) => n + b.toString(2).replaceAll('0', '').length, 0);
	const plain = size === 4 ? address.join('.') : new URL(`http://[${Array.from({ length: 8 }, (_, i) => ((address[i * 2]! << 8) | address[i * 2 + 1]!).toString(16)).join(':')}]/`).hostname.slice(1, -1);
	return width === size * 8 ? plain : `${plain}/${width}`;
}
function isWithin(name: Name, limits: Name[]): boolean {
	return limits.some((limit) => {
		if (limit.kind !== name.kind) return false;
		if (name.kind === 'dns') {
			const [own, whole] = [name.value, limit.value].map((v) => v.replace(/^\*\./, '').toLowerCase()) as [string, string];
			return own === whole || own.endsWith(`.${whole}`);
		}
		const [own, whole] = [name.bytes!, limit.bytes!];
		const size = own.length;
		if (whole.length !== size && whole.length !== size * 2) return false;
		return own.every((b, i) => (b & (whole[size + i] ?? 255)) === whole[i]);
	});
}
