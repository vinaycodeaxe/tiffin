/**
 * Looks at keys that somebody has: lines of public keys, authorized_keys and known_hosts, and the files that programs write for
 * single keys. Each one gets its type, size, fingerprint and what should be done about it.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { base64ToBytes, bytesToBase64 } from '../../lib/codec';
import { bits, BITS, concat, expect, inside, INTEGER, oid, readNode, SEQUENCE, type Bytes } from '../der';
import { blocks, named, privateBlocks, without } from '../pki/keys';
import { Locked, publicBlob, readOpenssh, readPem, sha256Print, type Opened, type SshKey } from './keys';
import { readPpk } from './ppk';
import { damaged, plain, put, Reader } from './wire';

export interface Note {
	/** 3 for what has to be replaced, 2 for what should be looked at, 1 for what's good to know. */
	weight: 1 | 2 | 3;
	text: UiMessage;
}
export interface Entry {
	/** Where it starts, from 1. Zero for a file with only one key. */
	line: number;
	file: string;
	/** What the line says it's for: a comment, or the computers in known_hosts. */
	title: string;
	/** It's the key of a computer, from known_hosts. */
	isHost: boolean;
	/** Names in known_hosts can be hidden, so that nobody learns where somebody signs in. */
	hidden?: boolean;
	/** As people call it, such as "Ed25519" or "RSA 2048". Empty for a line that couldn't be read. */
	type: string;
	/** As servers want it. */
	publicLine: string;
	/** What was given doesn't work like this, but `publicLine` does. */
	mended?: boolean;
	fingerprint: string;
	/** What stands before the key in authorized_keys. */
	options: string;
	isPrivate: boolean;
	/** It needs a passphrase, or another one. */
	locked: boolean;
	/** A private key that could be opened, to save it in another form. */
	key: SshKey | null;
	notes: Note[];
}

export const TEXT_LIMIT = 5_000_000;
export const MOST_KEYS = 20_000;
const TYPE = /^(?:sk-)?(?:ssh-(?:rsa|dss|ed25519|ed448)|ecdsa-sha2-nistp\d{3})(?:-cert-v01)?(?:@openssh\.com)?$/;

// ── One key ─────────────────────────────────────────────────────────────

/** Chips of one maker had a fault until 2017 (ROCA, CVE-2017-15361): their numbers leave only certain rests. */
const PRIMES = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151, 157, 163, 167];
export function isRoca(modulus: Uint8Array): boolean {
	return PRIMES.every((prime) => {
		const rest = modulus.reduce((sum, byte) => (sum * 256 + byte) % prime, 0);
		for (let power = 1, i = 0; i < prime; i++, power = (power * 65537) % prime) if (power === rest) return true;
		return false;
	});
}
const sizeOf = (number: Uint8Array) => (number.length ? number.length * 8 - Math.clz32(number[0]!) + 24 : 0);
const numberOf = (bytes: Uint8Array) => bytes.reduce<number>((n, b) => n * 256 + b, 0);

