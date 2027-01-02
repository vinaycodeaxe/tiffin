/**
 * Sign-ins that are readable in a capture. Passwords are never kept, only whether one was sent in the clear. Encrypted
 * sign-ins of Windows networks still show the name, which tells whose computer it is.
 */
import { clean, le16, le32, startsWith, u16, u32, words } from './bytes';
import { P } from './protocols';

export interface SignIn {
	/** FTP, HTTP Basic, and so on. */
	how: string;
	user: string;
	/** The password went over the line as it is, so everybody on the way could read it. */
	clear: boolean;
}

// ── ASN.1, as far as LDAP, SNMP and Kerberos need it ──────────────

/** One value: where its content starts and ends. */
export function ber(b: Uint8Array, at: number, end: number): { tag: number; at: number; end: number } | undefined {
	if (at + 2 > end) return undefined;
	let size = b[at + 1]!;
	let from = at + 2;
	if (size & 0x80) {
		const bytes = size & 0x7f;
		if (!bytes || bytes > 4) return undefined;
		size = 0;
		for (let i = 0; i < bytes; i++) size = size * 256 + (b[from++] ?? 0);
	}
	return from + size <= end ? { tag: b[at]!, at: from, end: from + size } : undefined;
}
/** The values inside another one. */
function children(b: Uint8Array, at: number, end: number) {
	const list: NonNullable<ReturnType<typeof ber>>[] = [];
	for (let item = ber(b, at, end); item && list.length < 64; item = ber(b, item.end, end)) list.push(item);
	return list;
}

/** A bind request with a name and a password, or the answer to it. */
export function ldap(b: Uint8Array, at: number, end: number): SignIn | boolean | undefined {
	const message = ber(b, at, end);
	if (message?.tag !== 0x30) return undefined;
	const [id, operation] = children(b, message.at, message.end);
	if (id?.tag !== 2 || !operation) return undefined;
	const parts = children(b, operation.at, operation.end);
	if (operation.tag === 0x61) return parts[0]?.tag === 10 && b[parts[0].at] === 0;
	if (operation.tag !== 0x60 || parts.length < 3) return undefined;
	const user = words(b, parts[1]!.at, parts[1]!.end);
	const clear = parts[2]!.tag === 0x80 && parts[2]!.end > parts[2]!.at;
	return user && clear ? { how: 'LDAP', user, clear } : undefined;
}

/** SNMP's first versions send their password, which they call community, with every question. */
export function snmp(b: Uint8Array, at: number, end: number): { version: string; community: string } | undefined {
	const message = ber(b, at, end);
	if (message?.tag !== 0x30) return undefined;
	const [version, community] = children(b, message.at, message.end);
	if (version?.tag !== 2 || version.end - version.at !== 1 || b[version.at]! > 1 || community?.tag !== 4) return undefined;
	return { version: b[version.at] ? '2c' : '1', community: words(b, community.at, community.end) };
}

/** The account that asks Windows' sign-in service for a ticket. */
export function kerberos(b: Uint8Array, at: number, end: number): { user: string; realm: string } | undefined {
	// Over TCP, a length comes first.
	const message = ber(b, b[at] === 0 && at + 4 < end ? at + 4 : at, end);
	if (message?.tag !== 0x6a) return undefined;
	const request = ber(b, message.at, message.end);
	const wrapped = request && children(b, request.at, request.end).find((item) => item.tag === 0xa4);
	const body = wrapped && ber(b, wrapped.at, wrapped.end);
	if (!body) return undefined;
	const fields = children(b, body.at, body.end);
	const text = (tag: number, deep: number) => {
		let item = fields.find((field) => field.tag === tag);
		for (let i = 0; item && i < deep; i++) item = ber(b, item.at, item.end);
		return item;
	};
	const realm = text(0xa2, 1);
	const principal = text(0xa1, 1);
	const names = principal && children(b, principal.at, principal.end).find((item) => item.tag === 0xa1);
	const list = names && ber(b, names.at, names.end);
	const user = list ? children(b, list.at, list.end).map((item) => words(b, item.at, item.end)) : [];
	return user.length ? { user: user.join('/'), realm: realm ? words(b, realm.at, realm.end) : '' } : undefined;
}

