import { spawnSync } from 'node:child_process';
import { createHmac, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { bytesToBase64 } from '../src/lib/codec';
import { concat } from '../src/security/der';
import { bcryptPbkdf } from '../src/security/ssh/bcrypt';
import { calculated, ed25519Public } from '../src/security/ssh/ed25519';
import { makeSecret, opensshFile, pemFile, publicBlob, publicLine, readOpenssh, readPem, sha256Print, type SshKey, type SshKind } from '../src/security/ssh/keys';
import { isRoca, readKeys, weightOf, type Entry } from '../src/security/ssh/list';
import { ppkFile, readPpk } from '../src/security/ssh/ppk';
import { cleanComment, makeSsh, sampleKeys } from '../src/security/ssh/use';
import { put, utf8 } from '../src/security/ssh/wire';

// Locking a key takes long on purpose, and a computer with much to do takes longer still.
vi.setConfig({ testTimeout: 90_000 });

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replace(/\s/g, ''), 'hex'));
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex');
const said = async (run: () => unknown) => {
	try {
		await run();
	} catch (error) {
		if (error instanceof ToolError) return renderMessage(error.detail);
		throw error;
	}
	return 'no error';
};
const look = async (data: string | Uint8Array, passphrase = '') => (await readKeys([{ file: 'f', data }], passphrase)).entries;
const notes = (entry: Entry) => entry.notes.map((n) => renderMessage(n.text));
const KINDS: SshKind[] = ['ed25519', 'rsa3072', 'p256', 'p384'];
const WRONG = 'The passphrase doesn’t fit this key.';

describe('bcrypt_pbkdf', () => {
	// From OpenBSD's regress/lib/libutil/bcrypt_pbkdf.
	it.each([
		['password', 'salt', 4, '5bbf0cc293587f1c3635555c27796598d47e579071bf427e9d8fbe842aba34d9'],
		['password', '\0', 4, 'c12b566235eee04c212598970a579a67'],
		['\0', 'salt', 4, '6051be18c2f4f82cbf0efee5471b4bb9'],
		['password\0', 'salt\0', 4, '7410e44cf4fa07bfaac8a928b1727fac001375e7bf7384370f48efd121743050']
	])('makes the key of OpenBSD from %j and %j', async (passphrase, salt, rounds, key) => {
		expect(hex(await bcryptPbkdf(utf8(passphrase), utf8(salt), rounds, key.length / 2))).toBe(key);
	});
});

describe('Ed25519', () => {
	// RFC 8032, section 7.1.
	it.each([
		['9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'],
		['4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c']
	])('finds the public half of %s', async (seed, open) => {
		expect(hex(await calculated(bytes(seed)))).toBe(open);
		expect(hex(await ed25519Public(bytes(seed)))).toBe(open);
	});
	it('does it without the help of the browser as well', async () => {
		for (let i = 0; i < 20; i++) {
			const { privateKey, publicKey } = generateKeyPairSync('ed25519');
			const [d, x] = [privateKey.export({ format: 'jwk' }).d!, publicKey.export({ format: 'jwk' }).x!].map((v) => new Uint8Array(Buffer.from(v, 'base64url')));
			expect(await calculated(d!)).toEqual(x);
		}
	});
});

