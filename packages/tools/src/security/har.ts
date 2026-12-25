/**
 * Removes sign-in details from a browser's network recording (HTTP Archive). Known places are emptied first.
 * Then every string in the file is searched, because recordings repeat the same secret in referrers, HTTP/2
 * paths, call stacks, page titles and socket messages.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import {
	cleanAddress, cleanItems, cleanValue, decodePart, fieldKind, isPlainHeader, leadsToCode, looksRandom, randomness, replaceElements, replaceParts, scrubFormats, secretField, secretName,
	type AddressRules
} from './secrets';

export const HAR_LIMIT = 50 * 1024 * 1024;
/** Letters only, so it stays valid inside addresses, headers and JSON. */
export const REMOVED = 'REMOVED';
const MAX_DEPTH = 200;
/** Copies of a secret are found by its first characters, so shorter ones are matched only as a whole. */
const PREFIX = 10;
/** Names are cut to this many characters where they're listed. */
const SHOWN = 100;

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
	/** What a person should still look at: unusual headers, address fields, codes in paths and email addresses. */
	kept: { headers: HarCount[]; fields: HarCount[]; paths: HarCount[]; emails: HarCount[] };
	/** Pictures and other received files that are still there. Their insides aren't searched. */
	files: number;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };
const isObj = (v: Json | undefined): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: Json | undefined): Obj => (isObj(v) ? v : {});
const list = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const str = (v: Json | undefined): string => (typeof v === 'string' ? v : '');

