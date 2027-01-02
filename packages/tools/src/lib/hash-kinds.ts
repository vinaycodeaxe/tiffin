/** Tells what kind of hash something may be, by how it's written. It never looks for what was hashed. */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { csvField } from './money';

/**
 * How well it keeps passwords today: `good`, `low` when it would with a higher setting, `old` when it was made for them
 * but is too fast by now, and `fast` when it never was.
 */
export type Verdict = 'good' | 'low' | 'old' | 'fast';

export interface Guess {
	/** Names of algorithms aren't translated. */
	name: UiMessage;
	/** Only its own format looks like this. Otherwise others do as well. */
	sure: boolean;
	why: UiMessage;
	/** Where it's found. Names of programs aren't translated. */
	where?: UiMessage;
	passwords?: Verdict;
	/** What OWASP advises instead of a low setting. */
	wanted?: UiMessage;
	/** Two files with the same value can be made, or the value only finds accidents. */
	files?: 'good' | 'broken' | 'accidents';
	/** What the parts of it say. */
	parts: [name: UiMessage, value: string][];
	note?: UiMessage;
}

export interface Identified {
	/** The part of the line that was looked at. */
	hash: string;
	/** The most likely first. None if nothing fits. */
	guesses: Guess[];
}

const COST = uiLabel('Cost factor');
const ROUNDS = uiLabel('Iterations');
const MEMORY = uiLabel('Memory needed');
const LANES = uiLabel('Parallel threads');
const SALT = uiLabel('Salt');
const KIND = uiLabel('Kind');

/** The letters that crypt() uses for numbers, from 0 to 63. */
const LETTERS = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const number = (value: number | string) => Number(value).toLocaleString('en');
const power = (log: number) => `${Number.isInteger(log) ? `2^${log} = ` : ''}${number(2 ** log)}`;

interface Format extends Pick<Guess, 'where' | 'passwords' | 'files' | 'note'> {
	name: UiMessage | ((found: RegExpExecArray) => UiMessage);
	whole: RegExp;
	/** What it starts with, when that tells it apart from everything else. */
	start?: RegExp;
	/** What's in it, and how good its settings are. */
	read?: (found: RegExpExecArray) => Partial<Guess>;
}

/** What OWASP advises: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html, January 2027. */
const PBKDF2_ROUNDS: Record<string, number> = { sha1: 1_400_000, sha256: 600_000, sha512: 220_000 };
function pbkdf2(hash: string, rounds: string | number, salt?: string): Partial<Guess> {
	const wanted = PBKDF2_ROUNDS[hash] ?? PBKDF2_ROUNDS.sha256!;
	return {
		parts: [[ROUNDS, number(rounds)], ...(salt ? [[SALT, salt] as [UiMessage, string]] : [])],
		...(Number(rounds) < wanted ? { passwords: 'low', wanted: phrase('{count} rounds', { count: number(wanted) }) } : { passwords: 'good' })
	};
}
function scrypt(log: number, r: number, p: number, salt?: string): Partial<Guess> {
	const enough = r >= 8 && (log > 16 || [[16, 2], [15, 3], [14, 5], [13, 10]].some(([n, lanes]) => log === n && p >= lanes!));
	return {
		parts: [[COST, `N = ${power(log)}, r = ${r}, p = ${p}`], ...(salt ? [[SALT, salt] as [UiMessage, string]] : [])],
		...(enough ? { passwords: 'good' } : { passwords: 'low', wanted: 'N = 2^17, r = 8, p = 1' })
	};
}
const bcrypt = (cost: string, salt: string): Partial<Guess> => ({
	parts: [[COST, `${Number(cost)} (${power(Number(cost))})`], [SALT, salt]],
	...(Number(cost) < 10 ? { passwords: 'low', wanted: phrase('a cost factor of {count}', { count: 10 }) } : { passwords: 'good' })
});
/** Numbers of 30 bits in crypt's letters, the lowest six first. */
const small = (text: string) => [...text].reduce((sum, letter, i) => sum + LETTERS.indexOf(letter) * 64 ** i, 0);

const TICKET = uiLabel('This isn’t a stored password. It comes from signing in over a network.');
const salted = (hash: string) => phrase('{hash} with a salt', { hash });
const OPEN = uiLabel('This isn’t a hash. Anybody can turn it back into the text, without a password.');
const LIKE_IT = uiLabel('Its parts have the order and length of this format.');
const NOTHING = uiLabel('This comes out when nothing goes in: an empty text or file.');
const SPRING = uiLabel('{id} in front says how it was made, so that kinds can be mixed.');