describe('private keys in the forms of other programs', () => {
	it.each(KINDS)('stays the same key in each form, with and without a passphrase: %s', async (kind) => {
		const key: SshKey = { secret: await makeSecret(kind), comment: 'anna@läptop' };
		for (const word of ['', 'Mango 4711 ü']) {
			expect((await readOpenssh(await opensshFile(key, word, 4), word)).key).toEqual(key);
			expect((await readPpk(await ppkFile(key, word), word)).key).toEqual(key);
			const pem = await pemFile(key, word);
			expect((await readPem(pem, word)).secret).toEqual(key.secret);
			const open = createPublicKey(createPrivateKey({ key: pem, passphrase: word }));
			expect(open.asymmetricKeyType).toBe({ ed25519: 'ed25519', rsa3072: 'rsa', p256: 'ec', p384: 'ec' }[kind as 'p256']);
		}
	});
	it('tells a wrong passphrase, and shows the public half without one', async () => {
		const key: SshKey = { secret: await makeSecret('ed25519'), comment: 'x' };
		const [ssh, ppk] = [await opensshFile(key, 'a b', 4), await ppkFile(key, 'a b')];
		expect(await said(() => readOpenssh(ssh, 'ab'))).toBe(WRONG);
		expect(await said(() => readPpk(ppk, 'ab'))).toBe(WRONG);
		for (const { key: none, blob, locked } of [await readOpenssh(ssh), await readPpk(ppk)]) expect([none, locked, blob]).toEqual([null, true, publicBlob(key.secret)]);
	});
	// Made by puttygen 0.85 for this test, with the passphrase "Mango 4711". The first line is put together so that no scanner takes it for a real key.
	const PUTTY = (version: 2 | 3, lines: string) => `PuTTY-User-Key-${'File'}-${version}: ssh-ed25519\n${lines}`;
	it('reads a file of an older PuTTY', async () => {
		const file = PUTTY(2, 'Encryption: aes256-cbc\nComment: bob\nPublic-Lines: 2\nAAAAC3NzaC1lZDI1NTE5AAAAIKVaSIcyJGYsYc40MxvAyC9RcqxuPIyprL3+FIR1\nQhtp\nPrivate-Lines: 1\nXv8Y8E32V+CmyVcOq6FkSjWMthUh8C+zqYgUqvJBOW1Az5m3Cd5NjauajF74xx+a\nPrivate-MAC: 67acd0ee4504c65087dc7ec177a39905f0fb7e1b\n');
		const { key } = await readPpk(file, 'Mango 4711');
		expect(key!.comment).toBe('bob');
		// The private half really belongs to it.
		expect(await ed25519Public((key!.secret as { seed: Uint8Array }).seed)).toEqual((key!.secret as { open: Uint8Array }).open);
		expect(await said(() => readPpk(file.replace('bob', 'eve'), 'Mango 4711'))).toBe(WRONG);
		expect(await said(() => readPpk(file, 'x'))).toBe(WRONG);
	});
	/** A file as PuTTY writes it, without a passphrase. */
	function ppk(seed: Uint8Array, open: Uint8Array, comment: Uint8Array): Uint8Array {
		const [type, blob, secret] = ['ssh-ed25519', concat(put.string('ssh-ed25519'), put.string(open)), put.string(seed)];
		const lines = (data: Uint8Array) => `1\n${bytesToBase64(data)}`;
		const proof = createHmac('sha256', '').update(concat(...[type, 'none', comment, blob, secret].map((part) => put.string(part)))).digest('hex');
		return concat(utf8(PUTTY(3, 'Encryption: none\nComment: ')), comment, utf8(`\nPublic-Lines: ${lines(blob)}\nPrivate-Lines: ${lines(secret)}\nPrivate-MAC: ${proof}\n`));
	}
	it('fills up a number that an older PuTTY has written without the zeros at its end', async () => {
		for (const zeros of [1, 3]) {
			const seed = new Uint8Array(32).fill(7).fill(0, 32 - zeros);
			const open = await ed25519Public(seed);
			const { key } = (await look(ppk(seed.slice(0, 32 - zeros), open, utf8('x'))))[0]!;
			expect(key).toEqual({ secret: { kind: 'ed25519', seed, open }, comment: 'x' });
			expect(createPublicKey(createPrivateKey(await pemFile(key!))).export({ format: 'jwk' }).x).toBe(Buffer.from(open).toString('base64url'));
		}
		expect(notes((await look(ppk(new Uint8Array(40).fill(1), new Uint8Array(32), utf8('x'))))[0]!)).toEqual(['This key is damaged or cut short. Copy the whole key again.']);
	});
	it('reads a file with one byte for each letter of its comment', async () => {
		const seed = new Uint8Array(32).fill(9);
		const [entry] = await look(ppk(seed, await ed25519Public(seed), Uint8Array.from('jörg@büro', (c) => c.charCodeAt(0))));
		expect([entry!.title, !!entry!.key]).toEqual(['jörg@büro', true]);
	});
	it('ends for damaged and hostile files', async () => {
		const key: SshKey = { secret: await makeSecret('p256'), comment: 'x' };
		const whole = await opensshFile(key);
		const raw = Buffer.from(whole.replace(/-----.*-----|\n/g, ''), 'base64');
		const file = (data: Uint8Array) => `-----BEGIN OPENSSH PRIVATE KEY-----\n${bytesToBase64(data)}\n-----END OPENSSH PRIVATE KEY-----\n`;
		for (let i = 0; i < 300; i++) {
			const data = new Uint8Array(i % 3 ? raw : raw.subarray(0, (i * 7) % raw.length));
			if (data.length) data[(i * 13) % data.length]! ^= 1 << i % 8;
			await said(() => readOpenssh(file(data)));
			await look(file(data));
		}
		// More rounds than any device would finish.
		const options = concat(put.string('12345678'), put.number(0xffffffff));
		const slow = concat(utf8('openssh-key-v1\0'), put.string('aes256-ctr'), put.string('bcrypt'), put.string(options), put.number(1), put.string(publicBlob(key.secret)), put.string(new Uint8Array(160)));
		expect(await said(() => readOpenssh(file(slow), 'x'))).toMatch(/^This key is damaged/);
		const ppk = await ppkFile({ secret: await makeSecret('ed25519'), comment: '' }, 'x');
		expect(await said(() => readPpk(ppk.replace('Argon2id', 'constructor'), 'x'))).toMatch(/^This kind of private key/);
		// More work than a page could do while somebody waits.
		expect(await said(() => readPpk(ppk.replace(/Argon2-Memory: \d+/, 'Argon2-Memory: 1000000').replace(/Argon2-Passes: \d+/, 'Argon2-Passes: 16'), 'x'))).toMatch(/^This key is damaged/);
		for (const change of [/Argon2-Memory: \d+/, /Argon2-Passes: \d+/, /Argon2-Parallelism: \d+/, /Private-Lines: \d+/]) expect(await said(() => readPpk(ppk.replace(change, (line) => `${line}00000000`), 'x'))).toMatch(/^This key is damaged/);
	});
});

