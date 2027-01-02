/** Reads what programs say to each other, as far as it isn't encrypted, and notes the facts. */
import { key4, key6, type Key } from './addresses';
import { le16, le32, startsWith, u16, u24, u32, words } from './bytes';
import { isDns, looksLikeDns, netbiosHost, readDhcp, readDhcpv6, readDns } from './dns';
import type { Facts, NameSource, SignInFact, TlsFact, WebFact } from './facts';
import { bodyOf, fileName, headEnd, headerOf, looksLikeRequest, looksLikeResponse, readHead, Wanted } from './http';
import { Order } from './order';
import { P } from './protocols';
import { Crypto, framesIn, initialKeys, looksLikeQuic, openInitial, readQuic } from './quic';
import { ber, formSignIn, fromBase64, kerberos, ldap, mqtt, ntlm, postgresUser, snmp, Talker, type SignIn } from './signin';
import { certificatesIn, ja3, ja4, looksLikeDtls, looksLikeTls, readHello, type Hello } from './tls';

export type Side = 0 | 1;
/** What a connection tells its readers. Side 0 is whoever sent the first packet. */
export interface Ends {
	talk: number;
	/** The numbers and keys of both addresses, and their ports. */
	address: [number, number];
	key: [Key, Key];
	port: [number, number];
	/** "10.0.0.1:443", made when it's needed. */
	server(client: Side): string;
}

// ── Over TCP ──────────────────────────────────────────────────────

abstract class App {
	constructor(
		protected readonly flow: Flow,
		protected readonly facts: Facts
	) {}
	/** Returns how many bytes it has dealt with. 0: it needs more of them. `packet`: where the first of them came. */
	abstract data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number;
	/** Some bytes of this side are missing. By default that's the end. `rest`: the start of a message that came before them. */
	lost(_side: Side, _rest: Uint8Array | undefined, _packet: number): void {
		this.flow.done();
	}
	/** Content that it doesn't read goes by. Undefined: some of it is missing. */
	passing(_side: Side, _b: Uint8Array | undefined, _from = 0, _to = 0): void {}
	finish(_side: Side): void {}
	protected signIn(found: SignIn, packet: number): SignInFact {
		return this.facts.signIn(found, this.flow.ends.server(this.flow.client), packet, this.flow.ends.talk);
	}
}

/** The most bytes that wait for the rest of a message, and the most pieces that it's put together from. Each piece costs as much time as all before it. */
const WAITING = 256 * 1024;
const PIECES = 1000;

/** One TCP connection while it's being read. */
export class Flow {
	private readonly order: [Order, Order];
	private readonly rest: [Uint8Array | undefined, Uint8Array | undefined] = [undefined, undefined];
	private readonly restFrom = [0, 0];
	private readonly pieces = [0, 0];
	/** Bytes that don't matter and come next, such as the content of a download. */
	readonly skip = [0, 0];
	/** Bytes so far. */
	readonly count = [0, 0];
	private app: App | undefined;
	private tries = 0;
	over = false;

	constructor(
		readonly ends: Ends,
		/** Which side asks. It's a guess until the protocol tells. */
		public client: Side,
		private readonly facts: Facts,
		/** Called when it's clear which protocol this is. */
		private readonly found: (proto: number, client: Side) => void,
		/** A message starts in this packet. */
		readonly mark: (packet: number) => void
	) {
		const order = (side: Side) =>
			new Order(
				(b, from, to, packet) => this.data(side, b, from, to, packet),
				(bytes) => this.gap(side, bytes),
				WAITING
			);
		this.order = [order(0), order(1)];
	}
	expect(side: Side, seq: number): void {
		this.order[side].expect(seq);
	}
	push(side: Side, seq: number, b: Uint8Array, from: number, to: number, packet: number, size: number): void {
		this.order[side].push(seq, b, from, to, packet, size);
	}
	/** Bytes it keeps in memory. */
	get held(): number {
		return this.over ? 0 : this.order[0].held + this.order[1].held + (this.rest[0]?.length ?? 0) + (this.rest[1]?.length ?? 0);
	}
	finish(side: Side): void {
		if (this.over) return;
		this.order[side].finish();
		if (!this.over) this.app?.finish(side);
	}
	done(): void {
		this.over = true;
		this.rest[0] = this.rest[1] = undefined;
	}
	/** Ends before everything was read, so nobody can say what came then. */
	give(): void {
		this.facts.unread++;
		this.done();
	}
	/** Goes on with another protocol, as after STARTTLS. */
	become(proto: number, client: Side, app: App | undefined): void {
		this.client = client;
		this.found(proto, client);
		this.app = app;
		if (!app) this.done();
	}

	private gap(side: Side, bytes: number): void {
		if (this.over) return;
		if (this.skip[side]! >= bytes) {
			this.app?.passing(side, undefined);
			this.skip[side]! -= bytes;
			this.count[side]! += bytes;
			return;
		}
		this.skip[side] = 0;
		const rest = this.rest[side];
		this.rest[side] = undefined;
		this.app?.lost(side, rest, this.restFrom[side]!);
	}

	private data(side: Side, b: Uint8Array, from: number, to: number, now: number): void {
		if (this.over) return;
		this.count[side]! += to - from;
		let packet = now;
		const rest = this.rest[side];
		if (rest) {
			if (++this.pieces[side]! > PIECES) return this.give();
			const joined = new Uint8Array(rest.length + to - from);
			joined.set(rest);
			joined.set(b.subarray(from, to), rest.length);
			[b, from, to] = [joined, 0, joined.length];
			packet = this.restFrom[side]!;
			this.rest[side] = undefined;
		}
		while (from < to && !this.over) {
			if (this.skip[side]) {
				const n = Math.min(this.skip[side]!, to - from);
				this.app?.passing(side, b, from, from + n);
				this.skip[side]! -= n;
				from += n;
				packet = now;
				continue;
			}
			if (!(this.app instanceof Tls) && b[from] === 22 && b[from + 5] === 1 && looksLikeTls(b, from, to)) this.become(P.tls, side, new Tls(this, this.facts));
			if (!this.app) {
				this.detect(side, b, from, to);
				if (!this.app) {
					// A recording can start in the middle of a connection, where nothing can be recognised yet.
					if (++this.tries > 20) this.done();
					return;
				}
			}
			const used = this.app.data(side, b, from, to, packet);
			if (!used) break;
			this.pieces[side] = 0;
			from += used;
			packet = now;
		}
		if (from >= to || this.over) return;
		if (to - from > WAITING) return this.give();
		this.rest[side] = b.slice(from, to);
		this.restFrom[side] = packet;
	}

