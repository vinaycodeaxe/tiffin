import { isMac, type Key } from './addresses';
import type { SignIn } from './signin';

/** Everything worth telling that's read along the way. It's limited, because a file can claim as much as it likes. */
const MOST = { names: 200_000, web: 200_000, tls: 200_000, signIns: 20_000, certificates: 4000, files: 50_000, perAddress: 12, perName: 24 };

export type NameSource = 'dns' | 'mdns' | 'llmnr' | 'nbns' | 'dhcp' | 'tls' | 'http' | 'file' | 'ntlm';
export interface DnsFact {
	name: string;
	source: NameSource;
	types: Set<number>;
	/** Who asked, as the numbers of their addresses. */
	who: Set<number>;
	asked: number;
	answered: number;
	/** The last answer's code. -1 without one. */
	code: number;
	answers: Set<string>;
	packet: number;
}
export interface WebFact {
	packet: number;
	talk: number;
	method: string;
	host: string;
	target: string;
	agent: string;
	/** 0 without an answer. */
	status: number;
	type: string;
	/** Bytes that followed the answer's head, as they went over the line. */
	length: number;
	answer: number;
	name: string;
	/** Bytes the browser sent with it. */
	sent: number;
	/** A program, going by how the content starts. */
	program: boolean;
}
export interface TlsFact {
	packet: number;
	talk: number;
	/** The server's name, as the client asked for it. */
	name: string;
	/** Newest version offered, and the one that was chosen. 0 when it wasn't recorded. */
	offered: number;
	version: number;
	cipher: number;
	alpn: string;
	ja3: string;
	ja3s: string;
	ja4: string;
	certificates: number[];
	/** Why it failed, as a number, or -1. */
	alert: number;
	quic: boolean;
}
export interface SignInFact extends SignIn {
	packet: number;
	talk: number;
	worked: boolean | undefined;
	times: number;
}
export interface LeaseFact {
	mac: Key;
	address: string;
	host: string;
	vendor: string;
	server: string;
	packet: number;
}
export interface Claim {
	mac: Key;
	first: number;
	last: number;
	times: number;
}
export interface RadioFact {
	station: Key;
	name: string;
	channel: number;
	security: string;
	/** How often it announced itself. */
	times: number;
	packet: number;
	devices: Set<Key>;
}

export class Facts {
	readonly dns = new Map<string, DnsFact>();
	readonly web: WebFact[] = [];
	readonly tls: TlsFact[] = [];
	readonly signIns = new Map<string, SignInFact>();
	readonly names = new Map<Key, Map<string, NameSource>>();
	/** Certificates as they were sent, each once. */
	readonly certificates: { der: Uint8Array; times: number; packet: number }[] = [];
	private readonly known = new Map<string, number>();
	readonly leases = new Map<Key, LeaseFact>();
	/** DHCP servers that gave out addresses. */
	readonly dhcpServers = new Map<string, { mac: Key; packet: number; times: number }>();
	/** Who says an address is theirs, from ARP and its successor for IPv6. */
	readonly claims = new Map<Key, Claim[]>();
	readonly radios = new Map<Key, RadioFact>();
	/** Programs that introduce themselves, such as SSH servers. */
	readonly software = new Map<number, [string, string]>();
	/** Who uses a computer, from Kerberos and NTLM. */
	readonly users = new Map<number, Set<string>>();
	readonly smb1 = new Set<number>();
	/** Which addresses a device asked the whole network for. */
	readonly sought = new Map<Key, { asked: Set<Key>; packet: number }>();
	/** Answers that are programs. */
	readonly programs: WebFact[] = [];
	/** How many of something there were in all, when only the first ones are kept. */
	readonly left = { dns: 0, web: 0, tls: 0, programs: 0 };
	/** Conversations that were given up, and things that weren't kept, because they'd take too long or too much memory. */
	unread = 0;

