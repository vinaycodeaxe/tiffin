/**
 * Reads a password hash, says what it is and whether it's still good enough, and whether one password fits it. Only one at a
 * time: this is for somebody who knows the password.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { argon2d, argon2i, argon2id, bcrypt, md4, md5, scrypt, sha1, sha256, sha512, sha384, createHMAC, createSHA384, type IHasher } from 'hash-wasm';
import { base64ToBytes, bytesToBase64 } from '../../lib/codec';
import { concat } from '../der';
import { md5Crypt, phpass, shaCrypt } from './crypt';
import { BCRYPT_MOST, pbkdf2 } from './make';

export interface Known {
	/** As people call it, with its settings. Names and numbers, so the same in every language. */
	name: string;
	/** Whether it's still good for new passwords. */
	good: boolean;
	note?: UiMessage;
	/** Something about this password and this hash. */
	hint?: (password: string) => UiMessage | undefined;
	/** Missing where a kind is known, but can't be worked out here. */
	fits?: (password: string) => Promise<boolean>;
}

const FAST = uiLabel('Too fast for today, so passwords can be guessed quickly when the list is stolen. Use another kind, and change the password.');
const LOW = uiLabel('The settings are lower than OWASP recommends today. Make a new hash at the next sign-in.');
const UNKNOWN = uiLabel('This isn’t a password hash that’s known here. Copy the whole line.');
const HEAVY = uiLabel('This hash asks for more memory or rounds than can be used here.');
const bytes = (text: string) => new TextEncoder().encode(text);
/** Base64 in the ways that these formats write it. */
const from64 = (text: string) => base64ToBytes(text.replaceAll('.', '+').replaceAll('-', '+').replaceAll('_', '/')).slice();
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const limit = (ok: boolean) => {
	if (!ok) throw new ToolError(HEAVY);
};