	private detect(side: Side, b: Uint8Array, at: number, end: number): void {
		const { facts, ends } = this;
		const other = (1 - side) as Side;
		const [mine, theirs] = [ends.port[side], ends.port[other]];
		const port = (...ports: number[]) => ports.includes(mine) || ports.includes(theirs);
		const text = (start: string) => startsWith(b, at, start);
		/** Whose turn it was, and what it is. */
		const is = (proto: number, client: Side, app?: App) => this.become(proto, client, app);
		const lines = (proto: number, kind: ConstructorParameters<typeof Talker>[0], client: Side) => is(proto, client, new Lines(this, facts, kind));

		if (looksLikeRequest(b, at, end)) return is(port(631) ? P.ipp : P.http, side, new Http(this, facts));
		if (looksLikeResponse(b, at)) return is(P.http, other, new Http(this, facts));
		if (looksLikeTls(b, at, end)) return is(P.tls, this.client, b[at] === 22 && b[at + 5] === 2 ? new Tls(this, facts) : undefined);
		if (text('SSH-')) return is(P.ssh, this.client, new Banner(this, facts));
		if (text('PRI * HTTP/2')) return is(P.http2, side);
		if (text('220') && (b[at + 3] === 32 || b[at + 3] === 45)) {
			const line = words(b, at, Math.min(end, at + 300));
			const mail = port(25, 587, 465, 2525) || (!port(21) && /smtp|mail/i.test(line));
			return mail ? lines(P.smtp, 'SMTP', other) : lines(P.ftp, 'FTP', other);
		}
		if (/^(?:EHLO|HELO|LHLO) /i.test(words(b, at, Math.min(end, at + 5)))) return lines(P.smtp, 'SMTP', side);
		if (text('+OK') && (port(110) || !text('+OK\r\n'))) return lines(P.pop3, 'POP3', other);
		if (text('* OK') || text('* PREAUTH')) return lines(P.imap, 'IMAP', other);
		if (text('RTSP/1.0 ') || /^[A-Z_]+ (?:rtsp:|\* RTSP)/.test(words(b, at, Math.min(end, at + 24)))) return is(P.rtsp, text('RTSP') ? other : side);
		if (text('SIP/2.0 ') || /^(?:REGISTER|INVITE|OPTIONS|ACK|BYE|CANCEL|SUBSCRIBE|NOTIFY|MESSAGE) sip:/.test(words(b, at, Math.min(end, at + 20)))) return is(P.sip, this.client);
		if (text('RFB 00')) return is(P.vnc, other);
		if (text('\x13BitTorrent protocol')) return is(P.bittorrent, side);
		if (text('@RSYNCD:')) return is(P.rsync, this.client);
		if (text('AMQP')) return is(P.amqp, side);
		if (text('CNXN')) return is(P.adb, side);
		if (b[at] === 0x10 && mqtt(b, at, end) !== undefined) return is(P.mqtt, side, new Once(this, facts, mqtt));
		if (b[at] === 0x10 && (startsWith(b, at + 2, '\0\x04MQTT') || startsWith(b, at + 3, '\0\x04MQTT'))) return is(P.mqtt, side);
		if (b[at] === 0 && end - at >= 8 && [0xff, 0xfe, 0xfd].includes(b[at + 4]!) && startsWith(b, at + 5, 'SMB')) return is(P.smb, this.client, new Smb(this, facts));
		if (b[at] === 0x81 && b[at + 1] === 0 && port(139)) return is(P.smb, side, new Smb(this, facts));
		if (end - at >= 8 && (u32(b, at + 4) === 0x04d2162f || (u32(b, at + 4) === 0x30000 && postgresUser(b, at, end) !== undefined))) return is(P.postgres, side, new Postgres(this, facts));
		if (b[at + 3] === 0 && b[at + 4] === 10 && /^\d+\.\d+/.test(words(b, at + 5, Math.min(end, at + 12)))) return is(P.mysql, other, new Mysql(this, facts));
		if (b[at] === 42 && /^\*\d+\r\n\$\d+\r\n/.test(String.fromCharCode(...b.subarray(at, Math.min(end, at + 16))))) return is(P.redis, side, new Redis(this, facts));
		if (b[at] === 3 && b[at + 1] === 0 && u16(b, at + 2) >= 7 && u16(b, at + 2) <= 8192) {
			// Siemens controllers and Windows' remote desktop share the same envelope.
			if (port(102)) return is(P.s7, this.client);
			return is(P.rdp, b[at + 5] === 0xe0 ? side : this.client, new Rdp(this, facts));
		}
		if (b[at] === 5 && b[at + 1] === 0 && b[at + 2]! <= 19 && (b[at + 4] === 0x10 || b[at + 4] === 0) && end - at >= 16 && u32(b, at + 4) >>> 24 === b[at + 4]) return is(P.rpc, this.client);
		if (end - at >= 16 && [2004, 2012, 2013, 2001, 1].includes(le32(b, at + 12)) && le32(b, at) >= 16 && le32(b, at) < 48_000_000 && (port(27017, 27018, 27019) || le32(b, at + 12) === 2013)) return is(P.mongodb, this.client);
		if (end - at >= 19 && u32(b, at) === 0xffffffff && u32(b, at + 12) === 0xffffffff) return is(P.bgp, this.client);
		if (text('<stream:stream') || (text('<?xml') && /<stream:stream/.test(words(b, at, Math.min(end, at + 300))))) return is(P.xmpp, side);
		if (/^(?:NICK|USER|PASS|CAP) \S/.test(words(b, at, Math.min(end, at + 6))) && !port(21, 110)) return lines(P.irc, 'IRC', side);
		if (b[at] === 255 && b[at + 1]! >= 251 && b[at + 1]! <= 254) return is(P.telnet, this.client, new Telnet(this, facts));
		if (b[at] === 0x30 && port(389, 3268) && ber(b, at, Math.max(end, at + 100_000))) return is(P.ldap, this.client, new Ldap(this, facts));
		if (port(88) && u32(b, at) < 100_000) return is(P.kerberos, this.client, new Kerberos(this, facts));
		if (port(53) && looksLikeDns(b, at + 2, at + 2 + u16(b, at))) return is(P.dns, this.client, new DnsOverTcp(this, facts));
		if (port(23)) return is(P.telnet, this.client, new Telnet(this, facts));
		if (port(21)) return lines(P.ftp, 'FTP', theirs === 21 ? side : other);
		if (port(119)) return lines(P.nntp, 'NNTP', theirs === 119 ? side : other);
	}
}

