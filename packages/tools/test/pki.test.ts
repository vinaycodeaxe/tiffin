import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey, generateKeyPairSync, X509Certificate, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { linkChain, readCertificates } from '../src/security/certificate';
import { write } from '../src/security/der';
import { keyFile, Locked, makeKey, pem, readKey, type KeyKind, type KeyPair } from '../src/security/pki/keys';
import { authority, issued, readNames, selfSigned, signingRequest } from '../src/security/pki/make';
import { around, limitsOf, make, readAuthority, zipOf, type Made, type Wish } from '../src/security/pki/order';
import { pfxFile } from '../src/security/pki/pfx';
import { judge, keyAndCertificate, readPieces } from '../src/security/pki/together';
import { COMPARE } from '../src/security/pki/use';
import { makeSecret, opensshFile, pemFile } from '../src/security/ssh/keys';

// Node has OpenSSL built in, so it's the second program here. Some tests also run the openssl command, where there's one.
const named = (text: string) => readNames(text).names;
const wish = (changes: Omit<Partial<Wish>, 'authority'> & { authority?: Partial<Wish['authority']> } = {}): Wish => ({
	way: 'self', kind: 'p256', names: 'localhost 127.0.0.1 ::1', days: 365, owner: {}, passphrase: '', ...changes,
	authority: { name: 'Home', days: 3650, limits: '', again: null, ...changes.authority }
});
const text = (made: Made, name: string) => made.files.find((f) => f.name === name)!.text;
const said = async (run: () => unknown) => {
	try {
		await run();
	} catch (error) {
		if (error instanceof ToolError) return renderMessage(error.detail);
		throw error;
	}
	return 'no error';
};
/** Visits a real server with a certificate, as a browser does. */
async function visit(files: { key: string; cert: string }, options: { ca?: string; servername?: string; host?: string }): Promise<number | string> {
	const server = createServer(files, (_, answer) => answer.end('ok'));
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const { port } = server.address() as { port: number };
	const result = await new Promise<number | string>((done) => {
		request({ host: '127.0.0.1', port, servername: 'localhost', agent: false, ...options }, (answer) => done(answer.resume().statusCode!)).on('error', (error: NodeJS.ErrnoException) => done(error.code === 'UNSPECIFIED' ? error.message : error.code!)).end();
	});
	server.close();
	return result;
}

describe('names', () => {
	it('takes names, addresses, whole links and ports', () => {
		expect(named('localhost, 127.0.0.1\n::1;  *.Shop.Example https://münchen.example/x?y [FE80::1]:443 nas:8443').map((n) => `${n.kind} ${n.value}`)).toEqual(['dns localhost', 'ip 127.0.0.1', 'ip ::1', 'dns *.shop.example', 'dns xn--mnchen-3ya.example', 'ip fe80::1', 'dns nas']);
		expect(named('localhost LOCALHOST 0:0:0:0:0:0:0:1 ::1')).toHaveLength(2);
	});
	it('takes an address of a page or a port with an IP address', () => {
		expect(named('https://192.168.1.10/ 192.168.1.10:443 http://10.0.0.1:8080/a?b=1 https://[fd00::1]:8443/x').map((n) => `${n.kind} ${n.value}`)).toEqual(['ip 192.168.1.10', 'ip 10.0.0.1', 'ip fd00::1']);
	});
	it('says which aren’t', () => {
		const typed = ['256.1.1.1', '1.2.3', 'a..b', '-x.y', '*', '*.com', 'a*b.c', '1::2::3', '<b>', `${'a'.repeat(64)}.de`, '10.0.0.0/8'];
		expect(readNames(typed.join('\n'))).toMatchObject({ names: [], wrong: typed });
	});
	it('takes networks where that’s allowed', () => {
		const { names, wrong } = readNames('192.168.1.77/24 fd00::/8 10.0.0.0/33 ::/129', true);
		expect(names.map((n) => Buffer.from(n.bytes!).toString('hex'))).toEqual(['c0a80100ffffff00', `fd${'0'.repeat(30)}ff${'0'.repeat(30)}`]);
		expect(wrong).toEqual(['10.0.0.0/33', '::/129']);
	});
	it('finds what an authority should be limited to', () => {
		const limits = (typed: string) => around(named(typed)).join(' ');
		expect(limits('nas.home.arpa printer.home.arpa 192.168.1.7')).toBe('home.arpa 192.168.1.0/24');
		expect(limits('nas a.b.local *.shop.example.com www.example.co.uk example.co.uk')).toBe('nas local example.com example.co.uk');
		expect(limits('127.0.0.1 ::1 10.3.4.5 172.20.1.1 8.8.8.8 fd12:3456:789a:1::1')).toBe('127.0.0.0/8 ::1 10.0.0.0/8 172.16.0.0/12 8.8.8.8 fd12:3456:789a::/48');
	});
});

