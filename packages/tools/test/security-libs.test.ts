import { describe, expect, it } from 'vitest';
import {
	base32Decode,
	base32Encode,
	codeFor,
	groupCode,
	hotp,
	parseMigration,
	parseOtpauth,
	parseOtpInput,
	secondsLeft,
	timeStep,
	toOtpauth,
	totp,
	type OtpAlgorithm
} from '../src/lib/totp';
import { fromBase64Url, isNoteFragment, MAX_NOTE_CHARS, needsPassphrase, NoteError, openNote, sealNote, toBase64Url } from '../src/lib/note-crypto';

const ascii = (s: string) => new TextEncoder().encode(s);

describe('Base32 (RFC 4648)', () => {
	const vectors: [string, string][] = [
		['', ''],
		['f', 'MY======'],
		['fo', 'MZXQ===='],
		['foo', 'MZXW6==='],
		['foob', 'MZXW6YQ='],
		['fooba', 'MZXW6YTB'],
		['foobar', 'MZXW6YTBOI======']
	];
	it('encodes and decodes the test vectors', () => {
		for (const [plain, enc] of vectors) {
			expect(base32Encode(ascii(plain), true)).toBe(enc);
			expect(new TextDecoder().decode(base32Decode(enc))).toBe(plain);
		}
	});
	it('ignores spaces, dashes and case, and rejects other characters', () => {
		expect(base32Decode('mzxw 6ytb-oi')).toEqual(ascii('foobar'));
		expect(() => base32Decode('MZXW1')).toThrow(/valid secret-key character/);
	});
});

describe('HOTP (RFC 4226 appendix D)', () => {
	it('matches the reference values', async () => {
		const secret = ascii('12345678901234567890');
		const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
		for (let c = 0; c < expected.length; c++) expect(await hotp(secret, c)).toBe(expected[c]);
	});
});

describe('TOTP (RFC 6238 appendix B)', () => {
	const seeds: Record<OtpAlgorithm, Uint8Array> = {
		'SHA-1': ascii('12345678901234567890'),
		'SHA-256': ascii('12345678901234567890123456789012'),
		'SHA-512': ascii('1234567890123456789012345678901234567890123456789012345678901234')
	};
	const table: [number, string, string, string][] = [
		[59, '94287082', '46119246', '90693936'],
		[1111111109, '07081804', '68084774', '25091201'],
		[1111111111, '14050471', '67062674', '99943326'],
		[1234567890, '89005924', '91819424', '93441116'],
		[2000000000, '69279037', '90698825', '38618901'],
		[20000000000, '65353130', '77737706', '47863826']
	];
	it('matches every test vector for SHA-1, SHA-256 and SHA-512', async () => {
		for (const [t, sha1, sha256, sha512] of table) {
			expect(await totp(seeds['SHA-1'], t * 1000, { digits: 8, algorithm: 'SHA-1' })).toBe(sha1);
			expect(await totp(seeds['SHA-256'], t * 1000, { digits: 8, algorithm: 'SHA-256' })).toBe(sha256);
			expect(await totp(seeds['SHA-512'], t * 1000, { digits: 8, algorithm: 'SHA-512' })).toBe(sha512);
		}
	});
	it('counts time steps and the seconds left', () => {
		expect(timeStep(59_000)).toBe(1);
		expect(timeStep(1_111_111_109_000)).toBe(37_037_036);
		expect(secondsLeft(59_000)).toBe(1);
		expect(secondsLeft(60_000)).toBe(30);
		expect(secondsLeft(61_500, 60)).toBe(59);
	});
	it('groups codes for reading', () => {
		expect(groupCode('123456')).toBe('123 456');
		expect(groupCode('12345678')).toBe('1234 5678');
	});
});

describe('otpauth links', () => {
	it('parses the Key Uri Format', async () => {
		const a = parseOtpauth('otpauth://totp/ACME%20Co:john.doe@email.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30');
		expect(a).toMatchObject({ type: 'totp', issuer: 'ACME Co', label: 'john.doe@email.com', algorithm: 'SHA-1', digits: 6, period: 30 });
		expect(base32Encode(a.secret)).toBe('HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ');
		expect(await codeFor(a, 0)).toMatch(/^\d{6}$/);
		const h = parseOtpauth('otpauth://hotp/Bank:me?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&counter=3&digits=8&algorithm=SHA256');
		expect(h).toMatchObject({ type: 'hotp', issuer: 'Bank', label: 'me', counter: 3, digits: 8, algorithm: 'SHA-256' });
	});
	it('rejects broken links with a clear message', () => {
		expect(() => parseOtpauth('otpauth://totp/x?issuer=y')).toThrow(/no secret/);
		expect(() => parseOtpauth('otpauth://hotp/x?secret=GEZDGNBV')).toThrow(/counter/);
		expect(() => parseOtpauth('otpauth://totp/x?secret=GEZDGNBV&digits=4')).toThrow(/digits/);
		expect(() => parseOtpauth('otpauth://totp/x?secret=GEZDGNBV&algorithm=MD5')).toThrow(/algorithm/);
		expect(() => parseOtpauth('https://example.com')).toThrow(/otpauth/);
	});
	it('round-trips through toOtpauth', () => {
		const a = parseOtpauth('otpauth://totp/Example%3Aalice%40example.com?secret=JBSWY3DPEHPK3PXP&period=60&digits=8');
		const b = parseOtpauth(toOtpauth(a));
		expect(b).toEqual(a);
		expect(toOtpauth({ ...a, issuer: 'My Bank' })).toContain('issuer=My%20Bank');
	});
	it('accepts a bare secret key', () => {
		const { accounts } = parseOtpInput('jbsw y3dp ehpk 3pxp');
		expect(base32Encode(accounts[0]!.secret)).toBe('JBSWY3DPEHPK3PXP');
		expect(() => parseOtpInput('   ')).toThrow();
	});
});

