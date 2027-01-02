/**
 * Who signed an app, and whether the file is still the one that was signed. Android has four schemes: v1 lists a digest of
 * each part, v2, v3 and v3.1 have digests of the whole file in a block before the list of parts. v4 is in a file of its own.
 * https://source.android.com/docs/security/features/apksigning
 */
import type { IHasher } from 'hash-wasm';
import { bytesOf } from '../../lib/util';
import { readCertificates, signedBy, type Certificate } from '../certificate';
import { Unreadable, viewOf, type Archive, type Part } from '../archive';

export type Scheme = 'v1' | 'v2' | 'v3' | 'v3.1';
/** Android goes by the newest one that it knows. */
const BLOCKS: [id: number, scheme: Scheme][] = [[0x1b93ad61, 'v3.1'], [0xf05368c0, 'v3'], [0x7109871a, 'v2']];
type Hash = 'SHA-256' | 'SHA-512';
const ALGORITHMS: Record<number, [hash: Hash, scheme: string, salt?: number]> = {
	0x0101: ['SHA-256', 'RSA-PSS', 32], 0x0102: ['SHA-512', 'RSA-PSS', 64], 0x0103: ['SHA-256', 'RSA'], 0x0104: ['SHA-512', 'RSA'],
	0x0201: ['SHA-256', 'ECDSA'], 0x0202: ['SHA-512', 'ECDSA'], 0x0301: ['SHA-256', 'DSA']
};
const CHUNK = 1024 * 1024;
const MAX_BLOCK = 64 * 1024 * 1024;
/** As many as Android accepts. */
const MAX_SIGNERS = 10;

interface Signer {
	certificates: Certificate[];
	signed: Uint8Array;
	/** By the number of their algorithm. */
	digests: Map<number, Uint8Array>;
	signatures: Map<number, Uint8Array>;
	key: Uint8Array;
}
/** A signature in the style of a Java archive: a list, a list of that list, and the signature of the second. */
interface JarSigner {
	certificates: Certificate[];
	list: Part;
	block: Uint8Array;
}
export interface Signatures {
	/** Newest first. */
	schemes: Scheme[];
	/** Who signed it, by the newest scheme. */
	certificates: Certificate[];
	signers: Map<Scheme, Signer[]>;
	jar: JarSigner[];
	/** Where the block with the newer signatures starts, or else the list of parts. */
	from: number;
	/** The v1 signature says there was a newer one, but it's gone. */
	stripped: boolean;
}
/** Null when it can't be told here, for example because browsers can't check the kind of key. */
export type Intact = boolean | null;

const same = (a: Uint8Array | undefined, b: Uint8Array) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
const ascii = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');

/** Pieces that each start with their length. */
function pieces(bytes: Uint8Array): Uint8Array[] {
	const view = viewOf(bytes);
	const out: Uint8Array[] = [];
	for (let at = 0; at + 4 <= bytes.length; ) {
		const size = view.getUint32(at, true);
		if (at + 4 + size > bytes.length) throw new Unreadable('A signature is cut short');
		out.push(bytes.subarray(at + 4, (at += 4 + size)));
	}
	return out;
}
/** Each has the number of an algorithm and its value. */
const byAlgorithm = (bytes: Uint8Array) => new Map(pieces(bytes).map((entry) => [viewOf(entry).getUint32(0, true), pieces(entry.subarray(4))[0]!]));

function certificatesOf(bytes: Uint8Array): Certificate[] {
	try {
		return readCertificates(bytes).items;
	} catch {
		return [];
	}
}

