import { constants, createHmac, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { checkSignature, makePair, openToken, partsOf, signToken, strongSecret, weaknesses } from '../src/security/jwt';
import { pem, readKey } from '../src/security/pki/keys';
import { readNames, selfSigned } from '../src/security/pki/make';

// Node's OpenSSL makes the tokens that are checked here, and checks the ones that are made here.
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const pss = (salt: number) => ({ padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: salt });
const HOW: Record<string, [hash: string | null, extra?: object]> = {
	RS256: ['sha256'], RS384: ['sha384'], RS512: ['sha512'], PS256: ['sha256', pss(32)], PS384: ['sha384', pss(48)], PS512: ['sha512', pss(64)],
	ES256: ['sha256', { dsaEncoding: 'ieee-p1363' }], ES384: ['sha384', { dsaEncoding: 'ieee-p1363' }], ES512: ['sha512', { dsaEncoding: 'ieee-p1363' }], EdDSA: [null], Ed25519: [null]
};
const pair = (alg: string) => alg.startsWith('E') && alg !== 'EdDSA' && alg !== 'Ed25519'
	? generateKeyPairSync('ec', { namedCurve: { ES256: 'P-256', ES384: 'P-384', ES512: 'P-521' }[alg]! })
	: /^Ed/.test(alg) ? generateKeyPairSync('ed25519') : generateKeyPairSync('rsa', { modulusLength: 2048 });
function token(alg: string, key: KeyObject, claims: object = { sub: '42' }, more: object = {}): string {
	const data = `${part({ alg, typ: 'JWT', ...more })}.${part(claims)}`;
	const [hash, extra] = HOW[alg]!;
	return `${data}.${sign(hash, Buffer.from(data), { key, ...extra }).toString('base64url')}`;
}
const spki = (key: KeyObject) => key.export({ type: 'spki', format: 'pem' }) as string;
const said = async (run: () => unknown) => {
	try {
		await run();
	} catch (error) {
		if (error instanceof ToolError) return renderMessage(error.detail);
		throw error;
	}
	return 'no error';
};
const fits = async (text: string, key: string) => (await checkSignature(text, key)).fits;
const notes = async (text: string, key: string) => (await checkSignature(text, key)).notes.map((n) => renderMessage(n));

describe('signatures with a shared secret', () => {
	// The example of jwt.io.
	const SAMPLE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
	it.each([['HS256', 'sha256'], ['HS384', 'sha384'], ['HS512', 'sha512']])('%s', async (alg, hash) => {
		const secret = strongSecret(64);
		const data = `${part({ alg })}.${part({ sub: '42' })}`;
		const text = `${data}.${createHmac(hash, secret).update(data).digest('base64url')}`;
		expect([await fits(text, secret), await fits(text, `${secret}x`), await fits(text.replace(part({ sub: '42' }), part({ sub: '43' })), secret)]).toEqual([true, false, false]);
	});
	it('takes a secret as text, as Base64 or as a JWK', async () => {
		const raw = Buffer.from(Array.from({ length: 32 }, (_, i) => 255 - i));
		const data = `${part({ alg: 'HS256' })}.${part({})}`;
		const text = `Bearer ${data}.${createHmac('sha256', raw).update(data).digest('base64url')}`;
		for (const secret of [raw.toString('base64'), raw.toString('base64url')]) expect(await notes(text, secret)).toEqual(['It fits when the secret is read as Base64. So your program has to decode the secret first, too.']);
		expect(await fits(text, JSON.stringify({ kty: 'oct', k: raw.toString('base64url') }))).toBe(true);
		for (const wrong of ['!!', 'data:,', raw.toString('hex')]) expect(await fits(text, wrong)).toBe(false);
	});
	it('says when a secret is known or short', async () => {
		expect(await notes(SAMPLE, 'your-256-bit-secret')).toEqual(['This secret stands in many examples, so anybody can sign with it. Make a new one.']);
		const data = `${part({ alg: 'HS384' })}.${part({})}`;
		const text = `${data}.${createHmac('sha384', 'Mango').update(data).digest('base64url')}`;
		expect(await notes(text, 'Mango')).toEqual(['The secret has only 5 bytes. HS384 needs at least 48, or it can be guessed.']);
		// Nothing about a secret that doesn't fit: that would help somebody who tries.
		expect(await notes(SAMPLE, 'secret')).toEqual([]);
	});
	it('doesn’t take a public key for a secret', async () => {
		expect(await said(() => fits(SAMPLE, spki(pair('RS256').publicKey)))).toBe('HS256 works with one shared secret, not with a pair of keys. Enter that secret.');
	});
});

describe('signatures with a pair of keys', () => {
	it.each(Object.keys(HOW))('%s', async (alg) => {
		const { publicKey, privateKey } = pair(alg);
		const text = token(alg, privateKey);
		const other = pair(alg).publicKey;
		expect([await fits(text, spki(publicKey)), await fits(text, spki(other))]).toEqual([true, false]);
		const [head, , sum] = text.split('.');
		expect(await fits(`${head}.${part({ sub: 'admin' })}.${sum}`, spki(publicKey))).toBe(false);
		// The same key as a JWK, as in a program, and the private half, which some people paste.
		expect(await fits(text, JSON.stringify({ ...publicKey.export({ format: 'jwk' }), use: 'sig', alg, key_ops: ['verify'] }))).toBe(true);
		expect(await fits(text, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string)).toBe(true);
	});
	it('takes the key that the token names from a list, or tries them all', async () => {
		const [a, b, c] = [pair('RS256'), pair('RS256'), pair('ES256')];
		const keys = [c, a, b].map(({ publicKey }, i) => ({ ...publicKey.export({ format: 'jwk' }), kid: `key-${i}` }));
		const set = JSON.stringify({ keys });
		expect(await fits(token('RS256', b.privateKey, {}, { kid: 'key-2' }), set)).toBe(true);
		expect(await fits(token('RS256', b.privateKey), set)).toBe(true);
		// The named one doesn't fit, even if another would.
		expect(await fits(token('RS256', b.privateKey, {}, { kid: 'key-1' }), set)).toBe(false);
		expect(await fits(token('ES256', c.privateKey), set)).toBe(true);
		expect(await said(() => fits(token('EdDSA', pair('EdDSA').privateKey), set))).toBe('This key isn’t of the kind that EdDSA needs.');
	});
	it('takes an old RSA key and a certificate, too', async () => {
		const { publicKey, privateKey } = pair('RS256');
		const text = token('PS256', privateKey);
		expect(await fits(text, publicKey.export({ type: 'pkcs1', format: 'pem' }) as string)).toBe(true);
		const key = await readKey(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
		expect(await fits(text, pem('CERTIFICATE', await selfSigned(key, readNames('login.example').names, 5)))).toBe(true);
	});
	it('says what’s wrong', async () => {
		const rsa = pair('RS256');
		const text = token('RS256', rsa.privateKey);
		expect(await said(() => fits(text, spki(pair('ES256').publicKey)))).toBe('This key isn’t of the kind that RS256 needs.');
		expect(await said(() => fits(text, 'hello'))).toMatch(/^Paste a public key that starts with/);
		expect(await said(() => fits(text, '{"keys": ['))).toBe('This JSON Web Key is damaged. Copy all of it again.');
		expect(await said(() => fits(`${part({ alg: 'none' })}.${part({})}.`, 'x'))).toBe('This token has no signature, so there’s nothing to check.');
		expect(await said(() => fits(`${part({ alg: 'ES256K' })}.${part({})}.YWE`, 'x'))).toBe('Signatures of the kind ES256K can’t be checked here.');
		expect(await said(() => fits(`${part({ alg: 'constructor' })}.${part({})}.YWE`, 'x'))).toBe('Signatures of the kind constructor can’t be checked here.');
		const short = generateKeyPairSync('rsa', { modulusLength: 1024 });
		expect(await notes(token('RS256', short.privateKey), spki(short.publicKey))).toEqual(['The key has only 1024 bits. Take RSA with 2048 or more.']);
	});
});

describe('new tokens', () => {
	it.each(['HS256', 'HS512', 'RS256', 'PS256', 'ES256', 'ES384', 'EdDSA'])('OpenSSL accepts one with %s', async (alg) => {
		const secret = strongSecret(32);
		const keys = alg.startsWith('HS') ? { secret, open: secret } : await makePair(alg);
		const text = await signToken(alg, '{"sub": "42", "name": "Jörg 🥭"}', keys.secret);
		const [head, body, sum] = text.split('.') as [string, string, string];
		expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ alg, typ: 'JWT' });
		expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toEqual({ sub: '42', name: 'Jörg 🥭' });
		const data = Buffer.from(`${head}.${body}`);
		if (alg.startsWith('HS')) expect(createHmac(`sha${alg.slice(2)}`, secret).update(data).digest('base64url')).toBe(sum);
		else {
			const [hash, extra] = HOW[alg]!;
			expect(verify(hash, data, { key: keys.open, ...extra }, Buffer.from(sum, 'base64url'))).toBe(true);
		}
		expect(await fits(text, keys.open)).toBe(true);
	});
	it('can be signed with the bytes that a Base64 secret stands for', async () => {
		const secret = strongSecret(32);
		const [head, body, sum] = (await signToken('HS256', '{}', secret, true)).split('.');
		expect(createHmac('sha256', Buffer.from(secret, 'base64url')).update(`${head}.${body}`).digest('base64url')).toBe(sum);
		expect(await said(() => signToken('HS256', '{}', '!!', true))).toBe('This secret isn’t valid Base64.');
	});
	it('aren’t made from a wrong payload or key', async () => {
		for (const payload of ['', 'x', '[]', '"a"', 'null', '{"a":}']) expect(await said(() => signToken('HS256', payload, 'x'))).toBe('The payload has to be a JSON object, such as {"sub": "42"}.');
		expect(await said(() => signToken('HS256', '{}', ' '))).toBe('Enter a secret first, or make a strong one.');
		expect(await said(() => signToken('RS256', '{}', ''))).toBe('Enter a private key first, or make a new pair.');
		expect(await said(async () => signToken('RS256', '{}', (await makePair('ES256')).secret))).toBe('This key isn’t of the kind that RS256 needs.');
	});
	it('secrets are as long as they should be, and never the same', () => {
		expect([strongSecret(32), strongSecret(64)].map((s) => Buffer.from(s, 'base64url').length)).toEqual([32, 64]);
		expect(strongSecret(32)).not.toBe(strongSecret(32));
	});
});

