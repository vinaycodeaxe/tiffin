import { createPrivateKey, createSign, generateKeyPairSync, sign as nodeSign, X509Certificate, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { concerns, coversName, fingerprints, linkChain, nameLine, pemOf, periodOf, readAll, readCertificates, titleOf, visible } from '../src/security/certificate';

// ── A small certificate writer, so odd certificates can be made on the spot ──

type Bytes = Uint8Array | string | Bytes[];
const flat = (part: Bytes): Buffer => (Array.isArray(part) ? Buffer.concat(part.map(flat)) : Buffer.from(part as string));
const der = (tag: number, ...parts: Bytes[]): Buffer => {
	const body = flat(parts);
	const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
	return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts: Bytes[]) => der(0x30, ...parts);
const int = (n: number | Buffer) => der(2, typeof n === 'number' ? Buffer.from(n < 128 ? [n] : [n >> 8, n & 255]) : n);
const oid = (id: string) => {
	const [a, b, ...rest] = id.split('.').map(Number);
	return der(6, Buffer.from([a! * 40 + b!, ...rest].flatMap((n) => {
		const out = [n & 127];
		for (n = Math.floor(n / 128); n; n = Math.floor(n / 128)) out.unshift((n & 127) | 128);
		return out;
	})));
};
const name = (...parts: [id: string, value: string | Buffer, tag?: number][]) => seq(...parts.map(([id, value, tag = 12]) => der(0x31, seq(oid(id), der(tag, value)))));
const cn = (value: string | Buffer, tag?: number) => name(['2.5.4.3', value, tag]);
const ext = (id: string, value: Bytes, critical = false) => seq(oid(id), critical ? der(1, Buffer.from([255])) : [], der(4, value));
const san = (...names: [tag: number, value: Bytes][]) => ext('2.5.29.17', seq(...names.map(([tag, value]) => der(tag, value))));
const dns = (...names: string[]) => san(...names.map((n): [number, string] => [0x82, n]));
const authority = (pathLength?: number) => ext('2.5.29.19', seq(der(1, Buffer.from([255])), pathLength === undefined ? [] : int(pathLength)), true);
const utc = (value: string) => der(23, value);

const ALG = { sha256: '1.2.840.10045.4.3.2', sha384: '1.2.840.10045.4.3.3', sha1: '1.2.840.10045.4.1' };
const ec = (curve = 'prime256v1') => generateKeyPairSync('ec', { namedCurve: curve });
type Pair = { publicKey: KeyObject; privateKey: KeyObject };
const keys: Pair = ec();
const spki = (key: KeyObject) => key.export({ type: 'spki', format: 'der' });
/** What xxd, hexdump -C, hexdump, xxd -e and od print. */
const dumps = (data: Buffer) => {
	const words = (hex: string, size: number) => hex.match(new RegExp(`.{1,${size * 2}}`, 'g'))!.map((word) => word.match(/../g)!.reverse().join(''));
	return ([
		(at, hex, text) => `${at}: ${hex.replace(/.{4}/g, '$& ')} ${text}`,
		(at, hex, text) => `${at}  ${hex.replace(/../g, '$& ')} |${text}|`,
		(at, hex) => `${at.slice(1)} ${words(hex, 2).join(' ')}`,
		(at, hex, text) => `${at}: ${words(hex, 4).join(' ')}   ${text}`,
		(at, hex) => `${parseInt(at, 16).toString(8).padStart(7, '0')} ${words(hex, 2).map((word) => parseInt(word, 16).toString(8).padStart(6, '0')).join(' ')}`
	] as ((at: string, hex: string, text: string) => string)[]).map((line) =>
		Array.from({ length: Math.ceil(data.length / 16) }, (_, i) => {
			const part = data.subarray(i * 16, i * 16 + 16);
			return line((i * 16).toString(16).padStart(8, '0'), part.toString('hex'), part.toString('latin1').replace(/[^ -~]/g, '.'));
		}).join('\n')
	);
};

interface Spec {
	subject?: Buffer;
	issuer?: Buffer;
	from?: Buffer;
	to?: Buffer;
	key?: Pair;
	by?: Pair;
	hash?: keyof typeof ALG;
	extensions?: Buffer[];
	serial?: Buffer;
	version?: number;
}
function make(spec: Spec = {}): Buffer {
	const { subject = cn('example.com'), key = keys, by = key, hash = 'sha256', extensions = [dns('example.com')], version = 3 } = spec;
	const algorithm = seq(oid(ALG[hash]));
	const tbs = seq(
		version > 1 ? der(0xa0, int(version - 1)) : [], int(spec.serial ?? 1), algorithm, spec.issuer ?? subject,
		seq(spec.from ?? utc('260101000000Z'), spec.to ?? utc('270101000000Z')), subject, spki(key.publicKey), extensions.length ? der(0xa3, seq(...extensions)) : []
	);
	return seq(tbs, algorithm, der(3, Buffer.from([0]), createSign(hash).update(tbs).sign(by.privateKey)));
}
function makeRequest(subject: Buffer, attributes: Buffer[], key = keys): Buffer {
	const info = seq(int(0), subject, spki(key.publicKey), der(0xa0, ...attributes));
	return seq(info, seq(oid(ALG.sha256)), der(3, Buffer.from([0]), createSign('sha256').update(info).sign(key.privateKey)));
}
const pem = (bytes: Buffer, label = 'CERTIFICATE') => `-----BEGIN ${label}-----\n${bytes.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END ${label}-----\n`;
const one = (bytes: Buffer) => readCertificates(new Uint8Array(bytes)).items[0]!;
const said = (bytes: Buffer) => concerns(one(bytes)).map((m) => renderMessage(m)).join('\n');
const NOW = Date.UTC(2026, 5, 15);

describe('SSL certificate decoder', () => {
	it('reads names, dates, keys, uses and fingerprints as Node does', async () => {
		const bytes = make({
			subject: name(['2.5.4.6', 'IN', 19], ['2.5.4.10', 'Tiffin, "Test" Co'], ['2.5.4.3', 'example.com'], ['1.2.3.4', 'odd']),
			serial: Buffer.from('00f1e2d3c4', 'hex'),
			extensions: [
				san([0x82, '*.example.com'], [0x82, 'example.com'], [0x87, Buffer.from([192, 0, 2, 7])], [0x87, Buffer.from('20010db8000000000000000000000001', 'hex')], [0x81, 'hi@example.com'], [0x86, 'https://example.com/id'], [0xa0, [oid('1.3.6.1.4.1.311.20.2.3'), der(0xa0, der(12, 'asha@corp'))]], [0xa4, cn('Directory')]),
				ext('2.5.29.15', der(3, Buffer.from([5, 0b10100000])), true),
				ext('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.1'), oid('1.3.6.1.5.5.7.3.2'), oid('1.2.3'))),
				ext('2.5.29.14', der(4, Buffer.from('a1b2', 'hex'))),
				ext('2.5.29.32', seq(seq(oid('2.23.140.1.2.1')), seq(oid('1.2.3.4')))),
				ext('1.3.6.1.5.5.7.1.1', seq(seq(oid('1.3.6.1.5.5.7.48.1'), der(0x86, 'http://ocsp.example')), seq(oid('1.3.6.1.5.5.7.48.2'), der(0x86, 'http://ca.example/a.crt')))),
				ext('2.5.29.31', seq(seq(der(0xa0, der(0xa0, der(0x86, 'http://crl.example/a.crl')))))),
				ext('1.3.6.1.4.1.11129.2.4.2', der(4, Buffer.from([0, 8, 0, 2, 1, 1, 0, 2, 1, 1]))),
				ext('1.3.6.1.5.5.7.1.24', seq(int(5))),
				ext('1.2.3.4.5', Buffer.from([5, 0]))
			]
		});
		const item = one(bytes);
		const node = new X509Certificate(bytes);
		expect(item).toMatchObject({
			kind: 'certificate', version: 3, from: Date.UTC(2026, 0, 1), to: Date.UTC(2027, 0, 1), ca: null, keyId: 'A1:B2', logs: 2, mustStaple: true,
			key: { type: 'EC', bits: 256, curve: 'P-256' }, signature: { scheme: 'ECDSA', hash: 'SHA-256' },
			uses: ['Digital signature', 'Encrypting keys'], purposes: ['Website or server', 'Signing in as a client', '1.2.3'], checks: ['Control of the domain (DV)', '1.2.3.4'],
			ocsp: ['http://ocsp.example'], issuerUrls: ['http://ca.example/a.crt'], crl: ['http://crl.example/a.crl'], others: [{ oid: '1.2.3.4.5', critical: false, size: 2 }]
		});
		expect(nameLine(item.subject)).toBe('1.2.3.4=odd, CN=example.com, O=Tiffin\\, \\"Test\\" Co, C=IN');
		expect(item.names).toEqual([
			{ kind: 'dns', value: '*.example.com' }, { kind: 'dns', value: 'example.com' }, { kind: 'ip', value: '192.0.2.7' }, { kind: 'ip', value: '2001:db8::1' }, { kind: 'email', value: 'hi@example.com' },
			{ kind: 'uri', value: 'https://example.com/id' }, { kind: 'other', value: 'asha@corp' }, { kind: 'other', value: 'CN=Directory' }
		]);
		expect(titleOf(item)).toBe('example.com');
		const prints = await fingerprints(item);
		expect(prints.sha256).toBe(node.fingerprint256);
		expect(prints.sha1).toBe(node.fingerprint);
		expect(Buffer.from(item.serial).toString('hex')).toBe('00f1e2d3c4');
		expect(new X509Certificate(pemOf(item)).raw.equals(bytes)).toBe(true);
	});

	it('names every common key', () => {
		const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
		expect(one(make({ key: rsa, by: keys })).key).toMatchObject({ type: 'RSA', bits: 2048, exponent: '65537' });
		expect(one(make({ key: ec('secp384r1'), by: keys })).key).toMatchObject({ curve: 'P-384', bits: 384 });
		expect(one(make({ key: ec('secp256k1'), by: keys })).key).toMatchObject({ curve: 'secp256k1' });
		expect(one(make({ key: generateKeyPairSync('ed25519'), by: keys })).key).toMatchObject({ type: 'Ed25519', bits: null });
	});

	it('reads two- and four-digit years, offsets and dates without an end', () => {
		const from = (value: Buffer) => one(make({ from: value })).from;
		expect(from(utc('491231235959Z'))).toBe(Date.UTC(2049, 11, 31, 23, 59, 59));
		expect(from(utc('500101000000Z'))).toBe(Date.UTC(1950, 0, 1));
		expect(from(utc('2601010000Z'))).toBe(Date.UTC(2026, 0, 1));
		expect(from(utc('260101053000+0530'))).toBe(Date.UTC(2026, 0, 1));
		expect(from(der(24, '20500101000000.5Z'))).toBe(Date.UTC(2050, 0, 1));
		expect(one(make({ to: der(24, '99991231235959Z') })).to).toBe(Date.UTC(9999, 11, 31, 23, 59, 59));
		for (const bad of [utc('261301000000Z'), utc('nonsense'), der(24, '260101000000Z')]) expect(from(bad)).toBeNull();
		expect(said(make({ from: utc('261301000000Z') }))).toContain('can’t be read');
	});

	it('says whether a certificate is current, to the millisecond', () => {
		const dates = { from: Date.UTC(2026, 0, 1), to: Date.UTC(2027, 0, 1) };
		expect(periodOf(dates, dates.from - 1)).toEqual({ state: 'future', days: 1 });
		expect(periodOf(dates, dates.from).state).toBe('valid');
		expect(periodOf(dates, NOW)).toEqual({ state: 'valid', days: 200 });
		expect(periodOf(dates, dates.to - 13 * 86_400_000)).toEqual({ state: 'soon', days: 13 });
		expect(periodOf(dates, dates.to).state).toBe('soon');
		expect(periodOf(dates, dates.to + 1)).toEqual({ state: 'expired', days: 0 });
		expect(periodOf({ from: null, to: 1 }, NOW).state).toBe('unknown');
	});

	it('orders a shuffled chain and checks every signature', async () => {
		const [rootKey, middleKey, leafKey] = [ec('secp384r1'), ec(), ec()];
		const [rootName, middleName] = [cn('Test Root'), cn('Test Middle')];
		const root = make({ subject: rootName, key: rootKey, hash: 'sha384', extensions: [authority()] });
		const middle = make({ subject: middleName, issuer: rootName, key: middleKey, by: rootKey, hash: 'sha384', extensions: [authority(0)] });
		const leaf = make({ issuer: middleName, key: leafKey, by: middleKey });
		const { items } = readCertificates([root, leaf, middle].map((c) => pem(c)).join('some text\n'));
		expect(await linkChain(items)).toEqual({ links: [{ issuer: 0, signed: true }, { issuer: 2, signed: true }, { issuer: 0, signed: true }], order: [1, 2, 0] });
		expect(items[2]).toMatchObject({ ca: true, pathLength: 0 });

		// Same names, but a different key made the signature.
		const forged = make({ issuer: middleName, key: leafKey, by: ec() });
		const chain = await linkChain(readCertificates(pem(forged) + pem(middle)).items);
		expect(chain.links[0]).toEqual({ issuer: 1, signed: false });
		// A second certificate with the same name and the right key is preferred.
		const other = make({ subject: middleName, issuer: rootName, key: ec(), by: rootKey, hash: 'sha384', extensions: [authority()] });
		expect((await linkChain(readCertificates(pem(leaf) + pem(other) + pem(middle)).items)).links[0]).toEqual({ issuer: 2, signed: true });
		// Unrelated certificates don't make a chain.
		expect((await linkChain(readCertificates(pem(root) + pem(make())).items)).order).toBeNull();
	});

	it('finds an issuer whose name is written in another way', async () => {
		const issuerKey = ec();
		const stored = make({ subject: cn('Tiffin CA'), key: issuerKey, extensions: [authority()] });
		for (const [written, wanted] of [
			[cn('Tiffin CA', 19), true], [cn(Buffer.from('Tiffin CA', 'utf16le').swap16(), 30), true], [cn(' TIFFIN  ca'), true],
			[cn('TiffinCA'), false], [cn('Tiffin CB'), false], [name(['2.5.4.10', 'Tiffin CA']), false]
		] as const) {
			const site = make({ issuer: written, by: issuerKey });
			expect(new X509Certificate(site).checkIssued(new X509Certificate(stored))).toBe(wanted);
			const { links, order } = await linkChain(readCertificates(pem(site) + pem(stored)).items);
			expect(links[0]).toEqual(wanted ? { issuer: 1, signed: true } : { issuer: null, signed: null });
			expect(order).toEqual(wanted ? [0, 1] : null);
		}
	});

	it('doesn’t take a certificate for its own issuer only because they share a name', async () => {
		const ids = (own: string, issuer: string) => [ext('2.5.29.14', der(4, own)), ext('2.5.29.35', seq(der(0x80, issuer)))];
		const site = (issuer: string) => make({ subject: cn('localhost'), by: ec(), hash: 'sha1', extensions: [dns('localhost'), ...ids('AB', issuer)] });
		expect((await linkChain([one(site('CD'))])).links).toEqual([{ issuer: null, signed: null }]);
		expect(said(site('CD'))).toContain('SHA-1, which is broken');
		expect((await linkChain([one(site('AB'))])).links).toEqual([{ issuer: 0, signed: false }]);
	});

	it('puts an authority that’s here in two forms in the chain once', async () => {
		const [oldKey, rootKey, middleKey] = [ec(), ec(), ec()];
		const [old, root, middle] = [cn('Old root'), cn('Root'), cn('Middle')];
		const ca = { extensions: [authority()] };
		const over = { to: utc('260601000000Z') };
		const all: Record<string, Buffer> = {
			site: make({ issuer: middle, by: middleKey }), renewed: make({ issuer: middle, by: middleKey, serial: Buffer.from([2]) }),
			middle: make({ ...ca, subject: middle, issuer: root, key: middleKey, by: rootKey }), middleOver: make({ ...ca, ...over, subject: middle, issuer: root, key: middleKey, by: rootKey }),
			root: make({ ...ca, subject: root, key: rootKey }), cross: make({ ...ca, subject: root, issuer: old, key: rootKey, by: oldKey }),
			crossOver: make({ ...ca, ...over, subject: root, issuer: old, key: rootKey, by: oldKey }), forged: make({ ...ca, subject: root, issuer: old, key: rootKey, by: keys }),
			old: make({ ...ca, subject: old, key: oldKey }), oldOver: make({ ...ca, ...over, subject: old, key: oldKey })
		};
		for (const [input, wanted] of [
			['site middle root cross', 'site middle cross'], ['cross root middle site', 'site middle cross'], ['site middle root cross old', 'site middle cross old'], ['site middleOver middle root', 'site middle root'],
			// Servers can't use one that has expired or isn't really signed, or that leads to such a one.
			['site middle crossOver root', 'site middle root'], ['site middle crossOver root old', 'site middle root'], ['site middle forged root old', 'site middle root'], ['site middle cross root oldOver', 'site middle root'],
			// Which of two sites it's for isn't known, and an older root alone belongs to nothing.
			['site renewed middle root', undefined], ['site middle root old', undefined]
		] as const) {
			const names = input.split(' ');
			const { order } = await linkChain(readCertificates(names.map((n) => pem(all[n]!)).join('')).items, NOW);
			expect(order?.map((i) => names[i]).join(' '), input).toBe(wanted);
		}
	});

	it('checks RSA, RSA-PSS and Ed25519 signatures', async () => {
		const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
		const ed = generateKeyPairSync('ed25519');
		const build = (algorithm: Buffer, key: Pair, sign: (tbs: Buffer) => Buffer) => {
			const tbs = seq(der(0xa0, int(2)), int(1), algorithm, cn('x'), seq(utc('260101000000Z'), utc('270101000000Z')), cn('x'), spki(key.publicKey));
			return seq(tbs, algorithm, der(3, Buffer.from([0]), sign(tbs)));
		};
		const sha256 = seq(oid('2.16.840.1.101.3.4.2.1'), der(5));
		const pss = seq(oid('1.2.840.113549.1.1.10'), seq(der(0xa0, sha256), der(0xa1, seq(oid('1.2.840.113549.1.1.8'), sha256)), der(0xa2, int(32))));
		const all = [
			build(seq(oid('1.2.840.113549.1.1.11'), der(5)), rsa, (tbs) => createSign('sha256').update(tbs).sign(rsa.privateKey)),
			build(pss, rsa, (tbs) => nodeSign('sha256', tbs, { key: rsa.privateKey, padding: 6, saltLength: 32 })),
			build(seq(oid('1.3.101.112')), ed, (tbs) => nodeSign(null, tbs, ed.privateKey))
		];
		for (const bytes of all) {
			const item = one(bytes);
			expect((await linkChain([item])).links[0], item.signature.scheme).toEqual({ issuer: 0, signed: true });
			const changed = Buffer.from(bytes);
			changed[changed.length - 3]! ^= 1;
			expect((await linkChain([one(changed)])).links[0]!.signed).toBe(false);
		}
		expect(one(all[1]!).signature).toMatchObject({ scheme: 'RSA-PSS', hash: 'SHA-256', salt: 32 });
	});

	it('never calls a signature valid that OpenSSL refuses, nor one wrong that it accepts', async () => {
		const algorithm = (id: string, ...rest: Bytes[]) => seq(oid(id), ...rest);
		const [sha256, sha384, rsa256] = [algorithm(ALG.sha256), algorithm(ALG.sha384), algorithm('1.2.840.113549.1.1.11', der(5))];
		const build = (inner: Buffer, sign: (tbs: Buffer) => Buffer, { outer = inner, key = spki(keys.publicKey), unused = 0 }: { outer?: Buffer; key?: Buffer; unused?: number } = {}) => {
			const tbs = seq(der(0xa0, int(2)), int(1), inner, cn('x'), seq(utc('260101000000Z'), utc('270101000000Z')), cn('x'), key);
			return seq(tbs, outer, der(3, Buffer.from([unused]), sign(tbs)));
		};
		const sign = (tbs: Buffer) => createSign('sha256').update(tbs).sign(keys.privateKey);
		const numbers = (signature: Buffer) => [signature.subarray(4, 4 + signature[3]!), signature.subarray(6 + signature[3]!)] as [Buffer, Buffer];
		/** The first number needs its leading zero. Without it, it's negative. */
		const negative = (tbs: Buffer): Buffer => {
			const [r, s] = numbers(sign(tbs));
			return r[0] === 0 ? seq(int(r.subarray(1)), int(s)) : negative(tbs);
		};
		const again = (change: (r: Buffer, s: Buffer) => Bytes[]) => (tbs: Buffer) => seq(...change(...numbers(sign(tbs))));
		const zero = Buffer.from([0]);

		// The mask is made with SHA-1 here, which browsers can't do.
		const masked = generateKeyPairSync('rsa-pss', { modulusLength: 1024, hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha1' });
		const point = spki(masked.publicKey);
		const plain = seq(algorithm('1.2.840.113549.1.1.1', der(5)), point.subarray(point.indexOf(Buffer.from([3, 0x81]))));
		const pss = algorithm('1.2.840.113549.1.1.10', seq(der(0xa0, algorithm('2.16.840.1.101.3.4.2.1', der(5))), der(0xa2, int(32))));
		const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 });
		const usual = (tbs: Buffer) => nodeSign('sha1', tbs, { key: rsa.privateKey, padding: 6, saltLength: 20 });

		for (const [label, bytes, wanted] of [
			['as it should be', build(sha256, sign), true],
			['negative number', build(sha256, negative), false],
			['number with a second zero', build(sha256, again((r, s) => [int(Buffer.concat([zero, r])), int(s)])), false],
			['third number', build(sha256, again((r, s) => [int(r), int(s), int(1)])), false],
			['bytes after it', build(sha256, (tbs) => Buffer.concat([sign(tbs), zero])), false],
			['spare bits', build(sha256, sign, { unused: 1 }), false],
			['another algorithm inside', build(sha384, sign, { outer: sha256 }), false],
			// Browsers accept this one and OpenSSL doesn't, so neither answer would be right.
			['the same algorithm written differently inside', build(algorithm('1.2.840.113549.1.1.11'), (tbs) => createSign('sha256').update(tbs).sign(rsa.privateKey), { outer: rsa256, key: spki(rsa.publicKey) }), null],
			['mask with another hash', build(pss, (tbs) => nodeSign('sha256', tbs, masked.privateKey), { key: plain }), null],
			// Every setting has a usual value, but OpenSSL refuses a signature that has no list of them.
			['an empty list of settings', build(algorithm('1.2.840.113549.1.1.10', seq()), usual, { key: spki(rsa.publicKey) }), true],
			['no list of settings', build(algorithm('1.2.840.113549.1.1.10'), usual, { key: spki(rsa.publicKey) }), null]
		] as const) {
			const node = new X509Certificate(bytes);
			if (wanted !== null) expect(node.verify(node.publicKey), `${label} in OpenSSL`).toBe(wanted);
			expect((await linkChain([one(bytes)])).links[0]!.signed, label).toBe(wanted);
		}
	});

	it('reads signing requests', async () => {
		const wanted = seq(oid('1.2.840.113549.1.9.14'), der(0x31, seq(dns('new.example'))));
		const password = seq(oid('1.2.840.113549.1.9.7'), der(0x31, der(12, 'let me in')));
		const bytes = makeRequest(name(['2.5.4.3', 'new.example']), [password, wanted]);
		const { items } = readCertificates(pem(bytes, 'NEW CERTIFICATE REQUEST'));
		expect(items[0]).toMatchObject({ kind: 'request', challenge: true, from: null, names: [{ kind: 'dns', value: 'new.example' }] });
		expect(JSON.stringify(items[0]!.subject) + said(bytes)).not.toContain('let me in');
		expect(said(bytes)).toContain('challenge password');
		expect((await linkChain(items)).links).toEqual([{ issuer: null, signed: true }]);
		expect(pemOf(items[0]!)).toContain('-----BEGIN CERTIFICATE REQUEST-----');
		const changed = Buffer.from(bytes);
		changed[changed.length - 4]! ^= 1;
		expect((await linkChain([one(changed)])).links[0]!.signed).toBe(false);
		expect(one(makeRequest(seq(), [])).subject).toEqual([]);
		// The certificate made from a request has the same key.
		expect((await fingerprints(one(make()))).key).toBe((await fingerprints(items[0]!)).key);
	});

	it('finds certificates however they were saved or pasted', () => {
		const bytes = make();
		const text = pem(bytes);
		const base64 = bytes.toString('base64');
		const chain = seq(oid('1.2.840.113549.1.7.2'), der(0xa0, seq(int(1), der(0x31), seq(oid('1.2.840.113549.1.7.1')), der(0xa0, bytes, make({ subject: cn('second') })), der(0x31))));
		const forms: Record<string, [string | Uint8Array, number]> = {
			'Windows line endings': [text.replace(/\n/g, '\r\n'), 1],
			'text around it': [`Bag Attributes\n  friendlyName: x\nsubject=/CN=example.com\n${text}\ndone`, 1],
			'escaped line breaks': [JSON.stringify({ cert: text }), 1],
			'indented settings file': [`tls.crt: |\n${text.replace(/^/gm, '    ')}`, 1],
			'Base64 of a PEM file': [Buffer.from(text + text).toString('base64'), 2],
			'bare Base64': [base64.replace(/.{76}/g, '$&\n'), 1],
			XML: [`<ds:X509Certificate>\n${base64}\n</ds:X509Certificate>`, 1],
			'JSON web key': [JSON.stringify({ x5c: [base64, base64] }), 2],
			'missing end': [text.replace(/-----END.*/, ''), 1],
			DER: [new Uint8Array(bytes), 1],
			'joined DER': [new Uint8Array(Buffer.concat([bytes, bytes])), 2],
			'UTF-16': [new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])), 1],
			'PEM bytes': [new TextEncoder().encode(text), 1],
			'OpenSSL trusted': [pem(Buffer.concat([bytes, seq(seq(oid('1.3.6.1.5.5.7.3.1')))]), 'TRUSTED CERTIFICATE'), 1],
			'PKCS #7': [pem(chain, 'PKCS7'), 2],
			'PKCS #7 DER': [new Uint8Array(chain), 2]
		};
		for (const [label, [input, count]] of Object.entries(forms)) {
			const found = readCertificates(input);
			expect(found.items.length, label).toBe(count);
			expect(titleOf(found.items[0]!), label).toBe('example.com');
			expect(found, label).toMatchObject({ unread: 0, privateKey: false });
		}
	});

	it('notices private keys and never returns them', () => {
		const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 });
		const dsa = generateKeyPairSync('dsa', { modulusLength: 1024, divisorLength: 160 });
		const exports: (string | Buffer)[] = [];
		for (const format of ['pem', 'der'] as const) {
			exports.push(keys.privateKey.export({ type: 'pkcs8', format }), keys.privateKey.export({ type: 'sec1', format }), rsa.privateKey.export({ type: 'pkcs1', format }), rsa.privateKey.export({ type: 'pkcs8', format }));
			exports.push(rsa.privateKey.export({ type: 'pkcs8', format, cipher: 'aes-256-cbc', passphrase: 'x' }), dsa.privateKey.export({ type: 'pkcs8', format }), generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format }));
		}
		for (const key of exports) {
			const input = typeof key === 'string' ? key : new Uint8Array(key);
			expect(readCertificates(input), String(key).slice(0, 40)).toEqual({ items: [], privateKey: true, unread: 0 });
			// Without its first line, a key is only Base64.
			if (typeof key !== 'string') expect(readCertificates(key.toString('base64')).privateKey).toBe(true);
		}
		const both = readCertificates(`${exports[0]}${pem(make())}`);
		expect(both).toMatchObject({ privateKey: true, items: [{ kind: 'certificate' }] });
		const secret = createPrivateKey(exports[0] as string).export({ format: 'jwk' }).d!;
		expect(pemOf(both.items[0]!)).not.toContain(Buffer.from(secret, 'base64url').toString('base64').slice(4, 30));
		expect(readCertificates('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----').privateKey).toBe(true);
	});

	it('notices private keys in the shapes people paste them', () => {
		const base64 = (text: string | Buffer) => Buffer.from(text as string).toString('base64');
		const cert = pem(make());
		const key = keys.privateKey.export({ type: 'sec1', format: 'pem' }) as string;
		const bytes = keys.privateKey.export({ type: 'pkcs8', format: 'der' });
		const web = keys.privateKey.export({ format: 'jwk' });
		const utf16 = (text: string) => Buffer.from(text, 'utf16le').toString('base64');
		// PHP writes each / as \/. These two are full of them.
		const slashes = { crt: base64(make({ serial: Buffer.from('00ffffffffffffffff', 'hex') })), key: base64(seq(int(1), der(4, Buffer.alloc(32, 255)), der(0xa0, oid('1.2.840.10045.3.1.7')))) };
		const listing = (...lines: string[]) => lines.map((line, i) => `${String(i * 3).padStart(5)}:d=${i && 1}  ${line}\n`).join('');
		const shapes: Record<string, [input: string, certificates: number]> = {
			'first dash lost': [key.slice(1), 0], 'last dash lost': [key.trimEnd().slice(0, -1), 0], 'one dash too many': [key.replace(/-{5}/g, '------'), 0], 'no dashes': [key.replace(/-{5}/g, ''), 0],
			'typed dashes and spaces': [key.replace(/-{5}(.*?)-{5}/g, '—– $1 –—'), 0], 'first line lost': [key.replace(/.*\n/, ''), 0], 'Windows line endings': [key.replace(/\n/g, '\r\n'), 0],
			'invisible characters': [key.replace(/.{9}/g, '$&\u200b'), 0], 'form data': [new URLSearchParams({ key }).toString(), 0],
			'after a certificate': [cert + base64(bytes), 1], 'after one, cut short': [cert + base64(bytes).slice(0, 60), 1], 'in the same Base64': [base64(Buffer.concat([make(), bytes])), 1],
			'in JSON': [JSON.stringify({ key: base64(bytes) }), 0], 'with a password, in JSON': [JSON.stringify({ key: base64(keys.privateKey.export({ type: 'pkcs8', format: 'der', cipher: 'aes-256-cbc', passphrase: 'x' })) }), 0],
			'Kubernetes YAML': [`data:\n  tls.crt: ${base64(cert)}\n  tls.key: ${base64(key)}\nkind: Secret\n`, 1], 'Kubernetes JSON': [JSON.stringify({ data: { 'tls.crt': base64(cert), 'tls.key': base64(key) } }, null, 2), 1],
			'Base64 in lines': [`data:\n  tls.key: |\n    ${base64(cert + key).replace(/.{76}/g, '$&\n    ')}\n`, 1], 'environment file': [`CRT=${base64(cert)}\nKEY=${base64(base64(key))}\n`, 1],
			'JSON web key': [JSON.stringify(web), 0], 'JSON web key in a set, in Base64': [base64(JSON.stringify({ keys: [{ kty: 'EC', crv: 'P-256', x: web.x, y: web.y }, web] })), 0],
			'JSON web key with capitals': [JSON.stringify({ Crv: web.crv, D: web.d, K: null, Kty: web.kty, X: web.x, Y: web.y }), 0], 'JSON web key in a page': [JSON.stringify(web).replace(/"/g, '&quot;'), 0], 'JSON web key in a link in a link': [encodeURIComponent(encodeURIComponent(JSON.stringify(web))), 0],
			'JSON from PHP': [JSON.stringify(slashes).replace(/\//g, '\\/'), 1], 'Base64 from PowerShell': [`tls.crt: ${utf16(cert)}\ntls.key: ${utf16(key)}\n`, 1],
			hex: [bytes.toString('hex'), 0], 'hex for C': [bytes.toString('hex').replace(/../g, '0x$&, '), 0], 'PEM files as hex in a database': [`\\x${Buffer.from(cert + key).toString('hex')}`, 1],
			'RSA key listed by OpenSSL': [listing('hl=4 l=1190 cons: SEQUENCE          ', 'hl=2 l=   1 prim: INTEGER           :00', `hl=4 l= 257 prim: INTEGER           :${'C9'.repeat(257)}`), 0],
			'PKCS #8 key listed by OpenSSL': [listing('hl=4 l=1214 cons: SEQUENCE          ', 'hl=2 l=   1 prim: INTEGER           :00', 'hl=2 l=  13 cons: SEQUENCE          ', 'hl=2 l=   9 prim: OBJECT            :rsaEncryption', 'hl=2 l=   0 prim: NULL              ', `hl=4 l=1192 prim: OCTET STRING      [HEX DUMP]:${'30'.repeat(99)}`), 0],
			'locked key listed by OpenSSL': [listing('hl=4 l=1310 cons: SEQUENCE          ', 'hl=2 l=  73 cons: SEQUENCE          ', 'hl=2 l=   9 prim: OBJECT            :PBES2'), 0],
			PuTTY: ['PuTTY-User-Key-File-3: ssh-ed25519\nPublic-Lines: 2\nAAAA\nPrivate-Lines: 1\nAAAA\n', 0], 'OpenSSH without its first line': [`${base64('openssh-key-v1\0')}AAAABG5vbmU`, 0],
			'what OpenSSL prints': ['Private-Key: (256 bit)\npriv:\n    00:a1:b2:c3:d4:e5:f6:07:18\n', 0], '.NET': [`<RSAKeyValue><Modulus>x</Modulus><InverseQ>${'q'.repeat(40)}</InverseQ></RSAKeyValue>`, 0]
		};
		for (const [label, [input, certificates]] of Object.entries(shapes)) {
			expect(readCertificates(input), label).toMatchObject({ privateKey: true, unread: 0 });
			expect(readCertificates(input).items.length, label).toBe(certificates);
		}
		for (const dump of [...dumps(bytes), ...dumps(Buffer.from(key))]) expect(readCertificates(dump), dump.slice(0, 80)).toMatchObject({ privateKey: true, items: [] });
		// A second dump in the same paste is a file of its own.
		dumps(Buffer.from(cert)).forEach((first, i) => {
			for (const second of [bytes, Buffer.from(key)]) expect(readCertificates(`${first}\n${dumps(second)[i]}`), first.slice(0, 80)).toMatchObject({ privateKey: true, items: [{}] });
		});
		// It has to be noticed even when the rest can't be read.
		expect(readCertificates(cert.repeat(201) + key)).toMatchObject({ privateKey: true, unread: 1 });
	});

	it('notices PKCS #12 files and Java keystores, and takes nothing public for a private key', () => {
		const version = [int(3), seq(oid('1.2.840.113549.1.7.1'), der(0xa0, der(4, 'x'.repeat(300))))];
		const file = seq(...version, seq());
		// Firefox leaves the lengths open.
		const open = Buffer.concat([Buffer.from([0x30, 0x80]), int(3), Buffer.from([0x30, 0x80]), oid('1.2.840.113549.1.7.1'), Buffer.alloc(40)]);
		const java = Buffer.concat([Buffer.from('feedfeed0000000200000001', 'hex'), Buffer.alloc(300, 7)]);
		for (const bytes of [file, open, java]) {
			const base64 = bytes.toString('base64');
			for (const input of [new Uint8Array(bytes), base64, `keystore: ${base64}`, bytes.toString('hex'), pem(make()) + base64]) expect(readCertificates(input)).toMatchObject({ privateKey: 'keystore', unread: 0 });
		}
		expect(readCertificates(`${file.toString('base64')}\n${keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string}`).privateKey).toBe(true);

		const wide = int(Buffer.alloc(33, 0x5a));
		const digest = seq(seq(oid('2.16.840.1.101.3.4.2.1'), der(5)), der(4, Buffer.alloc(32)));
		const curve = seq(int(1), seq(oid('1.2.840.10045.1.1'), wide), seq(der(4, Buffer.alloc(32)), der(4, Buffer.alloc(32))), der(4, Buffer.alloc(65)), wide);
		const { n, e, kty } = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' });
		const set = JSON.stringify({ keys: [{ kty, n, e, kid: 'd', use: 'sig' }] });
		// A request starts most like a key, with a zero and then a list.
		const listed = '    0:d=0  hl=3 l= 253 cons: SEQUENCE          \n    3:d=1  hl=2 l=   1 prim: INTEGER           :00\n    6:d=1  hl=2 l=  22 cons: SEQUENCE          \n    8:d=2  hl=2 l=  20 cons: SET               \n';
		const about = '# Begin with the private key. It is /etc/ssl/private/example-com-key.pem\nprivateKey:\n  algorithm: ECDSA\n';
		for (const other of [
			...[spki(keys.publicKey), digest, curve, seq(wide, wide), seq(wide, int(3)), makeRequest(cn('x'), [])].flatMap((bytes) => [bytes.toString('base64'), bytes.toString('base64').slice(0, 70), pem(bytes, 'PUBLIC KEY'), bytes.toString('hex')]),
			...dumps(spki(keys.publicKey)), set, set.replace(/"/g, '&quot;'), encodeURIComponent(set), JSON.stringify({ D: null, E: e, K: null, Kid: 'signing-key-for-the-shop-2026', Kty: kty, N: n }), listed, `<RSAKeyValue><Modulus>${n}</Modulus><Exponent>${e}</Exponent></RSAKeyValue>`, about, `password: ${Buffer.from('hunter2'.repeat(9)).toString('base64')}`
		]) expect(readCertificates(pem(make()) + other), other.slice(0, 60)).toMatchObject({ privateKey: false, unread: 0, items: [{}] });
		// OpenSSL's trusted files end with settings that look a little like an encrypted key.
		expect(readCertificates(new Uint8Array(Buffer.concat([make(), seq(seq(oid('1.3.6.1.5.5.7.3.1')), der(4, Buffer.alloc(20)))]))).privateKey).toBe(false);
	});

	it('reads several files as one set, with each certificate once', async () => {
		const [rootKey, leafKey] = [ec(), ec()];
		const root = pem(make({ subject: cn('Root'), key: rootKey, extensions: [authority()] }));
		const leaf = pem(make({ issuer: cn('Root'), key: leafKey, by: rootKey }));
		const { items } = readAll([leaf, root, leaf + root]);
		expect(items.map(titleOf)).toEqual(['example.com', 'Root']);
		expect((await linkChain(items)).order).toEqual([0, 1]);
		// A private key among them matters more than a file that isn't a certificate.
		const key = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
		expect(readAll(['hello', key, leaf])).toMatchObject({ items: [{}], privateKey: true, unread: 1 });
		expect(() => readAll([leaf, 'hello'])).toThrow('No certificate found');
	});

	it('refuses other files with a reason', () => {
		const message = (input: string | Uint8Array) => {
			try {
				readCertificates(input);
			} catch (error) {
				expect(error).toBeInstanceOf(ToolError);
				return (error as ToolError).message;
			}
			return 'read';
		};
		for (const input of ['', 'hello', '{}', pem(spki(keys.publicKey), 'PUBLIC KEY'), new Uint8Array()]) expect(message(input)).toContain('No certificate found');
		expect(message(pem(make()).replace(/\n.{20}/, '\n'))).toContain('damaged');
		expect(message(new Uint8Array(make().subarray(0, 200)))).toContain('damaged');
		expect(message('x'.repeat(3 * 1024 * 1024))).toContain('2 MB');
		expect(readCertificates(pem(make()) + pem(Buffer.from('nope')))).toMatchObject({ unread: 1, items: [{}] });
	});

	it('writes out characters that hide or reorder a name', () => {
		const trick = make({ subject: cn('bank.example\0.evil.example'), extensions: [dns('bank.example\0.evil.example')] });
		expect(titleOf(one(trick))).toBe('bank.example\\u{0}.evil.example');
		expect(said(trick)).toContain('hidden or unusual characters');
		expect(coversName(one(trick), 'bank.example')).toBe(false);
		expect(visible('a\u202Egpj.exe\u200B')).toBe('a\\u{202e}gpj.exe\\u{200b}');
		for (const spelled of [make({ subject: cn('\ufeffbank.example') }), make({ subject: cn(Buffer.from('\ufeffbank.example', 'utf16le').swap16(), 30) })]) {
			expect(titleOf(one(spelled))).toBe('\\u{feff}bank.example');
			expect(said(spelled)).toContain('hidden or unusual characters');
		}
		expect(titleOf(one(make({ subject: cn(Buffer.from('टिफ़िन 🍱'.normalize(), 'utf8')) })))).toBe('टिफ़िन 🍱'.normalize());
		expect(titleOf(one(make({ subject: cn(Buffer.from([0x30, 0x68, 0x30, 0x46]), 30) })))).toBe('とう');
		expect(titleOf(one(make({ subject: cn(Buffer.from([0x42, 0xfc]), 20) })))).toBe('Bü');
	});

	it('matches names as browsers do', () => {
		const item = one(make({ extensions: [san([0x82, '*.Example.com'], [0x82, 'xn--bcher-kva.example'], [0x87, Buffer.from([192, 0, 2, 7])], [0x87, Buffer.from('20010db8000000000000000000000001', 'hex')])] }));
		for (const yes of ['www.example.com', 'WWW.EXAMPLE.COM.', 'https://www.example.com:8443/a?b', 'bücher.example', '192.0.2.7', '2001:db8::1', '[2001:DB8:0::1]', 'http://[2001:db8::1]:80/']) expect(coversName(item, yes), yes).toBe(true);
		for (const no of ['example.com', 'a.b.example.com', 'example.org', 'com', '192.0.2.8', '::1']) expect(coversName(item, no), no).toBe(false);
		for (const bad of ['', '  ', '*.example.com', 'a b']) expect(coversName(item, bad), bad).toBeNull();
		expect(coversName(one(make({ extensions: [] })), 'example.com')).toBe(false);
	});

	it('points out real problems and stays quiet otherwise', () => {
		const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 });
		const issuer = cn('Someone');
		expect(said(make({ issuer }))).toBe('');
		expect(said(make({ issuer, hash: 'sha1' }))).toContain('SHA-1, which is broken');
		// Browsers never see a request, so how it's signed doesn't matter to them.
		const info = seq(int(0), issuer, spki(keys.publicKey), der(0xa0));
		expect(said(seq(info, seq(oid(ALG.sha1)), der(3, Buffer.from([0]), createSign('sha1').update(info).sign(keys.privateKey))))).toBe('');
		// A root's own signature isn't what makes people trust it.
		expect(said(make({ hash: 'sha1', extensions: [authority()] }))).toBe('');
		expect(said(make({ issuer, key: rsa, by: keys }))).toContain('1024-bit key is too short');
		expect(said(make({ issuer, extensions: [] }))).toContain('no alternative names');
		expect(said(make({ issuer, extensions: [ext('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.3')))] }))).toBe('');
		expect(said(make({ issuer, from: utc('270101000000Z'), to: utc('260101000000Z') }))).toContain('never valid');
		expect(said(make({ issuer, extensions: [dns('a.example'), ext('1.3.6.1.4.1.11129.2.4.3', der(5), true)] }))).toContain('precertificate');
		expect(said(make({ issuer, extensions: [dns('a.example'), ext('1.2.3.4', der(5), true)] }))).toContain('extension 1.2.3.4');
		expect(one(make({ version: 1, extensions: [] })).version).toBe(1);
		// Damage inside one extension leaves the rest readable.
		expect(one(make({ extensions: [ext('2.5.29.17', Buffer.from([0x30, 0x05, 1])), authority()] }))).toMatchObject({ ca: true, others: [{ oid: '2.5.29.17' }] });
	});

	it('survives cut, changed and hostile files', () => {
		const bytes = make({ extensions: [dns('example.com'), authority(), ext('2.5.29.35', seq(der(0x80, 'id')))] });
		const attempt = (input: Uint8Array | string) => {
			try {
				const { items } = readCertificates(input);
				for (const item of items) [titleOf(item), nameLine(item.issuer), concerns(item), coversName(item, 'a.example')].toString();
			} catch (error) {
				expect(error).toBeInstanceOf(ToolError);
			}
		};
		for (let i = 0; i < bytes.length; i++) attempt(new Uint8Array(bytes.subarray(0, i)));
		let seed = 7;
		const random = (max: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % max;
		for (let i = 0; i < 4000; i++) {
			const changed = new Uint8Array(bytes);
			for (let j = 0; j <= random(3); j++) changed[random(changed.length)] = random(256);
			attempt(changed);
		}
		const start = performance.now();
		attempt(new Uint8Array(Buffer.from('3000'.repeat(500_000), 'hex')));
		attempt('-----BEGIN CERTIFICATE-----'.repeat(50_000));
		attempt('MII'.repeat(600_000));
		attempt('30 '.repeat(200_000));
		attempt('0:d=0 hl=2 l=1 prim: INTEGER :00\n'.repeat(20_000));
		attempt(`${'-----BEGIN CERTIFICATE-----\nMA==\n'.repeat(1000)}`);
		attempt(new Uint8Array([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]));
		let deep = der(0x86, 'x');
		for (let i = 0; i < 5000; i++) deep = der(0xa0, deep);
		attempt(new Uint8Array(make({ extensions: [ext('2.5.29.31', seq(deep))] })));
		expect(performance.now() - start).toBeLessThan(3000);
	}, 30_000);
});