const CUT = uiLabel('The key is cut short or was changed, so it doesn’t work. Copy the whole line again.');
const OTHER_FORM = uiLabel('Servers don’t accept it in this form. Use the line below.');
/** Only where nothing worse is said about a key. */
const FINE = uiLabel('Still fine. For a new key, take Ed25519 or a longer RSA key.');
const WEAK = uiLabel('Too short for today. Make a new key, and remove this one wherever it’s used.');
/** What a public key is, from its own bytes. Throws for anything that isn't whole. `own` is the key inside a certificate. */
export function describe(blob: Uint8Array): { type: string; name: string; notes: Note[]; own: Uint8Array } {
	const key = new Reader(blob);
	const type = key.text();
	const notes: Note[] = [];
	const isCertificate = type.endsWith('-cert-v01@openssh.com');
	const base = type.replace(/-cert-v01@openssh\.com$/, '').replace(/@openssh\.com$/, '');
	if (isCertificate) key.string();
	const start = key.at;
	let name = '';
	if (base === 'ssh-rsa') {
		const [exponent, modulus] = [key.big(), key.big()];
		const size = sizeOf(modulus);
		name = `RSA ${size}`;
		if (size < 2048) notes.push({ weight: 3, text: WEAK });
		else if (size < 3072) notes.push({ weight: 1, text: FINE });
		if (size <= 16384 && isRoca(modulus)) notes.push({ weight: 3, text: uiLabel('Made by a chip with a known fault (ROCA), so its private key can be worked out. Replace it at once.') });
		else if (exponent.length === 1 && exponent[0]! < 17) notes.push({ weight: 1, text: uiLabel('Its exponent is unusually small, as in very old keys.') });
	} else if (base === 'ssh-dss') {
		const prime = key.big();
		for (let i = 0; i < 3; i++) key.big();
		name = `DSA ${sizeOf(prime)}`;
		notes.push({ weight: 3, text: uiLabel('DSA is too weak, and OpenSSH 10 no longer knows it. Make a new key.') });
	} else if (/^(?:sk-)?ssh-ed25519$/.test(base)) {
		if (key.string().length !== 32) throw damaged();
		name = 'Ed25519';
	} else if (base === 'ssh-ed448') {
		if (key.string().length !== 57) throw damaged();
		name = 'Ed448';
	} else if (/^(?:sk-)?ecdsa-sha2-nistp\d+$/.test(base)) {
		const curve = key.text();
		if (!base.endsWith(curve) || key.string().length !== { nistp256: 65, nistp384: 97, nistp521: 133 }[curve]) throw damaged();
		name = `ECDSA ${curve.slice(5)}`;
	} else throw new ToolError('This kind of key isn’t known here.');
	if (base.startsWith('sk-')) {
		key.string();
		notes.push({ weight: 1, text: uiLabel('Its private half is in a security key, such as a YubiKey.') });
	}
	const own = isCertificate ? concat(put.string(type.replace('-cert-v01', '').replace(/^(?!sk-)(.*)@openssh\.com$/, '$1')), blob.subarray(start, key.at)) : blob;
	if (isCertificate) notes.push(...certificateNotes(key));
	else if (key.left) throw damaged();
	return { type, name, notes, own };
}
function describeOr(blob: Uint8Array) {
	try {
		return describe(blob);
	} catch {
		return null;
	}
}
/** A certificate of SSH says who somebody is, and until when. */
function certificateNotes(rest: Reader): Note[] {
	const long = () => numberOf(rest.take(8));
	long();
	rest.number();
	const id = rest.string();
	rest.string();
	long();
	const until = long();
	const notes: Note[] = [{ weight: 1, text: phrase('This is a certificate for “{name}”, not only a key.', { name: new TextDecoder().decode(id).slice(0, 100) }) }];
	// The highest number stands for "always".
	if (until * 1000 < Date.now()) notes.push({ weight: 2, text: phrase('It ended on {date}.', { date: new Date(until * 1000).toISOString().slice(0, 10) }) });
	return notes;
}

// ── Lines ────────────────────────────────────────────────────────────────