/** Reads only the first message of the client. */
class Once extends App {
	constructor(
		flow: Flow,
		facts: Facts,
		private readonly read: (b: Uint8Array, at: number, end: number) => SignIn | undefined
	) {
		super(flow, facts);
	}
	data(_side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		const found = this.read(b, from, to);
		if (found) this.signIn(found, packet);
		this.flow.done();
		return to - from;
	}
}

class Tls extends App {
	private readonly hand: [Uint8Array, Uint8Array] = [new Uint8Array(), new Uint8Array()];
	private readonly since = [0, 0];
	private readonly pieces = [0, 0];
	private fact: TlsFact | undefined;

	override lost(side: Side, rest: Uint8Array | undefined, packet: number): void {
		// Recordings that keep only the start of each packet often still have the name.
		if (!this.fact && rest?.[0] === 22 && rest[5] === 1) {
			const name = readHello(rest, 9, rest.length, true)?.name;
			if (name) this.facts.hello({ ...emptyTls(packet, this.flow.ends.talk), name: name.slice(0, 255) });
			if (name) this.facts.name(this.flow.ends.key[(1 - side) as Side], name, 'tls');
		}
		this.flow.done();
	}

	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		if (to - from < 5) return 0;
		if (!looksLikeTls(b, from, to)) {
			this.flow.done();
			return 0;
		}
		const size = u16(b, from + 3);
		if (to - from < 5 + size) return 0;
		const kind = b[from];
		if (kind === 22) {
			const old = this.hand[side];
			if (!old.length) [this.since[side], this.pieces[side]] = [packet, 0];
			else if (++this.pieces[side]! > PIECES) {
				this.flow.give();
				return 5 + size;
			}
			const joined = new Uint8Array(old.length + size);
			joined.set(old);
			joined.set(b.subarray(from + 5, from + 5 + size), old.length);
			this.hand[side] = this.messages(side, joined);
		} else if (kind === 21 && size === 2) {
			if (this.fact && b[from + 6]) this.fact.alert = b[from + 6]!;
			this.flow.done();
		} else this.flow.done();
		return 5 + size;
	}

	private messages(side: Side, b: Uint8Array): Uint8Array {
		let p = 0;
		while (p + 4 <= b.length && !this.flow.over) {
			const end = p + 4 + u24(b, p + 1);
			if (end > b.length) break;
			const kind = b[p];
			if (kind === 1) {
				const hello = readHello(b, p + 4, end, true);
				this.flow.client = side;
				if (hello && !this.fact) this.fact = helloFact(this.facts, hello, this.flow.ends, side, this.since[side]!, 't');
			} else if (kind === 2) {
				const hello = readHello(b, p + 4, end, false);
				if (hello) {
					this.fact ??= this.facts.hello(emptyTls(this.since[side]!, this.flow.ends.talk));
					this.fact.version = hello.best;
					this.fact.cipher = hello.ciphers[0]!;
					this.fact.ja3s = ja3(hello).hash;
					if (hello.alpn[0]) this.fact.alpn = hello.alpn[0];
					// From here on TLS 1.3 is encrypted, unless the server wants another hello.
					if (hello.best === 0x0304 && !hello.retry) this.flow.done();
				}
			} else if (kind === 11 && side !== this.flow.client && this.fact && !this.fact.certificates.length)
				this.fact.certificates = certificatesIn(b, p + 4, end)
					.map(([from, to]) => this.facts.certificate(b.subarray(from, to), this.since[side]!))
					.filter((n) => n >= 0);
			p = end;
		}
		if (b.length - p <= WAITING) return b.slice(p);
		this.flow.give();
		return new Uint8Array();
	}
}
const emptyTls = (packet: number, talk: number): TlsFact => ({ packet, talk, name: '', offered: 0, version: 0, cipher: -1, alpn: '', ja3: '', ja3s: '', ja4: '', certificates: [], alert: -1, quic: false });
function helloFact(facts: Facts, hello: Hello, ends: Ends, client: Side, packet: number, transport: 't' | 'q' | 'd'): TlsFact {
	const fact = facts.hello({ ...emptyTls(packet, ends.talk), name: hello.name.slice(0, 255), offered: hello.best, alpn: '', ja3: ja3(hello).hash, ja4: ja4(hello, transport), quic: transport === 'q' });
	if (transport === 'q') {
		fact.version = 0x0304;
		fact.alpn = hello.alpn[0] ?? '';
	}
	facts.name(ends.key[(1 - client) as Side], hello.name, 'tls');
	return fact;
}

const WANTED = new Wanted('host', 'user-agent', 'content-type', 'content-length', 'transfer-encoding', 'content-disposition', 'authorization', 'proxy-authorization', 'upgrade');
/** How programs for Windows, Linux, macOS and Android, and installers start. */
const PROGRAMS = ['MZ', '\x7fELF', '\xcf\xfa\xed\xfe', '\xce\xfa\xed\xfe', '\xca\xfe\xba\xbe', '#!/', 'dex\n'];

