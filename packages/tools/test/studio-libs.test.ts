import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { base64ToUtf8, decodeJwt, hashText, htmlDecode, htmlEncode, parseTimestamp, utf8ToBase64, uuidv7, verifyJwtHmac } from '../src/lib/codec';
import { generatePassphrase, generatePassword, randomInt, WORDLIST_SIZE } from '../src/lib/passwords';
import { tableName } from '../src/lib/sqlite';
import { vcardPayload, wifiPayload } from '../src/lib/qr';

describe('codec', () => {
	it('round-trips UTF-8 Base64 (standard and URL-safe)', () => {
		const s = 'नमस्ते 👋 <tiffin>';
		expect(base64ToUtf8(utf8ToBase64(s))).toBe(s);
		expect(utf8ToBase64('??>', true)).toBe('Pz8-');
		expect(base64ToUtf8('Pz8-')).toBe('??>');
		expect(base64ToUtf8('data:text/plain;base64,aGk=')).toBe('hi');
	});

	it('encodes and decodes HTML entities', () => {
		expect(htmlEncode(`<a href="x">Tom & 'Jerry'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;');
		expect(htmlDecode('&lt;p&gt;&copy; &#x1F371; &#65; &unknown;')).toBe('<p>© 🍱 A &unknown;');
	});

	it('decodes and verifies HS256 JWTs', async () => {
		// jwt.io sample token, secret "your-256-bit-secret".
		const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
		const d = decodeJwt(`Bearer ${token}`);
		expect(d.header).toEqual({ alg: 'HS256', typ: 'JWT' });
		expect(d.payload.name).toBe('John Doe');
		expect(d.issuedAt?.toISOString()).toBe('2018-01-18T01:30:22.000Z');
		expect(await verifyJwtHmac(token, 'your-256-bit-secret')).toBe(true);
		expect(await verifyJwtHmac(token, 'wrong')).toBe(false);
		expect(() => decodeJwt('nope')).toThrow(/three parts/);
	});

	it('hashes text as every other program does', async () => {
		const lengths = Array.from({ length: 140 }, (_, i) => 'x'.repeat(i));
		for (const text of [...lengths, 'नमस्ते 👋', 'half an emoji: \ud83d', 'long '.repeat(50_000)])
			for (const name of ['md5', 'sha1', 'sha256', 'sha512'] as const)
				expect(await hashText(text, name), `${name} of ${text.length} characters`).toBe(createHash(name).update(text).digest('hex'));
	});

	it('hashes on a page without a secure connection too', async () => {
		vi.stubGlobal('crypto', {});
		expect(await hashText('abc', 'sha1')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
		vi.unstubAllGlobals();
	});

	it('makes time-ordered UUIDv7s', () => {
		const a = uuidv7(1_700_000_000_000);
		const b = uuidv7(1_700_000_000_001);
		expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(a < b).toBe(true);
		expect(a.slice(0, 13)).toBe('018bcfe5-6800');
	});

	it('parses seconds, milliseconds and ISO timestamps', () => {
		expect(parseTimestamp('1700000000')?.toISOString()).toBe('2023-11-14T22:13:20.000Z');
		expect(parseTimestamp('1700000000000')?.toISOString()).toBe('2023-11-14T22:13:20.000Z');
		expect(parseTimestamp('2024-02-29T12:00:00Z')?.getUTCDate()).toBe(29);
		expect(parseTimestamp('not a date')).toBeNull();
	});
});

describe('passwords', () => {
	it('draws unbiased integers in range', () => {
		const counts = new Array(6).fill(0);
		for (let i = 0; i < 6000; i++) counts[randomInt(6)]++;
		for (const c of counts) expect(c).toBeGreaterThan(800);
		expect(() => randomInt(0)).toThrow();
	});

	it('includes every selected character set and reports entropy', () => {
		for (let i = 0; i < 50; i++) {
			const { value, bits } = generatePassword({ length: 12, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: true });
			expect(value).toHaveLength(12);
			expect(value).toMatch(/[a-z]/);
			expect(value).toMatch(/[A-Z]/);
			expect(value).toMatch(/[0-9]/);
			expect(value).toMatch(/[^a-zA-Z0-9]/);
			expect(value).not.toMatch(/[Il1O0o]/);
			expect(bits).toBeGreaterThan(70);
		}
	});

	it('builds diceware passphrases from the EFF list', () => {
		expect(WORDLIST_SIZE).toBe(7776);
		const { value, bits } = generatePassphrase({ words: 5, separator: '-', capitalize: true, number: false });
		expect(value.split('-')).toHaveLength(5);
		expect(value).toMatch(/^([A-Z][a-z-]*-?){5}$/);
		expect(bits).toBe(64);
	});
});

describe('helpers', () => {
	it('derives safe unique SQL table names', () => {
		const taken = new Set<string>();
		expect(tableName('Sales Q1.csv', taken)).toBe('sales_q1');
		expect(tableName('sales-q1.json', taken)).toBe('sales_q1_2');
		expect(tableName('2024.csv', taken)).toBe('t_2024');
	});

	it('builds Wi-Fi and contact QR payloads', () => {
		expect(wifiPayload('Cafe;Wifi', 'p:ss', 'WPA', false)).toBe('WIFI:T:WPA;S:Cafe\\;Wifi;P:p\\:ss;;');
		expect(wifiPayload('Open', '', 'nopass', true)).toBe('WIFI:T:nopass;S:Open;H:true;;');
		expect(vcardPayload({ name: 'Ana B', phone: '+1 555', email: '', org: '', url: '' })).toBe('BEGIN:VCARD\nVERSION:3.0\nFN:Ana B\nTEL:+1 555\nEND:VCARD');
	});
});

describe('strength', () => {
	it('scores weak and strong passwords', async () => {
		const { strength } = await import('../src/lib/passwords');
		const weak = await strength('password123');
		const strong = await strength('correct-Horse-battery-staple-91');
		expect(weak.score).toBeLessThanOrEqual(1);
		expect(strong.score).toBe(4);
		expect(strong.crackTime).toMatch(/centuries|years/);
	});
});

describe('JSON error location', () => {
	it('finds trailing commas, bad keys and early ends on the right line', async () => {
		const { locateJsonError } = await import('../src/lib/json-locate');
		expect(locateJsonError('{"a": [1, 2]}')).toBeNull();
		expect(locateJsonError('\uFEFF[true, null, -1.5e3, "\\u00e9"]')).toBeNull();
		expect(locateJsonError('{\n  "a": 1,\n  "b": [1, 2,]\n}')).toMatchObject({ line: 3, column: 14, expected: expect.stringMatching(/trailing commas/) });
		expect(locateJsonError("{'a': 1}")).toMatchObject({ line: 1, column: 2, expected: 'a "quoted" key' });
		expect(locateJsonError('[1, 2')).toMatchObject({ expected: '"," or "]"' });
		expect(locateJsonError('{"a": tru}')).toMatchObject({ column: 7, expected: 'a value' });
		expect(locateJsonError('{"a": 1} x')).toMatchObject({ expected: 'the end of the document' });
	});

	it('reports line and column through parseJson in every browser', async () => {
		const { parseJson } = await import('../src/lib/table');
		expect(() => parseJson('{\n  "x": [1,]\n}', 'data.json')).toThrow(/line 2, column 11/);
	});
});
