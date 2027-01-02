/** PuTTY's own files for private keys (.ppk), in version 3 as PuTTY 0.75 and newer write them. Version 2 is only read. */
import { ToolError } from '@tiffin/core';
import { base64ToBytes, bytesToBase64 } from '../../lib/codec';
import { concat, type Bytes } from '../der';
import { cbc, publicBlob, typeOf, UNKNOWN, WRONG, type Opened, type Secret, type SshKey } from './keys';
import { damaged, plain, put, Reader, utf8 } from './wire';

const PASSES = 21;
const MEMORY = 8192;
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const lines = (bytes: Uint8Array) => {
	const list = bytesToBase64(bytes).match(/.{1,64}/g) ?? [];
	return [list.length, ...list].join('\n');
};

/** 32 bytes to lock with, 16 to start from, and 32 to prove with. */
async function derive(passphrase: string, salt: Uint8Array, memorySize: number, iterations: number, parallelism: number, kind = 'Argon2id'): Promise<Uint8Array> {
	const { argon2d, argon2i, argon2id } = await import('hash-wasm');
	const argon2 = new Map([['Argon2d', argon2d], ['Argon2i', argon2i], ['Argon2id', argon2id]]).get(kind);
	if (!argon2) throw new ToolError(UNKNOWN);
	return argon2({ password: utf8(passphrase), salt, memorySize, iterations, parallelism, hashLength: 80, outputType: 'binary' });
}
async function proof(key: Uint8Array, hash: 'SHA-1' | 'SHA-256', parts: (string | Uint8Array)[]): Promise<string> {
	// A key without any bytes isn't allowed here. One zero gives the same.
	const mac = await crypto.subtle.importKey('raw', key.length ? key.slice() : new Uint8Array(1), { name: 'HMAC', hash }, false, ['sign']);
	return hex(new Uint8Array(await crypto.subtle.sign('HMAC', mac, concat(...parts.map((p) => put.string(p))))));
}

export async function ppkFile({ secret: s, comment }: SshKey, passphrase = ''): Promise<string> {
	const open = publicBlob(s);
	const fields = s.kind === 'ed25519' ? put.string(s.seed) : s.kind === 'rsa' ? concat(...[s.d, s.p, s.q, s.qi].map((n) => put.big(n))) : put.big(s.d);
	const note = comment.replace(/[\r\n]+/g, ' ');
	const cipher = passphrase ? 'aes256-cbc' : 'none';
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const made = passphrase ? await derive(passphrase, salt, MEMORY, PASSES, 1) : new Uint8Array(80);
	const list = passphrase ? concat(fields, crypto.getRandomValues(new Uint8Array((16 - (fields.length % 16)) % 16))) : fields;
	return [
		`PuTTY-User-Key-File-3: ${typeOf(s)}`, `Encryption: ${cipher}`, `Comment: ${note}`, `Public-Lines: ${lines(open)}`,
		...(passphrase ? ['Key-Derivation: Argon2id', `Argon2-Memory: ${MEMORY}`, `Argon2-Passes: ${PASSES}`, 'Argon2-Parallelism: 1', `Argon2-Salt: ${hex(salt)}`] : []),
		`Private-Lines: ${lines(passphrase ? await cbc(made, 32, list, 'encrypt') : list)}`,
		`Private-MAC: ${await proof(passphrase ? made.subarray(48) : new Uint8Array(0), 'SHA-256', [typeOf(s), cipher, utf8(note), open, list])}`, ''
	].join('\n');
}

