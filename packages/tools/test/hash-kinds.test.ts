import { renderMessage, type UiMessage } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { identifiedCsv, identify, identifyLines, type Guess } from '../src/lib/hash-kinds';

const show = (text: UiMessage) => renderMessage(text);
const first = (line: string): Guess => identify(line)!.guesses[0]!;
const named = (line: string) => {
	const guess = identify(line)?.guesses[0];
	return guess && [show(guess.name), guess.sure, guess.passwords];
};
const parts = (line: string) => Object.fromEntries(first(line).parts.map(([name, value]) => [show(name), value]));

// All of them are of the word "tiffin", from Passlib 1.10, OpenSSL, Apache's htpasswd, argon2-cffi and Python.
const MADE: [line: string, name: string, passwords?: Guess['passwords']][] = [
	['$apr1$f8P91Uem$x7pS1SRFrCkGcdh5d49Yu/', 'MD5 crypt (Apache)', 'old'],
	['$argon2id$v=19$m=65536,t=3,p=4$Wf/piTkRTuR9E9pusO+HJg$02TCq1L6SXzHHuEtNz1SVFs6xzhUBsKwUrOoga6OOCs', 'Argon2id', 'good'],
	['{PKCS5S2}1vsaFveKZoU5wkVfV5ak271v+F2WyRET8z7IrHA9mg85hZv3Wd8X1ybR07pCAWFu', 'PBKDF2 (SHA-1)', 'low'],
	['$bcrypt-sha256$v=2,t=2b,r=12$WRpHmzAFXp11i9VDPLvlG.$ja9SnN8HU/TN/jstDKOgevo6flraPbC', 'bcrypt-sha256', 'good'],
	['_dD..O5t5ftTB6TRZVeA', 'DES crypt (BSDi)', 'old'],
	['argon2$argon2i$v=19$m=65536,t=3,p=4$6pSCdbW3gBfigKMmJt1jvA$G5GBAjIQ5EXnKH41YsaaaYtqch3Sfbk3wNWxKba7esU', 'Argon2i', 'good'],
	['bcrypt$$2b$12$CTmUbUmngokD8e8f2AcyROpvjC0Kah2hF0NDBuwR1Xd131FkSwVGe', 'bcrypt', 'good'],
	['bcrypt_sha256$$2b$12$Vo7rDCe4n6ztQ0VGg9izo.CkV1yEKjchSdFuGg.ucGthnNrICD6nS', 'bcrypt-sha256', 'good'],
	['pbkdf2_sha1$1001$SWgzb9daxJDZ$ZGavVtjLvKfnZmMywHbrJifmTBE=', 'PBKDF2 (SHA-1)', 'low'],
	['pbkdf2_sha256$1001$bCQESLmsdEav$IvMeww8iKLmeXCGg+QQ7/jCAW2Hd4209+RuPVeimqW0=', 'PBKDF2 (SHA-256)', 'low'],
	['md5$WY6h4IiAdnnd$8b80fd2552c481b6390249299e5b399d', 'MD5 with a salt', 'fast'],
	['grub.pbkdf2.sha512.1001.EA866153F40A4EAA630067B632A04C013B403F853E196704B85DE99CF3FD737425B9BDB203DA2AFDB4DA8E9E0217DAFD03DB3B5BC2BAC55521AE0653B0AD8EDC.8FB02608180824DBC5BCEFA17E380E9585F9CE84C842498E778B6B5BA80C2CC8366364FE25F80045AE8325D57EEDE232B860F23C4998FFF944965AB933BB72FA', 'PBKDF2 (SHA-512)', 'low'],
	['{CRYPT}$2b$12$ZJ7PuKvw.j9PV3rPNoXvlOJjzEoJmtiU8v2Pk2DN2xNGngsSZ9DpS', 'bcrypt', 'good'],
	['{MD5}bQQSq2/rd7m4fa4shRLLwA==', 'MD5', 'fast'],
	['{SSHA}rp8/QiN5LNBe585z/LGyZojGnWbVT+jk', 'SHA-1 with a salt', 'fast'],
	['{SHA}hNwUOyU4NfvQeC9sgeHRn12Jw7c=', 'SHA-1', 'fast'],
	['{CRYPT}$6$rounds=1001$AF5Eaek8DOMzEj5s$fYRk/7qt0OooNxqiFpQS/MaFJ4tVA1iNOhipxmPzm7iAhioHoeAattNlWeLLLKoIlB/AzDOQZXqPp9yTKDuZG.', 'SHA-512 crypt', 'old'],
	['{PBKDF2-SHA256}1001$IygPGhhAYcT9DsNkMepVGQ$S5EGfVQTRU3H9DBSmhyhIETbrVCI4nEGgOLj2eVzvIk', 'PBKDF2 (SHA-256)', 'low'],
	['5e9913b23c87a2c1aad3b435b51404ee', 'LM', 'fast'],
	['$1$Dpj9his/$RieiQgISlKGeAhgM.UKSZ0', 'MD5 crypt', 'old'],
	['0x01008AF06BB203260680F086462A364AB055C1ED390F35820E97', 'SHA-1 with a salt', 'fast'],
	['*9F2B80DA09ACD9F7915DA2775762CFE1732CE3C6', 'MySQL 4.1', 'fast'],
	['S:EDC248C315C8E66959468766ADB6DE58E7A51716005A22831703B89916A5', 'SHA-1 with a salt', 'fast'],
	['$pbkdf2$1001$rjTxxmh/yfb.hJdX2CROvw$83R6hGkL2vghqPtjnsq5oROw/P0', 'PBKDF2 (SHA-1)', 'low'],
	['$pbkdf2-sha256$1001$wyss5jeO6HYvLeo6fj5Kgw$G/qryQvyr7RtENa4kj/oH0ayz.9kYr/gHYiOcJNnk/0', 'PBKDF2 (SHA-256)', 'low'],
	['$pbkdf2-sha512$1001$tbp5OqPRYmpUiEgsE1jZnw$U7/NKZnQc72zOZS0b7WH5MGfCbynPbc8EpqDbHXTe7xoaHQAXI7wRmn9yoZPKIrlCwH.rFozEKI.UzdIG10QAw', 'PBKDF2 (SHA-512)', 'low'],
	['$P$HZeUpgcpYC1dUMvB2aca7wQ78dvM.b.', 'phpass (MD5)', 'old'],
	['$sha1$1001$1UIuHzfv$UCVnhtsZ9XQIFq4BlOvBDd4KCfjz', 'SHA-1 crypt', 'old'],
	['$5$rounds=1001$8Xp1zrwhFQtlRZZD$2c27wojBzzhqNr7GOb0rIDgVOPnjMwvj2k5JdYKmtX4', 'SHA-256 crypt', 'old'],
	['$6$rounds=1001$8da4G.GJxOo0Y6L8$nE3UzJvB2K3AP.zTb8y0VXpVbSEjIeX901a3En2pCPTn.eDRR4qT2FUBeT/TwpjZ.mZCh85ZiV2zrXrvCYwUH1', 'SHA-512 crypt', 'old'],
	['$md5,rounds=1001$Tqb/CpFe$$H6lhUKkZ2vZklO9yBzuTK.', 'MD5 crypt (Solaris)', 'old'],
	['$scrypt$ln=4,r=8,p=1$tLZQ6TvICyiB4BSa5I7+AQ$SMR4mZyx+wHldL+KybBzjZGWoIlZbloJr84zn5QG+jI', 'scrypt', 'low'],
	['asha:$2y$05$H2N7uMsXi6.o3eMzG8jYZ.yF5x.hwR3z4QKCXjokK8UV.ie3wCLwi', 'bcrypt', 'low'],
	['asha:$apr1$DU84uFJv$dq6VeGYfU1LCkDSLvua2M.', 'MD5 crypt (Apache)', 'old'],
	['sha384-7BlVG1foUD55n7a32vTW/nVtwVLKLf1Ytc7d2G/MhzGUy22hydADzUUuT1I/5Zkb', 'SHA-384'],
	['sha256:3c8b16c1447b1693ec84673956b839ca8e1b1ca2e71be2a66a0f31220b4baa9b', 'SHA-256'],
	['md5f82973f5c1ab82bd882a96a7b99a1747', 'MD5 (PostgreSQL)', 'fast'],
	['MD5:6d:04:12:ab:6f:eb:77:b9:b8:7d:ae:2c:85:12:cb:c0', 'MD5'],
	['SHA256:PIsWwUR7FpPshGc5Vrg5yo4bHKLnG+Kmag8xIgtLqps', 'SHA-256'],
	['AQAAAAEAACcQAAAAEN62TIGHL9epA68I9Qtb/1B7BXJpdoScRMUUZk0CV0GwYX3uhi1G9pgZHvl/ONg2Rg==', 'PBKDF2 (SHA-256)', 'low'],
	['asha:$y$j9T$F5Jx5fExrKuPp53xLKQ..1$X3DX6M94c7o.9agCG9G317fhZg9SqC.5i5rd.RhAtQ7:19700:0:99999:7:::', 'yescrypt', 'good'],
	['enable secret 9 $9$2MJBozw/9R3UsU$2lFhcKvpghcyw8deP25GOfyZaagyUOGBymkryvOdfo6', 'scrypt', 'low'],
	['username asha secret 8 $8$dsYGNam3K1SIJO$7nv/35M/qr6t.dVc7UY9zrJDWRVqncHub1PE9UlMQFs', 'PBKDF2 (SHA-256)', 'low'],
	['9bb58f26192e4ba00f01e2e7b136bbd8-5', 'MD5 (S3 ETag)']
];