describe('certificates', () => {
	const kinds: KeyKind[] = ['p256', 'p384', 'rsa2048', 'ed25519'];
	it.each(kinds)('a server with a self-signed one is accepted only by those who know it: %s', async (kind) => {
		const made = await make(wish({ kind, owner: { organisation: 'Anna’s “Tee” & Söhne', country: 'in' } }));
		const cert = text(made, 'localhost.crt');
		const read = new X509Certificate(cert);
		expect(read.subject).toBe('C=IN\nO=Anna’s “Tee” & Söhne\nCN=localhost');
		expect(read.subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1');
		expect([read.ca, read.verify(read.publicKey), read.checkPrivateKey(createPrivateKey(text(made, 'localhost.key')))]).toEqual([false, true, true]);
		expect([read.fingerprint256, read.fingerprint]).toEqual([made.fingerprints!.sha256, made.fingerprints!.sha1]);
		expect(Math.round((read.validToDate.getTime() - read.validFromDate.getTime()) / 86_400_000)).toBe(365);
		const files = { key: text(made, 'localhost.key'), cert };
		expect(await visit(files, { ca: cert })).toBe(200);
		expect(await visit(files, {})).toBe('DEPTH_ZERO_SELF_SIGNED_CERT');
		expect(await visit(files, { ca: cert, servername: 'other.example' })).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
	});

	it('an authority vouches for servers inside its limits, and for no others', async () => {
		const made = await make(wish({ way: 'authority', names: 'localhost nas.home.arpa 192.168.1.7', authority: { limits: 'localhost home.arpa 192.168.1.0/24' } }));
		expect(made.files.map((f) => [f.name, f.secret])).toEqual([['localhost.crt', false], ['localhost.key', true], ['authority.crt', false], ['authority.key', true]]);
		const [ca, key] = [text(made, 'authority.crt'), await readKey(text(made, 'authority.key'))];
		expect(await visit({ key: text(made, 'localhost.key'), cert: text(made, 'localhost.crt') }, { ca })).toBe(200);
		expect(new X509Certificate(ca).ca).toBe(true);
		expect(limitsOf(readCertificates(ca).items[0]!.der)!.map((l) => l.value)).toEqual(['localhost', 'home.arpa', '192.168.1.0/24']);
		// Somebody who has stolen its key makes certificates for other names.
		const stolen = async (names: string, servername = '') => {
			const own = await makeKey('p256');
			const cert = pem('CERTIFICATE', await issued({ key, certificate: readCertificates(ca).items[0]!.der }, own, named(names), 30));
			return visit({ key: await keyFile(own), cert }, { ca, servername });
		};
		expect(await stolen('printer.home.arpa', 'printer.home.arpa')).toBe(200);
		expect(await stolen('bank.example', 'bank.example')).toBe('permitted subtree violation');
		expect(await stolen('home.arpa.evil.example', 'home.arpa.evil.example')).toBe('permitted subtree violation');
		expect(await stolen('127.0.0.1')).toBe('permitted subtree violation');
	});
	it('limits to names alone or to addresses alone shut out the other kind', async () => {
		for (const [limit, names, servername] of [['localhost', '127.0.0.1', ''], ['127.0.0.0/8', 'localhost', 'localhost']] as const) {
			const [root, key] = [await makeKey('p256'), await makeKey('p256')];
			const certificate = await authority(root, 'Home', 10, readNames(limit, true).names);
			const cert = pem('CERTIFICATE', await issued({ key: root, certificate }, key, named(names), 10));
			expect(await visit({ key: await keyFile(key), cert }, { ca: pem('CERTIFICATE', certificate), servername })).toBe('excluded subtree violation');
		}
	});
	it('an authority for addresses alone vouches for a server that only has one', async () => {
		const made = await make(wish({ way: 'authority', names: '127.0.0.1', authority: { limits: '127.0.0.0/8' } }));
		const cert = text(made, '127.0.0.1.crt');
		expect(await visit({ key: text(made, '127.0.0.1.key'), cert }, { ca: text(made, 'authority.crt'), servername: '' })).toBe(200);
		expect([new X509Certificate(cert).subject ?? '', readCertificates(cert).items[0]!.names.map((n) => n.value)]).toEqual(['', ['127.0.0.1']]);
	});
	it('an authority that another program has numbered vouches as well', async () => {
		const root = await makeKey('p256');
		const own = await authority(root, 'Office', 30, []);
		// The same with another number for its key, as OpenSSL makes them from SHA-1. Its own signature doesn't matter to those who trust it.
		const [id, other] = [readCertificates(own).items[0]!.keyId!.replaceAll(':', '').toLowerCase(), 'ab'.repeat(20)];
		const certificate = new Uint8Array(Buffer.from(Buffer.from(own).toString('hex').replace(id, other), 'hex'));
		const key = await makeKey('p256');
		const cert = await issued({ key: root, certificate }, key, named('localhost'), 10);
		expect(readCertificates(cert).items[0]!.issuerKeyId!.replaceAll(':', '').toLowerCase()).toBe(other);
		expect(await visit({ key: await keyFile(key), cert: pem('CERTIFICATE', cert) }, { ca: pem('CERTIFICATE', certificate) })).toBe(200);
	});
	it('names the day on which the first of the two ends', async () => {
		const day = (made: Made) => Math.round((made.until! - Date.now()) / 86_400_000);
		const short = await make(wish({ way: 'authority', days: 300, authority: { days: 20, limits: 'localhost 127.0.0.1 ::1' } }));
		const again = await readAuthority([text(short, 'authority.key'), text(short, 'authority.crt')], '');
		expect([day(short), day(await make(wish({ way: 'authority', days: 300, authority: { again } }))), day(await make(wish({ days: 300 })))]).toEqual([20, 20, 300]);
	});
	it('keeps the files of a server that’s called authority apart', async () => {
		const made = await make(wish({ way: 'authority', names: 'authority' }));
		expect(made.files.map((f) => f.name)).toEqual(['server.crt', 'server.key', 'authority.crt', 'authority.key']);
		expect(Object.keys(unzipSync(await zipOf(made.files)))).toHaveLength(4);
		expect(made.commands).toContain("-CA 'authority.crt'");
	});
	it('an authority can have its key and certificate in one file', async () => {
		const made = await make(wish({ way: 'authority', names: 'nas.home.arpa', passphrase: 'abc', authority: { limits: 'home.arpa' } }));
		const both = text(made, 'authority.key') + text(made, 'authority.crt');
		expect(limitsOf((await readAuthority([both], 'abc')).certificate.der)!.map((l) => l.value)).toEqual(['home.arpa']);
		await expect(readAuthority([both], '')).rejects.toBeInstanceOf(Locked);
		expect(await said(() => readAuthority([text(made, 'authority.key')], 'abc'))).toMatch(/^Add both files/);
	});
	it('an authority from before makes more, also one with a passphrase', async () => {
		const first = await make(wish({ way: 'authority', names: 'nas.home.arpa', passphrase: 'Mango 4711', authority: { limits: 'home.arpa' } }));
		const files = [text(first, 'authority.key'), text(first, 'authority.crt')];
		await expect(readAuthority(files, '')).rejects.toBeInstanceOf(Locked);
		expect(await said(() => readAuthority(files, 'mango'))).toBe('The passphrase doesn’t fit this key.');
		const again = await readAuthority(files.reverse(), 'Mango 4711');
		const next = await make(wish({ way: 'authority', names: 'printer.home.arpa', authority: { again } }));
		expect(next.files.map((f) => f.name)).toEqual(['printer.home.arpa.crt', 'printer.home.arpa.key']);
		const cert = new X509Certificate(text(next, 'printer.home.arpa.crt'));
		expect(cert.checkIssued(new X509Certificate(files[0]!)) && cert.verify(new X509Certificate(files[0]!).publicKey)).toBe(true);
		for (const names of ['bank.example', '10.0.0.1']) expect(await said(() => make(wish({ way: 'authority', names, authority: { again } })))).toBe(`${names} isn’t among the names that the authority is limited to: home.arpa`);
		// The key of another authority, or a certificate that isn't one.
		expect(await said(() => readAuthority([files[0]!, text(next, 'printer.home.arpa.key')], ''))).toMatch(/^Add both files/);
		expect(await said(() => readAuthority([text(next, 'printer.home.arpa.crt'), text(next, 'printer.home.arpa.key')], ''))).toMatch(/^Add both files/);
	});

	it('requests are signed and ask for all names', async () => {
		const made = await make(wish({ way: 'request', names: 'example.com www.example.com', owner: { organisation: 'Tea', town: 'Pune', state: 'Maharashtra', country: 'IN' } }));
		const { items } = readCertificates(text(made, 'example.com.csr'));
		expect(items[0]).toMatchObject({ kind: 'request', names: [{ value: 'example.com' }, { value: 'www.example.com' }] });
		expect((await linkChain(items, Date.now())).links[0]!.signed).toBe(true);
		expect(items[0]!.key.der).toEqual(new Uint8Array(createPublicKey(text(made, 'example.com.key')).export({ type: 'spki', format: 'der' })));
		expect(made.fingerprints).toBeNull();
	});
	it('a name that’s too long for the subject is still in the list', async () => {
		const long = `${'a'.repeat(60)}.${'b'.repeat(60)}.example`;
		const read = new X509Certificate(pem('CERTIFICATE', await selfSigned(await makeKey('p256'), named(long), 5)));
		expect([read.subject ?? '', read.subjectAltName]).toEqual(['', `DNS:${long}`]);
	});
	it('says what’s wrong', async () => {
		for (const [changes, message] of [
			[{ names: ' ' }, 'Enter at least one name or IP address.'],
			[{ names: 'localhost a..b <x>' }, 'These aren’t names or IP addresses: a..b, <x>'],
			[{ names: Array.from({ length: 101 }, (_, i) => `a${i}.test`).join(' ') }, 'Up to 100 names fit into one certificate here.'],
			[{ days: 826 }, 'Enter 1 to 825 days.'], [{ days: 1.5 }, 'Enter 1 to 825 days.'], [{ days: null as never }, 'Enter 1 to 825 days.'],
			[{ passphrase: 'Grüße' }, 'Use only letters from A to Z, digits and signs in the passphrase. Other programs read the rest in different ways.'],
			[{ owner: { country: 'India' } }, 'Write the country with two letters, such as IN or DE.'],
			[{ way: 'authority' as const, names: 'nas.local', authority: { limits: 'home.arpa' } }, 'nas.local isn’t among the names that the authority is limited to: home.arpa']
		] as const) expect(await said(() => make(wish(changes)))).toBe(message);
	});
	it('packs all files in a ZIP, with names that are safe', async () => {
		const made = await make(wish({ names: '*.home.arpa' }));
		const files = unzipSync(await zipOf(made.files));
		expect(Object.keys(files)).toEqual(['wildcard.home.arpa.crt', 'wildcard.home.arpa.key']);
		expect(Buffer.from(files['wildcard.home.arpa.key']!).toString()).toBe(text(made, 'wildcard.home.arpa.key'));
		expect((await make(wish({ names: '::1' }))).files[0]!.name).toBe('1.crt');
	});
});

describe('private keys', () => {
	const open = (key: KeyObject) => new Uint8Array(createPublicKey(key).export({ type: 'spki', format: 'der' }));
	const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
	it('OpenSSL opens one with a passphrase', async () => {
		const key = await makeKey('p256');
		const file = await keyFile(key, 'Mango 4711 "$\'\\');
		expect(file).toMatch(/^-----BEGIN ENCRYPTED PRIVATE KEY-----\n/);
		expect(createPrivateKey({ key: file, passphrase: 'Mango 4711 "$\'\\' }).equals(createPrivateKey(await keyFile(key)))).toBe(true);
		expect(() => createPrivateKey({ key: file, passphrase: 'mango' })).toThrow();
	});
	it('reads the forms that other programs write', async () => {
		const ec = (['P-256', 'P-384', 'P-521'] as const).map((namedCurve) => generateKeyPairSync('ec', { namedCurve }).privateKey);
		const ed = generateKeyPairSync('ed25519').privateKey;
		const forms: [KeyObject, string | Buffer, string?][] = [
			[rsa, rsa.export({ type: 'pkcs1', format: 'pem' })],
			...[rsa, ...ec, ed].map((k): [KeyObject, string | Buffer] => [k, k.export({ type: 'pkcs8', format: 'pem' })]),
			...ec.map((k): [KeyObject, string | Buffer] => [k, k.export({ type: 'sec1', format: 'pem' })]),
			[rsa, rsa.export({ type: 'pkcs8', format: 'der' })], [ec[0]!, ec[0]!.export({ type: 'sec1', format: 'der' })],
			[rsa, rsa.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'a b' }), 'a b'],
			// "Proc-Type: 4,ENCRYPTED", as older programs write it.
			[rsa, rsa.export({ type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'a b' }), 'a b']
		];
		for (const [key, file, passphrase] of forms) expect((await readKey(typeof file === 'string' ? file : new Uint8Array(file), passphrase)).public).toEqual(open(key));
	});
	it('finds the public half where a key doesn’t have it', async () => {
		for (const [curve, id] of [['P-256', '1.2.840.10045.3.1.7'], ['P-384', '1.3.132.0.34'], ['P-521', '1.3.132.0.35']] as const) {
			const key = generateKeyPairSync('ec', { namedCurve: curve }).privateKey;
			const secret = Buffer.from((key.export({ format: 'jwk' }) as { d: string }).d, 'base64url');
			const bare = write.sequence(write.integer(0), write.sequence(write.oid('1.2.840.10045.2.1'), write.oid(id)), write.octets(write.sequence(write.integer(1), write.octets(secret))));
			expect((await readKey(bare)).public).toEqual(open(key));
		}
	});
	it('says what’s wrong with one', async () => {
		const locked = rsa.export({ type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'a b' }) as string;
		const plain = rsa.export({ type: 'pkcs8', format: 'pem' }) as string;
		expect(await said(() => readKey(locked))).toBe('This key has a passphrase. Enter it to go on.');
		expect(await said(() => readKey(locked, 'x'))).toBe('The passphrase doesn’t fit this key.');
		for (const broken of ['', plain.slice(0, 900), plain.replace(/\n.{20}/, '\n'), plain.replace('MII', 'AII')]) expect(await said(() => readKey(broken))).toBe('This private key is damaged or cut short. Copy the whole block again.');
		const dsa = generateKeyPairSync('dsa', { modulusLength: 1024, divisorLength: 160 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
		expect(await said(() => readKey(dsa))).toBe('This kind of private key can’t be used here. RSA, ECDSA and Ed25519 keys work.');
	});
	it('opens one in OpenSSH’s own form', async () => {
		for (const kind of ['ed25519', 'p256', 'rsa3072'] as const) {
			const secret = await makeSecret(kind);
			for (const word of ['', 'abc']) expect((await readKey(await opensshFile({ secret, comment: 'x' }, word, 4), word)).public).toEqual(open(createPrivateKey(await pemFile({ secret, comment: '' }))));
			await expect(readKey(await opensshFile({ secret, comment: 'x' }, 'abc', 4))).rejects.toBeInstanceOf(Locked);
		}
	});
	it('ends at once for one that’s made to take long', async () => {
		const long = write.sequence(write.integer(0), write.sequence(write.oid('1.2.840.10045.2.1'), write.oid('1.2.840.10045.3.1.7')), write.octets(write.sequence(write.integer(1), write.octets(new Uint8Array(100_000).fill(255)))));
		expect(await said(() => readKey(long))).toMatch(/^This private key is damaged/);
		const many = '-----BEGIN PRIVATE KEY-----\n'.repeat(70_000);
		for (const tail of ['', '-----END PRIVATE KEY-----', '-----END RSA PRIVATE KEY-----']) expect(await said(() => readKey(many + tail))).toMatch(/^This private key is damaged/);
		// One that was cut short doesn't take the next one with it.
		const whole = await keyFile(await makeKey('p256'));
		expect(await readKey(`-----BEGIN PRIVATE KEY-----\nMIGH\n${whole}`)).toEqual(await readKey(whole));
		expect(await readPieces([{ file: 'a', data: many + whole }], '')).toHaveLength(1);
	}, 20_000);
	it('ends for any bytes', async () => {
		const key = new Uint8Array(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'der' }));
		for (let i = 0; i < 400; i++) {
			const bytes = key.slice(0, i % 3 ? undefined : (i * 7) % key.length);
			if (bytes.length) bytes[(i * 31) % bytes.length]! ^= 1 << i % 8;
			await said(() => readKey(bytes));
		}
		// A file that asks for more rounds than a device could do.
		const slow = write.sequence(write.sequence(write.oid('1.2.840.113549.1.5.13'), write.sequence(
			write.sequence(write.oid('1.2.840.113549.1.5.12'), write.sequence(write.octets(new Uint8Array(8)), write.integer(4_000_000_000))),
			write.sequence(write.oid('2.16.840.1.101.3.4.1.42'), write.octets(new Uint8Array(16)))
		)), write.octets(new Uint8Array(32)));
		expect(await said(() => readKey(slow, 'x'))).toMatch(/^This private key is damaged/);
	});
});

