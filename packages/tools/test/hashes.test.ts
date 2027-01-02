import { pbkdf2Sync, scryptSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { renderMessage, ToolError } from '@tiffin/core';
import { readHash, withoutName } from '../src/security/hashes/check';
import { randomLetters, shaCrypt } from '../src/security/hashes/crypt';
import { makeHash, SETTINGS, type Kind, type Order } from '../src/security/hashes/make';
import { inCode, inLinux, inServer, USER } from '../src/security/hashes/use';

// They take long on purpose, and a computer with much to do takes longer still.
vi.setConfig({ testTimeout: 90_000 });

const WORD = 'Grüße 4711';
const said = async (run: () => unknown) => {
	try {
		await run();
	} catch (error) {
		if (error instanceof ToolError) return renderMessage(error.detail);
		throw error;
	}
	return 'no error';
};
const note = (hash: string) => renderMessage(readHash(hash).note ?? '');
const FAST = /^Too fast for today/;
const LOW = /^The settings are lower than OWASP recommends/;

describe('hashes of other programs', () => {
	// All of the same password. Made with argon2-cffi 25.1, bcrypt 5.1 and Passlib 1.10 for Python, and with Apache's htpasswd.
	it.each([
		['Argon2id, m=1024, t=2, p=2', '$argon2id$v=19$m=1024,t=2,p=2$ofm7Bja9+FY0ApXS$LDC+Kon/X/aC32gQIWzJnFPo0d2E8d1O', LOW],
		['Argon2i, m=1024, t=2, p=2', '$argon2i$v=19$m=1024,t=2,p=2$Sm8U701nEhEZH8kk$3NJ4ah2cE8uxR/UxzsVyah7FGt//GYW3', /Argon2id/],
		['Argon2d, m=1024, t=2, p=2', '$argon2d$v=19$m=1024,t=2,p=2$5Qj+44KQO9DTZ7Zo$oPLdECayzJ0/mTTNz2FF9MfdHMGUUJ2N', /Argon2id/],
		['bcrypt, cost 4', '$2b$04$v8N.lqIxo3C4DNaQWg.lrOdZQfmOdx5tz.Tj3sXqBFWOP85Y2Qzgq', LOW],
		['bcrypt, cost 4', '$2a$04$eFmWDcveZJaMLUFw1YO4c.w0AAGgvzSiY7D4tpCUZ4oMDZ0ebsD6G', LOW],
		['bcrypt, cost 4', 'anna:$2y$04$dogfoqI2yV/JUFxuloQCZONuWeZj8oKaYyiE39wQCexNyZb/STUx6', LOW],
		['bcrypt (WordPress), cost 4', '$wp$2y$04$qL8VQY.O6vadhyacUjGVZ.KZFDML0TiWbrSQ9fkzDh/gAiM9GiQJW', LOW],
		['scrypt, N=2^6, r=8, p=2', '$scrypt$ln=6,r=8,p=2$JuaAHiUbi+fF6880PrMM+w$0XmBW6/HGubIW2SvxnGtHl4RhXs/6rEJs2YSqNuxAjE', LOW],
		['PBKDF2 (Django, SHA-256), 1,000', 'pbkdf2_sha256$1000$8y1wsUlvpbp5$l4jY6XzGwyhH+L6Il+drR78Laap7x4QjT0z19Gskatk=', LOW],
		['PBKDF2 (Django, SHA-1), 1,000', 'pbkdf2_sha1$1000$cDfBAvLeBSQu$guaLQCoCaG6P41GJG8zD1LTNd28=', LOW],
		['PBKDF2 (SHA-1), 1,000', '$pbkdf2$1000$8fyfamaDhlT33QGUVJXNAQ$OeQbsbNkfqWY1aQGdCF1dNGqWZY', LOW],
		['PBKDF2 (SHA-256), 1,000', '$pbkdf2-sha256$1000$B.c6MaKTjJDAVdHGBfzBHQ$W5GKYXLj0FqVb5MLcYBLc.pdHgUBhOQX2DutPeVoUW8', LOW],
		['PBKDF2 (SHA-512), 1,000', '$pbkdf2-sha512$1000$UrCy.l5yRGduaZXN6ER.OQ$fZMDTyIqBGSRQBTvBDiZvewL3tyXL2qMaUcdkLhBVCaq/9HGCc8aSf.9QKBTsJTfHyiSaI/o37sVoGX7uU/Tqg', LOW],
		['SHA-crypt (SHA-512), 5,000', 'root:$6$WTn5UhE861D.X4zJ$v6Oi1TykxqXZYb5WUSEENfP..jC1yyw.olmmaHw1l8JXOe48QB5CR16AM9Aij/e4QKyJAATwE3VpeajykkY39.:20455:0:99999:7:::', /^Usual for the accounts/],
		['SHA-crypt (SHA-256), 1,234', '$5$rounds=1234$QaqHIE.cvpJ/6J8X$TeXKNVuXCTfle4nv/RfaIv10uW8KfO9rr191ptZ3Er6', /^Usual for the accounts/],
		['MD5-crypt', '$1$jkKmrfCT$81smuis/e8odcIvfOydmM/', FAST],
		['MD5-crypt (Apache)', '$apr1$AFa1hIK6$qJiZMlsiypwsZRhurhky21', FAST],
		['phpass (WordPress, phpBB)', '$P$5BdppQ6jwNGsCTUfrEiSvWmd49uN9B/', FAST],
		['SHA-1 (LDAP)', '{SHA}ebW0kW/Pq/oAZCoBR2y+8tUiB4Q=', FAST],
		['SHA-1 (LDAP, SSHA)', '{SSHA}9f2JCsvs9CgiH/ytuxstMbewzdV/Npq3', FAST],
		['SHA-256 (LDAP, SSHA)', '{SSHA256}2aBvBfJpunkCYpp5I5kNgT7sSvVLBjTGZS8WmlQF3z9zCTq9N9i7oA==', FAST],
		['SHA-512 (LDAP, SSHA)', '{SSHA512}hBYgBYvMi8nPDFsknrXeBj/0af6QU5bqn5T6zD73i2OQ7leqU9kiWAHnzJlWi2VoDkbbFyNu5mAHoXtzvMmNNEezUeBoFIO0', FAST],
		['MySQL 4.1 (SHA-1)', '*425466F5D72E94FEE1B59677288AADA8DD613E7A', FAST],
		['MD5 or NT hash', 'eda26b566d633381f6dc7594f129ade0', FAST],
		['MD5 or NT hash', '6C1DBE47A74CB4A2C1DD6BAAF3028D8F', FAST],
		['SHA-1', '79b5b4916fcfabfa00642a01476cbef2d5220784', FAST],
		['SHA-256', '0b115945ed70d1d8738dac791bb83e1c31eed77d9b69d33002de4bc49d033252', FAST],
		['SHA-512', '3d3f4f7b617674c31ff0eecddb827e23b9515b575ebbddfa1bf4db6c079ed9756c0f7750368e411336787a1d3881f4ddf3c3c8c76ce3051962b0d2db13eeebd7', FAST]
	])('%s', async (name, hash, about) => {
		const known = readHash(hash);
		expect(known.name).toBe(name);
		expect(note(hash)).toMatch(about);
		expect([await known.fits!(WORD), await known.fits!(`${WORD}x`), await known.fits!('g')]).toEqual([true, false, false]);
	});
	it('reads only as much of a long password as bcrypt does, and says so', async () => {
		// From 72 bytes of a password with 80.
		const known = readHash('$2b$04$oQuDqbeC.KLhUg6LVPI7o.kGnos3me4jWdSyM1wIVi8Xahc5puzQe');
		expect([await known.fits!('ä'.repeat(40)), await known.fits!('ä'.repeat(35))]).toEqual([true, false]);
		expect(renderMessage(known.hint!('ä'.repeat(40))!)).toMatch(/^bcrypt only reads the first 72 bytes/);
		expect(known.hint!('ä'.repeat(36))).toBeUndefined();
	});
	it('agrees with Ulrich Drepper’s own tests of SHA-crypt', async () => {
		const bytes = (text: string) => new TextEncoder().encode(text);
		expect(await shaCrypt(bytes('Hello world!'), bytes('saltstringsaltst'), 10000, 512)).toBe('OW1/O6BYHV6BcXZu8QVeXbDWra3Oeqh0sbHbbMCVNSnCM/UrjmM0Dp8vOuZeHBy/YTBmSK6H9qs/y3RnOaw5v.');
		expect(await shaCrypt(bytes('a very much longer text to encrypt.  This one even stretches over morethan one line.'), bytes('anotherlongsalts'), 1400, 256)).toBe('Rx.j8H.h8HjEDGomFU8bDkXm3XIUnzyxf12oP84Bnq1');
	});
	it('takes the name and the other fields of a line away', () => {
		for (const line of ['anna:$1$a$b', 'anna:$1$a$b:20455:0:99999:7:::', ' $1$a$b ', 'a.b-c@d:$1$a$b']) expect(withoutName(line)).toBe('$1$a$b');
		expect(withoutName('anna:eda26b566d633381f6dc7594f129ade0')).toBe('eda26b566d633381f6dc7594f129ade0');
	});
	it('doesn’t start what no device could finish', async () => {
		const heavy = [
			'$argon2id$v=19$m=99999999,t=1,p=1$c2FsdHNhbHQ$YWFhYWFh', '$argon2id$v=19$m=1048576,t=99999,p=1$c2FsdHNhbHQ$YWFhYWFh', `$2b$31$${'a'.repeat(53)}`,
			'$scrypt$ln=40,r=8,p=1$c2FsdA$YWFhYQ', '$scrypt$ln=10,r=99999,p=1$c2FsdA$YWFhYQ', 'pbkdf2_sha256$999999999$a$YWFhYQ==', `$6$rounds=999999999$abc$${'a'.repeat(86)}`
		];
		for (const hash of heavy) expect(await said(() => readHash(hash).fits!('x'))).toMatch(/^This hash asks for more memory or rounds/);
	});
	it('says when it doesn’t know a hash', async () => {
		for (const text of ['', 'hello', '$2b$12$short', '$argon2id$v=19$m=1,t=1$a$b', '{SHA}!!', '{SSHA}YWE=', `$5$${'a'.repeat(50)}`, 'x'.repeat(5000)]) expect(await said(() => readHash(text))).toBe('This isn’t a password hash that’s known here. Copy the whole line.');
		const yescrypt = readHash('anna:$y$j9T$F5Jx5fExrKuPp53xLKQ..1$X3DX6M94c7o.9agCG9G317fhZg9SqC.5i5rd.RhAtQ7:20455:0:99999:7:::');
		expect([yescrypt.name, yescrypt.fits]).toEqual(['yescrypt', undefined]);
	});
	it('knows OWASP’s settings', () => {
		const good = (hash: string) => readHash(hash).good;
		const argon = (m: number, t: number) => good(`$argon2id$v=19$m=${m},t=${t},p=1$c2FsdHNhbHQ$YWFhYWFh`);
		expect([argon(19456, 2), argon(65536, 3), argon(7168, 5), argon(19456, 1), argon(7000, 9)]).toEqual([true, true, true, false, false]);
		const cost = (n: number) => good(`$2b$${String(n).padStart(2, '0')}$${'a'.repeat(53)}`);
		expect([cost(9), cost(10), cost(12)]).toEqual([false, true, true]);
		expect([good('pbkdf2_sha256$600000$a$YWFhYQ=='), good('pbkdf2_sha256$390000$a$YWFhYQ==')]).toEqual([true, false]);
		expect([good('$scrypt$ln=17,r=8,p=1$c2FsdA$YWFhYQ'), good('$scrypt$ln=14,r=8,p=1$c2FsdA$YWFhYQ')]).toEqual([true, false]);
	});
});

describe('new hashes', () => {
	const order = (kind: Kind, index = 0, more: Partial<Order> = {}): Order => ({ kind, setting: SETTINGS[kind][index]!.id, ...more });
	it('fit their password, have a salt of their own and today’s settings', async () => {
		for (const o of [order('argon2id', 4), order('scrypt', 4), order('bcrypt', 1), order('bcrypt', 1, { prefix: '$2y$' }), order('pbkdf2', 1), order('pbkdf2', 1, { form: 'passlib' }), order('shacrypt')]) {
			const [one, two] = [await makeHash(WORD, o), await makeHash(WORD, o)];
			expect(one).not.toBe(two);
			const known = readHash(one);
			expect([o.kind, known.good, await known.fits!(WORD), await known.fits!('x')]).toEqual([o.kind, true, true, false]);
		}
	});
	it('are what Node’s OpenSSL works out', async () => {
		const [, ln, r, p, salt, key] = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([^$]+)\$(.+)$/.exec(await makeHash(WORD, order('scrypt', 3)))!;
		expect(scryptSync(WORD, Buffer.from(salt!, 'base64'), 32, { N: 2 ** Number(ln), r: Number(r), p: Number(p), maxmem: 2 ** 28 }).toString('base64')).toBe(`${key}=`);
		const [, rounds, word, sum] = (await makeHash(WORD, order('pbkdf2'))).split('$');
		expect(pbkdf2Sync(WORD, word!, Number(rounds), 32, 'sha256').toString('base64')).toBe(sum);
	});
	it('have the form that other programs expect', async () => {
		expect(await makeHash(WORD, order('bcrypt', 1, { prefix: '$2y$' }))).toMatch(/^\$2y\$10\$[./A-Za-z\d]{53}$/);
		expect(await makeHash(WORD, order('shacrypt'))).toMatch(/^\$6\$[./A-Za-z\d]{16}\$[./A-Za-z\d]{86}$/);
		expect(await makeHash(WORD, order('shacrypt', 1))).toMatch(/^\$6\$rounds=100000\$/);
		expect(await makeHash(WORD, order('pbkdf2'))).toMatch(/^pbkdf2_sha256\$600000\$[A-Za-z\d]{22}\$[A-Za-z\d+/]{43}=$/);
		expect(await makeHash(WORD, order('argon2id'))).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z\d+/]{22}\$[A-Za-z\d+/]{43}$/);
		expect(randomLetters(16)).toMatch(/^[./A-Za-z\d]{16}$/);
	});
	it('aren’t made from nothing, or from more than bcrypt reads', async () => {
		expect(await said(() => makeHash('', order('bcrypt')))).toBe('Enter a password first.');
		expect(await said(() => makeHash('ä'.repeat(37), order('bcrypt', 1)))).toBe('bcrypt only reads the first 72 bytes of a password, and this one has 74. Take Argon2id, or a shorter password.');
		expect(await makeHash('ä'.repeat(36), order('bcrypt', 1))).toMatch(/^\$2b\$10\$/);
	});
});

describe('the same elsewhere', () => {
	it('uses the chosen setting in every language', () => {
		for (const kind of ['argon2id', 'bcrypt', 'scrypt', 'pbkdf2'] as Kind[])
			for (const { id, values } of SETTINGS[kind]) {
				const list = inCode(kind, id);
				expect(list.length).toBeGreaterThan(1);
				for (const { text } of list) for (const n of values) expect(text).toContain(String(n));
			}
	});
	it('puts lines where servers and Linux want them', () => {
		expect(inServer(['anna:$2y$10$a', 'bob:$2y$10$b']).at(-1)!.text).toBe('basic_auth {\n    anna $2y$10$a\n    bob $2y$10$b\n}');
		expect(inLinux('anna', '$6$a$b')[0]!.text).toBe("echo 'anna:$6$a$b' | sudo chpasswd -e");
		for (const name of ['a b', 'a:b', "a'b", 'a"b', 'a$b', 'a\\b', '', 'a\nb']) expect(USER.test(name)).toBe(false);
		for (const name of ['anna', 'anna@example.com', 'jörg', 'a.b-c_d']) expect(USER.test(name)).toBe(true);
	});
});