export async function readPpk(file: string, passphrase = ''): Promise<Opened> {
	const rows = file.trim().split(/\r\n|\r|\n/);
	const fields = new Map<string, string>();
	for (let i = 0; i < rows.length && fields.size < 30; i++) {
		const [, name, value = ''] = /^([\w-]+): ?(.*)$/.exec(rows[i]!) ?? [];
		if (!name) throw damaged();
		if (/^(Public|Private)-Lines$/.test(name)) {
			const count = Number(value);
			if (!(count >= 0 && count <= 1000)) throw damaged();
			fields.set(name, rows.slice(i + 1, i + 1 + count).join(''));
			i += count;
		} else fields.set(name, value);
	}
	const [head, type] = [...fields][0]!;
	const version = head.slice(-1);
	const get = (name: string) => fields.get(name) ?? '';
	if (!/^PuTTY-User-Key-File-[23]$/.test(head)) throw new ToolError(UNKNOWN);
	let [blob, list]: Bytes[] = [new Uint8Array(0), new Uint8Array(0)];
	try {
		[blob, list] = [base64ToBytes(get('Public-Lines')).slice(), base64ToBytes(get('Private-Lines')).slice()];
	} catch {
		throw damaged();
	}
	const [cipher, comment] = [get('Encryption'), get('Comment')];
	const locked = cipher !== 'none';
	if (locked && cipher !== 'aes256-cbc') throw new ToolError(UNKNOWN);
	if (locked && !passphrase) return { key: null, blob: blob!, locked };
	let secret: Uint8Array = new Uint8Array(0);
	const sha1 = async (...parts: Uint8Array[]) => new Uint8Array(await crypto.subtle.digest('SHA-1', concat(...parts)));
	if (version === '2') secret = await sha1(utf8('putty-private-key-file-mac-key'), utf8(locked ? passphrase : ''));
	if (locked) {
		let made: Uint8Array;
		if (version === '2') made = concat(concat(await sha1(put.number(0), utf8(passphrase)), await sha1(put.number(1), utf8(passphrase))).subarray(0, 32), new Uint8Array(16));
		else {
			const [memory, passes, lanes] = ['Memory', 'Passes', 'Parallelism'].map((name) => Number(get(`Argon2-${name}`))) as [number, number, number];
			const salt = Uint8Array.from(get('Argon2-Salt').match(/[\da-f]{2}/gi) ?? [], (b) => parseInt(b, 16));
			// A file could ask for more than any device has.
			if (!(memory >= 8 * lanes && memory <= 1 << 20 && passes >= 1 && lanes >= 1 && lanes <= 16 && memory * passes <= 1 << 21 && salt.length >= 8)) throw damaged();
			made = await derive(passphrase, salt, memory, passes, lanes, get('Key-Derivation'));
			secret = made.subarray(48);
		}
		list = await cbc(made, 32, list!, 'decrypt');
	}
	// Older files have one byte for each letter of the comment.
	const notes = [utf8(comment), ...(/[\x80-\xff]/.test(comment) ? [Uint8Array.from(comment, (c) => c.charCodeAt(0))] : [])];
	const proofs = await Promise.all(notes.map((note) => proof(secret, version === '2' ? 'SHA-1' : 'SHA-256', [type!, cipher, note, blob!, list!])));
	if (!proofs.includes(get('Private-MAC').trim().toLowerCase())) throw new ToolError(locked ? WRONG : damaged().detail);
	return { key: { secret: join(type!, blob!, list!), comment }, blob: blob!, locked };
}
function join(type: string, blob: Uint8Array, list: Uint8Array): Secret {
	const [open, secret] = [new Reader(blob), new Reader(list)];
	if (open.text() !== type) throw damaged();
	if (type === 'ssh-ed25519') {
		const [key, number] = [open.string(), secret.string()];
		if (number.length > 32) throw damaged();
		// It's a number with its lowest byte first. Older versions of PuTTY left out the zeros at its end.
		return { kind: 'ed25519', open: key, seed: concat(number, new Uint8Array(32 - number.length)) };
	}
	if (type === 'ssh-rsa') {
		const [e, n] = [open.big(), open.big()];
		const [d, p, q, qi] = [secret.big(), secret.big(), secret.big(), secret.big()];
		return { kind: 'rsa', n, e, d, p, q, qi };
	}
	if (!/^ecdsa-sha2-nistp(256|384|521)$/.test(type)) throw new ToolError(UNKNOWN);
	return { kind: 'ecdsa', curve: open.text() as 'nistp256', point: open.string(), d: plain(secret.string()) };
}