describe('.pfx files', () => {
	it('OpenSSL opens one with its password only', async () => {
		const made = await make(wish({ way: 'authority', authority: { limits: 'localhost 127.0.0.1 ::1' } }));
		const pfx = Buffer.from(await pfxFile(made.key, made.certificates, 'Mango 4711', 'localhost'));
		expect(() => createSecureContext({ pfx, passphrase: 'Mango 4711' })).not.toThrow();
		expect(() => createSecureContext({ pfx, passphrase: 'mango' })).toThrow(/mac verify failure/);
		expect(await visit({ pfx, passphrase: 'Mango 4711' } as never, { ca: text(made, 'authority.crt') })).toBe(200);
	});
});

describe('what belongs together', () => {
	it('compares keys, requests and certificates', async () => {
		const [key, other, root] = [await makeKey('p256'), await makeKey('p256'), await makeKey('p256')];
		const names = named('example.com');
		const ca = await authority(root, 'Home', 10, []);
		const own = pem('CERTIFICATE', await issued({ key: root, certificate: ca }, key, names, 10));
		const [secret, chain, csr] = [await keyFile(key), own + pem('CERTIFICATE', ca), pem('CERTIFICATE REQUEST', await signingRequest(key, names))];
		const verdict = async (inputs: (string | Uint8Array)[], passphrase = '') => judge(await readPieces(inputs.map((data, i) => ({ file: `${i}`, data })), passphrase));
		expect(await verdict([secret, chain])).toBe('all');
		expect(await verdict([`Hello,\n${secret}${csr}${own}`])).toBe('all');
		expect(await verdict([new Uint8Array(key.private), new Uint8Array(Buffer.from(own.replace(/-----.*-----|\n/g, ''), 'base64'))])).toBe('all');
		expect(await verdict([await keyFile(other), chain])).toBe('none');
		expect(await verdict([await keyFile(other), secret, csr])).toBe('some');
		expect(await verdict([secret])).toBe('alone');
		expect(await verdict([pem('CERTIFICATE', ca), await keyFile(root)])).toBe('all');
		const locked = await readPieces([{ file: 'a.key', data: await keyFile(key, 'abc') }], '');
		expect(locked).toMatchObject([{ kind: 'key', locked: true, id: '' }]);
		expect(await verdict([await keyFile(key, 'abc'), own], 'abc')).toBe('all');
		expect(await said(() => verdict(['hello']))).toMatch(/^No certificate found/);
		// What an authority has sent, with the key that was made for it, as one file.
		const pieces = await readPieces([{ file: 'ca.crt', data: pem('CERTIFICATE', ca) + own }, { file: 'a.key', data: secret }], '');
		const both = keyAndCertificate(pieces)!;
		expect([both.title, both.certificates.map((c) => new X509Certificate(c).subject)]).toEqual(['example.com', ['CN=example.com', 'CN=Home']]);
		const pfx = Buffer.from(await pfxFile(both.key, both.certificates, 'x', both.title));
		expect(() => createSecureContext({ pfx, passphrase: 'x' })).not.toThrow();
		expect(keyAndCertificate(await readPieces([{ file: '', data: chain + (await keyFile(other)) }], ''))).toBeNull();
	});
});