describe('formats of their own', () => {
	it('are known for sure, whoever made them', () => {
		for (const [line, name, passwords] of MADE) expect(named(line), line).toEqual([name, true, passwords]);
	});

	it('say how they were made', () => {
		expect(parts('$2b$12$CTmUbUmngokD8e8f2Acyh.Rl4lY5mLQZVxyGNYC5pV0m3jPuVVqWq')).toEqual({ 'Cost factor': '12 (2^12 = 4,096)', Salt: 'CTmUbUmngokD8e8f2Acyh.' });
		expect(parts('$argon2id$v=19$m=65536,t=3,p=4$Wf/piTkRTuR9E9pusO+HfQ$aGVsbG8gd29ybGQgaGVsbG8gd29ybGQ')).toEqual({ 'Memory needed': '64 MB', Iterations: '3', 'Parallel threads': '4', Salt: 'Wf/piTkRTuR9E9pusO+HfQ' });
		// The cost of scrypt, as crypt() writes it: C is 14, and 6.... is 8.
		expect(parts(`$7$C6..../....SodiumChloride$${'a'.repeat(43)}`)).toEqual({ 'Cost factor': 'N = 2^14 = 16,384, r = 8, p = 1', Salt: 'SodiumChloride' });
		expect(parts(`$P$B${'a'.repeat(30)}`)).toMatchObject({ Iterations: '2^13 = 8,192' });
		expect(parts(`$5$salt$${'a'.repeat(43)}`)).toMatchObject({ Iterations: '5,000' });
	});

	it('are measured by what OWASP advises', () => {
		const verdict = (line: string) => first(line).passwords;
		const bcrypt = (cost: string) => `$2y$${cost}$${'a'.repeat(53)}`;
		expect([bcrypt('09'), bcrypt('10')].map(verdict)).toEqual(['low', 'good']);
		const argon2 = (m: number, t: number) => `$argon2id$v=19$m=${m},t=${t},p=1$c29tZXNhbHQ$aGFzaA`;
		expect([argon2(19_456, 1), argon2(19_456, 2), argon2(47_104, 1), argon2(7_168, 4), argon2(7_168, 5)].map(verdict)).toEqual(['low', 'good', 'good', 'low', 'good']);
		const argon2i = (m: number, t: number) => argon2(m, t).replace('argon2id', 'argon2i');
		expect([argon2i(65_536, 2), argon2i(65_536, 3)].map(verdict)).toEqual(['low', 'good']);
		expect([argon2(65_536, 0), argon2i(65_536, 2)].map((line) => first(line).wanted)).toEqual(['m = 19456, t = 2, p = 1', 'm = 12288, t = 3, p = 1']);
		const crypt = (rounds: number) => `$6$rounds=${rounds}$salt$${'a'.repeat(86)}`;
		expect([crypt(5000), crypt(656_000)].map(verdict)).toEqual(['old', undefined]);
		const pbkdf2 = (hash: string, rounds: number) => `pbkdf2:${hash}:${rounds}$salt$${'ab'.repeat(32)}`;
		expect([pbkdf2('sha256', 599_999), pbkdf2('sha256', 600_000), pbkdf2('sha512', 220_000), pbkdf2('sha1', 600_000)].map(verdict)).toEqual(['low', 'good', 'good', 'low']);
		const scrypt = (n: number, p: number) => `scrypt:${n}:8:${p}$salt$${'ab'.repeat(64)}`;
		expect([scrypt(131_072, 1), scrypt(32_768, 1), scrypt(32_768, 3)].map(verdict)).toEqual(['good', 'low', 'good']);
		expect(show(first(pbkdf2('sha256', 1000)).wanted!)).toBe('600,000 rounds');
	});

	it('are named even if they’re cut off, and said to be', () => {
		const cut = first('$2b$12$CTmUbUmngokD8e8f2Acyh.Rl4lY5mLQZVxyGNYC');
		expect([cut.name, cut.passwords, show(cut.note!)]).toEqual(['bcrypt', undefined, 'The rest doesn’t fit. It may be cut off, or something was added.']);
	});
});

