/** Addresses in an app or a document. They're only collected and shown: nothing is ever looked up or opened. */

/** Ways to reach another computer. What's stored on the phone or opens an app, such as content:// or market://, isn't one. */
const SCHEME = /(?:https?|wss?|ftps?|sftp|tcp|udp|tls|ssl|mqtts?|amqps?|rtmps?|rtsps?|socks[45]?|telnet|smtps?|socket)$/i;
/** What can stand in an address. Quotes, spaces and brackets end it. */
const TEXT = new Uint8Array(256);
for (const c of "!#$%&()*+,-./0123456789:;=?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz~'") TEXT[c.charCodeAt(0)] = 1;
const LONGEST = 300;
/** More than anybody reads. An app can have them by the million. */
const MOST = 5000;
const MOST_OF_ONE = 100;
const NUMBERS = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:\/[\w./?&=%+~-]*)?$/;
const BASE64 = /^[\w+/-]{12,400}={0,2}$/;

export interface Host {
	host: string;
	/** An IP address, which says nothing about whose computer it is. */
	number: boolean;
	/** Something is sent without encryption. */
	plain: boolean;
	addresses: string[];
	/** There are more of them. */
	more: boolean;
	/** It was written so that it isn't seen at first. */
	hidden: boolean;
}

const isNumber = (host: string) => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && host.split('.').every((n) => Number(n) < 256);
/** The start of numbers that stand for kinds of certificates and keys (OIDs). They have dots, too. */
const OID = /^(?:0|1\.[0-3]|2\.(?:5|16|23))\./;
/** Inside this phone or the same network, or not a place at all. */
const isLocal = (host: string) => /^(?:localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|22[4-9]\.|2[3-5]\d\.|255\.)/.test(host);

export class Addresses {
	private readonly hosts = new Map<string, Host>();
	private count = 0;
	/** There were more than this keeps. */
	cut = false;

	/** `always`: hosts that are kept even then. */
	constructor(private readonly always: (host: string) => boolean = () => false) {}

	add(address: string, hidden = false): void {
		const match = /^([a-z\d]+):\/\/(?:[^/?#@]*@)?(\[[\da-f:.]+\]|[^/?#:@[\]]+)/i.exec(address);
		const host = match?.[2]!.toLowerCase().replace(/\.$/, '');
		// Without a dot it's a name for the app's own use, or the start of something that's put together later.
		if (!host || !/^(?:\[.*\]|(?!www\.[^.]+$)[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.(?:[\p{L}\p{N}-]{2,}|\d))$/u.test(host) || isLocal(host)) return;
		let entry = this.hosts.get(host);
		if (!entry) {
			if (this.count >= MOST && !this.always(host)) return void (this.cut = true);
			this.hosts.set(host, (entry = { host, number: host.startsWith('[') || isNumber(host), plain: false, addresses: [], more: false, hidden: false }));
		}
		entry.hidden ||= hidden;
		if (/^(?:http|ws|ftp)$/i.test(match![1]!)) entry.plain = true;
		const text = address.slice(0, LONGEST);
		if (entry.addresses.includes(text)) return;
		if (this.count >= MOST || entry.addresses.length >= MOST_OF_ONE) return void (entry.more = true);
		this.count++;
		entry.addresses.push(text);
	}

	/** Looks for :// in any kind of file, also where every letter takes two bytes. `isPart`: it goes on after these bytes. */
	scan(bytes: Uint8Array, isPart = false): void {
		for (let at = bytes.indexOf(58); at >= 0; at = bytes.indexOf(58, at + 1)) {
			const step = bytes[at + 1] === 47 ? 1 : bytes[at + 1] === 0 && bytes[at + 3] === 0 ? 2 : 0;
			if (!step || bytes[at + step] !== 47 || bytes[at + 2 * step] !== 47) continue;
			let from = at;
			while (from - step >= 0 && at - from < 8 * step && TEXT[bytes[from - step]!]) from -= step;
			let to = at;
			const end = Math.min(bytes.length, at + LONGEST * step);
			while (to < end && TEXT[bytes[to]!] && (step === 1 || bytes[to + 1] === 0)) to += step;
			// The rest of it comes with the next piece.
			if (isPart && to >= bytes.length - 1 && to < at + LONGEST * step) return;
			let text = '';
			for (let i = from; i < to; i += step) text += String.fromCharCode(bytes[i]!);
			const colon = (at - from) / step;
			const scheme = SCHEME.exec(text.slice(0, colon))?.[0];
			if (scheme) this.add(text.slice(colon - scheme.length).replace(/[.,;:)\]'!]+$/, ''));
		}
	}

	/** A whole text from the code: an IP address without http://, or an address in Base64. */
	text(text: string): void {
		if (NUMBERS.test(text)) {
			const host = text.split(/[:/]/)[0]!;
			// Version numbers look the same, and hardly ever have numbers this large. One that ends in 0 is a whole network.
			if (isNumber(host) && (text.length > host.length || (!host.endsWith('.0') && !OID.test(host) && host.split('.').some((n) => Number(n) > 40)))) this.add(`tcp://${text}`);
			return;
		}
		if (!BASE64.test(text)) return;
		let inner: string;
		try {
			inner = atob(text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, ''));
		} catch {
			return;
		}
		if (/^(?:https?|wss?|tcp):\/\/[\x21-\x7e]+$/i.test(inner)) this.add(inner, true);
		else if (NUMBERS.test(inner) && isNumber(inner.split(/[:/]/)[0]!)) this.add(`tcp://${inner}`, true);
	}

	/** Bare numbers first, since a real company has a name. Then by name. */
	list(): Host[] {
		return [...this.hosts.values()].sort((a, b) => Number(b.hidden) - Number(a.hidden) || Number(b.number) - Number(a.number) || (a.host < b.host ? -1 : 1));
	}
}

/** Written so that nobody opens it by accident, as people who look into fraud do: hxxps://example[.]com/path */
export const defanged = (address: string): string =>
	address.replace(/^([a-z\d]+:\/\/)([^/?#]*)/i, (_, scheme: string, host: string) => scheme.replace(/^http/i, 'hxxp') + host.replace(/\./g, '[.]')).replace(/^(?!hxxp)([a-z\d]+):\/\//i, '$1[:]//');