class Http extends App {
	/** Questions that wait for an answer. */
	private readonly asked: WebFact[] = [];
	private readonly login = new Map<WebFact, SignInFact>();
	/** What each side is in the middle of. */
	private readonly state: [State, State] = [{ step: 'head' }, { step: 'head' }];
	/** An answer's content that's about to start: the first bytes so far, and how many come before something else does. */
	private readonly fresh: ({ fact: WebFact; start: number[]; left: number } | undefined)[] = [];
	/** Something of the server is missing, so an answer can be, too. */
	private gone = false;

	override passing(side: Side, b: Uint8Array | undefined, from = 0, to = 0): void {
		const fresh = this.fresh[side];
		if (!fresh) return;
		for (; b && from < to && fresh.left > 0 && fresh.start.length < 4; from++, fresh.left--) fresh.start.push(b[from]!);
		if (b && fresh.start.length < 4) return;
		this.fresh[side] = undefined;
		const start = Uint8Array.from(fresh.start);
		if (b && PROGRAMS.some((one) => startsWith(start, 0, one))) this.facts.program(fresh.fact);
	}
	override lost(side: Side, rest: Uint8Array | undefined, packet: number): void {
		const head = rest && (this.state[side].step === 'head' || this.state[side].step === 'lost') ? readHead(rest, 0, rest.length, WANTED) : undefined;
		if (head) this.message(side, head, packet, 0);
		this.flow.skip[side] = 0;
		this.fresh[side] = undefined;
		if (side !== this.flow.client) this.gone = true;
		// The next message is recognised by how it starts.
		this.state[side] = { step: 'lost' };
	}
	override finish(side: Side): void {
		const state = this.state[side];
		if (state.step === 'close') state.fact.length = this.flow.count[side]! - state.from;
	}

	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		const state = this.state[side];
		if (state.step === 'chunk') {
			const line = b.indexOf(10, from);
			if (line < 0 || line >= to) return to - from > 200 ? this.stray(side, to - from) : 0;
			const size = parseInt(words(b, from, line), 16);
			if (!(size >= 0)) return this.stray(side, line + 1 - from);
			if (!size) {
				// After the last chunk comes an empty line, and rarely more headers.
				state.fact.length = state.total;
				this.state[side] = { step: 'after' };
			} else {
				const fresh = this.fresh[side];
				if (fresh) fresh.left = size;
				state.total += size;
				this.flow.skip[side] = size + 2;
			}
			return line + 1 - from;
		}
		if (state.step === 'after') {
			const line = b.indexOf(10, from);
			if (line < 0 || line >= to) return 0;
			if (line - from <= 1) this.state[side] = { step: 'head' };
			return line + 1 - from;
		}
		if (state.step === 'form') {
			if (to - from < state.size) return 0;
			const found = formSignIn(words(b, from, from + state.size));
			if (found) this.signIn({ how: 'HTTP', user: found.user, clear: true }, state.fact.packet);
			this.state[side] = { step: 'head' };
			this.flow.skip[side] = state.fact.sent - state.size;
			return state.size;
		}
		if (state.step === 'close') {
			this.passing(side, b, from, to);
			return to - from;
		}
		const starts = looksLikeRequest(b, from, to) || looksLikeResponse(b, from);
		if (!starts) return to - from < 16 && state.step === 'head' ? 0 : this.stray(side, to - from);
		const end = headEnd(b, from, to);
		if (end < 0) return 0;
		const head = readHead(b, from, end, WANTED);
		if (!head) return this.stray(side, end - from);
		this.message(side, head, packet, to - end);
		return end - from;
	}
	/** `after`: how many bytes of what follows are here already. */
	private message(side: Side, head: NonNullable<ReturnType<typeof readHead>>, packet: number, after: number): void {
		this.flow.mark(packet);
		this.state[side] = { step: 'head' };
		this.fresh[side] = undefined;
		if (head.request) this.request(side, head, packet);
		else this.response(side, head, packet, after);
	}

	/** Bytes that don't belong to any message that can be recognised. */
	private stray(side: Side, bytes: number): number {
		this.state[side] = { step: 'lost' };
		return bytes;
	}

	private request(side: Side, head: NonNullable<ReturnType<typeof readHead>>, packet: number): void {
		const { ends } = this.flow;
		this.flow.client = side;
		const host = headerOf(head, 'host').slice(0, 255);
		const length = bodyOf(head, '');
		const fact = this.facts.request({ packet, talk: ends.talk, method: head.method, host, target: head.target.slice(0, 2000), agent: headerOf(head, 'user-agent').slice(0, 400), status: 0, type: '', length: 0, answer: -1, name: '', sent: typeof length === 'number' ? length : 0, program: false });
		if (this.asked.length < 1000) this.asked.push(fact);
		const name = host.replace(/:\d+$/, '');
		if (/[a-z]/i.test(name) && head.method !== 'CONNECT') this.facts.name(ends.key[(1 - side) as Side], name, 'http');
		for (const which of ['authorization', 'proxy-authorization']) {
			const [, scheme = '', rest = ''] = /^(\w+)\s+(.+)$/.exec(headerOf(head, which)) ?? [];
			const kind = scheme.toLowerCase();
			if (kind === 'basic') this.login.set(fact, this.signIn({ how: 'HTTP Basic', user: fromBase64(rest).split(':')[0]!.slice(0, 200), clear: true }, packet));
			else if (kind === 'digest') this.login.set(fact, this.signIn({ how: 'HTTP Digest', user: /username="([^"]*)"/i.exec(rest)?.[1]?.slice(0, 200) ?? '', clear: false }, packet));
			else if (kind === 'ntlm' || kind === 'negotiate') {
				const bytes = binary(rest);
				const who = ntlm(bytes, 0, bytes.length);
				if (who) this.login.set(fact, windowsSignIn(this.facts, this.flow, who, (found) => this.signIn(found, packet)));
			}
		}
		const query = head.target.indexOf('?');
		const inAddress = query >= 0 ? formSignIn(head.target.slice(query + 1)) : undefined;
		if (inAddress) this.signIn({ how: 'HTTP', user: inAddress.user, clear: true }, packet);
		if (length === 'chunked') this.state[side] = { step: 'chunk', total: 0, fact };
		else if (typeof length === 'number' && length) {
			if (/x-www-form-urlencoded|[/+]json|multipart\/form-data/i.test(headerOf(head, 'content-type'))) this.state[side] = { step: 'form', size: Math.min(length, 8192), fact };
			else this.flow.skip[side] = length;
		}
	}

	private response(side: Side, head: NonNullable<ReturnType<typeof readHead>>, packet: number, after: number): void {
		this.flow.client = (1 - side) as Side;
		if (head.status >= 100 && head.status < 200 && head.status !== 101) return;
		const { ends } = this.flow;
		// This one belongs to the last question before it, and not to one whose answer is missing.
		if (this.gone) while (this.asked.length > 1 && this.asked[1]!.packet < packet) this.asked.shift();
		this.gone = false;
		const fact = this.asked.shift() ?? this.facts.request({ packet, talk: ends.talk, method: '', host: '', target: '', agent: '', status: 0, type: '', length: 0, answer: -1, name: '', sent: 0, program: false });
		fact.status = head.status;
		fact.answer = packet;
		fact.type = headerOf(head, 'content-type').split(';')[0]!.trim().slice(0, 100);
		fact.name = fileName(fact.target, head).slice(0, 255);
		const login = this.login.get(fact);
		if (login) {
			login.worked = login.worked || (head.status !== 401 && head.status !== 407);
			this.login.delete(fact);
		}
		if (head.status === 101) return this.flow.become(/websocket/i.test(headerOf(head, 'upgrade')) ? P.websocket : P.http2, this.flow.client, undefined);
		const length = bodyOf(head, fact.method);
		this.fresh[side] = { fact, start: [], left: length === 'chunked' ? 0 : length === 'close' ? Infinity : length };
		if (length === 'chunked') this.state[side] = { step: 'chunk', total: 0, fact };
		else if (length === 'close') this.state[side] = { step: 'close', from: this.flow.count[side]! - after, fact };
		else {
			fact.length = length;
			this.flow.skip[side] = length;
		}
	}
}
type State = { step: 'head' | 'lost' | 'after' } | { step: 'chunk'; total: number; fact: WebFact } | { step: 'form'; size: number; fact: WebFact } | { step: 'close'; from: number; fact: WebFact };