/** A line of .htpasswd or /etc/shadow starts with a name. */
export const withoutName = (line: string) => line.trim().replace(/^[^:$\s{]{1,64}:(?=[$*{]|[\da-f]{32})/i, '').replace(/^(\$[^:]+|\{[^:]+):.*$/, '$1');

export function readHash(text: string): Known {
	const hash = withoutName(text);
	let m: RegExpExecArray | null;
	try {
		if ((m = /^\$(argon2(?:id|i|d))\$(?:v=(\d+)\$)?m=(\d+),t=(\d+),p=(\d+)(?:,[^$]*)?\$([^$]+)\$([^$]+)$/.exec(hash))) return argon(m);
		if ((m = /^(\$wp)?\$2([abxy]?)\$(\d\d)\$([./A-Za-z\d]{22})([./A-Za-z\d]{31})$/.exec(hash))) return blowfish(m);
		if ((m = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(hash))) return scrypts(m);
		if ((m = /^pbkdf2_sha(1|256|512)\$(\d+)\$([^$]*)\$([^$]+)$/.exec(hash))) return pbkdf(m[1]!, m[2]!, bytes(m[3]!), m[4]!, 'Django, ');
		if ((m = /^\$pbkdf2(?:-sha(1|256|512))?\$(?:i=)?(\d+)(?:,l=\d+)?\$([^$]*)\$([^$]+)$/.exec(hash))) return pbkdf(m[1] ?? '1', m[2]!, from64(m[3]!), m[4]!, '');
		if ((m = /^\$([56])\$(?:rounds=(\d+)\$)?([^$]{0,16})[^$]*\$([./A-Za-z\d]{43}|[./A-Za-z\d]{86})$/.exec(hash))) return shaCrypts(m);
		if ((m = /^(\$1\$|\$apr1\$)([^$]{0,8})\$([./A-Za-z\d]{22})$/.exec(hash))) {
			const [, magic, salt, sum] = m as unknown as [string, '$1$', string, string];
			return { name: magic === '$1$' ? 'MD5-crypt' : 'MD5-crypt (Apache)', good: false, note: FAST, fits: async (p) => (await md5Crypt(bytes(p), bytes(salt), magic)) === sum };
		}
		if (/^\$[PH]\$[./A-Za-z\d]{31}$/.test(hash)) return { name: 'phpass (WordPress, phpBB)', good: false, note: FAST, fits: async (p) => (await phpass(bytes(p), hash)) === hash.slice(12) };
		if ((m = /^\{(S?)SHA(256|384|512)?\}([A-Za-z\d+/=]+)$/i.exec(hash))) return ldap(m);
		if (/^\*[\dA-F]{40}$/i.test(hash)) return { name: 'MySQL 4.1 (SHA-1)', good: false, note: FAST, fits: async (p) => (await sha1(hexBytes(await sha1(bytes(p))))).toUpperCase() === hash.slice(1).toUpperCase() };
		if (/^(?:[\da-f]{32}|[\da-f]{40}|[\da-f]{64}|[\da-f]{96}|[\da-f]{128})$/i.test(hash)) return digest(hash.toLowerCase());
	} catch (error) {
		throw error instanceof ToolError ? error : new ToolError(UNKNOWN);
	}
	if (/^\$(?:y|gy|7)\$/.test(hash)) return { name: hash.startsWith('$7$') ? 'scrypt (libxcrypt)' : 'yescrypt', good: true, note: uiLabel('This kind can’t be checked here. Use “mkpasswd” on the Linux system itself, or sign in there.') };
	throw new ToolError(UNKNOWN);
}

function argon([, kind, version = '16', ...rest]: string[]): Known {
	const [m, t, p] = rest.slice(0, 3).map(Number) as [number, number, number];
	const [salt, sum] = [from64(rest[3]!), from64(rest[4]!)];
	// The five settings that OWASP calls equally good.
	const good = kind === 'argon2id' && [[47104, 1], [19456, 2], [12288, 3], [9216, 4], [7168, 5]].some(([mm, tt]) => m >= mm! && t >= tt!);
	return {
		name: `${kind!.replace('a', 'A')}, m=${m}, t=${t}, p=${p}`, good, note: kind === 'argon2id' ? (good ? undefined : LOW) : uiLabel('For passwords, OWASP recommends the variant Argon2id.'),
		async fits(password) {
			limit(m <= 1 << 20 && m >= 8 * p && t >= 1 && p >= 1 && p <= 64 && m * t <= 1 << 23 && salt.length >= 8 && sum.length >= 4 && version === '19');
			const run = { argon2id, argon2i, argon2d }[kind as 'argon2id'];
			return same(await run({ password: bytes(password), salt, memorySize: m, iterations: t, parallelism: p, hashLength: sum.length, outputType: 'binary' }), sum);
		}
	};
}
function blowfish([, wordpress, letter, cost, salt, sum]: string[]): Known {
	const rounds = Number(cost);
	const good = rounds >= 10;
	return {
		name: `bcrypt${wordpress ? ' (WordPress)' : ''}, cost ${rounds}`, good, note: good ? undefined : LOW,
		hint: (password) => (!wordpress && bytes(password).length > BCRYPT_MOST ? phrase('bcrypt only reads the first {most} bytes, so the end of this password doesn’t matter.', { most: BCRYPT_MOST }) : undefined),
		async fits(password) {
			limit(rounds >= 4 && rounds <= 16 && letter !== 'x');
			// WordPress makes any password short first, so that no part of it is lost.
			const word = wordpress ? bytes(bytesToBase64(await hmacSha384('wp-sha384', bytes(password.trim())))) : bytes(password).slice(0, BCRYPT_MOST);
			if (!word.length) return false;
			return (await bcrypt({ password: word, salt: saltBytes(salt!), costFactor: rounds, outputType: 'encoded' })).slice(29) === sum;
		}
	};
}
/** bcrypt has an alphabet of its own. */
const saltBytes = (text: string) => base64ToBytes(`${[...text].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'['./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.indexOf(c)]).join('')}==`).slice(0, 16);
async function hmacSha384(key: string, data: Uint8Array): Promise<Uint8Array> {
	const mac = await createHMAC(createSHA384() as Promise<IHasher>, key);
	return mac.init().update(data).digest('binary');
}
function scrypts([, ln, r, p, salt, sum]: string[]): Known {
	const [cost, block, lanes] = [Number(ln), Number(r), Number(p)];
	const good = block >= 8 && [[17, 1], [16, 2], [15, 3], [14, 5], [13, 10]].some(([c, l]) => cost >= c! && lanes >= l!);
	const [salted, key] = [from64(salt!), from64(sum!)];
	return {
		name: `scrypt, N=2^${cost}, r=${block}, p=${lanes}`, good, note: good ? undefined : LOW,
		async fits(password) {
			limit(cost >= 1 && cost <= 20 && block >= 1 && block <= 32 && lanes >= 1 && lanes <= 64 && 2 ** cost * block <= 1 << 23 && 2 ** cost * block * lanes <= 1 << 25);
			return same(await scrypt({ password: bytes(password), salt: salted, costFactor: 2 ** cost, blockSize: block, parallelism: lanes, hashLength: key.length, outputType: 'binary' }), key);
		}
	};
}
function pbkdf(bits: string, count: string, salt: Uint8Array, sum: string, by: string): Known {
	const rounds = Number(count);
	const good = rounds >= { 1: 1_400_000, 256: 600_000, 512: 220_000 }[bits as '256'];
	const key = from64(sum);
	return {
		name: `PBKDF2 (${by}SHA-${bits}), ${rounds.toLocaleString('en')}`, good, note: good ? undefined : LOW,
		async fits(password) {
			limit(rounds >= 1 && rounds <= 20_000_000 && key.length > 0 && key.length <= 128);
			return same(await pbkdf2(bytes(password), salt, rounds, `SHA-${bits}`, key.length), key);
		}
	};
}
function shaCrypts([, kind, count, salt, sum]: string[]): Known {
	const bits = kind === '5' ? 256 : 512;
	const rounds = Math.min(999_999_999, Math.max(1000, Number(count ?? 5000)));
	return {
		name: `SHA-crypt (SHA-${bits}), ${rounds.toLocaleString('en')}`, good: true, note: uiLabel('Usual for the accounts of a Linux system. For your own app, take Argon2id.'),
		async fits(password) {
			limit(rounds <= 20_000_000 && password.length <= 1000);
			return (await shaCrypt(bytes(password), bytes(salt!), rounds, bits)) === sum;
		}
	};
}
const DIGESTS = { 160: sha1, 256: sha256, 384: sha384, 512: sha512 };
const hexBytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
function ldap([, salted, bits = '160', body]: string[]): Known {
	const data = from64(body!);
	const size = Number(bits) / 8;
	if (data.length < size || (!salted && data.length > size)) throw new ToolError(UNKNOWN);
	return {
		name: `SHA-${bits === '160' ? '1' : bits} (LDAP${salted ? ', SSHA' : ''})`, good: false, note: FAST,
		fits: async (password) => same(hexBytes(await DIGESTS[Number(bits) as 160](concat(bytes(password), data.subarray(size)))), data.subarray(0, size))
	};
}
/** Only the sum of the password, without a salt. MD5 and the NT hash of Windows are equally long. */
function digest(hash: string): Known {
	const name = { 32: 'MD5', 40: 'SHA-1', 64: 'SHA-256', 96: 'SHA-384', 128: 'SHA-512' }[hash.length]!;
	return {
		name: hash.length === 32 ? 'MD5 or NT hash' : name, good: false, note: FAST,
		async fits(password) {
			if (hash.length !== 32) return (await DIGESTS[{ 40: 160, 64: 256, 96: 384, 128: 512 }[hash.length] as 160](bytes(password))) === hash;
			const wide = Uint8Array.from([...password].join('').split('').flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
			return (await md5(bytes(password))) === hash || (await md4(wide)) === hash;
		}
	};
}