/** What stands in the block before the list of parts, by number. */
async function signingBlock({ blob, list }: Archive): Promise<{ at: number; values: Map<number, Uint8Array> } | null> {
	if (list < 32) return null;
	const foot = await bytesOf(blob.slice(list - 24, list));
	if (ascii(foot.subarray(8)) !== 'APK Sig Block 42') return null;
	const size = Number(viewOf(foot).getBigUint64(0, true));
	const at = list - size - 8;
	if (at < 0 || size > MAX_BLOCK) return null;
	const bytes = await bytesOf(blob.slice(at, list - 24));
	const view = viewOf(bytes);
	const values = new Map<number, Uint8Array>();
	for (let p = 8; p + 12 <= bytes.length; ) {
		const length = Number(view.getBigUint64(p, true));
		if (length < 4 || p + 8 + length > bytes.length) break;
		// Android takes the first of each.
		const id = view.getUint32(p + 8, true);
		if (!values.has(id)) values.set(id, bytes.subarray(p + 12, p + 8 + length));
		p += 8 + length;
	}
	return { at, values };
}

function signersOf(value: Uint8Array, scheme: Scheme): Signer[] {
	// Since v3, two numbers say for which versions of Android a signer counts. They stand between the pieces.
	const extra = scheme === 'v2' ? 0 : 8;
	return pieces(pieces(value)[0]!).slice(0, MAX_SIGNERS).map((signer) => {
		const size = viewOf(signer).getUint32(0, true);
		const signed = signer.subarray(4, 4 + size);
		const [signatures, key] = pieces(signer.subarray(4 + size + extra));
		const digests = viewOf(signed).getUint32(0, true);
		const [certificates] = pieces(signed.subarray(4 + digests, 8 + digests + viewOf(signed).getUint32(4 + digests, true)));
		return { certificates: pieces(certificates!).slice(0, MAX_SIGNERS).flatMap(certificatesOf), signed, digests: byAlgorithm(signed.subarray(4, 4 + digests)), signatures: byAlgorithm(signatures!), key: key! };
	});
}

export async function readSignatures(archive: Archive): Promise<Signatures> {
	const block = await signingBlock(archive);
	const signers = new Map<Scheme, Signer[]>();
	for (const [id, scheme] of BLOCKS) {
		const value = block?.values.get(id);
		if (!value) continue;
		try {
			signers.set(scheme, signersOf(value, scheme));
		} catch {
			// It says that it's signed, and nobody could check it.
			signers.set(scheme, []);
		}
	}
	const jar: JarSigner[] = [];
	let stripped = false;
	const lists = new Map(archive.parts.filter(({ name }) => /^META-INF\/[^/]+\.SF$/i.test(name)).map((part) => [part.name.toUpperCase(), part]));
	for (const part of archive.parts) {
		const name = /^META-INF\/([^/]+)\.(?:RSA|DSA|EC)$/i.exec(part.name)?.[1];
		const list = name && lists.get(`META-INF/${name}.SF`.toUpperCase());
		if (!list || jar.length === MAX_SIGNERS) continue;
		const bytes = await archive.read(part, 4 * CHUNK).catch(() => new Uint8Array());
		const own = ownCertificate(bytes);
		jar.push({ certificates: own ? [own] : [], list, block: bytes });
		const text = ascii((await archive.read(list, MAX_BLOCK).catch(() => new Uint8Array())).subarray(0, 4096));
		const newer = /^X-Android-APK-Signed:([ \d,]+)/m.exec(text)?.[1]?.split(',').map(Number) ?? [];
		if (newer.some((n) => n >= 2) && !signers.size) stripped = true;
	}
	const schemes: Scheme[] = [...signers.keys(), ...(jar.length ? (['v1'] as const) : [])];
	const newest = [...signers.values()].find((list) => list.some((signer) => signer.certificates.length));
	return {
		schemes, signers, jar, stripped, from: block?.at ?? archive.list,
		certificates: (newest ?? jar).flatMap((signer) => signer.certificates.slice(0, 1))
	};
}