describe('what’s weak about a token', () => {
	const NOW = Date.UTC(2027, 0, 2);
	const at = (days: number) => NOW / 1000 + days * 86_400;
	const about = (payload: object, header: object = { alg: 'HS256' }, signature = 'x') => weaknesses(header as never, payload as never, signature, NOW).map((n) => `${n.weight} ${renderMessage(n.text)}`);
	it('says nothing about a good one', () => {
		expect(about({ sub: '42', iat: at(0), exp: at(0.01), email_verified: true })).toEqual([]);
	});
	it('names a missing signature and a missing end', () => {
		for (const [header, signature] of [[{ alg: 'none' }, ''], [{ alg: 'NONE' }, 'x'], [{}, 'x'], [{ alg: 'HS256' }, '']] as const) expect(about({ exp: at(1) }, header, signature)).toEqual(['3 It has no signature, so anybody can change it. A server must not accept it.']);
		expect(about({})).toEqual(['2 It never ends. With an expiry (exp), a stolen token stops working by itself.']);
	});
	it('looks at the times', () => {
		expect(about({ iat: at(0), exp: at(365) })).toEqual(['2 It’s valid for 365 days. For sign-ins, minutes or hours are better.']);
		expect(about({ iat: at(0), exp: at(1) * 1000 })).toEqual(['2 exp is in milliseconds. It has to be in seconds, or the token is good for thousands of years.']);
		expect(about({ exp: '2027-02-01' })).toEqual(['2 exp has to be a number of seconds since 1970, without quotes.']);
		expect(about({ nbf: at(1), exp: at(2) })).toEqual(['1 It isn’t valid yet (nbf).']);
	});
	it('names what others can read, also further inside, but not its value', () => {
		const [note, ...rest] = about({ exp: at(1), user: { email: 'anna@example.com', phone: null, address: { iban: 'DE00' } }, password: 'x' });
		expect(rest).toEqual([]);
		expect(note).toContain('can read email, address, iban, password, as a JWT is signed but not encrypted');
		expect(note).not.toContain('anna@example.com');
	});
	it('warns of a token that brings its own key', () => {
		expect(about({ exp: at(1) }, { alg: 'RS256', jku: 'https://evil.example', jwk: {} })[0]).toMatch(/^2 The token itself names the key to check it with \(jku, jwk\)/);
	});
	it('ends for a payload without an end', () => {
		let deep: unknown = { email: 'x' };
		for (let i = 0; i < 5000; i++) deep = { deep };
		expect(about({ exp: at(1), deep })).toEqual([]);
	});
});