describe('Google Authenticator export', () => {
	const varint = (n: number) => {
		const out: number[] = [];
		while (n > 127) {
			out.push((n & 127) | 128);
			n = Math.floor(n / 128);
		}
		out.push(n);
		return out;
	};
	const field = (no: number, bytes: Uint8Array | number[]) => [...varint((no << 3) | 2), ...varint(bytes.length), ...bytes];
	const num = (no: number, n: number) => [...varint(no << 3), ...varint(n)];
	const otp = (secret: Uint8Array, name: string, issuer: string, alg: number, digits: number, type: number, counter = 0) => [
		...field(1, secret),
		...field(2, ascii(name)),
		...field(3, ascii(issuer)),
		...num(4, alg),
		...num(5, digits),
		...num(6, type),
		...(counter ? num(7, counter) : [])
	];

	it('imports every supported account and skips MD5 ones', async () => {
		const secret = ascii('12345678901234567890');
		const payload = new Uint8Array([
			...field(1, otp(secret, 'Example:alice@example.com', 'Example', 1, 1, 2)),
			...field(1, otp(secret, 'counter', 'Bank', 2, 2, 1, 300)),
			...field(1, otp(secret, 'old', 'Legacy', 4, 1, 2)),
			...num(2, 1),
			...num(3, 1)
		]);
		const b64 = btoa(String.fromCharCode(...payload));
		const { accounts, skipped } = parseMigration(`otpauth-migration://offline?data=${encodeURIComponent(b64)}`);
		expect(skipped).toBe(1);
		expect(accounts).toHaveLength(2);
		expect(accounts[0]).toMatchObject({ type: 'totp', issuer: 'Example', label: 'alice@example.com', algorithm: 'SHA-1', digits: 6 });
		expect(accounts[0]!.secret).toEqual(secret);
		expect(accounts[1]).toMatchObject({ type: 'hotp', issuer: 'Bank', algorithm: 'SHA-256', digits: 8, counter: 300 });
		expect(await codeFor(accounts[0]!, 59_000)).toBe('287082');
		// A '+' that arrived unescaped (as a space) still decodes.
		expect(parseOtpInput(`otpauth-migration://offline?data=${b64}`).accounts).toHaveLength(2);
		expect(() => parseMigration('otpauth-migration://offline')).toThrow(/no data/);
	});
});

describe('encrypted notes', () => {
	const fast = { memoryKiB: 1024, iterations: 1, parallelism: 1 };

	it('round-trips with the key in the link', async () => {
		const text = 'Wi-Fi: Chai-Lab · पासवर्ड 🍱\nline two';
		const frag = await sealNote(text);
		expect(frag).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
		expect(isNoteFragment(frag)).toBe(true);
		expect(needsPassphrase(frag)).toBe(false);
		expect(await openNote(`#${frag}`)).toBe(text);
		expect(await sealNote(text)).not.toBe(frag);
	});

	it('compresses long notes and keeps them intact', async () => {
		const text = 'The quick brown fox jumps over the lazy dog. '.repeat(400);
		const frag = await sealNote(text);
		expect(frag.length).toBeLessThan(text.length / 4);
		expect(await openNote(frag)).toBe(text);
	});

	it('needs the right passphrase (Argon2id)', { timeout: 30_000 }, async () => {
		const frag = await sealNote('meet at 7', { passphrase: 'correct horse', argon: fast });
		expect(frag).not.toContain('.');
		expect(needsPassphrase(frag)).toBe(true);
		await expect(openNote(frag)).rejects.toMatchObject({ code: 'passphrase' });
		await expect(openNote(frag, 'wrong horse')).rejects.toThrow(/Wrong passphrase/);
		expect(await openNote(frag, 'correct horse')).toBe('meet at 7');
	});

	it('detects tampering, missing keys and foreign links', async () => {
		const frag = await sealNote('secret');
		const [data, key] = frag.split('.') as [string, string];
		const bytes = fromBase64Url(data);
		bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
		await expect(openNote(`${toBase64Url(bytes)}.${key}`)).rejects.toMatchObject({ code: 'damaged' });
		await expect(openNote(data)).rejects.toThrow(/key is missing/);
		await expect(openNote('hello')).rejects.toBeInstanceOf(NoteError);
		expect(isNoteFragment('section-2')).toBe(false);
		expect(isNoteFragment('')).toBe(false);
		await expect(sealNote('   ')).rejects.toThrow(/Write a note/);
		await expect(sealNote('x'.repeat(MAX_NOTE_CHARS + 1))).rejects.toThrow(/up to/);
	});

	it('refuses tampered Argon2 costs', async () => {
		const frag = await sealNote('x', { passphrase: 'pw', argon: fast });
		const bytes = fromBase64Url(frag);
		new DataView(bytes.buffer).setUint32(2, 0xffffffff);
		expect(() => needsPassphrase(toBase64Url(bytes))).toThrow(NoteError);
	});
});