const binary = (text: string): Uint8Array => {
	try {
		return Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
	} catch {
		return new Uint8Array();
	}
};
function windowsSignIn(facts: Facts, flow: Flow, who: NonNullable<ReturnType<typeof ntlm>>, note: (found: SignIn) => SignInFact): SignInFact {
	const user = who.domain ? `${who.domain}\\${who.user}` : who.user;
	facts.user(flow.ends.address[flow.client], user);
	facts.name(flow.ends.key[flow.client], who.computer, 'ntlm');
	return note({ how: 'NTLM', user, clear: false });
}

/** Protocols that talk in lines. */
class Lines extends App {
	private readonly talker: Talker;
	private last: SignInFact | undefined;
	private count = 0;
	constructor(
		flow: Flow,
		facts: Facts,
		private readonly kind: ConstructorParameters<typeof Talker>[0]
	) {
		super(flow, facts);
		this.talker = new Talker(kind);
	}
	override lost(): void {}
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		const line = b.indexOf(10, from);
		if (line < 0 || line >= to) return to - from > 8192 ? to - from : 0;
		const text = words(b, from, b[line - 1] === 13 && line > from ? line - 1 : line);
		const client = side === this.flow.client;
		const found = this.talker.line(client ? 0 : 1, text.slice(0, 2000));
		if (typeof found === 'object') this.last = this.signIn(found, packet);
		else if (found !== undefined && this.last) {
			this.last.worked = this.last.worked || found;
			this.last = undefined;
		}
		if (this.kind === 'FTP') this.transfer(client, text.slice(0, 300));
		// Long mails and lists aren't about signing in.
		if (++this.count > 20_000) this.flow.done();
		return line + 1 - from;
	}
	/** FTP agrees on another connection for each file. */
	private transfer(client: boolean, text: string): void {
		const classic = (client ? /^PORT (\d{1,3}(?:,\d{1,3}){5})/i : /^227 [^\d]*(\d{1,3}(?:,\d{1,3}){5})/).exec(text)?.[1]!.split(',').map(Number);
		const extended = client ? /^EPRT \|\d\|[^|]+\|(\d+)\|/i.exec(text) : /^229 .*\(\|\|\|(\d+)\|\)/.exec(text);
		const port = classic ? classic[4]! * 256 + classic[5]! : Number(extended?.[1] ?? 0);
		const list = transfers.get(this.facts);
		if (!port || !list) return;
		const { key } = this.flow.ends;
		const waits = client ? this.flow.client : ((1 - this.flow.client) as Side);
		if (list.size > 10_000) list.clear();
		list.add(transfer(false, port, key[waits], key[(1 - waits) as Side]));
		// A server can send the file from another computer.
		if (classic) list.add(transfer(false, port, key4(Uint8Array.from(classic), 0), key[(1 - waits) as Side]));
	}
}
/** Files that FTP and TFTP announced, for each capture: on which port somebody waits, who that is, and who will come. */
export const transfers = new WeakMap<Facts, Set<string>>();
export const transfer = (udp: boolean, port: number, waits: Key, comes: Key): string => `${udp ? 'u' : 't'}${port}|${waits}|${comes}`;