const utf16 = new TextDecoder('utf-16le');
/** The third message of a Windows sign-in, which SMB, HTTP and others carry. It names the account and the computer. */
export function ntlm(b: Uint8Array, at: number, end: number): { user: string; domain: string; computer: string } | undefined {
	let p = at;
	for (; p + 64 <= end; p++) {
		p = b.indexOf(0x4e, p);
		if (p < 0 || p + 64 > end) return undefined;
		if (startsWith(b, p, 'NTLMSSP\0') && le32(b, p + 8) === 3) break;
	}
	if (p + 64 > end) return undefined;
	const wide = le32(b, p + 60) & 1;
	const field = (where: number) => {
		const size = le16(b, p + where);
		const from = p + le32(b, p + where + 4);
		return from + size > end || size > 512 ? '' : wide ? clean(utf16.decode(b.subarray(from, from + size))) : words(b, from, from + size);
	};
	const user = field(36);
	return user ? { user, domain: field(28), computer: field(44) } : undefined;
}

// ── Others ────────────────────────────────────────────────────────

export const fromBase64 = (text: string): string => {
	try {
		return clean(new TextDecoder().decode(Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0))).replaceAll('\0', '\n')).replaceAll('·', '\n');
	} catch {
		return '';
	}
};

/** MQTT: name and password in the first message. */
export function mqtt(b: Uint8Array, at: number, end: number): SignIn | undefined {
	if (b[at] !== 0x10) return undefined;
	let p = at + 1;
	while (b[p]! & 0x80 && p < at + 4) p++;
	p++;
	const size = u16(b, p);
	const name = words(b, p + 2, p + 2 + Math.min(size, 8));
	if (name !== 'MQTT' && name !== 'MQIsdp') return undefined;
	p += 2 + size;
	const version = b[p]!;
	const flags = b[p + 1]!;
	p += 4;
	if (version === 5) p += 1 + b[p]!;
	const field = () => {
		const from = p + 2;
		p = from + u16(b, p);
		return p <= end ? words(b, from, p) : '';
	};
	field();
	if (flags & 4) {
		if (version === 5) p += 1 + b[p]!;
		field();
		field();
	}
	const user = flags & 0x80 ? field() : '';
	return flags & 0x40 ? { how: 'MQTT', user, clear: true } : undefined;
}

/** PostgreSQL: who wants to connect, and whether the server asks for the password in the clear. */
export const postgresUser = (b: Uint8Array, at: number, end: number): string | undefined => {
	if (end - at < 9 || u32(b, at + 4) !== 0x30000) return undefined;
	const parts = words(b, at + 8, Math.min(end, at + u32(b, at))).split('·');
	const i = parts.indexOf('user');
	return i >= 0 ? (parts[i + 1] ?? '') : '';
};