describe('opening a token', () => {
	it('takes one from a header line, from a program, and with line breaks', () => {
		for (const text of ['Authorization: Bearer a.b\n.c\n', '"a.b.c",', "'Authorization: Bearer a.b.c'", '`a.b.c`;']) expect(partsOf(text)).toEqual(['a', 'b', 'c']);
	});
	it('shows only the header of an encrypted one', () => {
		expect(openToken(`${part({ alg: 'dir', enc: 'A256GCM' })}..aXY.ZGF0YQ.dGFn`)).toEqual({ header: { alg: 'dir', enc: 'A256GCM' } });
	});
	it('says what’s wrong with damaged and hostile ones', async () => {
		expect([openToken(''), openToken(' \n')]).toEqual([null, null]);
		for (const text of ['hello', `${part({})}.${part({})}.x.y`, 'a.b.c.d.e.f']) expect(await said(() => openToken(text))).toBe('A JWT has three parts separated by dots.');
		for (const payload of [null, [], 'x', 5]) expect(await said(() => openToken(`${part({})}.${part(payload)}.x`))).toBe("The payload isn't valid Base64URL JSON.");
		expect(await said(() => openToken(`${part(null)}....`))).toBe("The header isn't valid Base64URL JSON.");
		const nested = Buffer.from(`{"a":${'['.repeat(300_000)}${']'.repeat(300_000)}}`).toString('base64url');
		expect(await said(() => openToken(`${part({})}.${nested}.x`))).toBe('This token has more than 100 levels inside each other. That’s too many to show.');
	});
});
