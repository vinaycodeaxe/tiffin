/**
 * A .pfx or .p12 file (PKCS #12, RFC 7292): a key with its certificates, for Windows and Java. It's locked with AES, as OpenSSL 3
 * does it. Apple's Keychain only opens files with an outdated cipher (tried with macOS 27.3), but takes the key and the
 * certificate as they are.
 */
import { concat, write, type Bytes } from '../der';
import { lock, type KeyPair } from './keys';

const DATA = '1.2.840.113549.1.7.1';
const ENCRYPTED = '1.2.840.113549.1.7.6';
const PKCS9 = '1.2.840.113549.1.9';
const BAG = '1.2.840.113549.1.12.10.1';
/** Enough to slow guessing down. Windows refuses files with many more. */
const ROUNDS = 100_000;

/** Two bytes for each letter, with two zeros at the end where that's wanted. */
const wide = (text: string, end = false) => Uint8Array.from([...text, ...(end ? ['\0'] : [])].join('').split('').flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255]));
const bag = (kind: number, content: Bytes, attributes: Bytes[]) => write.sequence(write.oid(`${BAG}.${kind}`), write.tagged(0, content), ...(attributes.length ? [write.set(...attributes)] : []));
const attribute = (n: number, value: Bytes) => write.sequence(write.oid(`${PKCS9}.${n}`), write.set(value));

/** `certificates` starts with the one that belongs to the key. Who issued it comes after. */
export async function pfxFile(key: KeyPair, certificates: Uint8Array[], password: string, label: string, rounds = ROUNDS): Promise<Bytes> {
	const id = new Uint8Array(await crypto.subtle.digest('SHA-1', certificates[0]!.slice()));
	const own = [attribute(20, write.bmp(wide(label))), attribute(21, write.octets(id))];
	const list = write.sequence(...certificates.map((c, i) => bag(3, write.sequence(write.oid(`${PKCS9}.22.1`), write.tagged(0, write.octets(c))), i ? [] : own)));
	const [certs, secret] = await Promise.all([lock(list, password, rounds), lock(key.private, password, rounds)]);
	const safe = write.sequence(
		write.sequence(write.oid(ENCRYPTED), write.tagged(0, write.sequence(write.integer(0), write.sequence(write.oid(DATA), certs.how, write.instead(0, certs.locked))))),
		write.sequence(write.oid(DATA), write.tagged(0, write.octets(write.sequence(bag(2, write.sequence(secret.how, write.octets(secret.locked)), own)))))
	);
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const mac = await crypto.subtle.importKey('raw', await macKey(password, salt, rounds), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sum = new Uint8Array(await crypto.subtle.sign('HMAC', mac, safe));
	return write.sequence(
		write.integer(3), write.sequence(write.oid(DATA), write.tagged(0, write.octets(safe))),
		write.sequence(write.sequence(write.sequence(write.oid('2.16.840.1.101.3.4.2.1'), write.nothing()), write.octets(sum)), write.octets(salt), write.integer(rounds))
	);
}

/** The format's own way from a password to a key (RFC 7292, appendix B), for 32 bytes with SHA-256. */
async function macKey(password: string, salt: Uint8Array, rounds: number): Promise<Bytes> {
	const fill = (bytes: Uint8Array) => Uint8Array.from({ length: Math.ceil(bytes.length / 64) * 64 }, (_, i) => bytes[i % bytes.length]!);
	const { createSHA256 } = await import('hash-wasm');
	const sha = await createSHA256();
	let sum: Uint8Array = concat(new Uint8Array(64).fill(3), fill(salt), fill(wide(password, true)));
	for (let i = 0; i < rounds; i++) {
		// The page can do something else in between.
		if (i % 5000 === 4999) await new Promise((done) => setTimeout(done));
		sum = sha.init().update(sum).digest('binary');
	}
	return sum.slice();
}