/** The digest of everything but the signatures: of each megabyte first, and then of all those digests. */
export async function contentDigest({ blob, list, end }: Archive, from: number, hash: Hash, progress: (fraction: number) => void): Promise<Uint8Array> {
	const tail = await bytesOf(blob.slice(end));
	// Where the list starts is written as if there were no signatures, as they were added later.
	const fixed = tail.slice();
	viewOf(fixed).setUint32(16, from, true);
	const sections = [blob.slice(0, from), blob.slice(list, end), new Blob([fixed])];
	const count = sections.reduce((n, section) => n + Math.ceil(section.size / CHUNK), 0);
	const length = hash === 'SHA-256' ? 32 : 64;
	const all = new Uint8Array(5 + count * length);
	all[0] = 0x5a;
	viewOf(all).setUint32(1, count, true);
	let done = 0;
	const work: Promise<void>[] = [];
	for (const section of sections)
		for (let at = 0; at < section.size; at += CHUNK) {
			const index = done++;
			const bytes = await bytesOf(section.slice(at, at + CHUNK));
			const chunk = new Uint8Array(5 + bytes.length);
			chunk[0] = 0xa5;
			viewOf(chunk).setUint32(1, bytes.length, true);
			chunk.set(bytes, 5);
			work.push(crypto.subtle.digest(hash, chunk).then((digest) => all.set(new Uint8Array(digest), 5 + index * length)));
			if (work.length === 8) await Promise.all(work.splice(0));
			progress(done / count);
		}
	await Promise.all(work);
	return new Uint8Array(await crypto.subtle.digest(hash, all));
}

/** Whether a key made a signature, with the certificate tool's check. */
const madeBy = (certificate: Certificate, hash: string, scheme: string, salt: number | null, value: Uint8Array, over: Uint8Array) =>
	signedBy({ ...certificate, signature: { scheme, hash, salt, value, over, sound: true } }, certificate.key);

// ── v1 ────────────────────────────────────────────────────────────

interface Der { tag: number; body: Uint8Array; all: Uint8Array }
function der(bytes: Uint8Array): Der[] {
	const out: Der[] = [];
	for (let at = 0; at + 2 <= bytes.length; ) {
		let size = bytes[at + 1]!;
		let start = at + 2;
		if (size > 0x80) {
			const count = size & 0x7f;
			size = 0;
			for (let i = 0; i < count; i++) size = size * 256 + (bytes[start++] ?? NaN);
		}
		if (!(start + size <= bytes.length)) throw new Unreadable('A signature is cut short');
		out.push({ tag: bytes[at]!, body: bytes.subarray(start, start + size), all: bytes.subarray(at, start + size) });
		at = start + size;
	}
	return out;
}
/** The last byte of the numbers of SHA-256, SHA-384 and SHA-512 (2.16.840.1.101.3.4.2.x) and of SHA-1 (1.3.14.3.2.26). */
const HASH_ENDS: Record<number, string> = { 1: 'SHA-256', 2: 'SHA-384', 3: 'SHA-512', 26: 'SHA-1' };
const MESSAGE_DIGEST = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 9, 4];
const digestOf = async (hash: string, bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest(hash, bytes.slice()));

/** What the one who signed wrote: after the certificates, in a SET. */
const signerFields = (block: Uint8Array): Der[] => der(der(der(der(der(der(block)[0]!.body)[1]!.body)[0]!.body).at(-1)!.body)[0]!.body);
/** The certificate that it names, by its number and who issued it. There can be others beside it that have nothing to do with it. */
function ownCertificate(block: Uint8Array): Certificate | undefined {
	try {
		const [issuer, serial] = der(signerFields(block)[1]!.body);
		const found = certificatesOf(block).filter((one) => same(one.serial, serial!.body));
		return found.length > 1 ? found.find((one) => same(issuerOf(one), issuer!.all)) : found[0];
	} catch {
		return undefined;
	}
}
/** As it stands in the certificate: after its version, its number and its algorithm. */
function issuerOf({ der: own }: Certificate): Uint8Array {
	const fields = der(der(der(own)[0]!.body)[0]!.body);
	return fields[fields[0]!.tag === 0xa0 ? 3 : 2]!.all;
}

