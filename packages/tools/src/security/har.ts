/**
 * Removes sign-in details from a browser's network recording (HTTP Archive). Known places are emptied first.
 * Then every string in the file is searched, because recordings repeat the same secret in referrers, HTTP/2
 * paths, call stacks, page titles and socket messages.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { generated, looksRandom, replaceElements, replaceParts, scrubFormats, secretField, secretFormat, secretName } from './secrets';

export const HAR_LIMIT = 50 * 1024 * 1024;
/** Letters only, so it stays valid inside addresses, headers and JSON. */
export const REMOVED = 'REMOVED';
const MAX_DEPTH = 200;
/** Copies of a secret are found by its first characters, so shorter ones are matched only as a whole. */
const PREFIX = 10;

export type HarGroup = 'cookies' | 'headers' | 'addresses' | 'requests' | 'responses' | 'elsewhere';

export const HAR_GROUPS: Record<HarGroup, string> = {
	cookies: uiLabel('Cookies'),
	headers: uiLabel('Sign-in and ID headers'),
	addresses: uiLabel('Tokens in addresses'),
	requests: uiLabel('Sent data'),
	responses: uiLabel('Received data'),
	elsewhere: uiLabel('Other places')
};

export interface HarOptions {
	/** Remove what servers sent back. Pages and API answers often repeat tokens and personal details. */
	responses: boolean;
	/** More header, field or cookie names to remove. */
	names: string[];
	/** Exact text to remove everywhere, whatever its case. */
	phrases: string[];
}

export interface HarCount {
	name: string;
	count: number;
	/** The name is one of Tiffin's own words rather than something from the file. */
	own?: boolean;
}

const COPIES = uiLabel('Copies of removed values');
const TOKENS = uiLabel('Known token formats');
const CHOSEN = uiLabel('Text you entered');
const OWN = new Set<string>([COPIES, TOKENS, CHOSEN]);

export interface HarReport {
	entries: number;
	sites: number;
	/** What was removed, by name and number of places. Never the values. */
	removed: { group: HarGroup; items: HarCount[] }[];
	/** What a person should still look at: unusual headers, address fields and email addresses. */
	kept: { headers: HarCount[]; fields: HarCount[]; emails: HarCount[] };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };
const isObj = (v: Json | undefined): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: Json | undefined): Obj => (isObj(v) ? v : {});
const list = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const str = (v: Json | undefined): string => (typeof v === 'string' ? v : '');

/** Standard headers that hold no secrets themselves. Others are listed for review. */
const PLAIN_HEADERS = new Set(
	`accept accept-ch accept-charset accept-encoding accept-language accept-ranges access-control-allow-credentials access-control-allow-headers
	access-control-allow-methods access-control-allow-origin access-control-expose-headers access-control-max-age access-control-request-headers
	access-control-request-method age allow alt-svc cache-control cf-cache-status clear-site-data connection content-disposition
	content-encoding content-language content-length content-location content-range content-security-policy content-security-policy-report-only
	content-type cross-origin-embedder-policy cross-origin-opener-policy cross-origin-resource-policy date dnt document-policy early-data etag
	expect expires host if-match if-modified-since if-none-match if-range if-unmodified-since keep-alive last-modified link location nel origin
	origin-agent-cluster permissions-policy pragma priority range referer referrer-policy refresh report-to reporting-endpoints retry-after
	save-data server server-timing sourcemap strict-transport-security te timing-allow-origin trailer transfer-encoding upgrade
	upgrade-insecure-requests user-agent vary via warning www-authenticate x-cache x-content-type-options x-dns-prefetch-control
	x-frame-options x-permitted-cross-domain-policies x-powered-by x-requested-with x-robots-tag x-ua-compatible x-xss-protection
	:authority :method :path :scheme :status`.split(/\s+/)
);
/** Request numbers let a support team find the matching log lines. They don't sign anyone in. */
const TRACE = /(?:request|correlation|trace|transaction)-?id$|^(?:traceparent|cf-ray|x-vercel-id|x-amz-(?:cf-id|id-2))$/;
// A WebSocket protocol isn't here: pages put tokens in it because they can't set other headers.
const isPlain = (name: string) => PLAIN_HEADERS.has(name) || TRACE.test(name) || /^sec-(?:ch-|fetch-|gpc$|websocket-(?:version|extensions|key|accept)$)/.test(name);