/** Names that forms use for a password, in the languages where that's common. */
const SECRET = /^(?:.*[_.[-])?(?:pass|passwd|password|passwort|pwd|pw|psw|passphrase|contrasena|senha|motdepasse|mdp|wachtwoord|haslo|parola|sifre)\d?\]?$|password|passwd/i;
const WHO = /user|login|email|e-mail|mail|account|name|^(?:uid|uname|usr|id|log|benutzer|usuario|utente)$/i;
const decode = (part: string): string => {
	try {
		return decodeURIComponent(part.replaceAll('+', ' '));
	} catch {
		return part;
	}
};
/** Names and values of a form, in each way that browsers and apps send one. Line ends have become dots by now. */
function fieldsOf(text: string): [name: string, value: string][] {
	// "name":"value", as deep as it may be. The end can be missing.
	if (/^[\s·]*[{[]/.test(text)) return [...text.matchAll(/"([^"\\]{1,60})"[\s·]*:[\s·]*(?:"((?:[^"\\]|\\.)*)"|([\d.]+))/g)].slice(0, 200).map(([, name, words, number]) => [name!, words ?? number ?? '']);
	if (text.startsWith('--')) return [...text.matchAll(/[; ]name="([^"]{1,60})"[^·]{0,500}··(?:[^·]{1,500}··){0,5}··([^·]*)/g)].slice(0, 200).map(([, name, value]) => [name!, value!]);
	return text.split('&', 200).map((pair) => {
		const i = pair.indexOf('=');
		return i < 0 ? ['', ''] : [decode(pair.slice(0, i)), decode(pair.slice(i + 1))];
	});
}
/** A password in a form or an address. */
export function formSignIn(text: string): { user: string } | undefined {
	const fields = fieldsOf(text);
	if (!fields.some(([name, value]) => SECRET.test(name) && value)) return undefined;
	return { user: clean(fields.find(([name, value]) => WHO.test(name) && !SECRET.test(name) && value)?.[1] ?? '').slice(0, 200) };
}

const HIDDEN = '••••';
/** What works like a password for a while. */
const PASS = /token|secret|api[-_]?key|session/i;
/** An address as it may be shown in a table. */
export const hideSecrets = (target: string): string =>
	target
		.replace(/(\/\/[^/?#@:\s]{0,200}):[^/?#@\s]{1,200}@/, `$1:${HIDDEN}@`)
		.replace(/([?&;]([^=&;#?\s]{1,200})=)([^&;#\s]+)/g, (all, start: string, name: string) => (SECRET.test(decode(name)) || PASS.test(name) ? start + HIDDEN : all))
		// Cameras: /user=admin_password=secret_channel=1
		.replace(/([/_](?:password|passwd|pwd)=)(?:(?!_\w{1,20}=)[^&/?\s])+/gi, `$1${HIDDEN}`);

/** Commands that come without a password. The rest of what somebody types can be one. */
const MAIL = /^(?:HELO|EHLO|LHLO|MAIL|RCPT|DATA|RSET|VRFY|EXPN|HELP|NOOP|QUIT|STARTTLS|BDAT|USER|STAT|LIST|RETR|DELE|TOP|UIDL|CAPA|STLS|APOP)\b/i;
const IMAP = /^(?:DONE$|\S+ (?:CAPABILITY|NOOP|LOGOUT|STARTTLS|SELECT|EXAMINE|CREATE|DELETE|RENAME|SUBSCRIBE|UNSUBSCRIBE|LIST|LSUB|XLIST|STATUS|APPEND|CHECK|CLOSE|UNSELECT|EXPUNGE|SEARCH|SORT|THREAD|STORE|COPY|MOVE|FETCH|UID|IDLE|ID|NAMESPACE|ENABLE|COMPRESS|GETQUOTA\w*|GETACL|MYRIGHTS)\b)/i;
/** The first line of a packet as it may be shown in a table. Nothing but this packet is known, so what could be a password is hidden. */
export function hideInLine(proto: number, asks: boolean, line: string): string {
	if (proto === P.rtsp || proto === P.sip) return hideSecrets(line);
	if (proto === P.xmpp) return line.replace(/<(auth|response|password)\b([^<>]*)>[^<]+/gi, `<$1$2>${HIDDEN}`);
	if (!asks || !line) return line;
	if (proto === P.telnet) return HIDDEN;
	if (proto === P.smtp || proto === P.pop3) {
		const known = /^(AUTH \S+|PASS) .*/i.exec(line);
		if (known) return `${known[1]} ${HIDDEN}`;
		// The answer to "AUTH LOGIN" is one word.
		return MAIL.test(line) || /\s/.test(line.trim()) || /^AUTH$/i.test(line) ? line : HIDDEN;
	}
	if (proto === P.imap) {
		const known = /^(\S+ (?:LOGIN (?:"(?:[^"\\]|\\.)*"|\S+)|AUTHENTICATE \S+))(.*)/i.exec(line);
		if (known) return known[2]!.trim() ? `${known[1]} ${HIDDEN}` : line;
		return IMAP.test(line) ? line : HIDDEN;
	}
	return line.replace(/^(PASS|ACCT|OPER \S+|AUTHENTICATE|AUTHINFO (?:PASS|SASL \S+)|.{0,200}?\b(?:AUTH|IDENTIFY|REQUIREPASS|MASTERAUTH|PSWD)) .*/i, `$1 ${HIDDEN}`);
}

/** What line-based protocols say about a sign-in. `side`: 0 for the client. Returns a sign-in, or whether the last one worked. */
export class Talker {
	private user = '';
	private step = '';
	/** A password was sent, and the next answer says whether it was right. In IMAP, answers start with the question's mark. */
	private waiting = '';
	constructor(private readonly kind: 'FTP' | 'SMTP' | 'POP3' | 'IMAP' | 'IRC' | 'NNTP') {}

	/** From here on, everything is encrypted. */
	secure = false;

	line(side: 0 | 1, text: string): SignIn | boolean | undefined {
		const { kind } = this;
		const found = (user: string, clear = true): SignIn => {
			this.waiting = kind === 'IMAP' ? `${split(text)[0]} ` : '+-';
			return { how: kind, user: user.slice(0, 200), clear };
		};
		if (side === 0) {
			const [word = '', rest = ''] = split(text);
			const command = word.toUpperCase();
			if (kind === 'IMAP') {
				const [, second = '', args = ''] = /^\S+ (\S+) ?(.*)$/.exec(text) ?? [];
				const verb = second.toUpperCase();
				if (this.step.startsWith('plain')) {
					const mark = this.step.slice(5);
					this.step = '';
					const signIn = found(fromBase64(text).split('\n').at(-2) ?? '');
					this.waiting = mark;
					return signIn;
				}
				if (verb === 'LOGIN') return found(/^(?:"((?:[^"\\]|\\.)*)"|(\S+))/.exec(args)?.slice(1).find(Boolean) ?? '');
				if (verb === 'STARTTLS') this.step = 'tls';
				const [method = '', first = ''] = split(args);
				if (verb === 'AUTHENTICATE' && method.toUpperCase() === 'PLAIN') {
					if (first && first !== '=') return found(fromBase64(first).split('\n').at(-2) ?? '');
					this.step = `plain${split(text)[0]} `;
				}
				return undefined;
			}
			if (kind === 'SMTP') {
				if (this.step === 'user') {
					this.user = fromBase64(text).split('\n')[0]!;
					this.step = 'pass';
					return undefined;
				}
				if (this.step === 'pass') {
					this.step = '';
					return found(this.user);
				}
				if (this.step === 'plain') {
					this.step = '';
					return found(fromBase64(text).split('\n').at(-2) ?? '');
				}
				if (command === 'STARTTLS') this.step = 'tls';
				if (command !== 'AUTH') return undefined;
				const [method = '', first = ''] = split(rest);
				if (method.toUpperCase() === 'PLAIN') {
					if (first) return found(fromBase64(first).split('\n').at(-2) ?? '');
					this.step = 'plain';
				} else if (method.toUpperCase() === 'LOGIN') {
					this.user = first ? fromBase64(first) : '';
					this.step = first ? 'pass' : 'user';
				}
				return undefined;
			}
			if (kind === 'IRC') {
				if (command === 'PASS') this.step = 'pass';
				if ((command === 'NICK' || command === 'USER') && this.step) {
					this.step = '';
					return found(split(rest)[0] ?? '');
				}
				return undefined;
			}
			if (kind === 'NNTP') {
				const [what = '', value = ''] = split(rest);
				if (command === 'AUTHINFO' && what.toUpperCase() === 'USER') this.user = value;
				return command === 'AUTHINFO' && what.toUpperCase() === 'PASS' ? found(this.user) : undefined;
			}
			if (command === 'USER') this.user = rest;
			else if (command === 'PASS') {
				// Everybody may come in as "anonymous", so that's no secret.
				return /^(?:anonymous|ftp)$/i.test(this.user) && kind === 'FTP' ? undefined : found(this.user);
			} else if (command === 'APOP') return found(split(rest)[0] ?? '', false);
			else if (command === 'STLS' || (command === 'AUTH' && /^(?:TLS|SSL)/i.test(rest))) this.step = 'tls';
			return undefined;
		}
		if (this.step === 'tls') {
			this.step = '';
			this.secure = /^(?:220|234|\+OK|\S+ OK)/i.test(text);
			return undefined;
		}
		if (kind === 'FTP') return text.startsWith('230') ? true : text.startsWith('530') ? false : undefined;
		if (kind === 'SMTP') return text.startsWith('235') ? true : /^(?:535|534|454|538)/.test(text) ? false : undefined;
		if (kind === 'NNTP') return text.startsWith('281') ? true : text.startsWith('481') ? false : undefined;
		if (kind === 'IRC') return / 001 /.test(text) ? true : / 464 /.test(text) ? false : undefined;
		if (!this.waiting || (kind === 'IMAP' ? !text.startsWith(this.waiting) : !/^(?:\+OK|-ERR)/i.test(text))) return undefined;
		this.waiting = '';
		return /^(?:\+OK|\S+ OK)/i.test(text);
	}
}
const split = (text: string): [string, string] => {
	const i = text.indexOf(' ');
	return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + 1).trim()];
};