	name(key: Key, name: string, source: NameSource): void {
		if (!name || name === '.' || isMac(key)) return;
		let names = this.names.get(key);
		if (!names) {
			if (this.names.size >= MOST.names) return;
			this.names.set(key, (names = new Map()));
		}
		const plain = name.toLowerCase().replace(/\.$/, '').slice(0, 255);
		if (names.size < MOST.perAddress && !names.has(plain)) names.set(plain, source);
	}

	question(name: string, source: NameSource, packet: number): DnsFact | undefined {
		const key = `${source === 'dns' ? '' : source}|${name.toLowerCase()}`;
		let fact = this.dns.get(key);
		if (!fact) {
			if (this.dns.size >= MOST.names) {
				this.left.dns++;
				return undefined;
			}
			this.dns.set(key, (fact = { name, source, types: new Set(), who: new Set(), asked: 0, answered: 0, code: -1, answers: new Set(), packet }));
		}
		return fact;
	}
	answer(fact: DnsFact, text: string): void {
		if (fact.answers.size < MOST.perName) fact.answers.add(text.slice(0, 300));
	}

	request(fact: WebFact): WebFact {
		if (this.web.length < MOST.web) this.web.push(fact);
		else this.left.web++;
		return fact;
	}
	program(fact: WebFact): void {
		fact.program = true;
		if (this.programs.length < 1000) this.programs.push(fact);
		else this.left.programs++;
	}
	hello(fact: TlsFact): TlsFact {
		if (this.tls.length < MOST.tls) this.tls.push(fact);
		else this.left.tls++;
		return fact;
	}
	/** Keeps a certificate and returns its number, or -1. */
	certificate(der: Uint8Array, packet: number): number {
		// Its serial number, dates and signature make the two ends of a certificate unlike those of any other.
		const key = `${der.length}|${String.fromCharCode(...der.subarray(0, 200))}|${String.fromCharCode(...der.subarray(-64))}`;
		const found = this.known.get(key);
		if (found !== undefined) {
			this.certificates[found]!.times++;
			return found;
		}
		if (this.certificates.length >= MOST.certificates || der.length > 20_000) {
			this.unread++;
			return -1;
		}
		this.known.set(key, this.certificates.length);
		return this.certificates.push({ der: der.slice(), times: 1, packet }) - 1;
	}
	/** `server`: who got it, so that the same sign-in counts once. */
	signIn(found: SignIn, server: string, packet: number, talk: number): SignInFact {
		const key = [found.how, found.user, server].join('\n');
		let fact = this.signIns.get(key);
		if (!fact) {
			fact = { ...found, packet, talk, worked: undefined, times: 0 };
			if (this.signIns.size < MOST.signIns) this.signIns.set(key, fact);
			else this.unread++;
		}
		fact.times++;
		return fact;
	}
	user(address: number, name: string): void {
		if (!name || /\$$/.test(name)) return;
		let users = this.users.get(address);
		if (!users) this.users.set(address, (users = new Set()));
		if (users.size < MOST.perAddress) users.add(name.slice(0, 200));
	}
	seek(mac: Key, address: Key, packet: number): void {
		let sought = this.sought.get(mac);
		if (!sought) {
			if (this.sought.size >= 10_000) return;
			this.sought.set(mac, (sought = { asked: new Set(), packet }));
		}
		if (sought.asked.size < 5000) sought.asked.add(address);
	}
	claim(address: Key, mac: Key, packet: number): void {
		let claims = this.claims.get(address);
		if (!claims) {
			if (this.claims.size >= 65_536) return void this.unread++;
			this.claims.set(address, (claims = []));
		}
		const last = claims.at(-1);
		// Who claims it, in order of time. A device that comes back after another one is a new entry.
		if (last?.mac === mac) {
			last.last = packet;
			last.times++;
		} else if (claims.length < 100) claims.push({ mac, first: packet, last: packet, times: 1 });
	}
}