const TEXTUAL = /^(?:text\/|image\/svg|application\/(?:[\w.+-]*(?:json|xml|javascript|ecmascript|graphql|x-www-form-urlencoded)))/i;
/** Path steps that are often followed by a one-time code or a key, as in /reset-password/… or /webhooks/1/…. */
const CODE_STEP = /reset|token|verif|confirm|invit|magic|activat|unsubscribe|session|auth|webhook|^hooks$|^services$|share|secret|signature|api-?key/i;
const EMAIL = /[\w.+-]{1,64}(?:@|%40)[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){0,4}\.[a-z]{2,24}\b/gi;

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Decodes what it can: a stray percent sign doesn't stop the rest. */
const decodePart = (text: string) =>
	text.replace(/\+/g, ' ').replace(/(?:%[\da-f]{2})+/gi, (run) => {
		try {
			return decodeURIComponent(run);
		} catch {
			return run;
		}
	});

const ENTITY: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' };

/** Takes away one level of the backslashes that JSON and scripts put before some characters. */
function unescaped(text: string): string {
	try {
		return JSON.parse(`"${text}"`) as string;
	} catch {
		return text.replace(/\\(.)/gs, '$1');
	}
}

function fromBase64(text: string): string {
	const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
	return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Matches a value as it is, and as addresses, JSON and web pages write its punctuation, however often it's nested. */
function anyEncoding(value: string): RegExp {
	const digit = (d: string) => (/[a-f]/.test(d) ? `[${d}${d.toUpperCase()}]` : d);
	const hex = (n: number, width: number) => [...n.toString(16).padStart(width, '0')].map(digit).join('');
	const percent = (c: string) => [...new TextEncoder().encode(c)].map((byte) => `%(?:25)*${hex(byte, 2)}`).join('');
	// Each JSON text around a value doubles its backslashes. A limit keeps very long runs of them quick.
	const source = [...value.matchAll(/(\\*)([^\\]?)/gsu)].map(([, slashes, c]) => {
		const before = slashes ? `(?:\\\\|${percent('\\')}|&(?:#92|#[xX]0*5[cC]|bsol);){1,99}` : '';
		if (!c || /[A-Za-z0-9_-]/.test(c)) return before + c;
		const json = [...Array(c.length).keys()].map((i) => `${slashes && !i ? '' : '\\\\{1,99}'}u${hex(c.charCodeAt(i), 4)}`).join('');
		const code = c.codePointAt(0)!;
		const page = `&(?:#${code}|#[xX]0*${hex(code, 1)}${ENTITY[c] ? `|${ENTITY[c]}` : ''});`;
		return `${before}(?:${slashes ? '' : '\\\\{0,99}'}${escapePattern(c)}|${percent(c)}|${json}|${page}${c === ' ' ? '|\\+' : ''})`;
	});
	return new RegExp(source.join(''), 'g');
}

/** Distinctive enough to look for in other places. A value marked as secret by its name needs less proof. */
const distinctive = (part: string, sure: boolean) =>
	part.length >= PREFIX && (generated(part) || (sure && !/^\d{4}-\d{2}/.test(part) && (/^\d{12,}$/.test(part) || (/\d/.test(part) && /[A-Za-z]/.test(part)))));

/** Matches chosen text as typed, and as addresses write it. */
function phrasePattern(phrases: string[]): RegExp | null {
	const all = phrases.map((p) => p.trim()).filter(Boolean).flatMap((p) => [p, encodeURIComponent(p), encodeURIComponent(p).replace(/%20/g, '+')]);
	return all.length ? new RegExp([...new Set(all)].sort((a, b) => b.length - a.length).map(escapePattern).join('|'), 'giu') : null;
}

class Cleaner {
	private counts = new Map<HarGroup, Map<string, number>>();
	/** Removed values distinctive enough to look for anywhere else, by their first characters. */
	private copies = new Map<string, string[]>();
	/** Values with spaces or punctuation, such as passwords, which other places may write differently. */
	private whole = new Map<string, { hint: string; pattern: RegExp }>();
	private names: Set<string>;
	private phrases: RegExp | null;
	/** Pictures and other files kept as base64, set aside while text is searched. */
	private files = new Map<Obj, string>();

	constructor(private options: HarOptions) {
		this.names = new Set(options.names.map((n) => n.trim().toLowerCase()).filter(Boolean));
		this.phrases = phrasePattern(options.phrases);
	}

	private count(group: HarGroup, name: string, by = 1) {
		const items = this.counts.get(group) ?? new Map<string, number>();
		this.counts.set(group, items);
		const shown = name.trim().slice(0, 100) || '—';
		items.set(shown, (items.get(shown) ?? 0) + by);
	}

	/** Look for this value elsewhere too, unless it could match by accident. `sure` means its name marks it as secret. */
	private remember(value: string, sure = true) {
		if (value.length > 20_000 || value.endsWith(REMOVED)) return;
		// Cookies and addresses are often encoded where they're first seen. A plus can be a space or a plus.
		const forms = new Set([value, decodePart(value.replace(/\+/g, '%2B')), decodePart(value)]);
		for (let level = 0, text = value; level < 5 && text.includes('\\'); level++) forms.add((text = unescaped(text)));
		for (const text of forms) {
			let found = false;
			for (const part of text.split(/[^A-Za-z0-9_-]+/)) {
				if (!distinctive(part, sure)) continue;
				const start = part.slice(0, PREFIX);
				const same = this.copies.get(start) ?? [];
				if (!same.includes(part)) same.push(part);
				this.copies.set(start, same.sort((a, b) => b.length - a.length));
				found = true;
			}
			// Then the value as a whole, so no short pieces are left between the distinctive ones.
			const ordinary = /^(?:[a-z]{1,19}|[\d.,:\s-]{1,11})$/.test(text);
			const covered = found && /^[\w-]*$/.test(text);
			const room = this.whole.size < (found ? 250 : 500) && !this.whole.has(text);
			if (!sure || ordinary || covered || !room || text.length < 8 || text.length > 500) continue;
			const hint = text.split(/[^A-Za-z0-9_-]+/).sort((a, b) => b.length - a.length)[0]!;
			this.whole.set(text, { hint, pattern: anyEncoding(text) });
		}
	}

	private named(name: string, value: string): boolean {
		return this.names.has(name.trim().toLowerCase()) || !!secretField(name, value);
	}

	private field(name: string, value: string): boolean {
		return this.named(name, value) || (value.length >= 20 && looksRandom(value)) || !!secretFormat(value);
	}

	private cookie(name: string, value: string) {
		this.count('cookies', name);
		this.remember(value.trim().replace(/^"|"$/g, ''), !!secretName(name));
	}

	private cookies(side: Obj) {
		const seen = new Set<string>();
		for (const item of list(side.headers)) {
			if (!isObj(item)) continue;
			const header = str(item.name).toLowerCase();
			const value = str(item.value);
			if ((header !== 'cookie' && header !== 'set-cookie') || !value || value === REMOVED) continue;
			// "a=1; b=2" in Cookie, or one cookie with attributes per line in Set-Cookie.
			for (const line of value.split(header === 'cookie' ? ';' : /\r?\n/)) {
				const pair = line.split(';')[0]!;
				if (!pair.trim()) continue;
				const at = pair.indexOf('=');
				const name = (at < 0 ? pair : pair.slice(0, at)).trim();
				seen.add(name);
				this.cookie(name, pair.slice(at + 1));
			}
			item.value = REMOVED;
		}
		for (const cookie of list(side.cookies)) if (isObj(cookie) && !seen.has(str(cookie.name).trim())) this.cookie(str(cookie.name), str(cookie.value));
		if (Array.isArray(side.cookies)) side.cookies = [];
	}

	private headers(side: Obj) {
		for (const item of list(side.headers)) {
			if (!isObj(item)) continue;
			const name = str(item.name);
			const value = str(item.value);
			const scheme = /^(?:Bearer|Basic|Digest|Token|ApiKey|Negotiate|NTLM|AWS4-HMAC-SHA256)\s+/i.exec(value)?.[0] ?? '';
			const secret = value.slice(scheme.length);
			if (!secret || secret === REMOVED) continue;
			if (!this.named(name, value) && (isPlain(name.toLowerCase()) || !this.field(name, value))) continue;
			this.count('headers', name);
			this.remember(secret);
			if (/^basic\s/i.test(scheme))
				try {
					this.remember(fromBase64(secret).replace(/^[^:]*:/, ''));
				} catch {
					// Not text in base64, so there's no password to read.
				}
			item.value = scheme + REMOVED;
		}
	}

	/** Note secrets in a body that's about to be removed, so copies elsewhere go too. */
	private noteBody(text: string) {
		if (text.length > 2_000_000) return;
		const note = (name: string, value: string) => {
			if (this.named(name, value)) this.remember(value);
			return null;
		};
		this.quoted(text, (name, value) => !!note(name, value));
		replaceParts(text, note);
		replaceElements(text, note);
		for (const [, name, value] of text.matchAll(/\b([\w.%[\]-]{1,100})=([^&\s]{1,4096})/g)) if (this.named(decodePart(name!), decodePart(value!))) this.remember(value!);
	}

	entry(entry: Obj) {
		const request = obj(entry.request);
		const response = obj(entry.response);
		for (const side of [request, response]) {
			this.cookies(side);
			this.headers(side);
		}
		const post = request.postData;
		if (isObj(post) && post.text !== REMOVED && (str(post.text) || list(post.params).length)) {
			this.noteBody(str(post.text));
			for (const param of list(post.params)) if (isObj(param) && this.named(str(param.name), str(param.value))) this.remember(str(param.value));
			this.count('requests', str(post.mimeType).split(';')[0]!);
			request.postData = { mimeType: post.mimeType ?? '', params: [], text: REMOVED };
		} else if (typeof post === 'string' && post && post !== REMOVED) {
			this.noteBody(post);
			this.count('requests', '');
			request.postData = REMOVED;
		}
		const content = obj(response.content);
		if (str(content.text)) this.content(content);
		for (const [key, value] of Object.entries(entry)) {
			// Chrome's _webSocketMessages and _eventSourceMessages, and the same idea in other browsers.
			if (!/messages$/i.test(key)) continue;
			for (const message of list(value)) {
				if (!isObj(message) || !str(message.data) || message.data === REMOVED) continue;
				const sent = message.type === 'send';
				if (!sent && !this.options.responses) continue;
				this.noteBody(str(message.data));
				this.count(sent ? 'requests' : 'responses', 'WebSocket');
				message.data = REMOVED;
			}
		}
	}

	private content(content: Obj) {
		const text = str(content.text);
		const type = str(content.mimeType).split(';')[0]!.trim();
		if (this.options.responses) {
			if (content.encoding !== 'base64') this.noteBody(text);
			this.count('responses', type);
			delete content.text;
			delete content.encoding;
		} else if (content.encoding === 'base64') {
			// Nothing inside base64 can be found by searching, so text is decoded for good.
			try {
				if (!TEXTUAL.test(type)) throw new TypeError('binary');
				content.text = fromBase64(text);
				delete content.encoding;
			} catch {
				this.files.set(content, text);
				content.text = '';
			}
		}
	}

	/**
	 * Quoted values with a name: "token":"…" in JSON, token: '…' and token = "…" in scripts, data-token="…" in pages.
	 * JSON is often a string inside other JSON, so every quote may have backslashes before it.
	 */
	private quoted(text: string, secret: (name: string, value: string) => boolean): string {
		const start = /(?:(\\{0,15})(["'])([\w.$ -]{1,100})\1\2\s{0,20}:|\b([\w$.-]{1,100})\s{0,20}[:=])\s{0,20}(?:(\\{0,15})(["'])|(-?\d[\d.]{0,30})(?=[\s,}\\\]]))/g;
		let out = '';
		let from = 0;
		for (let match; (match = start.exec(text)); ) {
			const name = match[3] ?? match[4]!;
			if (match[7] !== undefined) {
				// A PIN or code written as a number becomes text, which keeps JSON valid.
				if (match[3] === undefined || !secret(name, match[7])) continue;
				out += `${text.slice(from, start.lastIndex - match[7].length)}${match[1]}"${REMOVED}${match[1]}"`;
				from = start.lastIndex;
				continue;
			}
			const slashes = match[5]!.length;
			let end = start.lastIndex - 1;
			let before: number;
			do {
				end = text.indexOf(match[6]!, end + 1);
				if (end < 0) end = text.length;
				before = end;
				while (before > start.lastIndex && text[before - 1] === '\\') before--;
			} while (end < text.length && end - before > slashes);
			const value = text.slice(start.lastIndex, end === text.length ? end : before);
			if (value && value !== REMOVED && secret(name, value)) {
				out += text.slice(from, start.lastIndex) + REMOVED;
				from = start.lastIndex + value.length;
			}
			// A name can be inside the value, when the value is JSON as text.
			else end = start.lastIndex;
			start.lastIndex = Math.max(end, start.lastIndex);
		}
		return from ? out + text.slice(from) : text;
	}

	/** name=value pairs, however deep one address is encoded inside another. */
	private pairs(text: string, value: string, depth = 0): string {
		return text.replace(new RegExp(`\\b([\\w.~%[\\]$-]{1,200})=(${value}{1,16384})`, 'g'), (whole, name: string, raw: string) => {
			const plain = decodePart(raw);
			if (plain === REMOVED) return whole;
			if (this.field(decodePart(name), plain)) {
				this.count('addresses', decodePart(name));
				this.remember(raw);
				return `${name}=${REMOVED}`;
			}
			if (depth > 4 || !/%(?:25)*(?:3D|22)/i.test(raw)) return whole;
			let inner: string;
			try {
				inner = decodeURIComponent(raw);
			} catch {
				return whole;
			}
			const cleaned = this.pairs(this.hideQuoted(inner), '[^&#]', depth + 1);
			return cleaned === inner ? whole : `${name}=${encodeURIComponent(cleaned)}`;
		});
	}

	private hideQuoted(text: string): string {
		if (!/["']/.test(text)) return text;
		return this.quoted(text, (name, value) => {
			if (!this.named(name, value)) return false;
			this.count('elsewhere', name);
			this.remember(value);
			return true;
		});
	}

	/** Codes in a path, near a step that suggests one. */
	private path(text: string): string {
		return text.replace(/(?:\/[\w~.%:@+-]{1,2048}){2,60}/g, (path) => {
			let near = 0;
			let last = '';
			return path.split('/').map((step) => {
				if (near && step.length >= 16 && generated(step)) {
					this.count('addresses', `/${last}/`);
					this.remember(step);
					return REMOVED;
				}
				if (CODE_STEP.test(step)) {
					near = 3;
					last = step;
				} else if (near) near--;
				return step;
			}).join('/');
		});
	}

	private string(text: string): string {
		if (text.length < 4 || text === REMOVED) return text;
		// A quote in an address is part of a value, so the address is taken apart first.
		const address = /^(?:[a-z][\w+.-]*:\/)?\/\S*$/i.test(text);
		let out = address ? text : this.hideQuoted(text);
		if (out.includes('<'))
			out = out.replace(/<(?:input|meta)\b[^<>]{1,4096}>/gi, (tag) => {
				const name = /\b(?:name|id|property)\s*=\s*["']?([\w.:[\]-]{1,100})/i.exec(tag)?.[1];
				if (!name) return tag;
				return tag.replace(/(\b(?:value|content)\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/i, (whole, before: string, value: string) => {
					const quote = /^["']/.exec(value)?.[0] ?? '';
					const inside = value.slice(quote.length, value.length - quote.length);
					if (!inside || inside === REMOVED || !this.named(name, inside)) return whole;
					this.count('elsewhere', name);
					this.remember(inside);
					return before + quote + REMOVED + quote;
				});
			});
		if (out.includes('</') || out.includes('<\\'))
			out = replaceElements(out, (name, value) => {
				if (value === REMOVED || !(secretName(name) || this.names.has(name.toLowerCase()))) return null;
				this.count('elsewhere', name);
				this.remember(value.trim());
				return REMOVED;
			});
		// Headers copied as lines of text.
		if (out.includes(':'))
			out = out.replace(/^([\w-]{1,100}):[ \t]*([^\s"'{[][^\r\n]*)/gm, (whole, name: string, value: string) => {
				if (value.endsWith(REMOVED) || !(this.names.has(name.toLowerCase()) || secretName(name))) return whole;
				this.count('elsewhere', name);
				this.remember(value);
				return `${name}: ${REMOVED}`;
			});
		if (out.includes('://'))
			out = out.replace(/(\b[a-z][a-z\d+.-]{0,20}:\/\/)([^/?#\s@"'<>]{1,500})@/gi, (whole, scheme: string, user: string) => {
				if (user === REMOVED) return whole;
				this.count('addresses', 'user:password@');
				this.remember(user.slice(user.indexOf(':') + 1));
				return `${scheme}${REMOVED}@`;
			});
		if (out.includes('='))
			if (address) {
				const query = out.search(/[?#]|$/);
				out = this.pairs(out.slice(0, query), '[^/;]') + this.pairs(out.slice(query), '[^&#]');
			} else out = this.pairs(out, `[^&\\s"'<>#;,\\\\)]`);
		if (address) out = this.hideQuoted(out);
		if (out.includes('/')) out = this.path(out);
		return scrubFormats(out, (_, match) => {
			const scheme = /^(?:Bearer|Basic|Token|Digest)\s+/i.exec(match)?.[0] ?? '';
			const secret = match.slice(scheme.length);
			if (secret === REMOVED) return match;
			this.count('elsewhere', TOKENS);
			this.remember(secret);
			return scheme + REMOVED;
		});
	}

	/** Change every string, and property names too. */
	private walk(value: Json, key: string, change: (text: string, key: string) => string, depth = 0): Json {
		if (depth > MAX_DEPTH) throw new ToolError('This recording is nested too deeply to check.');
		if (typeof value === 'string') return change(value, key);
		if (Array.isArray(value)) {
			for (let i = 0; i < value.length; i++) value[i] = this.walk(value[i]!, key, change, depth + 1);
			return value;
		}
		if (!isObj(value)) return value;
		for (const [k, v] of Object.entries(value)) {
			const cleaned = this.walk(v, k, change, depth + 1);
			const name = k.length < PREFIX ? k : change(k, '');
			if (name !== k) delete value[k];
			// Assigning __proto__ would change the object instead of adding a property.
			if (name === '__proto__') Object.defineProperty(value, name, { value: cleaned, enumerable: true, configurable: true, writable: true });
			else value[name] = cleaned;
		}
		return value;
	}

	/** Every {name, value} pair and every string, wherever a browser or extension put it. */
	everywhere(file: Json) {
		const pairs = (value: Json, depth: number) => {
			if (depth > MAX_DEPTH) throw new ToolError('This recording is nested too deeply to check.');
			if (Array.isArray(value)) for (const item of value) pairs(item, depth + 1);
			else if (isObj(value)) {
				const name = str(value.name);
				const text = str(value.value);
				if (name && text && !text.endsWith(REMOVED) && this.field(name, text) && !isPlain(name.toLowerCase())) {
					this.count('addresses', name);
					this.remember(text);
					value.value = REMOVED;
				}
				for (const item of Object.values(value)) pairs(item, depth + 1);
			}
		};
		pairs(file, 0);
		this.walk(file, '', (text, key) => {
			if (key && key !== 'name' && key !== 'value' && text && !text.endsWith(REMOVED) && (secretName(key) || this.names.has(key.toLowerCase()))) {
				this.count('elsewhere', key);
				this.remember(text);
				return REMOVED;
			}
			return this.string(text);
		});
		// Every secret is known now, so take out the copies.
		this.walk(file, '', (text) => this.hideCopies(text));
		for (const [content, text] of this.files) content.text = text;
	}

	private hideCopies(text: string): string {
		if (text === REMOVED) return text;
		let out = text;
		if (text.length >= 8)
			for (const [value, { hint, pattern }] of this.whole)
				if (out.length >= value.length && out.includes(hint))
					out = out.replace(pattern, () => {
						this.count('elsewhere', COPIES);
						return REMOVED;
					});
		if (this.copies.size) out = out.replace(/[A-Za-z0-9_-]{10,}/g, (run) => {
			let result = '';
			let from = 0;
			for (let i = 0; i + PREFIX <= run.length; i++) {
				const part = this.copies.get(run.slice(i, i + PREFIX))?.find((p) => run.startsWith(p, i));
				if (!part) continue;
				this.count('elsewhere', COPIES);
				result += run.slice(from, i) + REMOVED;
				from = i + part.length;
				i = from - 1;
			}
			return from ? result + run.slice(from) : run;
		});
		if (this.phrases)
			out = out.replace(this.phrases, () => {
				this.count('elsewhere', CHOSEN);
				return REMOVED;
			});
		return out;
	}

	report(): HarReport['removed'] {
		return (Object.keys(HAR_GROUPS) as HarGroup[]).flatMap((group) => {
			const items = ranked(this.counts.get(group) ?? new Map<string, number>()).map((item) => (group === 'elsewhere' && OWN.has(item.name) ? { ...item, own: true } : item));
			return items.length ? [{ group, items }] : [];
		});
	}
}

const ranked = (counts: Map<string, number>) => [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 200);

export function cleanHar(source: string, options: HarOptions): { text: string; report: HarReport } {
	let file: Json;
	try {
		file = JSON.parse(source.replace(/^\uFEFF/, '')) as Json;
	} catch {
		throw new ToolError('This isn’t a complete HAR file. Save it again from the browser’s network panel.');
	}
	const log = obj(obj(file).log);
	if (!Array.isArray(log.entries)) throw new ToolError('This JSON file isn’t a network recording: it has no log of requests.');
	const entries = log.entries.filter(isObj);
	if (!entries.length) throw new ToolError('This recording has no requests in it.');
	if (options.phrases.some((p) => p.trim().length < 3)) throw new ToolError('Enter at least 3 characters to remove.');

	const cleaner = new Cleaner(options);
	for (const entry of entries) cleaner.entry(entry);
	cleaner.everywhere(file);

	const sites = new Set<string>();
	const headers = new Map<string, number>();
	const fields = new Map<string, number>();
	const emails = new Map<string, number>();
	const add = (counts: Map<string, number>, name: string) => counts.set(name.slice(0, 100), (counts.get(name.slice(0, 100)) ?? 0) + 1);
	for (const entry of entries) {
		const url = str(obj(entry.request).url);
		if (URL.canParse(url)) {
			const { host, searchParams } = new URL(url);
			if (host) sites.add(host);
			for (const [name, value] of searchParams) if (value && value !== REMOVED) add(fields, name);
		}
		for (const side of [entry.request, entry.response])
			for (const item of list(obj(side).headers)) {
				const name = str(obj(item).name).toLowerCase();
				const value = str(obj(item).value);
				if (name && value && !value.endsWith(REMOVED) && !isPlain(name)) add(headers, name);
			}
	}
	const text = JSON.stringify(file, null, 2);
	for (const [email] of text.matchAll(EMAIL)) if (emails.size < 200) add(emails, email.replace(/%40/, '@').toLowerCase());
	const again = obj(obj(JSON.parse(text) as Json).log).entries;
	if (!Array.isArray(again) || again.length !== log.entries.length) throw new ToolError('Could not verify the cleaned file. Nothing was saved.');
	return { text, report: { entries: entries.length, sites: sites.size, removed: cleaner.report(), kept: { headers: ranked(headers), fields: ranked(fields), emails: ranked(emails) } } };
}

export const harError = (error: unknown): UiMessage =>
	error instanceof ToolError ? error.detail : error instanceof RangeError ? uiLabel('This recording is too large for this device.') : uiLabel('Could not clean this file. Save the recording again.');

/** How often some text is still in a cleaned file, whatever its case. */
export function countText(text: string, find: string): number {
	const needle = find.trim();
	if (needle.length < 3) return 0;
	return [...text.matchAll(phrasePattern([needle, JSON.stringify(needle).slice(1, -1)])!)].length;
}

export const cleanedName = (name: string) => `${name.replace(/\.(?:har|json)$/i, '') || 'recording'}-cleaned.har`;

/** An invented recording, so people can see what cleaning does before choosing their own. */
export function sampleHar(): string {
	const session = 'demo8f3a9b2c7d1e';
	const token = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJkZW1vIn0.ZGVtbw';
	const entry = (method: string, url: string, extra: { headers?: [string, string][]; post?: Obj; response?: Obj; responseHeaders?: [string, string][] }) => ({
		startedDateTime: '2026-01-15T09:30:00.000Z',
		time: 120,
		request: {
			method, url, httpVersion: 'HTTP/2', cookies: [{ name: 'session_id', value: session }],
			headers: [['accept', 'application/json'], ['cookie', `session_id=${session}; theme=dark`], ...(extra.headers ?? [])].map(([name, value]) => ({ name, value })),
			queryString: [...new URL(url).searchParams].map(([name, value]) => ({ name, value })),
			...(extra.post ? { postData: extra.post } : {}), headersSize: -1, bodySize: -1
		},
		response: {
			status: 200, statusText: 'OK', httpVersion: 'HTTP/2', cookies: [],
			headers: [['content-type', 'application/json'], ...(extra.responseHeaders ?? [])].map(([name, value]) => ({ name, value })),
			content: { size: 64, mimeType: 'application/json', ...extra.response }, redirectURL: '', headersSize: -1, bodySize: -1
		},
		cache: {},
		timings: { send: 1, wait: 110, receive: 9 }
	});
	return JSON.stringify({
		log: {
			version: '1.2',
			creator: { name: 'Sample', version: '1' },
			pages: [],
			entries: [
				entry('POST', 'https://shop.example.com/login', {
					post: { mimeType: 'application/json', text: '{"email":"asha@example.com","password":"correct horse"}' },
					responseHeaders: [['set-cookie', `session_id=${session}; Path=/; HttpOnly`]],
					response: { text: `{"access_token":"${token}"}` }
				}),
				entry('GET', `https://shop.example.com/api/orders?page=2&access_token=${token}`, {
					headers: [['authorization', `Bearer ${token}`], ['x-request-source', 'web']],
					response: { text: '{"orders":[{"id":17,"city":"Pune"}]}' }
				}),
				entry('GET', 'https://cdn.example.com/app.js?v=12', { headers: [['referer', `https://shop.example.com/api/orders?access_token=${token}`]] })
			]
		}
	});
}

export const tooLarge = () => new ToolError(phrase('Choose a recording of up to {limit} MB. Record fewer pages, or clear the network panel first.', { limit: HAR_LIMIT / 1024 / 1024 }));