class Telnet extends App {
	private said = '';
	private typed = '';
	private user = '';
	private want = '';
	override lost(): void {}
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		let text = '';
		for (let p = from; p < to; p++) {
			if (b[p] === 255) {
				// Settings of the terminal, in between.
				if (b[p + 1] === 250) {
					const end = b.indexOf(240, p);
					p = end < 0 || end >= to ? to : end;
				} else p += b[p + 1]! >= 251 && b[p + 1]! <= 254 ? 2 : 1;
			} else text += String.fromCharCode(b[p]!);
		}
		if (side !== this.flow.client) {
			this.said = (this.said + text).slice(-200);
			const want = /pass(?:word|code|phrase)?[^\n]{0,30}:\s*$/i.test(this.said) ? 'pass' : /(?:login|user ?name|user|account)[^\n]{0,10}:\s*$/i.test(this.said) ? 'user' : '';
			if (want && want !== this.want) {
				this.want = want;
				this.typed = '';
			}
		} else if (this.want) {
			for (const c of text) this.typed = c === '\b' || c === '\x7f' ? this.typed.slice(0, -1) : (this.typed + c).slice(0, 300);
			const line = /^([^\r\n\0]*)[\r\n\0]/.exec(this.typed)?.[1];
			if (line !== undefined) {
				if (this.want === 'user') this.user = line.replace(/[^\x20-\x7e]/g, '');
				else this.signIn({ how: 'Telnet', user: this.user, clear: true }, packet);
				this.want = '';
				this.said = '';
				this.typed = '';
			}
		}
		return to - from;
	}
}

/** SSH starts with a line from both sides that says which program it is. */
class Banner extends App {
	private seen = 0;
	data(side: Side, b: Uint8Array, from: number, to: number): number {
		const line = b.indexOf(10, from);
		if (line < 0 || line >= to) return to - from > 1000 ? to - from : 0;
		const text = words(b, from, line).replace(/·$/, '').slice(0, 200);
		if (text.startsWith('SSH-')) {
			const both = this.facts.software.get(this.flow.ends.talk) ?? ['', ''];
			both[side] = text;
			if (this.facts.software.size < 50_000) this.facts.software.set(this.flow.ends.talk, both);
			this.seen |= 1 << side;
			this.flow.skip[side] = Infinity;
		}
		if (this.seen === 3) this.flow.done();
		return line + 1 - from;
	}
}

/** Windows file sharing. */
class Smb extends App {
	private last: SignInFact | undefined;
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		if (to - from < 4) return 0;
		const size = b[from] ? u16(b, from + 2) : u24(b, from + 1);
		const at = from + 4;
		const first = Math.min(to, at + size);
		if (first - at < Math.min(size, 64)) return 0;
		const old = b[at] === 0xff && startsWith(b, at + 1, 'SMB');
		const command = old ? b[at + 4] : b[at] === 0xfe && startsWith(b, at + 1, 'SMB') ? le16(b, at + 12) : -1;
		const signIn = old ? command === 0x73 : command === 1;
		if (old && command !== 0x72) this.facts.smb1.add(this.flow.ends.talk);
		// Only sign-ins are read whole. Everything else can be a large file.
		if (signIn && size < 65_536) {
			if (to - at < size) return 0;
			const answer = old ? !!(b[at + 9]! & 0x80) : !!(b[at + 16]! & 1);
			if (answer) {
				const status = old ? le32(b, at + 5) : le32(b, at + 8);
				if (this.last && status !== 0xc0000016) {
					this.last.worked = this.last.worked || !status;
					this.last = undefined;
				}
			} else {
				this.flow.client = side;
				const who = ntlm(b, at, at + size);
				if (who) this.last = windowsSignIn(this.facts, this.flow, who, (found) => this.signIn(found, packet));
			}
		} else if (b[at] === 0xfd) return this.stop(to - from);
		const used = Math.min(to - from, 4 + size);
		this.flow.skip[side] = 4 + size - used;
		return used;
	}
	private stop(bytes: number): number {
		this.flow.done();
		return bytes;
	}
}

class Rdp extends App {
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		if (to - from < 7) return 0;
		const size = u16(b, from + 2);
		if (b[from] !== 3 || size < 7) {
			this.flow.done();
			return to - from;
		}
		if (to - from < size) return 0;
		const name = /Cookie: mstshash=([^·\r\n]+)/.exec(words(b, from, from + size))?.[1];
		if (name) {
			this.flow.client = side;
			this.signIn({ how: 'RDP', user: name.slice(0, 200), clear: false }, packet);
		}
		return size;
	}
}

class Postgres extends App {
	private user = '';
	private clear = false;
	private last: SignInFact | undefined;
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		if (side === this.flow.client) {
			if (to - from < 8) return 0;
			if (u32(b, from + 4) === 0x04d2162f) return 8;
			const user = postgresUser(b, from, to);
			if (user !== undefined) {
				this.user = user;
				return Math.min(to - from, u32(b, from));
			}
			const size = 1 + u32(b, from + 1);
			if (size > 65_536) return this.stop(to - from);
			if (to - from < size) return 0;
			if (b[from] === 0x70 && this.user) {
				this.last = this.signIn({ how: 'PostgreSQL', user: this.user, clear: this.clear }, packet);
				this.user = '';
			}
			return size;
		}
		// One letter: whether it can be encrypted.
		if (to - from === 1 && (b[from] === 0x53 || b[from] === 0x4e)) return 1;
		if (to - from < 5) return 0;
		const size = 1 + u32(b, from + 1);
		if (size > 65_536) return this.stop(to - from);
		if (to - from < size) return 0;
		if (b[from] === 0x52) {
			const code = u32(b, from + 5);
			this.clear = code === 3;
			if (!code && this.last) {
				this.last.worked = true;
				return this.stop(size);
			}
		} else if (b[from] === 0x45 && this.last) {
			this.last.worked ??= false;
			return this.stop(size);
		}
		return size;
	}
	private stop(bytes: number): number {
		this.flow.done();
		return bytes;
	}
}

class Mysql extends App {
	private last: SignInFact | undefined;
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		if (to - from < 5) return 0;
		const size = 4 + (b[from]! | (b[from + 1]! << 8) | (b[from + 2]! << 16));
		if (to - from < size) return 0;
		if (side === this.flow.client) {
			// After 32 bytes of settings comes the name. Without one, it's the wish to go on encrypted.
			const at = from + 36;
			const end = b.indexOf(0, at);
			if (size > 37 && end > at && end < from + size) this.last = this.signIn({ how: 'MySQL', user: words(b, at, end).slice(0, 200), clear: false }, packet);
		} else if (this.last && (b[from + 4] === 0 || b[from + 4] === 255)) {
			this.last.worked = this.last.worked || !b[from + 4];
			this.flow.done();
		}
		return size;
	}
}