const TEXTUAL = /^(?:text\/|image\/svg|application\/(?:[\w.+-]*(?:json|xml|javascript|ecmascript|graphql|x-www-form-urlencoded)))/i;
/** The end of an email address, from the @, however it's written. A picture's name can look like one: icon@2x.png. */
const EMAIL_END = /(?:@|%(?:25)*40|&(?:#0*64|#x0*40|commat);|\\{1,99}u0040)([a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){0,4}\.(?!(?:png|jpe?g|gif|webp|avif|svg|ico|m?js|css|json|html?)\b)[a-z]{2,24})\b/gi;

function* emailsIn(text: string): Generator<string> {
	for (const { 1: site, index } of text.matchAll(EMAIL_END)) {
		// The end of another encoded character can come before it, as in %3Dasha%40….
		const name = /(?:%(?:25)*[\da-f]{2}|[^\w.+-]|^)((?:[\w.+-]|%(?:25)*2b){1,64})$/i.exec(text.slice(Math.max(0, index - 80), index))?.[1];
		if (name) yield `${name.replace(/%(?:25)*2b/gi, '+')}@${site}`.toLowerCase();
	}
}

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ENTITY: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos', '‘': 'lsquo', '’': 'rsquo', '@': 'commat', '\u00a0': 'nbsp' };

/** Takes away one level of the backslashes that JSON and scripts put before some characters. */
function unescaped(text: string): string {
	try {
		return JSON.parse(`"${text}"`) as string;
	} catch {
		return text.replace(/\\(.)/gs, '$1');
	}
}

const toBytes = (binary: string) => Uint8Array.from(binary, (c) => c.charCodeAt(0));
const fromBase64 = (text: string) => new TextDecoder('utf-8', { fatal: true }).decode(toBytes(atob(text)));

/** A page or other text kept as base64, whatever its alphabet. Null for pictures and other files. */
function fromBase64Page(text: string, type: string): string | null {
	try {
		// Servers don't always say that something is text. Files have characters that text never has near their start.
		if (!TEXTUAL.test(type) && /[\0-\x08\x0e-\x1a]/.test(atob(text.slice(0, 1024)))) return null;
		return fromBase64(text);
	} catch {
		if (!TEXTUAL.test(type)) return null;
	}
	for (const alphabet of [/charset\s*=\s*["']?([\w.:-]+)/i.exec(type)?.[1], 'windows-1252'])
		try {
			if (alphabet) return new TextDecoder(alphabet).decode(toBytes(atob(text)));
		} catch {
			// Not an alphabet this browser knows, or not base64 at all.
		}
	return null;
}

/** Backslashes before a character in JSON and scripts. Each text around another doubles them, and a limit keeps very long runs quick. */
const SLASHES = '(?:\\\\|%(?:25)*5[cC]){0,99}';

// A page's own code for a character, such as &#64;, can be inside an address, where its signs are encoded too.
const [AMP, HASH, END] = ['(?:&|%(?:25)*26)', '(?:#|%(?:25)*23)', '(?:;|%(?:25)*3[bB])'];

/**
 * The ways addresses, JSON and web pages write a character, however often one text is inside another. Only signs have
 * backslashes before them, but a letter's number in JSON has them too.
 */
function written(c: string, letter = false): string {
	const hex = (n: number, width: number) => n.toString(16).padStart(width, '0').replace(/[a-f]/g, (d) => `[${d}${d.toUpperCase()}]`);
	const code = c.codePointAt(0)!;
	const units = [...Array(c.length).keys()].map((i) => `u${hex(c.charCodeAt(i), 4)}`);
	const bytes = [...new TextEncoder().encode(c)].map((byte) => `%(?:25)*${hex(byte, 2)}`);
	return `(?:${escapePattern(c)}|${letter ? '\\\\{1,99}' : ''}${units.join('\\\\{0,99}')}|${bytes.join('')}|${AMP}(?:${HASH}(?:0*${code}|[xX]0*${hex(code, 1)})${ENTITY[c] ? `|${ENTITY[c]}` : ''})${END})`;
}

/** Matches a value as it is, and as addresses, JSON and web pages write its punctuation. */
function anyEncoding(value: string): RegExp {
	const source = [...value.matchAll(/(\\*)([^\\]?)/gsu)].map(([, slashes, c]) => {
		const before = slashes ? `(?:\\\\|%(?:25)*5[cC]|${AMP}(?:${HASH}(?:0*92|[xX]0*5[cC])|bsol)${END}){1,99}` : '';
		if (!c || /[A-Za-z0-9_-]/.test(c)) return before + c;
		return `${before || SLASHES}(?:${written(c)}${c === ' ' ? '|\\+' : ''})`;
	});
	return new RegExp(source.join(''), 'g');
}

/** What stands between two words, or two groups of digits: any kind of space, or the signs in a page's address. */
const GAP = `[\\s\\u200b_.+-]|${SLASHES}(?:u00(?:20|a0|09|0[ad]|2b)|%(?:25)*(?:20|09|0[ad]|2b|c2%(?:25)*a0)|${AMP}(?:${HASH}(?:0*(?:32|160|9|10|13)|x0*(?:20|a0|9|[ad]))|nbsp)${END})|\\\\{1,99}[nrt]`;
const QUOTES = `'’‘ʼ\`´`;

/**
 * Matches text someone typed, in any case and however the file writes it. Some sites write every letter of an email
 * address as a number, to hide it from robots, so each letter can be encoded here.
 */
function typedPattern(typed: string): string {
	// Any number of backslashes matches one, because each text around another doubles them.
	const text = typed.trim().normalize('NFC').replace(/\\+/g, '\\');
	const letter = (c: string): string => {
		const forms = QUOTES.includes(c) ? [...QUOTES] : [...new Set([c, c.toLowerCase(), c.toUpperCase()].flatMap((form) => [form, form.normalize('NFD')]))];
		const [base = '', accent] = c.normalize('NFD');
		const all = forms.map((form) => [...form].map((part) => (/[\p{L}\p{M}\p{N}]/u.test(part) ? written(part, true) : SLASHES + written(part))).join(''));
		// A web page can write é as &eacute;.
		return `(?:${all.join('|')}${accent && /[a-z]/i.test(base) ? `|${AMP}${base}[a-z]{3,5}${END}` : ''})`;
	};
	const digits = [...text.replace(/\D/g, '')];
	if (digits.length < 6 || !/^\+?[\d\s().-]+$/.test(text)) return text.split(/\s+/).map((word) => [...word].map(letter).join('')).join(`(?:${GAP}){1,20}`);
	// A number can be grouped in other ways, and be there without its country code.
	const optional = text.startsWith('+') && digits.length > 9 ? 3 : 0;
	const gap = `(?:[()]|${GAP}){0,3}`;
	const first = digits.slice(0, optional + 1).join('');
	return `(?=[${first}\\\\%&])${digits.map((d, i) => (i < optional ? `(?:${letter(d)}${gap})?` : `${i > optional ? gap : ''}${letter(d)}`)).join('')}`;
}

/** Matches any of the texts, longest first. Browsers write other alphabets in a site's name as xn--…. */
function phrasePattern(phrases: string[]): RegExp | null {
	const all = phrases.map((p) => p.trim()).filter(Boolean).flatMap((p) => {
		const site = /[^\s@]*$/.exec(p)![0];
		return /[^\0-\x7f]/.test(site) && URL.canParse(`https://${site}`) ? [p, p.slice(0, p.length - site.length) + new URL(`https://${site}`).hostname] : [p];
	});
	return all.length ? new RegExp(all.sort((a, b) => b.length - a.length).map(typedPattern).join('|'), 'gi') : null;
}

/** Change text, but not the placeholder in it: "Remo" isn't left in a file because REMOVED is. */
const outside = (text: string, change: (text: string) => string) => (text.includes(REMOVED) ? text.split(REMOVED).map(change).join(REMOVED) : change(text));

/** Base64 of plain text, such as JSON with someone's details. Null for anything else. */
function fromHidden(run: string): string | null {
	const text = run.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
	// The first bytes show whether it's text in UTF-8. Most long words and all pictures stop here.
	if (!/^(?:[\t\n\r -~]|[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3})*(?:[\xc2-\xf4][\x80-\xbf]{0,2})?$/.test(atob(text.slice(0, 12)))) return null;
	try {
		const all = fromBase64(text.length % 4 === 1 ? text.slice(0, -1) : text);
		return /[\0-\x08]/.test(all) ? null : all;
	} catch {
		return null;
	}
}

/** Replace text that's hidden from a plain search, in base64 or by Cloudflare's email protection, when `secret` says so. */
const replaceHidden = (text: string, secret: (plain: string) => boolean) =>
	text.replace(/(\bdata-cfemail=\\*["']|\/email-protection#)([\da-f]{6,400})|[A-Za-z\d+/_-]{12,}={0,2}/gi, (whole, before?: string, hex?: string) => {
		const [key, ...bytes] = (hex?.match(/../g) ?? []).map((pair) => parseInt(pair, 16));
		const plain = hex ? String.fromCharCode(...bytes.map((byte) => byte ^ key!)) : fromHidden(whole);
		return plain && secret(plain) ? (before ?? '') + REMOVED : whole;
	});

/** Distinctive enough to look for in other places. A value marked as secret by its name needs less proof. */
const distinctive = (part: string, sure: boolean) =>
	part.length >= PREFIX && (randomness(part) >= PREFIX || (sure && !/^\d{4}-\d{2}/.test(part) && (/^\d{12,}$/.test(part) || (/\d/.test(part) && /[A-Za-z]/.test(part)))));

const ADDRESS = /^(?:[a-z][\w+.-]*:)?\/\S*$/i;
/** An address in other text. JSON can write its slashes as \/ and its & as \u0026. */
const ADDRESS_IN_TEXT = /(?<![\w+/=%-])(?:[a-z][a-z\d+.-]{0,20}:)?(?:\\{0,15}\/){2}(?:[^\s"'`<>\\^{}|]|\\{1,15}(?:\/|u00[23][\da-f]))+/gi;
const CONTENT_TYPE = /^(?:application|audio|font|image|multipart|text|video)\/[\w.+-]+$/i;

/** A quote as JSON, scripts, web pages and addresses write it: ", \", &quot;, \u0022 or %22. */
const QUOTE = '(\\\\{0,15})(["\'`]|&(?:quot|apos|#0{0,4}3[49]|#[xX]0{0,4}2[27]);|%(?:25){0,9}2[27]|(?<=\\\\)(?:u002[27]|x2[27]))';
/** A name and the start of its value: "token": "…", token = '…', h['token'] = '…', setItem("token", "…"), "pin": 4821 or "token": {…}. */
const NAMED = new RegExp(`(?:([([]\\s{0,20})?${QUOTE}([\\w.$ :[\\]-]{1,100})\\2\\3\\s{0,20}([:,]|%(?:25){0,9}3[aA]|\\]\\s{0,20}=)|\\b([\\w$.-]{1,100})\\s{0,20}[:=])\\s{0,20}(?:[bu]?${QUOTE}|(-?\\d[\\d.]{0,30})(?=[\\s,}\\\\\\]&])|([[{]))`, 'g');
const QUOTE_OR_BRACKET = new RegExp(`${QUOTE}|[[\\]{}]`, 'g');
/** The names on a tag, and its value. The tag can be inside JSON, with backslashes before its quotes. */
const TAG_NAME = /\b(?:name|id|key|property)\s*=\s*\\*(?:["']|[ux](?:00)?2[27])?([\w.:[\]-]{1,100})/gi;
const TAG_VALUE = /(\b(?:value|content)\s*=\s*)(?:(\\*(?:["']|[ux](?:00)?2[27]))([\s\S]*?)\2|([^\s"'\\>]+))/i;

/** Where quoted text that starts at `from` ends: before the same quote, unless it has more backslashes and so is inside. */
function closing(text: string, from: number, slashes: number, quote: string): { end: number; next: number } {
	for (let at = text.indexOf(quote, from); at >= 0; at = text.indexOf(quote, at + 1)) {
		let end = at;
		while (end > from && text[end - 1] === '\\') end--;
		if (at - end <= slashes) return { end, next: at + quote.length };
	}
	return { end: text.length, next: text.length };
}

class Cleaner {
	private counts = new Map<HarGroup, Map<string, number>>();
	/** Removed values distinctive enough to look for anywhere else, by their first characters. */
	private copies = new Map<string, string[]>();
	/** Values with spaces or punctuation, such as passwords, which other places may write differently. */
	private whole = new Map<string, { hint: string; pattern: RegExp }>();
	private names: Set<string>;
	private phrases: RegExp | null;
	private rules: AddressRules;
	/** Addresses with nothing to remove. Call stacks repeat the same ones thousands of times. */
	private clean = new Set<string>();
	/** Pictures and other files kept as base64, set aside while text is searched. */
	private files = new Map<Obj, string>();

	/** `sites` are the names of the sites in this recording, and the parts of those names. */
	constructor(private options: HarOptions, private sites: Set<string>) {
		this.names = new Set(options.names.map((n) => n.trim().toLowerCase().replace(/…$/, '')).filter(Boolean));
		this.phrases = phrasePattern(options.phrases);
		this.rules = {
			hide: (_, name, value) => {
				if (value === REMOVED) return null;
				this.count('addresses', name);
				this.remember(value);
				return REMOVED;
			},
			named: (name) => this.asked(name),
			inside: (text, depth) => this.string(text, depth)
		};
	}

	private count(group: HarGroup, name: string, by = 1) {
		const items = this.counts.get(group) ?? new Map<string, number>();
		this.counts.set(group, items);
		const shown = name.trim().slice(0, SHOWN) || '—';
		items.set(shown, (items.get(shown) ?? 0) + by);
	}

	/** Look for this value elsewhere too, unless it could match by accident. `sure` means its name marks it as secret. */
	private remember(value: string, sure = true) {
		if (value.length > 20_000 || value.endsWith(REMOVED)) return;
		const plain = decodePart(value);
		// Looking for copies of an address or a site's name would wipe out half of the file.
		if (/^[a-z][\w+.-]*:\/\//i.test(plain) || (/^(?:\/[\w.~-]*)+(?:[?#]|$)/.test(plain) && randomness(plain.split(/[?#]/)[0]!) < PREFIX)) {
			cleanAddress(plain, { ...this.rules, hide: (_, __, inner) => (inner.length < plain.length && this.remember(inner, sure), null), inside: (text) => text });
			return;
		}
		if (this.sites.has(plain.toLowerCase()) || CONTENT_TYPE.test(plain)) return;
		// Cookies and addresses are often encoded where they're first seen. A plus can be a space or a plus.
		const forms = new Set([value, decodePart(value.replace(/\+/g, '%2B')), plain]);
		for (let level = 0, text = value; level < 5 && text.includes('\\'); level++) forms.add((text = unescaped(text)));
		for (const text of forms) {
			let found = false;
			// Between percent signs there are pieces of other words, such as "2Freset" in %2Freset.
			for (const part of /%[\da-f]{2}/i.test(text) ? [] : text.split(/[^A-Za-z0-9_-]+/)) {
				if (!distinctive(part, sure) || this.sites.has(part.toLowerCase())) continue;
				const start = part.slice(0, PREFIX);
				const same = this.copies.get(start) ?? [];
				if (!same.includes(part)) same.push(part);
				this.copies.set(start, same.sort((a, b) => b.length - a.length));
				found = true;
			}
			// Then the value as a whole, so no short pieces are left between the distinctive ones.
			const ordinary = /^(?:[A-Z]?[a-z]{1,19}|[\d.,:\s-]{1,11})$/.test(text);
			const covered = found && /^[\w-]*$/.test(text);
			const room = this.whole.size < (found ? 250 : 500) && !this.whole.has(text);
			if (!sure || ordinary || covered || !room || text.length < 8 || text.length > 500) continue;
			const hint = text.split(/[^A-Za-z0-9_-]+/).sort((a, b) => b.length - a.length)[0]!;
			this.whole.set(text, { hint, pattern: anyEncoding(text) });
		}
	}

	/** Someone asked to remove this name. Long ones are cut where they're listed. */
	private asked(name: string): boolean {
		return this.names.has(name.trim().slice(0, SHOWN).toLowerCase());
	}

	private named(name: string, value: string): boolean {
		return this.asked(name) || !!secretField(name, value);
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
			if (!this.named(name, value)) {
				if (isPlainHeader(name.toLowerCase()) || ADDRESS.test(value)) continue;
				item.value = cleanItems(value, (_, secret) => {
					if (secret === REMOVED) return null;
					this.count('headers', name);
					this.remember(secret);
					return REMOVED;
				});
				continue;
			}
			this.count('headers', name);
			this.remember(secret);
			if (/^basic\s/i.test(scheme))
				try {
					// Some services put their key in the user's place, with no password.
					const [, user = '', password = ''] = /^([^:]*):?([\s\S]*)$/.exec(fromBase64(secret))!;
					if (!password || looksRandom(user)) this.remember(user);
					this.remember(password);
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
		this.quoted(text, (name, value, sure) => {
			if (this.named(name, value)) this.remember(value, sure);
			return false;
		});
		replaceParts(text, note);
		replaceElements(text, note);
		for (const [, name, value] of text.matchAll(/(?:^|[&\s;,?"'<>([{])([^&=\s;,?"'<>([{]{1,100})=([^&\s]{1,4096})/g)) if (this.named(decodePart(name!), decodePart(value!))) this.remember(value!);
	}

	entry(entry: Obj) {
		const request = obj(entry.request);
		const response = obj(entry.response);
		for (const side of [request, response]) {
			this.cookies(side);
			this.headers(side);
		}
		// The page says whether "code=482913" is a secret, so its fields are judged with it here. Browsers list a code without a
		// name, as in /verify?3f9a…, as a name without a value.
		const page = str(request.url).split(/[?#]/)[0]!;
		for (const item of list(request.queryString)) {
			if (!isObj(item) || !str(item.name)) continue;
			const [key, field] = str(item.value) ? ['value', `${str(item.name)}=${str(item.value)}`] : ['name', str(item.name)];
			let name = '';
			const hide = (_: unknown, found: string) => ((name = found), REMOVED);
			const clean = cleanAddress(`${page}?${field}`, { ...this.rules, hide });
			// Only when all of it is secret. A secret inside it is found later.
			if (item[key] === REMOVED || clean.slice(clean.indexOf('?') + 1) !== (key === 'name' ? REMOVED : `${str(item.name)}=${REMOVED}`)) continue;
			this.count('addresses', name);
			this.remember(str(item[key]));
			item[key] = REMOVED;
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
			const plain = fromBase64Page(text, str(content.mimeType));
			if (plain === null) {
				this.files.set(content, text);
				content.text = '';
			} else {
				content.text = plain;
				delete content.encoding;
			}
		}
	}

	/**
	 * Quoted values with a name, in JSON, scripts and web pages. JSON is often a string inside other JSON, and sites put
	 * it in attributes, so a quote can be written in many ways. Everything quoted in "token": {…} goes too.
	 */
	private quoted(text: string, secret: (name: string, value: string, sure: boolean) => boolean, groups = true): string {
		const start = new RegExp(NAMED);
		let out = '';
		let from = 0;
		for (let match; (match = start.exec(text)); ) {
			const [, opener, before = '', mark = '', quotedName, separator, plainName, slashes = '', quote, number, group] = match;
			const name = quotedName ?? plainName!;
			const at = start.lastIndex;
			if (separator === ',' && !opener) start.lastIndex = match.index + before.length + mark.length + name.length;
			else if (number !== undefined) {
				// A PIN or code written as a number becomes text, which keeps JSON valid.
				if (quotedName === undefined || !secret(name, number, true)) continue;
				out += `${text.slice(from, at - number.length)}${before}${mark}${REMOVED}${before}${mark}`;
				from = at;
			} else if (group) {
				if (!groups || quotedName === undefined || !(this.asked(name) || secretName(name))) continue;
				const [emptied, end] = this.emptied(text, at - 1, (value) => secret(name, value, false));
				// A code can be a number in there, as in "otp": {"value": 482913}.
				out += text.slice(from, at - 1) + this.quoted(emptied, (inner, value, sure) => secret(/^\d{4}/.test(value) ? name : inner, value, sure), false);
				start.lastIndex = from = end;
			} else {
				const { end, next } = closing(text, at, slashes.length, quote!);
				const value = text.slice(at, end);
				// In 'Unexpected token: ' + type, the quote after the name ends the text. A name can also be inside the value, when
				// that's JSON as text.
				if (!value || value === REMOVED || (plainName && /^(?:\s*\+\s|\)?[;,)]\s)/.test(value)) || !secret(name, value, true)) continue;
				out += text.slice(from, at) + REMOVED;
				from = end;
				start.lastIndex = next;
			}
		}
		return from ? out + text.slice(from) : text;
	}

	/** Everything quoted in the brackets that open at `from`, except names. Returns what's there now, and where it ended. */
	private emptied(text: string, from: number, secret: (value: string) => boolean): [string, number] {
		const token = new RegExp(QUOTE_OR_BRACKET);
		token.lastIndex = from;
		let out = '';
		let at = from;
		let depth = 0;
		for (let match; (match = token.exec(text)); ) {
			if (match[2] === undefined) {
				depth += /[[{]/.test(match[0]) ? 1 : -1;
				if (!depth) return [out + text.slice(at, token.lastIndex), token.lastIndex];
				continue;
			}
			const start = token.lastIndex;
			const { end, next } = closing(text, start, match[1]!.length, match[2]);
			const value = text.slice(start, end);
			if (value && value !== REMOVED && !/^\s{0,20}:/.test(text.slice(next, next + 21)) && secret(value)) {
				out += text.slice(at, start) + REMOVED;
				at = end;
			}
			token.lastIndex = next;
		}
		return [out + text.slice(at), text.length];
	}

	private hideQuoted(text: string): string {
		if (!/["'`]|&(?:quot|apos|#)|\\(?:u002|x2)[27]|%(?:25)*2[27]/.test(text)) return text;
		return this.quoted(text, (name, value, sure) => {
			if (sure && !this.named(name, value)) return false;
			this.count('elsewhere', name);
			this.remember(value, sure);
			return true;
		});
	}

	private string(text: string, depth = 0): string {
		if (text.length < 4 || text === REMOVED || this.clean.has(text)) return text;
		let out: string;
		if (/^[^\s=/"']*%(?:25)*(?:3d|2f)[^\s=/"']*$/i.test(text)) out = cleanValue(text, '', this.rules, depth);
		// A quote in an address is part of a value, so the address is taken apart first.
		else if (ADDRESS.test(text)) out = this.hideQuoted(cleanAddress(text, this.rules, depth));
		else {
			const hide = (name: string, value: string, sure = true) => {
				this.count('elsewhere', name);
				this.remember(value.trim(), sure);
				return REMOVED;
			};
			out = this.hideQuoted(text);
			if (/<|\\u003c/i.test(out)) {
				out = out.replace(/(?:<|\\{1,15}u003c)(?:input|meta|button|param|add|property)\b(?:[^<>\\]|\\(?!u003))*/gi, (tag) => {
					const names = [...tag.matchAll(TAG_NAME)].map(([, name]) => name!);
					return tag.replace(TAG_VALUE, (whole, before: string, quote = '', quoted = '', bare = '') => {
						const value = quoted || bare;
						const name = value && value !== REMOVED && names.find((name) => this.named(name, value));
						return name ? `${before}${quote}${hide(name, value)}${quote}` : whole;
					});
				});
				out = replaceElements(out, (name, value, before) => {
					if (value === REMOVED) return null;
					if (secretName(name) || this.asked(name)) return hide(name, value);
					// <textarea name="api_key">…, but not <a id="forgot-password">Forgot password?</a>.
					const [, id = ''] = /\s(?:name|id)\s*=\s*\\*["']?([\w.:[\]-]{1,100})/i.exec(before) ?? [];
					return id && /^\s*\S+\s*$/.test(value) && this.named(id, value.trim()) ? hide(id, value, false) : null;
				});
			}
			// Headers copied as lines of text.
			if (out.includes(':'))
				out = out.replace(/^([\w-]{1,100}):[ \t]*([^\s"'{[][^\r\n]*)/gm, (whole, name: string, value: string) =>
					value.endsWith(REMOVED) || !(this.asked(name) || secretName(name)) ? whole : `${name}: ${hide(name, value)}`);
			if (/\/\\{0,15}\//.test(out))
				out = out.replace(ADDRESS_IN_TEXT, (whole) => {
					// Punctuation after an address belongs to the text around it.
					let end = whole.length;
					while (')],.;:'.includes(whole[end - 1]!)) end--;
					const address = whole.slice(0, end);
					const slash = /\\+(?=\/)/.exec(address)?.[0] ?? '';
					const plain = address.replace(/\\+\//g, '/').replace(/\\+u00([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
					const clean = cleanAddress(plain, this.rules, depth);
					return clean === plain ? whole : clean.replace(/\//g, `${slash}/`) + whole.slice(end);
				});
			// Names with a value, unless a short value has a harmless name: scripts are full of those.
			if (out.includes('='))
				out = out.replace(/(?<![\w%])([\w.~%[\]$-]{1,200})=(=*[^&\s"'`<>#;,\\)=][^&\s"'`<>#;,\\)]{0,16384})/g, (whole, name: string, value: string) =>
					value.length >= 16 || /[=%]/.test(value) || this.named(decodePart(name), value) ? cleanAddress(whole, this.rules, depth) : whole);
			if (out.includes('/'))
				out = out.replace(/(?:\\{0,15}\/[\w~.%:@+=-]{1,2048}){2,60}/g, (path) => {
					const slash = /^\\*/.exec(path)![0];
					const plain = path.replace(/\\+\//g, '/');
					if (!leadsToCode(plain)) return path;
					const clean = cleanAddress(plain, this.rules, depth);
					return clean === plain ? path : clean.replace(/\//g, `${slash}/`);
				});
			// JSON is also sent as base64, and always starts like this.
			if (/\b(?:eyJ|ewo|W3s)/.test(out)) out = replaceHidden(out, (plain) => /^\s*[[{]/.test(plain) && this.string(plain, depth + 1) !== plain);
		}
		out = scrubFormats(out, (_, match) => {
			const scheme = /^(?:Bearer|Basic|Token|Digest)\s+/i.exec(match)?.[0] ?? '';
			const secret = match.slice(scheme.length);
			if (secret === REMOVED) return match;
			this.count('elsewhere', TOKENS);
			this.remember(secret);
			return scheme + REMOVED;
		});
		if (out === text && text.length < 1000 && this.clean.size < 20_000) this.clean.add(text);
		return out;
	}

	/** Change every string, and property names too. */
	private walk(value: Json, key: string, change: (text: string, key: string) => string, depth = 0): Json {
		if (depth > MAX_DEPTH) throw new ToolError('This recording is nested too deeply to check.');
		if (typeof value === 'string') return change(value, key);
		if (typeof value === 'number' && value >= 1000 && secretName(key)) return change(String(value), key) === REMOVED ? REMOVED : value;
		if (Array.isArray(value)) {
			for (let i = 0; i < value.length; i++) value[i] = this.walk(value[i]!, key, change, depth + 1);
			return value;
		}
		if (!isObj(value)) return value;
		for (const [k, v] of Object.entries(value)) {
			// Everything under a secret name is secret.
			const cleaned = this.walk(v, secretName(key) ? key : k, change, depth + 1);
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
			if (Array.isArray(value))
				value.forEach((item, i) => {
					// Some tools write headers as ["Cookie", "sid=…"].
					const name = str(value[i - 1]);
					if (typeof item === 'string' && item !== REMOVED && /^[\w-]{1,40}$/.test(name) && this.named(name, item)) {
						this.count('elsewhere', name);
						this.remember(item);
						value[i] = REMOVED;
					} else pairs(item, depth + 1);
				});
			else if (isObj(value)) {
				// Chrome keeps these as the address writes them, and other browsers decode them.
				const name = decodePart(str(value.name) || str(value.key));
				const text = str(value.value);
				const kind = name && text && !text.endsWith(REMOVED) && !isPlainHeader(name.toLowerCase()) && (this.asked(name) || fieldKind(name, decodePart(text)));
				if (kind) {
					this.count('addresses', name);
					this.remember(text);
					value.value = REMOVED;
				} else if (text) value.value = cleanValue(text, name, this.rules);
				for (const item of Object.values(value)) pairs(item, depth + 1);
			}
		};
		pairs(file, 0);
		this.walk(file, '', (text, key) => {
			if (key && key !== 'name' && key !== 'value' && text && !text.endsWith(REMOVED) && (secretName(key) || this.asked(key))) {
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
		const { phrases } = this;
		if (phrases) {
			const found = () => {
				this.count('elsewhere', CHOSEN);
				return REMOVED;
			};
			out = outside(replaceHidden(out, (plain) => plain.search(phrases) >= 0 && !!found()), (part) => part.replace(phrases, found));
		}
		return out;
	}

	/** Names the fields, and the places of codes in paths, that stay in addresses. Received pages have too many links to list. */
	review(file: Json, stays: (what: 'field' | 'path', name: string) => void) {
		const known = new Map<string, ['field' | 'path', string][]>();
		const read = (address: string) => {
			const found: ['field' | 'path', string][] = [];
			const rules: AddressRules = {
				hide: () => null,
				inside: (text, depth) => (ADDRESS.test(text) || text.includes('=') ? cleanAddress(text, rules, depth) : text),
				stays: (what, name, value) => value.endsWith(REMOVED) || found.push([what, name])
			};
			cleanAddress(address, rules);
			known.set(address, found);
			return found;
		};
		this.walk(file, '', (text, key) => {
			if (key !== 'text' && key !== 'data') for (const address of ADDRESS.test(text) ? [text] : (text.match(ADDRESS_IN_TEXT) ?? [])) for (const [what, name] of known.get(address) ?? read(address)) stays(what, name);
			return text;
		});
	}

	/** Pictures and other files that weren't searched. */
	get unread() {
		return this.files.size;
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

	// The names of the recording's own sites, and the parts of each: "shop.example.com", "example.com", "shop".
	const own = new Set<string>();
	for (const entry of entries)
		for (const address of [str(obj(entry.request).url), ...list(obj(entry.request).headers).map((item) => str(obj(item).value))]) {
			const host = /^[a-z][\w+.-]*:\/\/(?:[^/?#]*@)?([^/?#]+)/i.exec(address)?.[1]?.toLowerCase();
			if (!host || own.has(host)) continue;
			const labels = host.replace(/:\d+$/, '').split('.');
			for (const name of [host, ...labels, ...labels.map((_, i) => labels.slice(i).join('.'))]) own.add(name);
		}
	const cleaner = new Cleaner(options, own);
	for (const entry of entries) cleaner.entry(entry);
	cleaner.everywhere(file);

	const sites = new Set<string>();
	const headers = new Map<string, number>();
	const fields = new Map<string, number>();
	const paths = new Map<string, number>();
	const emails = new Map<string, number>();
	const add = (counts: Map<string, number>, name: string) => counts.set(name.slice(0, SHOWN), (counts.get(name.slice(0, SHOWN)) ?? 0) + 1);
	for (const entry of entries) {
		const url = str(obj(entry.request).url);
		if (URL.canParse(url) && new URL(url).host) sites.add(new URL(url).host);
		for (const side of [entry.request, entry.response])
			for (const item of list(obj(side).headers)) {
				const name = str(obj(item).name).toLowerCase();
				const value = str(obj(item).value);
				if (name && value && !value.endsWith(REMOVED) && !isPlainHeader(name)) add(headers, name);
			}
	}
	cleaner.review(file, (what, name) => add(what === 'field' ? fields : paths, what === 'field' ? name : `${name}…`));
	const text = JSON.stringify(file, null, 2);
	const noteEmails = (part: string) => {
		for (const email of emailsIn(part)) if (emails.size < 200 || emails.has(email)) add(emails, email);
		return false;
	};
	noteEmails(text);
	if (!options.responses) replaceHidden(text, noteEmails);
	const again = obj(obj(JSON.parse(text) as Json).log).entries;
	if (!Array.isArray(again) || again.length !== log.entries.length) throw new ToolError('Could not verify the cleaned file. Nothing was saved.');
	return { text, report: { entries: entries.length, sites: sites.size, removed: cleaner.report(), kept: { headers: ranked(headers), fields: ranked(fields), paths: ranked(paths), emails: ranked(emails) }, files: cleaner.unread } };
}

export const harError = (error: unknown): UiMessage =>
	error instanceof ToolError ? error.detail : error instanceof RangeError ? uiLabel('This recording is too large for this device.') : uiLabel('Could not clean this file. Save the recording again.');

/** How often some text is still in a cleaned file, in any case and however it's written there. */
export function countText(text: string, find: string): number {
	const pattern = find.trim().length < 3 ? null : phrasePattern([find]);
	if (!pattern) return 0;
	let count = 0;
	const add = (part: string) => {
		count += part.match(pattern)?.length ?? 0;
		return part;
	};
	outside(text, add);
	replaceHidden(text, (plain) => {
		add(plain);
		return false;
	});
	return count;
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