/** Splits at spaces, but not inside quotes, as in command="echo hi". */
function words(line: string): string[] {
	const list: string[] = [];
	let word = '';
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		const c = line[i]!;
		if (c === '\\' && quoted && line[i + 1] === '"') word += c + line[++i]!;
		else if (c === '"') {
			quoted = !quoted;
			word += c;
		} else if (!quoted && (c === ' ' || c === '\t')) {
			if (word) list.push(word);
			word = '';
			// The comment at the end may have any signs, also a single quote.
			if (list.length >= 2 && TYPE.test(list.at(-2)!)) return [...list, line.slice(i).trim()];
		} else word += c;
	}
	return word ? [...list, word] : list;
}
const OPTION = /^(?:@|(?:[a-z-]+(?:="|,|$)))/i;
const KNOWN_OPTION = /^(?:agent-forwarding|cert-authority|command=|environment=|expiry-time=|from=|no-|permitlisten=|permitopen=|port-forwarding|principals=|pty|restrict|touch-required|tunnel=|user-rc|verify-required|x11-forwarding)/i;

function oneLine(text: string): Omit<Entry, 'line' | 'file' | 'fingerprint'> | null {
	const parts = words(text);
	const at = parts.findIndex((p) => TYPE.test(p));
	if (at < 0 || at > 2) return null;
	const before = parts.slice(0, at);
	const [type, body = '', comment = ''] = parts.slice(at);
	const marker = before[0]?.startsWith('@') ? before.shift()! : '';
	const isOption = !!before[0] && (KNOWN_OPTION.test(before[0]) || (OPTION.test(before[0]) && before[0].includes('="')));
	const hosts = isOption ? '' : (before[0] ?? '');
	const hidden = hosts.startsWith('|1|');
	const options = isOption ? before.join(' ') : '';
	const notes: Note[] = [];
	if (marker === '@revoked') notes.push({ weight: 2, text: uiLabel('Marked as no longer valid (@revoked).') });
	if (marker === '@cert-authority' || /(?:^|,)cert-authority(?:,|$)/.test(options)) notes.push({ weight: 1, text: uiLabel('It can vouch for other keys (cert-authority).') });
	const base = { title: hidden ? '' : hosts || comment, isHost: !!hosts, hidden, options, isPrivate: false, locked: false, key: null };
	try {
		const blob = base64ToBytes(body);
		// Something that was lost on the way can still be valid letters.
		if (bytesToBase64(blob).replace(/=+$/, '') !== body.replace(/=+$/, '')) throw damaged();
		const found = describe(blob);
		if (found.type !== type) throw damaged();
		return { ...base, type: found.name, publicLine: [type, body, comment].filter(Boolean).join(' '), notes: [...found.notes, ...notes] };
	} catch {
		return { ...base, type: '', publicLine: '', notes: [{ weight: 3, text: CUT }, ...notes] };
	}
}

// ── Files ────────────────────────────────────────────────────────────────

/** What PuTTYgen's "Save public key" writes (RFC 4716). Servers don't take it in authorized_keys. */
const SSH2 = /---- BEGIN SSH2 PUBLIC KEY ----\r?\n/;
const PUBLIC_PEM = /-----BEGIN (RSA )?PUBLIC KEY-----/;
const PPK = /^PuTTY-User-Key-File-\d/im;
/** Opening one can take a second when it has a passphrase. */
const MOST_PRIVATE = 50;

/** Programs on Windows used to write one byte for each letter. */
function textOf(data: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(data);
	} catch {
		let text = '';
		for (let i = 0; i < data.length; i += 10_000) text += String.fromCharCode(...data.subarray(i, i + 10_000));
		return text;
	}
}

export async function readKeys(inputs: { file: string; data: string | Uint8Array }[], passphrase = ''): Promise<{ entries: Entry[]; unread: number; more: boolean }> {
	const entries: Entry[] = [];
	let unread = 0;
	let more = false;
	for (const { file, data } of inputs) {
		const whole = typeof data === 'string' ? data : textOf(data);
		const lineAt = lineCounter(whole);
		const add = async (at: number, entry: Omit<Entry, 'line' | 'file' | 'fingerprint'>) => {
			const fingerprint = entry.publicLine ? await sha256Print(describe(base64ToBytes(entry.publicLine.split(' ')[1]!)).own) : '';
			entries.push({ ...entry, file, line: lineAt(at), fingerprint });
		};
		const secret = async (at: number, read: (passphrase: string) => Promise<Opened | SshKey>) => {
			const base = { title: '', isHost: false, options: '', isPrivate: true, locked: false, key: null, type: '', publicLine: '' };
			const text = whole.slice(at, at + 2000);
			const opened = async (word: string): Promise<Opened> => {
				const result = await read(word);
				return 'secret' in result ? { key: result, blob: publicBlob(result.secret), locked: /^[^\n]*ENCRYPTED|4,ENCRYPTED/.test(text) } : result;
			};
			let first: Opened | null = null;
			let problem: Note | null = null;
			try {
				first = await opened('');
			} catch (error) {
				if (!(error instanceof ToolError)) throw error;
				problem = { weight: error instanceof Locked ? 1 : 3, text: error.detail };
			}
			if (passphrase && (problem?.weight === 1 || (first && !first.key))) {
				try {
					[first, problem] = [await opened(passphrase), null];
				} catch (error) {
					if (!(error instanceof ToolError)) throw error;
					problem = { weight: 3, text: error.detail };
				}
			}
			if (!first) return add(at, { ...base, locked: problem?.weight === 1 || !!passphrase, notes: [problem!] });
			const open = describeOr(first.blob);
			if (!open) return add(at, { ...base, notes: [{ weight: 3, text: damaged().detail }] });
			const { type, name, notes } = open;
			if (problem) notes.unshift(problem);
			else if (!first.locked) notes.push({ weight: 2, text: uiLabel('It has no passphrase, so whoever gets this file can use it.') });
			else if (/4,ENCRYPTED/.test(text)) notes.push({ weight: 2, text: uiLabel('Its passphrase protects it in an old and weak way. Save the key in another form.') });
			const comment = first.key?.comment ?? '';
			await add(at, { ...base, title: comment, type: name, publicLine: [type, bytesToBase64(first.blob), comment].filter(Boolean).join(' '), locked: first.locked && !first.key, key: first.key, notes });
		};
		const secrets = [
			...privateBlocks(whole).map((block) => ({ block, open: (word: string) => (block.start[1] === 'OPENSSH PRIVATE KEY' ? readOpenssh(block.text, word) : readPem(block.text, word)) })),
			...blocks(whole, PPK, () => '^Private-(?:MAC|Hash): [\\da-f]+').map((block) => ({ block, open: (word: string) => readPpk(block.text, word) }))
		];
		const found = [
			...secrets.map(({ block, open }, i) => ({
				block,
				async read() {
					if (i >= MOST_PRIVATE) return void (more = true);
					await secret(block.at, open);
					// Lets the page breathe, since each can take a moment.
					await new Promise((next) => setTimeout(next, 0));
				}
			})),
			...blocks(whole, SSH2, () => '---- END SSH2 PUBLIC KEY ----').map((block) => ({ block, read: () => add(block.at, fromSsh2(block.body)) })),
			...blocks(whole, PUBLIC_PEM, ([, rsa = '']) => `-----END ${rsa}PUBLIC KEY-----`).map((block) => ({ block, read: () => add(block.at, fromPem(block.body, !!block.start[1])) }))
		].sort((a, b) => a.block.at - b.block.at);
		for (const { read } of found.slice(0, MOST_KEYS)) await read();
		if (found.length > MOST_KEYS) more = true;
		// What's left are single lines.
		const rest = without(whole, found.map(({ block }) => block), (block) => block.replace(/[^\n]/g, ' '));
		let at = 0;
		/** A key that isn't whole yet. Mail programs and terminals break long lines. */
		let open: { at: number; text: string; rows: number } | null = null;
		for (const row of rest.split('\n')) {
			const line = row.trim();
			const here = at;
			at += row.length + 1;
			if (!line || line.startsWith('#')) continue;
			if (entries.length >= MOST_KEYS) return { entries: judged(entries), unread, more: true };
			const entry = oneLine(line.slice(0, 200_000));
			if (entry) {
				open = entry.type ? null : { at: here, text: line, rows: 1 };
				await add(here, entry);
			} else if (open && open.rows < 200 && /^[\w+/=]+(?:\s.*)?$/.test(line)) {
				open.text += line;
				open.rows++;
				const joined = oneLine(open.text)!;
				if (!joined.type) continue;
				entries.pop();
				await add(open.at, { ...joined, mended: true, notes: [{ weight: 3, text: uiLabel('The key was spread over several lines. It has to be one line, as below.') }, ...joined.notes] });
				open = null;
			} else unread++;
		}
	}
	return { entries: judged(entries), unread, more };
}
function lineCounter(text: string): (at: number) => number {
	let [from, line] = [0, 1];
	return (at) => {
		if (at < from) [from, line] = [0, 1];
		for (let next = text.indexOf('\n', from); next >= 0 && next < at; next = text.indexOf('\n', from)) {
			line++;
			from = next + 1;
		}
		return line;
	};
}
function fromSsh2(body: string): Omit<Entry, 'line' | 'file' | 'fingerprint'> {
	// Long headers go on in the next line after a backslash.
	const text = body.replace(/\r/g, '').replace(/\\\n/g, '');
	const comment = /^Comment: ?"?(.*?)"?$/im.exec(text)?.[1] ?? '';
	const letters = text.replace(/^[\w-]+:.*$/gm, '').replace(/\s/g, '');
	const [type = ''] = typeIn(letters);
	const entry = oneLine(`${type || 'ssh-rsa'} ${letters} ${comment}`)!;
	return { ...entry, mended: true, notes: [...(entry.type ? [{ weight: 2 as const, text: OTHER_FORM }] : []), ...entry.notes] };
}
function typeIn(letters: string): string[] {
	try {
		return [new Reader(base64ToBytes(letters)).text()];
	} catch {
		return [];
	}
}
function fromPem(body: string, isRsa: boolean): Omit<Entry, 'line' | 'file' | 'fingerprint'> {
	try {
		const bytes = base64ToBytes(body.replace(/\s/g, ''));
		const blob = isRsa ? rsaBlob(bytes) : openBlob(named(bytes));
		const [type = ''] = typeIn(bytesToBase64(blob));
		const entry = oneLine(`${type} ${bytesToBase64(blob)}`)!;
		return { ...entry, mended: true, notes: [{ weight: 2, text: OTHER_FORM }, ...entry.notes] };
	} catch {
		return oneLine('ssh-rsa -')!;
	}
}
function rsaBlob(bytes: Uint8Array): Bytes {
	const [n, e] = inside(readNode(bytes), SEQUENCE).map((node) => plain(expect(node, INTEGER).body));
	return concat(put.string('ssh-rsa'), put.big(e!), put.big(n!));
}
function openBlob(open: Uint8Array): Bytes {
	const [algorithm, key] = inside(readNode(open), SEQUENCE);
	const [type, params] = inside(algorithm, SEQUENCE);
	const point = bits(expect(key, BITS));
	if (oid(type) === '1.2.840.113549.1.1.1') return rsaBlob(point);
	const names: Record<string, string> = { '1.2.840.10045.3.1.7': 'nistp256', '1.3.132.0.34': 'nistp384', '1.3.132.0.35': 'nistp521' };
	const curve = oid(type) === '1.2.840.10045.2.1' ? names[oid(params)] : '';
	if (curve) return concat(put.string(`ecdsa-sha2-${curve}`), put.string(curve), put.string(point));
	if (oid(type) !== '1.3.101.112') throw damaged();
	return concat(put.string('ssh-ed25519'), put.string(point));
}

/** Adds what only shows when all are known: keys that are there more than once. */
function judged(entries: Entry[]): Entry[] {
	const same = new Map<string, Entry[]>();
	for (const entry of entries) {
		if (!entry.fingerprint || entry.isPrivate) continue;
		// In another file it's right: a public key beside the list of those who may come in.
		const key = `${entry.file}\n${entry.fingerprint}`;
		const list = same.get(key);
		if (list) list.push(entry);
		else same.set(key, [entry]);
	}
	for (const list of same.values()) {
		// One computer has several names in known_hosts, and when they're hidden, nobody can tell.
		if (list.length < 2 || list.some((e) => e.hidden)) continue;
		const some = list.slice(0, 11);
		for (const entry of list) {
			const lines = some.filter((e) => e !== entry).map((e) => e.line).slice(0, 10).join(', ');
			entry.notes.push(entry.isHost
				? { weight: 1, text: phrase('The same key is also on line {lines}. That’s right if it’s one computer with several names. If not, one is a copy of the other and needs new keys.', { lines }) }
				: { weight: 2, text: phrase('The same key is also on line {lines}. One line is enough, and the first that fits counts.', { lines }) });
		}
	}
	for (const entry of entries) if (weightOf(entry) > 1) entry.notes = entry.notes.filter((n) => n.text !== FINE);
	return entries;
}
export const weightOf = (entry: Entry) => Math.max(0, ...entry.notes.map((n) => n.weight));