describe('looking at keys', () => {
	const line = async (kind: SshKind, comment = '') => publicLine({ secret: await makeSecret(kind), comment });
	const weakRsa = () => {
		const { n, e } = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' }) as { n: string; e: string };
		return `ssh-rsa ${bytesToBase64(concat(put.string('ssh-rsa'), put.big(Buffer.from(e, 'base64url')), put.big(Buffer.from(n, 'base64url'))))}`;
	};
	it('reads authorized_keys with options, comments and doubles', async () => {
		const [anna, nas] = [await line('ed25519', 'anna@laptop, at work'), await line('p384', 'nas')];
		const entries = await look(`# mine\n${anna}\n\ncommand="echo \\"hi there\\" && ls",no-pty ${nas}\nfrom="10.0.0.0/8" ${anna}\n${weakRsa()} old one\n`);
		expect(entries.map((e) => [e.line, e.type, e.title, e.options, weightOf(e)])).toEqual([
			[2, 'Ed25519', 'anna@laptop, at work', '', 2], [4, 'ECDSA 384', 'nas', 'command="echo \\"hi there\\" && ls",no-pty', 0],
			[5, 'Ed25519', 'anna@laptop, at work', 'from="10.0.0.0/8"', 2], [6, 'RSA 1024', 'old one', '', 3]
		]);
		expect(notes(entries[0]!)).toEqual(['The same key is also on line 5. One line is enough, and the first that fits counts.']);
		expect(entries[0]!.fingerprint).toBe(await sha256Print(new Uint8Array(Buffer.from(anna.split(' ')[1]!, 'base64'))));
	});
	it('reads known_hosts, also with hidden names', async () => {
		const [a, b] = [await line('ed25519'), await line('p256')];
		const entries = await look(`git.example,192.0.2.4 ${a}\n[nas.example]:2222 ${b}\n@revoked old.example ${await line('p256')}\nother.example ${b}\n|1|F1E1KeoE/eEWhi10WpGv4OdiO6Y=|3988QV0VE8wmZL7suNrYQLITLCg= ${a}\n`);
		expect(entries.map((e) => [e.title, e.isHost, !!e.hidden])).toEqual([['git.example,192.0.2.4', true, false], ['[nas.example]:2222', true, false], ['old.example', true, false], ['other.example', true, false], ['', true, true]]);
		expect(notes(entries[1]!)[0]).toMatch(/^The same key is also on line 4\. That’s right if it’s one computer/);
		expect(notes(entries[2]!)).toEqual(['Marked as no longer valid (@revoked).']);
		expect(notes(entries[4]!)).toEqual([]);
	});
	it('puts a key together again that a mail program has broken', async () => {
		const whole = await line('rsa3072', 'anna@laptop');
		const [entry, other, ...rest] = await look(`${whole.replace(/(.{76})/g, '$1\n')}\n${await line('p256', 'next')}`);
		expect([entry!.publicLine, entry!.type, entry!.title, rest.length]).toEqual([whole, 'RSA 3072', 'anna@laptop', 0]);
		expect(notes(entry!)).toEqual(['The key was spread over several lines. It has to be one line, as below.']);
		expect(other!.title).toBe('next');
	});
	it('finds keys that were cut or changed', async () => {
		const whole = await line('ed25519', 'x');
		const [type, body] = whole.split(' ') as [string, string];
		for (const broken of [body.slice(0, 40), body.slice(0, -1), `${body}AAAA`, body.replace('AAAAI', 'AAAAJ'), '', '!!']) {
			const [entry] = await look(`${type} ${broken} x`);
			expect([entry!.type, notes(entry!)]).toEqual(['', ['The key is cut short or was changed, so it doesn’t work. Copy the whole line again.']]);
		}
		expect((await look(`ssh-rsa ${body} x`))[0]!.type).toBe('');
	});
	it('knows RSA keys from chips with a known fault', () => {
		// 65537^a · something: the rests of every such number are powers of 65537. Here simply a power of it.
		const faulty = (65537n ** 120n).toString(16);
		expect(isRoca(bytes(faulty.padStart(faulty.length + (faulty.length % 2), '0')))).toBe(true);
		for (let i = 0; i < 5; i++) expect(isRoca(Buffer.from((generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' }) as { n: string }).n, 'base64url'))).toBe(false);
	});
	it('only calls a key fine when nothing worse is said about it', async () => {
		const blob = (n: Uint8Array) => bytesToBase64(concat(put.string('ssh-rsa'), put.big(Uint8Array.of(1, 0, 1)), put.big(n)));
		// The rests of a power of 65537 are powers of it, too. This one is long enough to be fine otherwise.
		const [roca] = await look(`ssh-rsa ${blob(bytes((65537n ** 128n).toString(16).padStart(514, '0')))}`);
		expect(notes(roca!).some((n) => n.includes('ROCA'))).toBe(true);
		expect(notes(roca!).join()).not.toContain('Still fine');
		const { n } = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' }) as { n: string };
		const fine = `ssh-rsa ${blob(Buffer.from(n, 'base64url'))}`;
		expect(notes((await look(fine))[0]!)).toEqual(['Still fine. For a new key, take Ed25519 or a longer RSA key.']);
		expect(notes((await look(`@revoked host.example ${fine}`))[0]!)).toEqual(['Marked as no longer valid (@revoked).']);
	});
	it('says what is wrong with old kinds', async () => {
		const { publicKey } = generateKeyPairSync('dsa', { modulusLength: 1024, divisorLength: 160 });
		const numbers = Buffer.from(publicKey.export({ type: 'spki', format: 'der' }));
		expect(numbers.length).toBeGreaterThan(300);
		const dsa = `ssh-dss ${bytesToBase64(concat(put.string('ssh-dss'), put.big(new Uint8Array(128).fill(200)), put.big(new Uint8Array(20).fill(200)), put.big(new Uint8Array(128).fill(7)), put.big(new Uint8Array(128).fill(9))))}`;
		const [entry] = await look(dsa);
		expect([entry!.type, notes(entry!)]).toEqual(['DSA 1024', ['DSA is too weak, and OpenSSH 10 no longer knows it. Make a new key.']]);
		const security = `sk-ssh-ed25519@openssh.com ${bytesToBase64(concat(put.string('sk-ssh-ed25519@openssh.com'), put.string(new Uint8Array(32)), put.string('ssh:')))} key`;
		expect(notes((await look(security))[0]!)).toEqual(['Its private half is in a security key, such as a YubiKey.']);
	});
	it('reads public keys in other forms, and gives the line for a server', async () => {
		const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
		const own = publicLine(await readPem(pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string));
		const rsa = generateKeyPairSync('rsa', { modulusLength: 3072 });
		const rsaLine = publicLine(await readPem(rsa.privateKey.export({ type: 'pkcs1', format: 'pem' }) as string));
		const ssh2 = `---- BEGIN SSH2 PUBLIC KEY ----\nComment: "a key with \\\na long comment"\n${own.split(' ')[1]!.replace(/.{1,70}/g, '$&\n')}---- END SSH2 PUBLIC KEY ----\n`;
		const entries = await look(pair.publicKey.export({ type: 'spki', format: 'pem' }) as string + (rsa.publicKey.export({ type: 'pkcs1', format: 'pem' }) as string) + ssh2);
		expect(entries.map((e) => e.publicLine)).toEqual([own, rsaLine, `${own} a key with a long comment`]);
		for (const e of entries) expect(notes(e)[0]).toBe('Servers don’t accept it in this form. Use the line below.');
	});
	it('says whether a private key is protected', async () => {
		const key: SshKey = { secret: await makeSecret('ed25519'), comment: 'anna' };
		expect(notes((await look(await opensshFile(key)))[0]!)).toEqual(['It has no passphrase, so whoever gets this file can use it.']);
		const locked = await opensshFile(key, 'abc', 4);
		const [closed, open, wrong] = [(await look(locked))[0]!, (await look(locked, 'abc'))[0]!, (await look(locked, 'x'))[0]!];
		expect([closed.locked, closed.key, closed.type, notes(closed)]).toEqual([true, null, 'Ed25519', []]);
		expect([open.locked, open.key, notes(open)]).toEqual([false, key, []]);
		expect([wrong.locked, wrong.type, notes(wrong)]).toEqual([true, 'Ed25519', [WRONG]]);
		const old = generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey.export({ type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'abc' }) as string;
		expect(notes((await look(old))[0]!)).toEqual(['This key has a passphrase. Enter it to go on.']);
		expect(notes((await look(old, 'abc'))[0]!)).toEqual(['Its passphrase protects it in an old and weak way. Save the key in another form.']);
	});
	it('stops at a limit, and stays quick with many lines', async () => {
		const one = await line('ed25519');
		const { entries, more, unread } = await readKeys([{ file: '', data: `hello\n${`${one}\n`.repeat(20_500)}` }]);
		expect([entries.length, more, unread]).toEqual([20_000, true, 1]);
	});
	it('only calls keys double inside of one file', async () => {
		const own = await line('ed25519', 'anna');
		const { entries } = await readKeys([{ file: 'id_ed25519.pub', data: own }, { file: 'authorized_keys', data: `${await line('p256')}\n${own}\n` }]);
		expect(entries.flatMap(notes)).toEqual([]);
	});
	it('stays quick with text that’s made to take long', async () => {
		const starts = ['-----BEGIN PRIVATE KEY-----', '-----BEGIN PUBLIC KEY-----', '---- BEGIN SSH2 PUBLIC KEY ----', `PuTTY-User-Key-${'File'}-3: x`];
		for (const start of starts) expect((await readKeys([{ file: '', data: `${start}\n`.repeat(4_900_000 / (start.length + 1)) }])).entries).toEqual([]);
		// Very many whole ones are another matter.
		const { privateKey, publicKey } = generateKeyPairSync('ed25519');
		const open = publicKey.export({ type: 'spki', format: 'pem' }) as string;
		expect((await readKeys([{ file: '', data: open.repeat(3000) }])).entries).toHaveLength(3000);
		const { entries, more } = await readKeys([{ file: '', data: `${(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).repeat(60)}${await line('p256')}` }]);
		expect([entries.length, more]).toEqual([51, true]);
	});
	it('has a sample with something of each kind', async () => {
		expect((await look(await sampleKeys())).map(weightOf)).toEqual([2, 0, 3, 2, 3]);
	});
});

describe('a new key', () => {
	it('comes with its files and the same as a command', async () => {
		const made = await makeSsh('ed25519', ' anna’s\tlap\ntop ', '');
		expect(made.files.map((f) => [f.name, f.secret])).toEqual([['id_ed25519', true], ['id_ed25519.pub', false], ['id_ed25519.ppk', true]]);
		expect(made.files[1]!.text).toMatch(/^ssh-ed25519 \S+ anna’s lap top\n$/);
		expect((await readOpenssh(made.files[0]!.text)).key).toEqual((await readPpk(made.files[2]!.text)).key);
		expect(made.command).toBe("ssh-keygen -t ed25519 -C 'anna’s lap top' -f ~/.ssh/id_ed25519");
		expect(cleanComment('a\u001b[31mb')).toBe('a [31mb');
	});
});

const keygen = spawnSync('ssh-keygen', ['-?']).error === undefined;
describe.skipIf(!keygen)('the ssh-keygen command', () => {
	const folder = keygen ? mkdtempSync(join(tmpdir(), 'ssh-')) : '';
	afterAll(() => keygen && rmSync(folder, { recursive: true }));
	const run = (...args: string[]) => {
		const { stdout, stderr } = spawnSync('ssh-keygen', args, { cwd: folder, encoding: 'utf8' });
		return (stdout + stderr).trim();
	};
	const save = (name: string, text: string) => {
		writeFileSync(join(folder, name), text);
		chmodSync(join(folder, name), 0o600);
	};
	it.each(KINDS)('reads our files, and shows the same fingerprint: %s', async (kind) => {
		const key: SshKey = { secret: await makeSecret(kind), comment: 'anna@läptop' };
		for (const word of ['', 'Mango 4711']) {
			save('ours', await opensshFile(key, word));
			expect(run('-y', '-P', word, '-f', 'ours')).toBe(publicLine(key));
		}
		expect(run('-y', '-P', 'wrong', '-f', 'ours')).toContain('incorrect passphrase');
		save('ours.pub', publicLine(key));
		expect(run('-l', '-f', 'ours.pub')).toContain(await sha256Print(publicBlob(key.secret)));
	});
	it('makes files that are read here, in every form and with every cipher that fits', async () => {
		for (const [type, ...size] of [['ed25519'], ['rsa', '-b', '2048'], ['ecdsa']] as [string, ...string[]][])
			for (const options of [[], ['-N', 'abcde', '-Z', 'aes256-ctr'], ['-N', 'abcde', '-Z', 'aes128-cbc'], ['-N', 'abcde', '-Z', 'aes256-gcm@openssh.com'], ['-m', 'PKCS8'], ['-m', 'PEM', '-N', 'abcde']]) {
				if (type === 'ed25519' && options[0] === '-m') continue;
				for (const name of ['theirs', 'theirs.pub']) rmSync(join(folder, name), { force: true });
				run('-q', '-t', type, ...size, '-C', 'bob', '-f', 'theirs', ...(options.includes('-N') ? [] : ['-N', '']), ...options);
				const open = readFileSync(join(folder, 'theirs.pub'), 'utf8').trim();
				const [entry] = await look(readFileSync(join(folder, 'theirs'), 'utf8'), 'abcde');
				expect([type, options, entry!.publicLine.split(' ')[1]]).toEqual([type, options, open.split(' ')[1]]);
				expect(entry!.key).not.toBeNull();
			}
	});
	it('agrees about certificates and hidden names', async () => {
		for (const name of ['ca', 'user']) run('-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', name);
		run('-q', '-s', 'ca', '-I', 'bob on his laptop', '-n', 'bob', '-V', '20200101:20210101', 'user.pub');
		const [entry] = await look(readFileSync(join(folder, 'user-cert.pub'), 'utf8'));
		expect(run('-l', '-f', 'user-cert.pub')).toContain(entry!.fingerprint);
		expect(notes(entry!)[0]).toBe('This is a certificate for “bob on his laptop”, not only a key.');
		expect(notes(entry!)[1]).toMatch(/^It ended on 202[01]-/);
		const open = readFileSync(join(folder, 'user.pub'), 'utf8');
		save('hosts', `git.example ${open}`);
		run('-H', '-f', 'hosts');
		expect((await look(readFileSync(join(folder, 'hosts'), 'utf8')))[0]).toMatchObject({ hidden: true, isHost: true, title: '', type: 'Ed25519' });
	});
});