/** Whether the second list is what this key signed. */
async function listSigned({ certificates: [certificate], block }: JarSigner, list: Uint8Array): Promise<Intact> {
	const fields = signerFields(block);
	const hash = HASH_ENDS[der(fields[2]!.body)[0]!.body.at(-1)!];
	const attributes = fields[3]!.tag === 0xa0 ? fields[3] : undefined;
	const value = fields[attributes ? 5 : 4]!.body;
	if (!certificate) return false;
	if (!hash) return null;
	const scheme = certificate.key.type === 'EC' ? 'ECDSA' : certificate.key.type;
	if (!attributes) return madeBy(certificate, hash, scheme, null, value, list);
	const digest = der(attributes.body).map((a) => der(a.body)).find(([type]) => same(type!.body, new Uint8Array(MESSAGE_DIGEST)));
	if (!digest || !same(der(digest[1]!.body)[0]!.body, await digestOf(hash, list))) return false;
	// They're signed as the SET they are, not under the number they have here.
	const over = attributes.all.slice();
	over[0] = 0x31;
	return madeBy(certificate, hash, scheme, null, value, over);
}

interface Section { name: string; digests: [hash: string, value: string][]; text: string }
const DIGEST = /^(SHA(?:-?\d+)?)-Digest(-Manifest)?$/i;
const hashName = (name: string) => name.toUpperCase().replace(/^SHA-?1?$/, 'SHA-1').replace(/^SHA(\d)/, 'SHA-$1');

/** The parts of a list: a line with a name, and lines with digests. Long lines go on after a space. */
function sections(bytes: Uint8Array): { head: Section; parts: Section[]; manifest: [hash: string, value: string][] } {
	const decoder = new TextDecoder();
	const manifest: [string, string][] = [];
	const text = Array.from({ length: Math.ceil(bytes.length / 8192) }, (_, i) => String.fromCharCode(...bytes.subarray(i * 8192, i * 8192 + 8192))).join('');
	const all = (text.match(/(?:[^\r\n]+(?:\r\n|\r|\n|$))+(?:\r\n|\r|\n)?/g) ?? []).map((text) => {
		const section: Section = { name: '', digests: [], text };
		for (const line of text.replace(/(?:\r\n|\r|\n) /g, '').split(/\r\n|\r|\n/)) {
			const colon = line.indexOf(': ');
			const key = line.slice(0, colon);
			const value = line.slice(colon + 2);
			if (/^Name$/i.test(key)) section.name = decoder.decode(Uint8Array.from(value, (c) => c.charCodeAt(0)));
			const digest = DIGEST.exec(key);
			if (digest) (digest[2] ? manifest : section.digests).push([hashName(digest[1]!), value.trim()]);
		}
		return section;
	});
	return { head: all[0] ?? { name: '', digests: [], text: '' }, parts: all.slice(1), manifest };
}
/** The safest of several. Browsers and the hash library know all of these. */
const best = (digests: [hash: string, value: string][]) => ['SHA-512', 'SHA-384', 'SHA-256', 'SHA-1'].flatMap((hash) => digests.filter(([name]) => name === hash))[0];
const base64 = (bytes: Uint8Array) => btoa(ascii(bytes));
const latin1 = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