const FORMATS: Format[] = [
	{
		name: 'bcrypt', where: 'PHP, Laravel, Ruby on Rails, Node.js, OpenBSD', start: /^\$2[abxy]?\$/,
		whole: /^\$2([abxy]?)\$(\d\d)\$([./\dA-Za-z]{22})[./\dA-Za-z]{31}$/, read: ([, kind, cost, salt]) => ({ ...bcrypt(cost!, salt!), note: kind === 'x' ? undefined : uiLabel('It only reads the first 72 bytes of a password.') })
	},
	{ name: 'bcrypt (WordPress)', where: 'WordPress 6.8+', start: /^\$wp\$2y\$/, whole: /^\$wp\$2y\$(\d\d)\$([./\dA-Za-z]{22})[./\dA-Za-z]{31}$/, read: ([, cost, salt]) => bcrypt(cost!, salt!) },
	{ name: ([, sha]) => (sha ? 'bcrypt-sha256' : 'bcrypt'), where: 'Django', start: /^bcrypt(?:_sha256)?\$/, whole: /^bcrypt(_sha256)?\$\$2[aby]\$(\d\d)\$([./\dA-Za-z]{22})[./\dA-Za-z]{31}$/, read: ([, , cost, salt]) => bcrypt(cost!, salt!) },
	{ name: 'bcrypt-sha256', where: 'Python (Passlib)', start: /^\$bcrypt-sha256\$/, whole: /^\$bcrypt-sha256\$(?:v=2,t=)?2[aby],(?:r=)?(\d+)\$([./\dA-Za-z]{22})\$[./\dA-Za-z]{31}$/, read: ([, cost, salt]) => bcrypt(cost!, salt!) },
	{
		name: ([, , kind]) => `Argon2${kind}`, where: 'PHP, Django', start: /^(?:argon2)?\$argon2(?:id|i|d)\$/,
		whole: /^(argon2)?\$argon2(id|i|d)\$(?:v=\d+\$)?m=(\d+),t=(\d+),p=(\d+)(?:,[^$]*)?\$([\w+/-]+)(?:\$[\w+/-]+)?$/,
		read: ([, , kind, m, t, p, salt]) => ({
			parts: [[MEMORY, `${number(Number(m) / 1024)} MB`], [ROUNDS, t!], [LANES, p!], [SALT, salt!]],
			...([[47_104, 1], [19_456, 2], [12_288, 3], [9_216, 4], [7_168, 5]].some(([memory, rounds]) => Number(m) >= memory! && Number(t) >= rounds! && (kind !== 'i' || Number(t) > 2)) ? { passwords: 'good' } : { passwords: 'low', wanted: kind === 'i' ? 'm = 12288, t = 3, p = 1' : 'm = 19456, t = 2, p = 1' })
		})
	},
	{ name: ([, gost]) => (gost ? 'gost-yescrypt' : 'yescrypt'), where: 'Linux: /etc/shadow', passwords: 'good', start: /^\$g?y\$/, whole: /^\$(g?)y\$([./\dA-Za-z]+)\$([./\dA-Za-z]{0,86})\$[./\dA-Za-z]{43}$/, read: ([, , , salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: 'scrypt', where: 'Linux, FreeBSD', whole: /^\$7\$([./\dA-Za-z])([./\dA-Za-z]{5})([./\dA-Za-z]{5})([./\dA-Za-z]*)\$[./\dA-Za-z]{43}$/, read: ([, log, r, p, salt]) => scrypt(small(log!), small(r!), small(p!), salt) },
	{ name: 'scrypt', where: 'Python (Passlib)', start: /^\$scrypt\$/, whole: /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([\w+/.-]*)\$[\w+/.-]+$/, read: ([, log, r, p, salt]) => scrypt(Number(log), Number(r), Number(p), salt) },
	{ name: 'scrypt', where: 'Flask (Werkzeug)', start: /^scrypt:\d/, whole: /^scrypt:(\d+):(\d+):(\d+)\$([^$]+)\$[\da-f]{128}$/, read: ([, n, r, p, salt]) => scrypt(Math.log2(Number(n)), Number(r), Number(p), salt) },
	{ name: 'scrypt', where: 'Django', start: /^scrypt\$\d/, whole: /^scrypt\$(\d+)\$([^$]+)\$(\d+)\$(\d+)\$[\w+/]{86}==$/, read: ([, n, salt, r, p]) => scrypt(Math.log2(Number(n)), Number(r), Number(p), salt) },
	{ name: 'scrypt', start: /^SCRYPT:\d/, whole: /^SCRYPT:(\d+):(\d+):(\d+):([\w+/=]+):[\w+/=]+$/, read: ([, n, r, p, salt]) => scrypt(Math.log2(Number(n)), Number(r), Number(p), salt) },
	{ name: 'scrypt', where: 'Cisco IOS (type 9)', whole: /^\$9\$([./\dA-Za-z]{14})\$[./\dA-Za-z]{43}$/, read: ([, salt]) => scrypt(14, 1, 1, salt) },
	...(['SHA-256', 'SHA-512'] as const).map((hash, i): Format => ({
		name: `${hash} crypt`, where: 'Linux: /etc/shadow', start: new RegExp(`^\\$${5 + i}\\$`),
		whole: new RegExp(`^\\$${5 + i}\\$(?:rounds=(\\d+)\\$)?([^$:\\s]{0,16})\\$[./\\dA-Za-z]{${i ? 86 : 43}}$`), read: ([, rounds = 5000, salt]) => ({
			parts: [[ROUNDS, number(rounds)], [SALT, salt!]],
			// With twice the rounds of PBKDF2, it's as slow. Hardly anybody sets that many.
			...(Number(rounds) < 2 * PBKDF2_ROUNDS[i ? 'sha512' : 'sha256']! && { passwords: 'old' })
		})
	})),
	{ name: 'MD5 crypt', where: 'Linux, Cisco IOS (type 5)', passwords: 'old', start: /^\$1\$/, whole: /^\$1\$([^$:\s]{0,8})\$[./\dA-Za-z]{22}$/, read: ([, salt]) => ({ parts: [[ROUNDS, '1,000'], [SALT, salt!]] }) },
	{ name: 'MD5 crypt (Apache)', where: 'Apache: .htpasswd', passwords: 'old', start: /^\$apr1\$/, whole: /^\$apr1\$([^$:\s]{0,8})\$[./\dA-Za-z]{22}$/, read: ([, salt]) => ({ parts: [[ROUNDS, '1,000'], [SALT, salt!]] }) },
	{ name: 'MD5 crypt (Solaris)', where: 'Solaris', passwords: 'old', start: /^\$md5[,$]/, whole: /^\$md5(?:,rounds=(\d+))?\$([^$]+)\$\$?[./\dA-Za-z]{22}$/, read: ([, rounds = 0, salt]) => ({ parts: [[ROUNDS, number(4096 + Number(rounds))], [SALT, salt!]] }) },
	{ name: 'SHA-1 crypt', where: 'NetBSD, Juniper', passwords: 'old', start: /^\$sha1\$/, whole: /^\$sha1\$(\d+)\$([./\dA-Za-z]+)\$[./\dA-Za-z]{28}$/, read: ([, rounds, salt]) => ({ parts: [[ROUNDS, number(rounds!)], [SALT, salt!]] }) },
	{ name: 'SM3 crypt', where: 'Linux: /etc/shadow', passwords: 'old', start: /^\$sm3\$/, whole: /^\$sm3\$(?:rounds=(\d+)\$)?([^$:\s]{0,16})\$[./\dA-Za-z]{43}$/, read: ([, rounds = 5000, salt]) => ({ parts: [[ROUNDS, number(rounds)], [SALT, salt!]] }) },
	{ name: 'DES crypt (BSDi)', where: 'BSD', passwords: 'old', whole: /^_([./\dA-Za-z]{4})([./\dA-Za-z]{4})[./\dA-Za-z]{11}$/, read: ([, rounds, salt]) => ({ parts: [[ROUNDS, number(small(rounds!))], [SALT, salt!]] }) },
	{ name: 'phpass (MD5)', where: 'WordPress, phpBB, Joomla', passwords: 'old', start: /^\$[PH]\$/, whole: /^\$[PH]\$([./\dA-Za-z])([./\dA-Za-z]{8})[./\dA-Za-z]{22}$/, read: ([, log, salt]) => ({ parts: [[ROUNDS, power(small(log!))], [SALT, salt!]] }) },
	{ name: 'phpass (SHA-512)', where: 'Drupal 7 to 10', passwords: 'old', start: /^\$S\$/, whole: /^\$S\$([./\dA-Za-z])([./\dA-Za-z]{8})[./\dA-Za-z]{43}$/, read: ([, log, salt]) => ({ parts: [[ROUNDS, power(small(log!))], [SALT, salt!]] }) },
	{ name: ([, hash]) => `PBKDF2 (${shaName(hash!)})`, where: 'Django', start: /^pbkdf2_sha/, whole: /^pbkdf2_(sha1|sha256)\$(\d+)\$([^$]+)\$[\w+/]+=*$/, read: ([, hash, rounds, salt]) => pbkdf2(hash!, rounds!, salt) },
	{ name: ([, hash]) => `PBKDF2 (${shaName(hash!)})`, where: 'Flask (Werkzeug)', start: /^pbkdf2:sha/, whole: /^pbkdf2:(sha1|sha256|sha512):(\d+)\$([^$]+)\$[\da-f]+$/, read: ([, hash, rounds, salt]) => pbkdf2(hash!, rounds!, salt) },
	{ name: ([, hash = 'sha1']) => `PBKDF2 (${shaName(hash)})`, where: 'Python (Passlib)', start: /^\$pbkdf2[-$]/, whole: /^\$pbkdf2(?:-hmac)?(?:-(sha1|sha256|sha512))?\$(\d+)\$([./\w+=]*)\$[./\w+=]+$/, read: ([, hash = 'sha1', rounds, salt]) => pbkdf2(hash, rounds!, salt) },
	{ name: 'PBKDF2 (SHA-512)', where: 'GRUB', start: /^grub\.pbkdf2\./, whole: /^grub\.pbkdf2\.sha512\.(\d+)\.([\dA-F]+)\.[\dA-F]+$/i, read: ([, rounds, salt]) => pbkdf2('sha512', rounds!, salt) },
	{ name: 'PBKDF2 (SHA-512)', where: 'macOS', start: /^\$ml\$/, whole: /^\$ml\$(\d+)\$([\da-f]+)\$[\da-f]+$/, read: ([, rounds, salt]) => pbkdf2('sha512', rounds!, salt) },
	{ name: 'PBKDF2 (SHA-512)', where: 'Mosquitto', whole: /^\$7\$(\d+)\$([\w+/]+=*)\$[\w+/]{86}==$/, read: ([, rounds, salt]) => pbkdf2('sha512', rounds!, salt) },
	{ name: 'PBKDF2 (SHA-256)', where: 'Cisco IOS (type 8)', whole: /^\$8\$([./\dA-Za-z]{14})\$[./\dA-Za-z]{43}$/, read: ([, salt]) => pbkdf2('sha256', 20_000, salt) },
	{ name: ([, hash = 'sha1']) => `PBKDF2 (${shaName(hash)})`, where: 'OpenLDAP', start: /^\{PBKDF2/, whole: /^\{PBKDF2(?:-(SHA1|SHA256|SHA512))?\}(\d+)\$([./\w]+)\$[./\w]+$/, read: ([, hash = 'sha1', rounds, salt]) => pbkdf2(hash.toLowerCase(), rounds!, salt) },
	{ name: 'PBKDF2 (SHA-1)', where: 'Jira, Confluence', start: /^\{PKCS5S2\}/, whole: /^\{PKCS5S2\}[\w+/]{64}$/, read: () => pbkdf2('sha1', 10_000) },
	{ name: ([, hash]) => `PBKDF2 (${shaName(hash!)})`, whole: /^(sha1|sha256|sha512):(\d+):(?:\d+:)?([\w+/]+=*):[\w+/]+=*$/, read: ([, hash, rounds, salt]) => pbkdf2(hash!, rounds!, salt) },
	{ name: 'SCRAM-SHA-256', where: 'PostgreSQL 10+', start: /^SCRAM-SHA-256\$/, whole: /^SCRAM-SHA-256\$(\d+):([\w+/]+=*)\$[\w+/]{43}=:[\w+/]{43}=$/, read: ([, rounds, salt]) => pbkdf2('sha256', rounds!, salt) },
	{ name: 'MD5 (PostgreSQL)', where: 'PostgreSQL', passwords: 'fast', whole: /^md5[\da-f]{32}$/, read: () => ({ note: uiLabel('The name of the user is the salt.') }) },
	{ name: 'MySQL 4.1', where: 'MySQL 4.1 to 8, MariaDB', passwords: 'fast', whole: /^\*[\dA-F]{40}$/i },
	{ name: 'SHA-256 crypt (MySQL)', where: 'MySQL 8+', passwords: 'old', start: /^\$A\$\d{3}\$/, whole: /^\$A\$([\dA-F]{3})\$[^]{20}[./\dA-Za-z]{43}$/i, read: ([, rounds]) => ({ parts: [[ROUNDS, number(parseInt(rounds!, 16) * 1000)]] }) },
	{ name: 'PBKDF2 (SHA-512)', where: 'Microsoft SQL Server 2025', whole: /^0x0300([\dA-F]{8})[\dA-F]{128}$/i, read: ([, salt]) => pbkdf2('sha512', 100_000, salt) },
	{ name: salted('SHA-512'), where: 'Microsoft SQL Server 2012+', passwords: 'fast', whole: /^0x0200([\dA-F]{8})[\dA-F]{128}$/i, read: ([, salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: salted('SHA-1'), where: 'Microsoft SQL Server 2000 to 2008', passwords: 'fast', whole: /^0x0100([\dA-F]{8})[\dA-F]{40}(?:[\dA-F]{40})?$/i, read: ([, salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: salted('SHA-1'), where: 'Oracle 11g+', passwords: 'fast', whole: /^S:[\dA-F]{40}([\dA-F]{20})(?:;.*)?$/i, read: ([, salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: 'PBKDF2 (SHA-512)', where: 'Oracle 12c+', whole: /^(?:S:.*;)?T:[\dA-F]{128}([\dA-F]{32})(?:;.*)?$/i, read: ([, salt]) => pbkdf2('sha512', 4096, salt) },
	{ name: ([, hash]) => `PBKDF2 (${shaName(hash!)})`, where: 'AIX', whole: /^\{s(sha1|sha256|sha512)\}(\d\d)\$([^$]+)\$[./\w]+$/, read: ([, hash, log, salt]) => pbkdf2(hash!, 2 ** Number(log), salt) },
	...Object.entries({ SSHA: 'SHA-1', SSHA256: 'SHA-256', SSHA384: 'SHA-384', SSHA512: 'SHA-512', SMD5: 'MD5' }).map(([tag, hash]): Format => ({ name: salted(hash), where: 'LDAP', passwords: 'fast', start: new RegExp(`^\\{${tag}\\}`, 'i'), whole: new RegExp(`^\\{${tag}\\}[\\w+/]+={0,2}$`, 'i') })),
	...Object.entries({ SHA: 'SHA-1', SHA256: 'SHA-256', SHA384: 'SHA-384', SHA512: 'SHA-512', MD5: 'MD5' }).map(([tag, hash]): Format => ({ name: hash, where: tag === 'SHA' ? 'LDAP, Apache: .htpasswd' : 'LDAP', passwords: 'fast', start: new RegExp(`^\\{${tag}\\}`, 'i'), whole: new RegExp(`^\\{${tag}\\}(?:[\\w+/]+={0,2}|[\\da-f]+)$`, 'i') })),
	{ name: ([, hash]) => salted(shaName(hash!)), where: 'Django, Flask', passwords: 'fast', whole: /^(md5|sha1|sha256|sha512)\$([^$]+)\$[\da-f]{32,128}$/, read: ([, , salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: salted('MD5'), where: 'Joomla 1.5 to 2.5', passwords: 'fast', whole: /^[\da-f]{32}:(?=.*[G-Zg-z])([\dA-Za-z]{32})$/, read: ([, salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: salted('MD5'), where: 'MediaWiki', passwords: 'fast', whole: /^:B:([\da-f]+):[\da-f]{32}$/, read: ([, salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: ([, hash]) => `PBKDF2 (${shaName(hash!)})`, where: 'MediaWiki', start: /^:pbkdf2:/, whole: /^:pbkdf2:(sha256|sha512):(\d+):\d+:([\w+/]+=*):[\w+/]+=*$/, read: ([, hash, rounds, salt]) => pbkdf2(hash!, rounds!, salt) },
	{ name: 'MD5 crypt (AIX)', where: 'AIX', passwords: 'old', start: /^\{smd5\}/, whole: /^\{smd5\}([^$]{0,8})\$[./\dA-Za-z]{22}$/, read: ([, salt]) => ({ parts: [[SALT, salt!]] }) },
	{ name: salted('SHA-256'), where: 'FortiGate', passwords: 'fast', whole: /^SH2[\w+/]{59}=$/ },
	{ name: salted('SHA-1'), where: 'FortiGate', passwords: 'fast', whole: /^AK1[\w+/]{43}=$/ },
	{ name: 'MS-Cache 2', where: 'Windows', start: /^\$DCC2\$/i, whole: /^\$DCC2\$(\d+)#([^#]*)#[\da-f]{32}$/i, read: ([, rounds, salt]) => ({ ...pbkdf2('sha1', rounds!, salt), note: uiLabel('Windows keeps it to let people log in without the network.') }) },
	{ name: 'NetNTLMv2', where: 'Windows', whole: /^[^:]*::[^:]*:[\da-f]{16}:[\da-f]{32}:[\da-f]+$/i, note: TICKET },
	{ name: 'NetNTLMv1', where: 'Windows', whole: /^[^:]*::[^:]*:[\da-f]{0,48}:[\da-f]{48}:[\da-f]{16}$/i, note: TICKET },
	{
		name: 'Kerberos 5', where: 'Windows', start: /^\$krb5[a-z]+\$/, whole: /^\$krb5(tgs|asrep|pa|tgt|db|ng)\$(\d+)?\$?.+$/, note: TICKET,
		read: ([, kind, type]) => ({ parts: [[KIND, `${{ tgs: 'TGS-REP', asrep: 'AS-REP', pa: 'AS-REQ' }[kind!] ?? kind!.toUpperCase()}${type ? `, ${{ 17: 'AES-128', 18: 'AES-256', 23: 'RC4' }[type] ?? type}` : ''}`]] })
	},
	{ name: 'SHA-256', where: uiLabel('The fingerprint of an SSH key'), files: 'good', whole: /^SHA256:[\w+/]{43}=?$/ },
	{ name: 'MD5', where: uiLabel('The fingerprint of an SSH key'), files: 'broken', whole: /^MD5:(?:[\da-f]{2}:){15}[\da-f]{2}$/i },
	{ name: ([, hash]) => shaName(hash!), where: uiLabel('The integrity attribute of a web page'), files: 'good', whole: /^(sha256|sha384|sha512)-[\w+/]{43,86}={0,2}$/ },
	{ name: ([, hash]) => shaName(hash!), where: 'Docker, OCI', files: 'good', whole: /^(sha256|sha512):(?:[\da-f]{64}|[\da-f]{128})$/ },
	{ name: 'MD5 (S3 ETag)', where: 'Amazon S3', files: 'broken', whole: /^[\da-f]{32}-(\d+)$/, read: ([, parts]) => ({ parts: [[uiLabel('Uploaded parts'), number(parts!)]] }) },
	{ name: 'LM', where: 'Windows', passwords: 'fast', whole: /^(?!aad3b435b51404ee)[\da-f]{16}aad3b435b51404ee$/i, note: uiLabel('Its second half is empty, as in short passwords.') },
	{ name: 'JSON Web Token', start: /^eyJ[\w-]+\.eyJ/, whole: /^eyJ[\w-]+\.(?:eyJ|e30)[\w-]*\.[\w-]*$/, note: uiLabel('This isn’t a hash. It’s signed text that anybody can read.') },
	{ name: 'UUID', whole: /^\{?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\}?$/i, note: uiLabel('This isn’t a hash. It’s a number that only has to be unique.') },
	{ name: 'Junos $9$', where: 'Juniper', whole: /^\$9\$[\w./-]{4,}$/, note: OPEN }
];

function shaName(hash: string): string {
	return hash.toUpperCase().replace(/^SHA(?=\d)/, 'SHA-');
}

type Kind = Pick<Guess, 'name' | 'where' | 'passwords' | 'files' | 'note'>;
const fast = (name: string, files: Guess['files'] = 'good', where?: UiMessage): Kind => ({ name, where, files, passwords: 'fast' });
const check = (name: string, where?: UiMessage): Kind => ({ name, where, files: 'accidents' });
/** What has so many bits, the most common first. */
const BITS: Record<number, Kind[]> = {
	16: [check('CRC-16')],
	32: [check('CRC-32', 'ZIP, PNG'), check('Adler-32'), check('CRC-32C'), check('FNV-1a'), check('MurmurHash3'), check('xxHash32')],
	64: [{ name: 'MySQL 3.23', where: 'MySQL', passwords: 'fast' }, check('xxHash64'), check('CRC-64'), check('FNV-1a'), { name: 'SipHash' }, { name: 'DES (Oracle)', where: 'Oracle 7 to 10g', passwords: 'fast' }, { name: 'LM', where: 'Windows', passwords: 'fast', note: uiLabel('One half of it') }],
	128: [fast('MD5', 'broken', uiLabel('Checksums, old websites')), { name: 'NTLM', where: 'Windows', passwords: 'fast' }, fast('MD4', 'broken'), { name: 'LM', where: 'Windows', passwords: 'fast' }, fast('RIPEMD-128'), fast('MD2', 'broken'), check('XXH128'), check('MurmurHash3'), fast('HAVAL-128', 'broken'), fast('Tiger-128')],
	160: [fast('SHA-1', 'broken', uiLabel('Checksums, Git, old certificates')), fast('RIPEMD-160', 'good', 'Bitcoin'), { name: 'MySQL 4.1', where: 'MySQL', passwords: 'fast' }, fast('Tiger-160'), fast('HAVAL-160'), fast('HAS-160')],
	192: [fast('Tiger-192'), { name: salted('SHA-1'), where: 'Mac OS X 10.4 to 10.6', passwords: 'fast' }, fast('HAVAL-192')],
	224: [fast('SHA-224'), fast('SHA3-224'), fast('SHA-512/224'), fast('Keccak-224'), fast('BLAKE2s-224'), fast('HAVAL-224')],
	256: [fast('SHA-256', 'good', uiLabel('Checksums, certificates, Bitcoin')), fast('SHA3-256'), fast('BLAKE2b-256'), fast('BLAKE2s-256'), fast('BLAKE3'), fast('Keccak-256', 'good', 'Ethereum'), fast('SHA-512/256'), fast('SM3'), fast('Streebog-256'), fast('GOST R 34.11-94', 'broken'), fast('RIPEMD-256'), fast('HAVAL-256')],
	320: [fast('RIPEMD-320')],
	384: [fast('SHA-384', 'good', uiLabel('Certificates, web pages')), fast('SHA3-384'), fast('BLAKE2b-384'), fast('Keccak-384')],
	512: [fast('SHA-512', 'good', uiLabel('Checksums, certificates')), fast('SHA3-512'), fast('BLAKE2b-512'), fast('Whirlpool'), fast('Keccak-512'), fast('Streebog-512')],
	544: [{ name: salted('SHA-512'), where: 'Mac OS X 10.7', passwords: 'fast' }]
};
/** What comes out when nothing goes in. */
const EMPTY: Record<string, string> = {
	d41d8cd98f00b204e9800998ecf8427e: 'MD5', '31d6cfe0d16ae931b73c59d7e0c089c0': 'NTLM', aad3b435b51404eeaad3b435b51404ee: 'LM', da39a3ee5e6b4b0d3255bfef95601890afd80709: 'SHA-1',
	d14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f: 'SHA-224', e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855: 'SHA-256',
	a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a: 'SHA3-256', c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470: 'Keccak-256',
	'38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b': 'SHA-384',
	cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e: 'SHA-512'
};

const HEX = /^(?:[\da-f]{2})+$/i;
const hexBytes = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
function base64Bytes(text: string): Uint8Array | null {
	if (!/^[\w+/-]{20,}={0,2}$/.test(text)) return null;
	try {
		return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
	} catch {
		return null;
	}
}
/** Eight random bytes look like this once in 2,000 times, and sixteen never. */
const isText = (bytes: Uint8Array) => bytes.length >= 8 && bytes.every((byte) => (byte > 31 && byte < 127) || byte === 10 || byte === 13 || byte === 9);

function ofBits(bytes: Uint8Array, why: UiMessage, more: Partial<Guess> = {}): Guess[] {
	return (BITS[bytes.length * 8] ?? []).map((kind) => ({ parts: [], ...kind, sure: false, why, ...more }));
}

/** What one piece without spaces may be. With others beside it, numbers that happen to be letters don't count as text. */
function pieceKinds(text: string, alone = true): Guess[] {
	for (const { name, whole, start, read, ...rest } of FORMATS) {
		const found = whole.exec(text);
		if (!found) continue;
		const sign = start?.exec(text)?.[0];
		return [{ parts: [], ...rest, ...read?.(found), name: typeof name === 'function' ? name(found) : name, sure: true, why: sign ? phrase('It starts with {sign}.', { sign }) : LIKE_IT }];
	}
	const spring = /^\{(bcrypt|argon2|scrypt|pbkdf2|sha256|noop)(?:@\w+)?\}(.+)$/.exec(text);
	if (spring) {
		const [, id, rest] = spring;
		const inside = pieceKinds(rest!)[0];
		const plain: Guess = { name: uiLabel('Password in plain text'), sure: true, why: '', parts: [] };
		const own: Guess = id === 'noop' ? plain : inside?.sure ? inside : { ...plain, name: { scrypt: 'scrypt', pbkdf2: 'PBKDF2', sha256: salted('SHA-256') }[id!] ?? id!, passwords: id === 'sha256' ? 'fast' : undefined };
		return [{ ...own, where: 'Spring Security', why: phrase('It starts with {sign}.', { sign: `{${id}}` }), note: id === 'noop' ? OPEN : SPRING }];
	}
	if (/^\{crypt\}/i.test(text)) return pieceKinds(text.slice(7)).map((guess) => ({ ...guess, where: 'LDAP' }));
	const cut = FORMATS.find(({ start }) => start?.test(text));
	if (cut) {
		const [sign] = cut.start!.exec(text)!;
		return [{ name: typeof cut.name === 'function' ? sign : cut.name, sure: true, where: cut.where, why: phrase('It starts with {sign}.', { sign }), parts: [], note: uiLabel('The rest doesn’t fit. It may be cut off, or something was added.') }];
	}

	const plain = /^(?:[\da-f]{2}:){7,}[\da-f]{2}$/i.test(text) ? text.replace(/:/g, '') : text.replace(/^0x(?=[\da-f]+$)/i, '');
	// Sixteen digits are more likely the number of a card. In a line of text, fewer digits or a short word are nothing either.
	if (HEX.test(plain) && !/^\d{16}$/.test(plain) && (alone || plain.length > 16 || (/\d/.test(plain) && /[a-f]/i.test(plain)))) {
		const bytes = hexBytes(plain);
		if (alone && isText(bytes)) return [readable(bytes, 'Hex')];
		const all = ofBits(bytes, phrase('{count} hexadecimal digits are {bits} bits.', { count: plain.length, bits: bytes.length * 8 }));
		const empty = EMPTY[plain.toLowerCase()];
		if (empty) return all.filter(({ name }) => name === empty).map((guess) => ({ ...guess, sure: true, note: NOTHING }));
		// Its first two digits say where it starts in a table of 53 letters.
		return all.length || !/^(?:[0-4]\d|5[0-2])\d*[A-F][\dA-F]*$/.test(text) ? all : [{ name: 'Cisco IOS (type 7)', sure: false, why: LIKE_IT, where: 'Cisco IOS', parts: [], note: OPEN }];
	}
	const bytes = base64Bytes(text);
	if (bytes) {
		const identity = aspNet(bytes);
		if (identity) return [identity];
		if (alone && isText(bytes)) return [readable(bytes, 'Base64')];
		// Three bytes each, so it needs a sign that it isn't a word.
		if (bytes.length >= 16 && /\d/.test(text) && /[A-Z]/.test(text) && /[a-z]/.test(text))
			return ofBits(bytes, phrase('{count} letters of Base64 are {bits} bits.', { count: text.length, bits: bytes.length * 8 }), { note: uiLabel('A key or other random bytes look the same.') });
	}
	// Words have 13 letters as well.
	if (/^[./\dA-Za-z]{13}$/.test(text) && /[./\d]/.test(text) && /[a-z].*[A-Z]|[A-Z].*[a-z]/.test(text)) return [{ name: 'DES crypt', sure: false, where: 'Unix', passwords: 'old', why: LIKE_IT, parts: [[SALT, text.slice(0, 2)]], note: uiLabel('It only reads the first 8 letters of a password.') }];
	return [];
}

function readable(bytes: Uint8Array, code: string): Guess {
	const text = new TextDecoder().decode(bytes);
	return { name: code, sure: true, why: uiLabel('Its bytes are readable text.'), parts: [[uiLabel('Text'), text.length > 200 ? `${text.slice(0, 200)}…` : text]], note: OPEN };
}

/** What ASP.NET Core Identity stores: a number for the version, and then the settings. */
function aspNet(bytes: Uint8Array): Guess | null {
	const base: Guess = { name: 'PBKDF2 (SHA-1)', sure: true, where: 'ASP.NET Identity', why: LIKE_IT, parts: [] };
	const view = new DataView(bytes.buffer);
	if (bytes[0] === 0 && bytes.length === 49) return { ...base, sure: false, ...pbkdf2('sha1', 1000) };
	if (bytes[0] !== 1 || bytes.length < 29 || view.getUint32(1) > 2 || view.getUint32(9) !== 16) return null;
	const hash = ['sha1', 'sha256', 'sha512'][view.getUint32(1)]!;
	return { ...base, name: `PBKDF2 (${shaName(hash)})`, ...pbkdf2(hash, view.getUint32(5)) };
}

/** A line of a program that wrote the name of the hash as well, as `openssl dgst` and macOS do. */
const NAMED = /^(MD[245]|RIPEMD-?160|RMD160|SM3|BLAKE2[bs]\d*(?:-\d+)?|BLAKE3|SHA[23]?-?(?:1|224|256|384|512)?(?:[-/](?:224|256|384|512))?)\s*\(.*\)\s*=\s*([\da-f]{32,128})$/i;
/** Two fields that Windows programs write for each person: LM and NTLM. Without the name, a short password's LM tells them. */
const WINDOWS = /^(?:[^:]+:\d+:([\da-f]{32}|[^:]*\*+):([\da-f]{32}|[^:]*\*+):|([\da-f]{16}aad3b435b51404ee):([\da-f]{32})$)/i;

export function identify(line: string): Identified | null {
	const text = line.trim().replace(/^(["'])(.*)\1$/, '$2');
	if (!text) return null;
	if (text.length > 10_000) return { hash: text.slice(0, 200), guesses: [] };
	const whole = pieceKinds(text);
	if (whole.length) return { hash: text, guesses: whole };

	const named = NAMED.exec(text);
	if (named) {
		const [, label, hash] = named;
		const name = label!.toUpperCase().replace(/^SHA2-/, 'SHA-').replace(/^(SHA|RIPEMD)(?=\d{3}$|1$)/, '$1-').replace(/^RMD/, 'RIPEMD-').replace(/^BLAKE2([BS]).*/, (_, kind: string) => `BLAKE2${kind.toLowerCase()}-${hash!.length * 4}`);
		const [guess] = ofBits(hexBytes(hash!), uiLabel('The line says so.')).filter((kind) => kind.name === name);
		if (guess) return { hash: hash!, guesses: [{ ...guess, sure: true }] };
	}
	const windows = WINDOWS.exec(text);
	if (windows) {
		const [, , , lm = windows[1], nt = windows[2]] = windows;
		const [guess] = ofBits(new Uint8Array(16), LIKE_IT).filter(({ name }) => name === 'NTLM');
		const old = HEX.test(lm!) && !EMPTY[lm!.toLowerCase()];
		return { hash: nt!, guesses: [{ ...guess!, sure: true, where: 'Windows: SAM, Active Directory', note: EMPTY[nt!.toLowerCase()] ? NOTHING : old ? uiLabel('The line has an LM hash as well, which is far weaker.') : undefined }] };
	}
	const cisco = /\b(?:password|key|secret)\s+7\s+([01]\d(?:[\da-f]{2})+)\b/i.exec(text);
	if (cisco) return { hash: cisco[1]!, guesses: [{ name: 'Cisco IOS (type 7)', sure: true, why: uiLabel('The line says so.'), where: 'Cisco IOS', parts: [], note: OPEN }] };

	// A name or a salt beside it, as in /etc/shadow or .htpasswd. Or a line of a program, a table or JSON.
	const fields = text.split(':').map((field) => field.trim().replace(/^!+(?=\$)/, ''));
	const words = text.split(/[\s"'`|<>()[\]]+/).flatMap((word) => [word, word.replace(/^[\w.-]+[=:]/, '')]);
	const pieces = text.split(/[\s"'`|<>()[\]{}:,;]+|=(?=[$\w])/);
	const found = [...fields, ...words, ...pieces].filter((hash) => hash.length > 7 && hash !== text).map((hash) => ({ hash, guesses: pieceKinds(hash, false) })).filter(({ guesses }) => guesses.length);
	// A name can look like a short checksum.
	const best = found.find(({ guesses }) => guesses[0]!.sure) ?? found.find(({ hash }) => hash.length > 21) ?? found[0];
	return best ?? { hash: text, guesses: [] };
}

export type IdentifiedLine = Identified & { line: number };
/** For a list that somebody is typing in: each time, only lines that weren't there before are looked at. */
export function identifyLines(): (lines: string[]) => IdentifiedLine[] {
	let known = new Map<string, Identified | null>();
	return (lines) => {
		const now: typeof known = new Map();
		const found = lines.flatMap((text, i) => {
			const one = now.get(text) ?? known.get(text) ?? identify(text);
			now.set(text, one);
			return one ? [{ line: i + 1, ...one }] : [];
		});
		known = now;
		return found;
	};
}

/** One line for each, with everything that it may be. */
export const identifiedCsv = (found: IdentifiedLine[], show: (text: UiMessage) => string): string =>
	`${[['Line', 'Hash', 'Kind', 'Certain', 'Others'], ...found.map(({ line, hash, guesses: [first, ...others] }) => [String(line), hash, first ? show(first.name) : '', first ? (first.sure ? 'yes' : 'no') : '', others.map(({ name }) => show(name)).join(', ')])]
		.map((row) => row.map(csvField).join(','))
		.join('\r\n')}\r\n`;