describe('the length alone', () => {
	it('fits several, the most common first', () => {
		const names = (line: string) => identify(line)!.guesses.map(({ name }) => show(name));
		const hex = (digits: number) => '0123456789abcdef'.repeat(40).slice(3, 3 + digits);
		expect(names(hex(32)).slice(0, 4)).toEqual(['MD5', 'NTLM', 'MD4', 'LM']);
		expect(names(hex(40)).slice(0, 2)).toEqual(['SHA-1', 'RIPEMD-160']);
		expect(names(hex(64).toUpperCase()).slice(0, 2)).toEqual(['SHA-256', 'SHA3-256']);
		expect(names(hex(128))[0]).toBe('SHA-512');
		expect(names(hex(8))[0]).toBe('CRC-32');
		for (const digits of [8, 32, 40, 56, 64, 96, 128]) expect(identify(hex(digits))!.guesses.some(({ sure }) => sure), `${digits}`).toBe(false);
		expect(show(first(hex(32)).why)).toBe('32 hexadecimal digits are 128 bits.');
		// 32 bytes in Base64 can be a key as well.
		const key = first('PIsWwUR7FpPshGc5Vrg5yo4bHKLnG+KmagQj9DdrmHk=');
		expect([key.name, show(key.note!)]).toEqual(['SHA-256', 'A key or other random bytes look the same.']);
		expect(names(hex(30))).toEqual([]);
	});

	it('is all there is to go by behind 0x as well', () => {
		const hex = (digits: number) => '9f86d081884c7d65'.repeat(8).slice(0, digits);
		// As SQL Server writes what HASHBYTES gives, and as Ethereum writes hashes and private keys.
		for (const digits of [8, 32, 40, 56, 64, 96, 128]) expect(identify(`0x${hex(digits).toUpperCase()}`)!.guesses, `${digits}`).toEqual(identify(hex(digits))!.guesses);
		expect(named(`0x${hex(64)}`)).toEqual(['SHA-256', false, 'fast']);
		expect(identify(`0x${hex(64)}`)!.guesses.map(({ name }) => name)).toContain('Keccak-256');
		expect(named(`SELECT 0x${hex(64)} AS hash;`)).toEqual(['SHA-256', false, 'fast']);
	});

	it('is enough when nothing was hashed', () => {
		// From Python's hashlib, with b''.
		for (const [hash, name] of [['d41d8cd98f00b204e9800998ecf8427e', 'MD5'], ['DA39A3EE5E6B4B0D3255BFEF95601890AFD80709', 'SHA-1'], ['e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'SHA-256'], ['31d6cfe0d16ae931b73c59d7e0c089c0', 'NTLM']] as const)
			expect(identify(hash)!.guesses.map((guess) => [guess.name, guess.sure, show(guess.note!)])).toEqual([[name, true, 'This comes out when nothing goes in: an empty text or file.']]);
	});
});

describe('what’s around it', () => {
	const MD5 = '6d0412ab6feb77b9b87dae2c8512cbc0';
	const look = (line: string) => [identify(line)!.hash, ...(named(line) ?? [])].slice(0, 3);

	it('isn’t part of the hash', () => {
		const shadow = `$6$salt$${'a'.repeat(86)}`;
		for (const line of [`asha:${shadow}:19700:0:99999:7:::`, `asha:!${shadow}:19700:0:99999:7:::`, `hash=${shadow}`, `{"user":"asha","hash":"${shadow}"}`]) expect(look(line), line).toEqual([shadow, 'SHA-512 crypt', true]);
		for (const line of [`asha@example.com:${MD5}`, `${MD5}  menu.pdf`, `${MD5} *menu.pdf`, `3,asha,${MD5},2027-01-02`, `"${MD5}"`]) expect(look(line), line).toEqual([MD5, 'MD5', false]);
		expect(look(`enable secret 5 $1$Dpj9his/$RieiQgISlKGeAhgM.UKSZ0`)[1]).toBe('MD5 crypt');
		expect(look('username asha password 7 051F0F09274540')).toEqual(['051F0F09274540', 'Cisco IOS (type 7)', true]);
		expect(look('051F0F09274540')).toEqual(['051F0F09274540', 'Cisco IOS (type 7)', false]);
		expect(look(`${MD5}:pepper`)).toEqual([MD5, 'MD5', false]);
		expect(named(`${MD5}:w3sLPVDkWAEMX3lC4tCpGhqrA4ByoVeD`)).toEqual(['MD5 with a salt', true, 'fast']);
		expect(look('menu.pdf 1C291CA3')).toEqual(['1C291CA3', 'CRC-32', false]);
	});

	it('can name it', () => {
		for (const [line, name] of [[`MD5 (menu.pdf) = ${MD5}`, 'MD5'], [`SHA2-256(menu (2).pdf)= ${MD5}${MD5}`, 'SHA-256'], [`SHA3-256(a)= ${MD5}${MD5}`, 'SHA3-256'], [`RIPEMD-160(a)= ${MD5}00112233`, 'RIPEMD-160'], [`SHA512 (a) = ${MD5.repeat(4)}`, 'SHA-512'], [`BLAKE2b-512 (a) = ${MD5.repeat(4)}`, 'BLAKE2b-512']] as const) expect(named(line), line).toEqual([name, true, 'fast']);
		const windows = first(`asha:1001:5e9913b23c87a2c1aad3b435b51404ee:${MD5}:::`);
		expect([windows.name, show(windows.note!)]).toEqual(['NTLM', 'The line has an LM hash as well, which is far weaker.']);
		expect(look(`aad3b435b51404eeaad3b435b51404ee:${MD5}`)).toEqual([MD5, 'NTLM', true]);
	});
});

describe('no hash at all', () => {
	it('is called what it is', () => {
		expect(named('6ba7b810-9dad-11d1-80b4-00c04fd430c8')![0]).toBe('UUID');
		expect(named('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhc2hhIn0.f1nXZ3V_Hrr6ee-AFCTLaHRnrkiKmio2t3JqwL32guY')![0]).toBe('JSON Web Token');
		expect(parts('48656c6c6f2066726f6d2054696666696e')).toEqual({ Text: 'Hello from Tiffin' });
		expect(parts('SGVsbG8gZnJvbSBUaWZmaW4sIGEgdGV4dCBpbiBCYXNlNjQ=')).toEqual({ Text: 'Hello from Tiffin, a text in Base64' });
		expect(named('{noop}tiffin')![0]).toBe('Password in plain text');
		for (const line of ['hello', 'What kind of hash is this?', 'PWDSALTEDHASH', 'daemon:*:19700:0:99999:7:::', '4111111111111111', '1234567890', '20270102143105', 'Order 12345678 of 2027-01-02, a facade', '$unknown$abc', '9876543210', '…', 'नमस्ते']) expect(identify(line)!.guesses, line).toEqual([]);
		for (const line of ['', '   ']) expect(identify(line)).toBeNull();
	});

	it('doesn’t take long, whatever it is', () => {
		const started = performance.now();
		for (const piece of ['$', ':', '$argon2id$', '$argon2id$v=19$m=1', 'a:', '::', '(', 'MD5 (', 'a=', '{SSHA}', '0', '-', '=', '$6$', 'eyJ.', '{', '"']) identify(piece.repeat(Math.ceil(20_000 / piece.length)));
		expect(performance.now() - started).toBeLessThan(3000);
	});
});

it('looks at a line only once while others change', () => {
	const [md5, sha1] = ['d41d8cd98f00b204e9800998ecf8427e', 'da39a3ee5e6b4b0d3255bfef95601890afd80709'];
	const look = identifyLines();
	const before = look([md5, '', sha1, 'x']);
	expect(before.map(({ line, guesses }) => [line, guesses[0]?.name])).toEqual([[1, 'MD5'], [3, 'SHA-1'], [4, undefined]]);
	const after = look(['new', sha1, md5]);
	expect(after.map(({ line, guesses }) => [line, guesses[0]?.name])).toEqual([[1, undefined], [2, 'SHA-1'], [3, 'MD5']]);
	expect(after[2]!.guesses).toBe(before[0]!.guesses);
	// What's gone is forgotten.
	look([]);
	expect(look([md5])[0]!.guesses).not.toBe(before[0]!.guesses);
});

it('saves one line for each', () => {
	const found = ['d41d8cd98f00b204e9800998ecf8427e', 'x', `{SSHA}${'a'.repeat(32)}`, 'ab'.repeat(24)].map((text, i) => ({ line: i + 1, ...identify(text)! }));
	expect(identifiedCsv(found, show)).toBe(['Line,Hash,Kind,Certain,Others', '1,d41d8cd98f00b204e9800998ecf8427e,MD5,yes,', '2,x,,,', `3,{SSHA}${'a'.repeat(32)},SHA-1 with a salt,yes,`, `4,${'ab'.repeat(24)},Tiger-192,no,"SHA-1 with a salt, HAVAL-192"`, ''].join('\r\n'));
});