const openssl = process.platform !== 'win32' && spawnSync('openssl', ['version']).status === 0;
describe.skipIf(!openssl)('the openssl command', () => {
	const folder = openssl ? mkdtempSync(join(tmpdir(), 'pki-')) : '';
	afterAll(() => openssl && rmSync(folder, { recursive: true }));
	const shell = (script: string) => {
		const { status, stdout, stderr } = spawnSync('sh', ['-e', '-c', script], { cwd: folder, encoding: 'utf8' });
		return { status, out: stdout + (status ? stderr : '') };
	};
	/** All that the two should have in common. */
	const facts = (file: string) => readCertificates(file).items.map((c) => ({
		kind: c.kind, subject: c.subject, names: c.names, ca: c.ca, path: c.pathLength, uses: c.uses, purposes: c.purposes, key: [c.key.type, c.key.bits, c.key.curve], signature: [c.signature.scheme, c.signature.hash],
		days: c.to && Math.round((c.to - c.from!) / 86_400_000), others: c.others, keyId: !!c.keyId
	}));
	it.each([['self', 'localhost *.shop.home.arpa 192.168.1.7 ::1'], ['request', 'localhost *.shop.home.arpa 192.168.1.7 ::1'], ['authority', 'localhost *.shop.home.arpa 192.168.1.7 ::1'], ['authority', '192.168.1.7']] as const)('makes the same with the commands that are shown: %s for %s', async (way, names) => {
		const made = await make(wish({ way, names, owner: { organisation: `Anna's "Tee" & Söhne / Co+`, town: 'Köln', country: 'de' }, authority: { limits: 'localhost home.arpa 192.168.1.0/24 ::1' } }));
		expect(shell(made.commands)).toMatchObject({ status: 0 });
		for (const { name } of made.files.filter((f) => !f.secret)) {
			const theirs = facts(readFileSync(join(folder, name), 'utf8'));
			expect(theirs).toEqual(facts(text(made, name)).slice(0, 1));
		}
	});
	it('accepts what an authority that it has made itself vouches for here', async () => {
		const made = await make(wish({ way: 'authority', names: '192.168.1.7', authority: { limits: '192.168.1.0/24' } }));
		shell(made.commands);
		const again = await readAuthority(['authority.key', 'authority.crt'].map((name) => readFileSync(join(folder, name), 'utf8')), '');
		for (const names of ['192.168.1.9', '192.168.1.9 192.168.1.10']) {
			const next = await make(wish({ way: 'authority', names, authority: { again } }));
			writeFileSync(join(folder, 'next.crt'), text(next, '192.168.1.9.crt'));
			expect(shell('openssl verify -CAfile authority.crt next.crt').out).toBe('next.crt: OK\n');
			expect(await visit({ key: text(next, '192.168.1.9.key'), cert: text(next, '192.168.1.9.crt') }, { ca: readFileSync(join(folder, 'authority.crt'), 'utf8') })).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
		}
	});
	it('reads keys with their curve written out, as on a Mac', async () => {
		for (const [curve, size] of [['prime256v1', 32], ['secp384r1', 48], ['secp521r1', 66]] as const) {
			expect(shell(`openssl ecparam -name ${curve} -genkey -noout -param_enc explicit -out e.pem; openssl pkey -in e.pem -out e8.pem; openssl ec -in e.pem -pubout -outform DER -out e.pub 2>&1`).status).toBe(0);
			const point = readFileSync(join(folder, 'e.pub')).subarray(-1 - 2 * size);
			for (const name of ['e.pem', 'e8.pem']) {
				const file = readFileSync(join(folder, name), 'utf8');
				expect(file.length).toBeGreaterThan(400);
				const key = await readKey(file);
				expect(key.public).toHaveLength({ 32: 91, 48: 120, 66: 158 }[size]);
				expect(Buffer.from(key.public).subarray(-1 - 2 * size)).toEqual(point);
				expect(createPublicKey(createPrivateKey(await keyFile(key))).export({ type: 'spki', format: 'der' })).toEqual(Buffer.from(key.public));
			}
		}
	});
	it('accepts the files, and compares them as the page does', async () => {
		const made = await make(wish({ way: 'authority', authority: { limits: 'localhost 127.0.0.1 ::1' } }));
		const request = await make(wish({ way: 'request' }));
		for (const f of [...made.files, { name: 'server.csr', text: text(request, 'localhost.csr') }, { name: 'server.key', text: text(request, 'localhost.key') }, { name: 'server.crt', text: pem('CERTIFICATE', await selfSigned(await readKey(text(request, 'localhost.key')), named('localhost'), 9)) }]) writeFileSync(join(folder, f.name), f.text);
		expect(shell('openssl verify -CAfile authority.crt localhost.crt').out).toBe('localhost.crt: OK\n');
		expect(shell('openssl req -in server.csr -verify -noout 2>&1').out).toMatch(/verify OK/i);
		const lines = shell(COMPARE).out.trim().split('\n');
		expect(lines).toHaveLength(3);
		expect(new Set(lines).size).toBe(1);
	});
});