class Redis extends App {
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		const text = words(b, from, Math.min(to, from + 600)).split('·').filter(Boolean);
		// *3 $4 AUTH $4 name $6 secret
		if (side === this.flow.client && text[2]?.toUpperCase() === 'AUTH') this.signIn({ how: 'Redis', user: text[0] === '*3' ? (text[4] ?? '') : '', clear: true }, packet);
		if (this.flow.count[side]! > 4096) this.flow.done();
		return to - from;
	}
}

class Ldap extends App {
	private last: SignInFact | undefined;
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		const whole = ber(b, from, from + 10_000_000);
		if (!whole || b[from] !== 0x30) {
			if (to - from >= 8 || b[from] !== 0x30) this.flow.done();
			return 0;
		}
		if (whole.end > to) {
			// Long answers aren't sign-ins.
			if (whole.end - from < 16_384) return 0;
			this.flow.skip[side] = whole.end - to;
			return to - from;
		}
		const found = ldap(b, from, whole.end);
		if (typeof found === 'object') {
			this.flow.client = side;
			this.last = this.signIn(found, packet);
		} else if (found !== undefined && this.last) {
			this.last.worked = this.last.worked || found;
			this.last = undefined;
		}
		return whole.end - from;
	}
}

class Kerberos extends App {
	data(_side: Side, b: Uint8Array, from: number, to: number): number {
		if (to - from < 4) return 0;
		const size = 4 + u32(b, from);
		if (size > 100_000) {
			this.flow.done();
			return 0;
		}
		if (to - from < size) return 0;
		ticket(this.facts, this.flow.ends.address[this.flow.client], b, from, from + size);
		return size;
	}
}
function ticket(facts: Facts, address: number, b: Uint8Array, from: number, to: number): void {
	const who = kerberos(b, from, to);
	if (who) facts.user(address, who.realm ? `${who.user}@${who.realm}` : who.user);
}

class DnsOverTcp extends App {
	data(side: Side, b: Uint8Array, from: number, to: number, packet: number): number {
		if (to - from < 2) return 0;
		const size = 2 + u16(b, from);
		if (to - from < size) return 0;
		names(this.facts, b, from + 2, from + size, packet, this.flow.ends.address[side], 'dns');
		this.flow.mark(packet);
		return size;
	}
}

// ── Over UDP ──────────────────────────────────────────────────────

/** Notes what a DNS message asks and answers. */
function names(facts: Facts, b: Uint8Array, at: number, end: number, packet: number, who: number, source: NameSource): void {
	const netbios = source === 'nbns';
	const message = readDns(b, at, end, netbios);
	if (!message) return;
	const own = source === 'mdns' || netbios;
	if (!message.response) {
		// When a computer announces its name on Windows networks, its address is attached.
		for (const { name, type } of message.opcode ? [] : message.questions) {
			const fact = facts.question(name, source, packet);
			if (!fact) continue;
			fact.asked++;
			fact.types.add(type);
			if (fact.who.size < 1000) fact.who.add(who);
		}
		if (!own) return;
	}
	const question = message.questions[0];
	const fact = question && message.response ? facts.question(question.name, source, packet) : undefined;
	if (fact) {
		fact.types.add(question!.type);
		fact.answered++;
		// One kind of address can exist without the other, so an empty answer doesn't undo a good one.
		if (message.code || fact.code < 0 || message.records.some((r) => r.section === 'answer')) fact.code = message.code;
	}
	for (const record of message.records) {
		if (record.section !== 'answer' && !own) continue;
		if (fact && record.section === 'answer') facts.answer(fact, record.text);
		const size = record.end - record.dataAt;
		const named = own ? record.name : (question?.name ?? record.name);
		if (record.type === 1 && size === 4) facts.name(key4(b, record.dataAt), named, source);
		else if (record.type === 28 && size === 16) facts.name(key6(b, record.dataAt), named, source);
		else if (record.type === 12 && record.name.toLowerCase().endsWith('.in-addr.arpa')) {
			const parts = record.name.split('.', 4).map(Number);
			if (parts.length === 4 && parts.every((n) => n >= 0 && n < 256)) facts.name(parts.reduceRight((sum, n) => sum * 256 + n, 0), record.text, source);
		} else if (netbios && record.type === 32 && size >= 6) {
			const host = netbiosHost(record.name);
			if (host && !host.group && !message.code && (message.response || [5, 6, 8, 9, 15].includes(message.opcode))) facts.name(key4(b, record.dataAt + 2), host.name, source);
		}
	}
}

interface Opening {
	dcid?: Uint8Array;
	crypto: Crypto;
	packet: number;
	tries: number;
}

/** Reads datagrams. Only QUIC needs to remember something between two of them. */
export class Datagrams {
	private readonly quic = new Map<number, Opening>();
	constructor(private readonly facts: Facts) {}