async function jarIntact(archive: Archive, jar: JarSigner[], makers: Record<string, () => Promise<IHasher>>, progress: (fraction: number) => void): Promise<Intact> {
	const part = archive.byName.get('META-INF/MANIFEST.MF');
	if (!part) return false;
	const bytes = await archive.read(part);
	const manifest = sections(bytes);
	let checked: Intact = true;
	for (const signer of jar) {
		const list = await archive.read(signer.list);
		const signed = await listSigned(signer, list);
		if (signed === false) return false;
		checked = signed && checked;
		const { manifest: whole, parts } = sections(list);
		const digest = best(whole);
		if (digest && digest[1] === base64(await digestOf(digest[0], bytes))) continue;
		// Otherwise each part of the list has a digest of its own, as when something was added for another signer.
		const byName = new Map(manifest.parts.map((section) => [section.name, section.text]));
		for (const section of parts) {
			const own = best(section.digests);
			if (!own || own[1] !== base64(await digestOf(own[0], latin1(byName.get(section.name) ?? '')))) return false;
		}
		if (parts.length < manifest.parts.length) return false;
	}
	const listed = new Map(manifest.parts.map((section) => [section.name, section]));
	const signatures = /^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC)|SIG-[^/]*)$/i;
	const files = archive.parts.filter((entry) => !entry.name.endsWith('/') && !signatures.test(entry.name));
	const total = files.reduce((n, entry) => n + entry.packed, 0) || 1;
	let done = 0;
	for (const name of listed.keys()) if (name && !name.endsWith('/') && !archive.byName.has(name)) return false;
	for (const entry of files) {
		const digest = best(listed.get(entry.name)?.digests ?? []);
		// Android doesn't ask for one beside the signatures. Some stores add a file there.
		if (!digest && entry.name.startsWith('META-INF/')) continue;
		if (!digest) return false;
		const hasher = await makers[digest[0]]!();
		hasher.init();
		for await (const piece of archive.pieces(entry)) hasher.update(piece);
		if (base64(hasher.digest('binary')) !== digest[1]) return false;
		progress((done += entry.packed) / total);
	}
	return checked;
}

// ── All of them ───────────────────────────────────────────────────

async function signerIntact(signer: Signer, digest: (hash: Hash) => Promise<Uint8Array>): Promise<Intact> {
	const certificate = signer.certificates[0];
	if (!certificate || !same(certificate.key.der, signer.key)) return false;
	const known = [...signer.signatures].filter(([id]) => ALGORITHMS[id]).sort(([a], [b]) => ALGORITHMS[b]![0].localeCompare(ALGORITHMS[a]![0]))[0];
	if (!known) return null;
	const [id, value] = known;
	const [hash, scheme, salt = null] = ALGORITHMS[id]!;
	if (!same(signer.digests.get(id), await digest(hash))) return false;
	return madeBy(certificate, hash, scheme, salt, value, signer.signed);
}

/** Whether anything was changed after it was signed. */
export async function isIntact(archive: Archive, signatures: Signatures, progress: (fraction: number) => void): Promise<Intact> {
	const { signers, jar, from, stripped } = signatures;
	if (stripped) return false;
	if (!signers.size) {
		if (!jar.length) return null;
		const { createSHA1, createSHA256, createSHA384, createSHA512 } = await import('hash-wasm');
		try {
			return await jarIntact(archive, jar, { 'SHA-1': createSHA1, 'SHA-256': createSHA256, 'SHA-384': createSHA384, 'SHA-512': createSHA512 }, progress);
		} catch (error) {
			// A list or signature that can't be read isn't what was signed. A file that can't be read says nothing.
			if (error instanceof DOMException) throw error;
			return false;
		}
	}
	const digests = new Map<Hash, Promise<Uint8Array>>();
	const digest = (hash: Hash) => {
		let made = digests.get(hash);
		if (!made) digests.set(hash, (made = contentDigest(archive, from, hash, progress)));
		return made;
	};
	let result: Intact = true;
	for (const list of signers.values()) {
		if (!list.length) return false;
		for (const signer of list) {
			const intact = await signerIntact(signer, digest);
			if (intact === false) return false;
			result = intact && result;
		}
	}
	return result;
}

/** Keys that everybody has: Android Studio's for trying things out, and those that come with Android's own code. */
export const isTestKey = ({ subject }: Certificate): boolean =>
	subject.some(({ short, value }) => (short === 'CN' && /^android debug$/i.test(value)) || (short === 'emailAddress' && /^android@android\.com$/i.test(value)));