	/** Returns which protocol it is, as far as the content tells. `known`: what earlier packets were. */
	read(b: Uint8Array, at: number, end: number, size: number, packet: number, side: Side, ends: Ends, mac: Key, known: number): number | undefined {
		const { facts } = this;
		const cut = size > end - at;
		const [from, to] = [ends.port[side], ends.port[(1 - side) as Side]];
		const port = (n: number) => from === n || to === n;
		if (end - at < 3) return undefined;
		if (port(53) || port(5353) || port(5355) || port(137)) {
			if (!looksLikeDns(b, at, end, cut)) return undefined;
			const source = port(5353) ? 'mdns' : port(5355) ? 'llmnr' : port(137) ? 'nbns' : 'dns';
			names(facts, b, at, end, packet, ends.address[side], source);
			return P[source];
		}
		if (port(67) || port(68)) {
			const message = readDhcp(b, at, end);
			if (message) this.lease(message, b, packet, mac);
			return message && P.dhcp;
		}
		if (port(547) || port(546)) {
			const message = readDhcpv6(b, at, end);
			if (message?.host) facts.name(ends.key[side], message.host, 'dhcp');
			return message && P.dhcpv6;
		}
		if (known === P.quic || (b[at]! & 0x80 && looksLikeQuic(b, at, end))) {
			this.opening(b, at, end, packet, side, ends);
			return P.quic;
		}
		if (port(161) || port(162)) {
			const found = snmp(b, at, end);
			if (found) facts.signIn({ how: `SNMP ${found.version}`, user: found.community === 'public' || found.community === 'private' ? found.community : '', clear: true }, ends.server(to === 161 || to === 162 ? side : ((1 - side) as Side)), packet, ends.talk);
			return b[at] === 0x30 ? P.snmp : undefined;
		}
		if (port(88)) {
			ticket(facts, ends.address[side], b, at, end);
			return P.kerberos;
		}
		if (known === P.dns || (!known && isDns(b, at, end))) {
			names(facts, b, at, end, packet, ends.address[side], 'dns');
			return P.dns;
		}
		if (known && known !== P.stun && known !== P.rtp) return known;
		if (port(4500)) return end - at > 8 && u32(b, at) ? P.esp : P.ipsec;
		// A file goes over another port of the server than the question for it.
		if (to === 69) transfers.get(facts)?.add(transfer(true, from, ends.key[side], ends.key[(1 - side) as Side]));
		if (u32(b, at + 4) === 0x2112a442 && end - at >= 20 && b[at]! < 4) return P.stun;
		if (looksLikeDtls(b, at, end)) {
			if (b[at] === 22 && b[at + 13] === 1 && !u24(b, at + 19) && u24(b, at + 14) === u24(b, at + 22)) {
				const hello = readHello(b, at + 25, end, true, true);
				if (hello) helloFact(facts, hello, ends, side, packet, 'd');
			}
			return P.dtls;
		}
		// After finding a way through the routers, calls send sound and picture there.
		if (known) return b[at]! >> 6 === 2 ? P.rtp : P.stun;
		if (startsWith(b, at, 'M-SEARCH * HTTP/') || startsWith(b, at, 'NOTIFY * HTTP/') || (port(1900) && startsWith(b, at, 'HTTP/1.'))) return P.ssdp;
		if (startsWith(b, at, 'SIP/2.0 ') || /^(?:REGISTER|INVITE|OPTIONS|ACK|BYE|CANCEL|SUBSCRIBE|NOTIFY|MESSAGE) sip/.test(words(b, at, Math.min(end, at + 20)))) return P.sip;
		if (startsWith(b, at, 'd1:ad2:id20:') || startsWith(b, at, 'd1:rd2:id20:')) return P.bittorrent;
		if (b[at]! >= 1 && b[at]! <= 4 && !u24(b, at + 1) && ((b[at] === 1 && size === 148) || (b[at] === 2 && size === 92) || (b[at] === 3 && size === 64) || (b[at] === 4 && size % 16 === 0 && port(51820)))) return P.wireguard;
		return undefined;
	}

	private lease(message: NonNullable<ReturnType<typeof readDhcp>>, b: Uint8Array, packet: number, sender: Key): void {
		const { facts } = this;
		const mac = message.mac < 0 ? undefined : (-1 - (u16(b, message.mac) * 2 ** 32 + u32(b, message.mac + 2)));
		if (mac === undefined) return;
		let lease = facts.leases.get(mac);
		if (!lease) {
			if (facts.leases.size >= 65_536) return;
			facts.leases.set(mac, (lease = { mac, address: '', host: '', vendor: '', server: '', packet }));
		}
		if (message.op === 1) {
			lease.host = message.host || lease.host;
			lease.vendor = message.vendor || lease.vendor;
			if (message.client !== '0.0.0.0') lease.address ||= message.client;
			if (lease.host && lease.address) facts.name(addressOf(lease.address), lease.host, 'dhcp');
			return;
		}
		if (message.server && (message.type === 2 || message.type === 5)) {
			const known = facts.dhcpServers.get(message.server);
			if (known) known.times++;
			else if (facts.dhcpServers.size < 1000) facts.dhcpServers.set(message.server, { mac: sender, packet, times: 1 });
		}
		if (message.type === 5) {
			if (message.yours !== '0.0.0.0') lease.address = message.yours;
			lease.server = message.server;
			lease.packet = packet;
			if (lease.host && lease.address) facts.name(addressOf(lease.address), lease.host, 'dhcp');
		}
	}

	private opening(b: Uint8Array, at: number, end: number, packet: number, side: Side, ends: Ends): void {
		let state = this.quic.get(ends.talk);
		if (state && state.tries < 0) return;
		for (let p = at; p < end; ) {
			const header = readQuic(b, p, end);
			if (!header || header.end <= p) return;
			p = header.end;
			if (header.kind) continue;
			if (!state) {
				// Whoever forgets half-open connections has room for new ones.
				if (this.quic.size > 20_000) this.quic.delete(this.quic.keys().next().value!);
				this.quic.set(ends.talk, (state = { crypto: new Crypto(), packet, tries: 0 }));
			}
			for (const dcid of state.dcid ? [state.dcid, header.dcid] : [header.dcid]) {
				const keys = initialKeys(header.version, dcid, true);
				const open = keys && openInitial(b, header, keys);
				if (!open) continue;
				state.dcid = dcid;
				for (const frame of framesIn(open.data)) if (frame.type === 6) state.crypto.add(frame.offset, open.data.slice(frame.dataAt, frame.end));
				break;
			}
			const message = state.crypto.message;
			if (message?.[0] === 1) {
				const hello = readHello(message, 4, message.length, true);
				if (hello) helloFact(this.facts, hello, ends, side, state.packet, 'q');
			}
			// Packets of the server don't open with these keys, so there's an end to trying.
			if (message || ++state.tries > 8) {
				state.tries = -1;
				state.crypto = new Crypto();
				return;
			}
		}
	}
}
const addressOf = (text: string): number => text.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
