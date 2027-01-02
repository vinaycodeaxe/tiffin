/**
 * How the HAR cleaner and the cURL converter recognise a secret: by its name, by its format, and by looking random.
 * Both say that this misses some: a short code or an ordinary word under an unusual name can't be told from other text.
 */
import { uiLabel } from '@tiffin/core';

export type SecretKind = 'token' | 'cookie' | 'password' | 'key' | 'signature' | 'session' | 'code';

export const SECRET_LABELS: Record<SecretKind, string> = {
	token: uiLabel('Sign-in token'),
	cookie: uiLabel('Cookie'),
	password: uiLabel('Password'),
	key: uiLabel('API key'),
	signature: uiLabel('Digital signature'),
	session: uiLabel('Session ID'),
	code: uiLabel('One-time code')
};

/** Names about a secret, which don't hold it: token_type, password_hint, cookie_domain, max_tokens. */
const ABOUT = /(?:type|ur[il]|endpoint|name|domain|path|expiry|expires|expiration|expires?(?:in|at|on)|ttl|lifetime|maxage|counts?|limit|length|size|format|alg(?:orithm)?|methods?|supported|enabled|required|status|version|issuer|hint|policy|strength|label|placeholder|consent|flags|prefix|tokens|duration|timeout)$|^(?:tokenizer|passwordless|cookieless)/;
const NAMES: [SecretKind, RegExp][] = [
	['cookie', /cookies?2?$|^cookie(?:header|string|value)/],
	['password', /passw(?:or[dt]|d)|passphrase|passcode|kennwort|motdepasse|contrasena|wachtwoord|^(?:new|old|current|user|login|db|my)?(?:pwd|pass|pw|psw)\d?$|^(?:m|t|upi|atm|card|user|login)?pin$|^(?:senha|clave|sifre|haslo|mdp)$/],
	['signature', /^x(?:amz|goog)(?:signature|credential)|signature$|hmac|^sig$|^keypairid$/],
	['token', /token|authorization$|^(?:x|http|basic|user|api|proxy|temp)?auth$|bearer|jwt|^saml(?:request|response)$|assertion|^sso|ticket$|csrf|xsrf|^nonce$|verifier$/],
	['key', /apikey|secret(?!ar)|(?:access|private|subscription|app|auth|encryption)key|(?<!allow|with)credentials?$|(?:functions|master|shared?|signing|service|account|consumer|client|licen[cs]e|stream)key$|^rlkey$/],
	['session', /session|^(?:j|php|asp)?sess?id$|^sid$|^connectsid$/],
	['code', /^otp|otp$|^(?:mfa|2fa|tfa|cv[vc]2?)$|(?:verification|verify|otp|mfa|2fa|onetime|twofactor|sms|auth|authorization|confirm|confirmation|activation|invite|invitation|security|access|reset|recovery|login|magic|device|user|backup|oob|email|phone|mobile)codes?$/]
];
const known = new Map<string, SecretKind | null>();

/** A name without the codes that JSON can write letters with: "contrase\\u00f1a" is contraseña. */
export const plainName = (name: string) => name.replace(/(?<!\\)\\+u([\da-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

/** What a header, address field or JSON property with this name usually holds. */
export function secretName(name: string): SecretKind | null {
	let kind = known.get(name);
	if (kind === undefined) {
		const n = plainName(name).normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
		kind = ABOUT.test(n) ? null : (NAMES.find(([, pattern]) => pattern.test(n))?.[0] ?? null);
		// Scripts repeat the same names thousands of times.
		if (known.size > 5000) known.clear();
		known.set(name, kind);
	}
	return kind;
}

/** The end of a name such as config.sid or data-nonce, which says what it is when the whole name doesn't. */
export const nameEnd = (name: string) => /^(?:data-|.*\.)([\w-]+)$/.exec(name)?.[1] ?? '';

/** Names that hold a secret only when the value looks like one: OAuth's `code` is also a country or a coupon. */
const SOMETIMES = new Map<string, SecretKind>([['code', 'code'], ['state', 'token'], ['key', 'key'], ['auth', 'token'], ['id', 'session'], ['hash', 'signature'], ['s', 'signature'], ['t', 'token']]);

const DATE = /^\d{4}-\d{2}(?:-\d{2}|$)/;
/** The pairs of letters that make up most words in the languages that use this alphabet. */
const PAIRS = new Set(
	`er en in re an te es on ar ti le ra st de at nt al ri or li ta me la co ng ne is ed se ro ic el ma as it ch di ni un nd ac si ie ge ca io na tr ad et ve ec to os pe ce pr pa il em mi da ia
	lo do he om ur ns am po ha rt us be ci id ss ou ol sc nc ll no im sa ea ka ul ct ir op fi ab mp rs ot ig ap ke od ut tu ee ei ga su bl mo ag ba ow eg pl bi pi th ho gi ze so hi ru sp ts vi
	ep ly if um ak wa rd gr ek ai oc lu ex qu rm ny iv cr ue fo iz za sh ip ph ya nu au du cu ko og ki we wo rk fl oo ok bo fa ay ck ew gh ht va`.split(/\s+/)
);
/** How often upper case, lower case and digits take turns. In random text it's every second character, in words every fifth. */
const turns = (text: string) => text.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g)?.length ?? 0;

/** Capitals start words in "changePassword", and one group of them can be a name in "parseHTMLResponse". Codes have them anywhere. */
const uneven = (letters: string, word = 3.4) => turns(letters) > 2 && (letters.length / turns(letters) < word || (letters.match(/[A-Z]{2,}/g) ?? []).length > 1);

/**
 * Whether letters by themselves are words, joined or not, or a code. Half of the pairs or more are common in words such as
 * "transcripts" and "changePassword". In random letters it's one in four, but short ones can go either way.
 */
function spelling(letters: string): 'words' | 'unsure' | 'code' {
	const text = letters.toLowerCase();
	let common = 0;
	for (let i = 1; i < text.length; i++) if (PAIRS.has(text.slice(i - 1, i + 1))) common++;
	const share = common / (text.length - 1);
	if (share < 0.3 || (share < 0.5 && (letters.length >= 20 || uneven(letters)))) return 'code';
	return share < (text.length < 12 ? 0.5 : 0.55) || /[a-z]{20}|[A-Z]{20}/.test(letters) || uneven(letters) ? 'unsure' : 'words';
}

/**
 * How many letters and digits in a row look made by a computer. Words, dates, versions and plain numbers don't count,
 * so "summer-sale-2026" has none, and "photo-3f9a8b7c6d5e" has 12. `near` a word such as "reset", less proof is needed.
 */
export function randomness(text: string, near = false): number {
	let most = 0;
	for (const run of text.split(/[^\w+/=.~%-]+/)) {
		let count = 0;
		for (const part of run.split(/[^A-Za-z\d]+/).flatMap((part) => (/^[\da-f]+$/i.test(part) ? part : part.split(/\d{8,}/)))) {
			if (part.length < 4 || /^\d+(?:T\d+Z?)?$|^v\d+(?:(?:alpha|beta|rc)\d*)?$/.test(part)) continue;
			const n = turns(part);
			const letters = part.replace(/\d/g, '');
			const digits = letters !== part;
			const mixed = part.length / n < (part.length < 12 ? 3 : 4) && n > (near || !digits ? 2 : 3) && (digits || part.length < 8 || spelling(letters) !== 'words');
			// "office365" is a word and a number.
			const code = near && digits && part.length >= 6 && /\d{3}/.test(part) && !(/^[A-Za-z]{5,}\d{3,4}$/.test(part) && spelling(letters) === 'words');
			const joined = digits && part.length >= 16 && (n > 2 || part === part.toUpperCase());
			const odd = letters.length >= (near ? 8 : 12) && (spelling(letters) === 'code' || (near && letters.length >= 20 && uneven(letters)));
			if (mixed || code || joined || odd) count += part.length;
		}
		// Hyphens and other signs can cut a token into pieces that are too short to judge alone.
		const whole = count < 12 && run.length >= 16 ? run.replace(/[-_+/=]/g, '') : '';
		if (/^[A-Za-z\d]{16,}$/.test(whole) && whole.length / turns(whole) < (count && /[A-Z]/.test(whole) ? 3.2 : 2.5)) count = whole.length;
		most = Math.max(most, count);
	}
	return most;
}

/** Letters, perhaps with digits, or a long number, that could be a code or not. This only matters after a word such as "reset". */
const unsure = (text: string) =>
	/^\d{11,}$/.test(text) ||
	text.split(/[^A-Za-z\d]+/).some((part) => {
		const letters = part.replace(/\d/g, '');
		return part.length >= 8 && letters.length >= 5 && (spelling(letters) !== 'words' || uneven(letters, 4) || /\d{3}/.test(part));
	});

/** Long and mixed enough to be made by a computer rather than written. Scripts have the whole alphabet in them, to write base64. */
export const looksRandom = (value: string) => value.length >= 16 && !/[\s"{}<>]|^https?:|abcdefghijklm/i.test(value) && randomness(value) >= 12;

/** What a named value holds, using the value to settle names that could be harmless. */
export function secretField(name: string, value: string): SecretKind | null {
	if (!value || /^(?:true|false|null|undefined|![01])$/i.test(value)) return null;
	// An option of fetch(), which almost every site's scripts have.
	if (/\bcredentials$/.test(name) && /^(?:include|omit|same-origin)$/.test(value)) return null;
	const kind = secretName(name);
	// In a list of countries it's the dialling code: "phoneCode": "+91".
	if (kind === 'code' && /^\+?\d{1,3}$/.test(value) && /phone|mobile/i.test(name)) return null;
	if (kind) return kind;
	// "tokens" is a count when it's a number, and tokens otherwise.
	if (/tokens$/i.test(name) && !/^[\d.,\s]+$/.test(value)) return 'token';
	const maybe = SOMETIMES.get(name.toLowerCase());
	return maybe && looksRandom(value) ? maybe : null;
}

// ── Headers ─────────────────────────────────────────────────────────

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
const TRACE = /(?:request|correlation|trace|span|transaction)-?id$|^(?:traceparent|cf-ray|x-vercel-id|x-amz-(?:cf-id|id-2)|x-(?:azure|msedge)-ref|x-cloud-trace-context|sentry-trace)$/;
// A WebSocket protocol isn't here: pages put tokens in it because they can't set other headers.
export const isPlainHeader = (name: string) => PLAIN_HEADERS.has(name) || TRACE.test(name) || /^sec-(?:ch-|fetch-|gpc$|websocket-(?:version|extensions|key|accept)$)/.test(name);

/** Where a code starts in a text such as "private-3f9a…" or "bearer.authorization.k8s.io.ZXlK…": after its words. */
const codeStart = (text: string) => /^(?:(?:[A-Za-z]?[a-z]+|[A-Z]{3,}|\d{1,4}|[a-z]{1,6}\d{1,3}[a-z]{0,4})[-_.])*/.exec(text)![0].length;

/**
 * A header's value without its secrets. It can be a list, such as "v1, q7Zp3…", or a name and then its value, such as
 * "bearer, q7Zp3…" in the WebSocket protocols a page asks for. So each item is judged by itself.
 */
export function cleanItems(value: string, hide: (kind: SecretKind, value: string) => string | null): string {
	let named: SecretKind | null = null;
	return value.replace(/[^\s,;"'<>{}()]+/g, (item, at: number) => {
		if (!/\w/.test(item)) return item;
		const told = named;
		named = /^[\w-]{1,40}$/.test(item) && (item.toLowerCase() === 'bearer' || /^\s{0,9},/.test(value.slice(at + item.length, at + item.length + 10))) ? secretName(item) : null;
		if (!(told && !named) && secretFormat(item)) return scrubFormats(item, (kind, match) => hide(kind, match) ?? match);
		const close = /token|bearer|key|auth|secret|passw|jwt|session/i.test(item);
		const kind = told && !named ? told : randomness(item, close) >= (close ? 6 : 12) && (close || item.length >= 16) ? 'token' : null;
		if (!kind) return item;
		const start = told ? 0 : codeStart(item);
		return item.slice(0, start) + (hide(kind, item.slice(start)) ?? item.slice(start));
	});
}

// ── Named values in text ──────────────────────────────────────────────

/** Gets each name and value, and returns what goes in the value's place, or null to leave it. The rest stays as it is. */
type Replace = (name: string, value: string) => string | null;
const replaceNamed = (pattern: RegExp) => (text: string, replace: Replace) =>
	text.replace(pattern, (whole: string, before: string, name: string, value: string) => {
		const other = replace(name, value);
		return other === null ? whole : before + other;
	});

/** A multipart form as browsers copy it: name="…", perhaps more header lines, a blank line, then the value. */
export const replaceParts = replaceNamed(/(\bname="([^"\r\n]{1,200})"[^\r\n]{0,500}\r?\n(?:[^\r\n]{1,1000}\r?\n){0,10}\r?\n)([\s\S]*?)(?=\r?\n--|$)/g);

/** Lines of settings and copied headers: "password: …", "  - token: …" or "API_KEY = …", when the value has no quotes. */
export const replaceLines = replaceNamed(/^([ \t]{0,200}(?:-[ \t]{1,9})?([\w.-]{1,100})[ \t]{0,20}[:=][ \t]{0,20})([^\s"'{[][^\r\n]*)/gm);

/** A quote as JSON, scripts, web pages and addresses write it: ", \", &quot;, \u0022 or %22. */
const QUOTE = '(\\\\{0,15})(["\'`]|&(?:quot|apos|#0{0,4}3[49]|#[xX]0{0,4}2[27]);|%(?:25){0,9}2[27]|(?<=\\\\)(?:u002[27]|x2[27]))';
/** The code of a letter in JSON, as in "contrase\\u00f1a". An address as a name has \\u002f in it, which isn't one. */
const LETTER = '(?:00(?:[46][1-9a-fA-F]|[57][\\daA]|[c-fC-F][\\da-fA-F])|0[12][\\da-fA-F]{2})';
/**
 * A name and the start of its value: "token": "…", token = '…', h['token'] = '…', setItem("token", "…"), "pin": 4821 or
 * "token": {…}. In show ? "password" : "text" a script chooses between two texts.
 */
const NAMED = new RegExp(`(?:([([]\\s{0,20})?(?<!\\?\\s{0,9})${QUOTE}((?:[\\w\\u00c0-\\u024f.$ :[\\]-]|\\\\{1,15}u${LETTER}){1,100})\\2\\3\\s{0,20}([:,]|%(?:25){0,9}3[aA]|\\]\\s{0,20}=)|\\b([\\w$.-]{1,100})\\s{0,20}[:=])\\s{0,20}(?:[bu]?${QUOTE}|(-?\\d[\\d.]{0,30})(?=[\\s,}\\\\\\]&])|([[{]))`, 'g');
const QUOTE_OR_BRACKET = new RegExp(`${QUOTE}|[[\\]{}]`, 'g');
/** In 'Unexpected token: ' + type + '…' the quote after the name ends a text. What follows is code, up to the quote that starts another. */
const isCode = (value: string, closed: boolean) =>
	/^(?:\s*\+\s|\)?[;,)]\s)/.test(value) ||
	(/^(?:[+)\];,}]|\.\w+\(|&&|\|\||[=!]==?)/.test(value) && (!closed || /(?:[([{,+=:?&|;!<>\s]|\b(?:return|case|typeof))$/.test(value)) && !(/^[\w+/=-]+$/.test(value) && randomness(value, true)));
/** Where quoted text that starts at `from` ends: before the same quote, unless it has more backslashes and so is inside. */
function closing(text: string, from: number, slashes: number, quote: string): { end: number; next: number } {
	for (let at = text.indexOf(quote, from); at >= 0; at = text.indexOf(quote, at + 1)) {
		let end = at;
		while (end > from && text[end - 1] === '\\') end--;
		if (at - end <= slashes) return { end, next: at + quote.length };
	}
	return { end: text.length, next: text.length };
}

/**
 * Quoted values with a name, in JSON, scripts, settings and on tags. JSON is often a string inside other JSON, and sites
 * put it in attributes, so a quote can be written in many ways. When `secret` says that a name is one, everything quoted
 * in "tokens": […] or "auth": {…} is given with that name too, and `inside` is true.
 */
export function replaceQuoted(
	text: string,
	replace: (name: string, value: string, inside: boolean) => string | null,
	secret = (name: string) => !!secretField(name, '{')
): string {
	const start = new RegExp(NAMED);
	let out = '';
	let from = 0;
	for (let match; (match = start.exec(text)); ) {
		const [, opener, before = '', mark = '', quotedName, separator, plainName, slashes = '', quote, number, group] = match;
		const name = quotedName ?? plainName!;
		const at = start.lastIndex;
		if (separator === ',' && !opener) start.lastIndex = match.index + before.length + mark.length + name.length;
		else if (number !== undefined) {
			// A PIN or code written as a number becomes text, which keeps JSON valid. One or two digits count something.
			const other = quotedName === undefined || number.length < 3 ? null : replace(name, number, false);
			if (other === null) continue;
			out += `${text.slice(from, at - number.length)}${before}${mark}${other}${before}${mark}`;
			from = at;
		} else if (group) {
			if (quotedName === undefined || !secret(name)) continue;
			const [inside, end] = replaceInside(text, at - 1, (value) => replace(name, value, true));
			// A code can be a number in there, as in "otp": {"value": 482913}.
			out += text.slice(from, at - 1) + replaceQuoted(inside, (inner, value) => replace(/^\d{4}/.test(value) ? name : inner, value, true), () => false);
			start.lastIndex = from = end;
		} else {
			const { end, next } = closing(text, at, slashes.length, quote!);
			const value = text.slice(at, end);
			// A name can also be inside the value, when that's JSON as text.
			const other = !value || (plainName && isCode(value, next > end)) ? null : replace(name, value, false);
			if (other === null) continue;
			out += text.slice(from, at) + other;
			from = end;
			start.lastIndex = next;
		}
	}
	return from ? out + text.slice(from) : text;
}

/** Everything quoted in the brackets that open at `from`, except names. Returns what's there now, and where it ended. */
function replaceInside(text: string, from: number, replace: (value: string) => string | null): [string, number] {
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
		const other = value && !/^\s{0,20}:/.test(text.slice(next, next + 21)) ? replace(value) : null;
		if (other !== null) {
			out += text.slice(at, start) + other;
			at = end;
		}
		token.lastIndex = next;
	}
	return [out + text.slice(at), text.length];
}

/** Values of objects that give their name in another field, such as {"name": "DB_PASSWORD", "value": "…"}, and the private parts of a JSON web key. */
export const replaceEntries = (text: string, replace: Replace) =>
	text.replace(/\{[^{}]{1,8000}\}/g, (object) => {
		const key = /\bkty\b/.test(object);
		if (!key && !(/\bvalue\b/i.test(object) && /\b(?:name|key)\b/i.test(object))) return object;
		let name = key ? 'privateKey' : '';
		if (!key)
			replaceQuoted(object, (field, value) => {
				if (/^(?:name|key)$/i.test(field)) name ||= value;
				return null;
			});
		return name ? replaceQuoted(object, (field, value) => ((key ? /^(?:d|[dq]?[pqi]|k)$/ : /^value$/i).test(field) ? replace(name, value) : null)) : object;
	});

/** The names on a tag, and its value. The tag can be inside JSON, with backslashes before its quotes. */
const TAG_NAME = /\b(?:name|id|key|property)\s*=\s*\\*(?:["']|[ux](?:00)?2[27])?([\w.:[\]-]{1,100})/gi;
const TAG_VALUE = /(\b(?:value|content)\s*=\s*)(?:(\\*(?:["']|[ux](?:00)?2[27]))([\s\S]*?)\2|([^\s"'\\>]+))/i;
/** On <token …/> or <session …/> an ID with a digit is the secret itself. */
const OWN_VALUE = /(\b(?:value|content|id(?=[\s=\\"']{1,20}[\w-]*\d))\s*=\s*)(?:(\\*(?:["']|[ux](?:00)?2[27]))([\s\S]*?)\2|([^\s"'\\>]+))/i;

/**
 * Values of tags, named by an attribute, by the tag itself or by the label before it: <input name="api_key" value="…">,
 * <token value="…"/> or <label>API key</label><input value="…">.
 */
export const replaceTags = (text: string, replace: Replace) =>
	text.replace(/(?:<|\\{1,15}u003c)([\w:.-]{1,100})\s(?:[^<>\\]|\\(?!u003))*/gi, (tag, element: string, start: number) => {
		const own = !!secretName(element);
		if (!own && !/\b(?:value|content)\s*=/i.test(tag)) return tag;
		const names = [...tag.matchAll(TAG_NAME)].map(([, name]) => name!);
		if (own) names.push(element);
		if (/^input$/i.test(element)) names.push(/<label\b[^<>]{0,300}>([^<>]{1,100})(?:<[^<>]{0,300}>\s{0,99}){0,3}$/i.exec(text.slice(Math.max(0, start - 1500), start))?.[1] ?? '');
		return tag.replace(own ? OWN_VALUE : TAG_VALUE, (whole, before: string, quote = '', quoted = '', bare = '') => {
			const value = quoted || bare;
			const other = value && names.reduce<string | null>((found, name) => found ?? (name ? replace(name, value) : null), null);
			return other ? `${before}${quote}${other}${quote}` : whole;
		});
	});

const ELEMENT = /(<(?:[\w.-]{1,50}:)?([\w.-]{1,100})(?:\s[^<>]{0,2000})?>(?:<!\[CDATA\[)?)((?<=\[)[\s\S]{1,500}?(?=\]\]>)|[^<>]{1,20000}(?=\]\]>|<\\*\/))/g;
/** Settings on a Mac or an iPhone: <key>authToken</key><string>…</string>. */
const replaceSettings = replaceNamed(/(<key>([^<>]{1,100})<\\*\/key>\s{0,99}<(?:string|data|integer)>)([^<>]{1,20000})(?=<)/g);

/** <Password>…</Password> in XML, with or without a prefix, attributes and CDATA. */
export const replaceElements = (text: string, replace: Replace) =>
	replaceSettings(text.replace(ELEMENT, (whole: string, before: string, name: string, value: string) => {
		// <textarea name="api_key">…, but not <a id="forgot-password">Forgot password?</a> or <a id="session-list">Sessions</a>.
		const named = /^\s*\S+\s*$/.test(value) ? /\s(name|id|key|property)\s*=\s*\\*["']?([\w.:[\]-]{1,100})/i.exec(before) : null;
		const label = named?.[1]?.toLowerCase() === 'id' && /^\s*[A-Z]?[a-z]+\s*$/.test(value);
		const clean = replace(name, value) ?? (named && !label ? replace(named[2]!, value) : null);
		return clean === null ? whole : before + clean;
	}), replace);

/** White space as pages and JSON write it. */
const SPACE = '(?:\\s|&nbsp;|&#160;|\\\\{1,15}[nrt])';
/** Tags between a label and its value, with a colon among them or not. */
const TAGS = `(?:${SPACE}{0,50}(?::${SPACE}{0,50})?<[^<>]{1,1000}>){0,6}${SPACE}{0,50}(?::${SPACE}{0,50})?`;
/** The last word of a label and what's between it and its value: <dt>API key</dt><dd>…, <b>API key:</b> …, "API key: …" and "Your password is …". */
const LABEL = new RegExp(
	`(passw(?:or[dt]|d)s?|passphrase|pass(?:e|code)?|pwd|kennwort|contraseña|senha|clave|wachtwoord|token|jwt|keys?|secrets?|credentials?|nonce|csrf|xsrf|signature|cookie|session|sid|codes?|pin|otp|id)(${SPACE}{0,9}(?::|<\\\\{0,15}/([\\w-]{1,20})>|\\sis\\b)${TAGS})`, 'giu'
);
const VALUE_END = /[\s"'<>\\]/g;
/** Labels that say what to do, or what happened. What's beside them isn't the password. */
const ACTION = /(?:^|[\s_-])(?:changed?|forg[oe]t(?:ten)?|reset|show|hide|created?|confirm(?:ed)?|set|updated?|enter|saved?|remember|generated?|copy|revoked?|deleted?|removed?|(?:re)?send|sent|get|add(?:ed)?|edit|view|manage|lost|invalid|wrong|incorrect|expired|use|no|last|min(?:imum)?|max(?:imum)?)[\s_-]/i;
/** Links and buttons are about a password, not beside it. So are most headings, but one-time codes often have one. */
const LINK = /^(?:a|button|li|option|summary|title)$/i;
const HEADING = /^h[1-6]$/i;
/** An address, a day, a time, a method or a short yes or no in a script. */
const NO_PASSWORD = /^(?:!?[01]\W|https?:|\d{4}-\d\d-\d\d|\d{1,2}:\d\d|\d{1,2}(?:st|nd|rd|th)?[-./,]?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(?:sha|md|aes|rsa|hs|rs|es|ps|utf|iso|base)-?\d{1,5}\b)/i;

/** What one-time codes are called, and other codes that people have: "Your zip code is 41101". */
const ONE_TIME = '(?:\\d{1,2}[ -]digit|new|one[ -]?time|verification|security|log-?in|sign-?in|access|confirmation|activation|authentication)';
const PUBLIC = '(?:zip|post(?:al)?|pin|area|country|dial(?:l?ing)?|promo(?:tional)?|coupon|discount|offer|voucher|gift|referral|order|booking|tracking|reference|product|item|batch|model|store|shop|company|merchant|agent|currency|error|status|sort|swift|ifsc|bank|branch|tax|hsn|class|course|employee|customer|student|project|department|location|flight|dress|building|qr|bar)';
const CODE_WORDS = `(?:${ONE_TIME}|your(?:\\s(?!${PUBLIC}\\b)[\\w.&-]{1,30}){0,3})\\s(?:pass)?(?:code|pin|password)|otp|passcode`;
const DIGITS = '(\\d{2,4}[ -]?\\d{2,4})';
/** One-time codes as messages give them: "Your code is 482913", "OTP: 482 913" and "482913 is your sign-in code". */
const SAID = new RegExp(`(\\b(${CODE_WORDS})(?:[\\s:=-]{1,3}|(?:\\s(?:at|for|from|to)\\b[^<>"'\\n]{0,60}?)?\\sis:?\\s{0,3}|${SPACE}{0,9}:)${TAGS})${DIGITS}(?![\\w-]|[.,]\\d)`, 'gi');
const SAID_FIRST = new RegExp(`(?<![\\w.]|\\d-)${DIGITS}(?=(?:\\s{0,9}<[^<>]{1,1000}>){0,4}\\s{0,9}is your\\b[^<>"'\\n]{0,40}?\\b(code|otp|pin|passcode|password)\\b)`, 'gi');
/** "Your Tiffin code" says who sent it, and "your sign-in code" what it's for. "Your staff code" is another kind. */
const isOneTime = (name: string) => {
	const between = /^your\s(.+)\s\S+$/i.exec(name)?.[1];
	return !between || new RegExp(`${ONE_TIME}$`, 'i').test(between) || (/^\p{Lu}/u.test(between) && name !== name.toUpperCase());
};

const replaceSaid = replaceNamed(SAID);

/** Values with a label in a page or a message. Labels are ordinary words, so `replace` only gets values that look like what they say. */
export function replaceLabelled(text: string, replace: Replace): string {
	const label = new RegExp(LABEL);
	const stop = new RegExp(VALUE_END);
	let out = '';
	let from = 0;
	/** Where the text without spaces that was looked at last starts and ends. */
	let [first, end] = [0, 0];
	for (let match; (match = label.exec(text)); ) {
		const [, head = '', gap = '', tag] = match;
		const start = label.lastIndex;
		// Text without spaces can have many labels in it. It ends in the same place for each.
		if (start >= end || start < first) {
			first = stop.lastIndex = start;
			end = stop.exec(text)?.index ?? text.length;
		}
		const value = end - start > 3 && end - start <= 5000 && text[end] !== '>' && !/[({[]/.test(text[start]!) ? text.slice(start, end) : '';
		const name = value && nameOf(text.slice(Math.max(from, match.index - 60), match.index) + head, gap);
		const other = name && isBeside(name, gap, tag, value, text.slice(end, end + 60)) ? replace(name, value) : null;
		if (other === null) {
			// What's no value can be the next label.
			label.lastIndex = match.index + head.length;
			continue;
		}
		out += text.slice(from, start) + other;
		label.lastIndex = from = end;
	}
	out += text.slice(from);
	return replaceSaid(out, (name, value) => (isOneTime(name) ? replace(name, value) : null)).replace(SAID_FIRST, (value: string, _: string, name: string) => replace(name, value) ?? value);
}

/** Between a label and its value there can be only tags. A colon or "is" says more. */
const isTold = (gap: string) => /^\s*is\b|:/.test(gap.replace(/<[^<>]*>/g, ''));

/** The label at the end of a text, as "API key" in "This is your API key". */
function nameOf(text: string, gap: string): string {
	const words = text.replace(/\\[nrt]/g, '\n').split(/[^\p{L}\p{N} _-]+/u).at(-1)!.trim().split(/(?<=[ _-])(?=[^ _-])/);
	const last = words.length - 1;
	for (let i = last; i >= Math.max(0, last - 3); i--) {
		const name = words.slice(i).join('');
		const kind = secretName(name);
		if (!kind) continue;
		const before = words.slice(0, i).join('');
		if (kind !== 'password' && kind !== 'code') return name;
		if (!isTold(gap)) return ACTION.test(before) ? '' : name;
		// "The password is SHA-3 hashed" isn't about somebody's own.
		return /^\s*is\b/.test(gap) && !/\b(?:your|my|new|temporary|initial|default|wi-?fi|wlan|guest)\s/i.test(before) ? '' : name;
	}
	return '';
}

/** Whether a value that stands beside a word such as "Password" could be one, and not "Forgotten?" or the next label. */
function isBeside(name: string, gap: string, tag: string | undefined, value: string, after: string): boolean {
	const kind = secretName(name)!;
	if (kind === 'password' || kind === 'code') {
		// With only tags between, it has to be all that its place on the page has.
		if (tag && !isTold(gap) && (LINK.test(tag) || (kind === 'password' && HEADING.test(tag)) || !/^(?:\s|\\+[nrt]|&nbsp;)*(?:[<"'\\]|$)/.test(after))) return false;
		if (kind === 'code') return /^(?=.*\d)[A-Z\d-]{4,12}[.,]?$/.test(value);
		return value.length > 5 && /\d/.test(value) && /\p{L}/u.test(value) && !NO_PASSWORD.test(value);
	}
	// "INC0012345" is a number with letters before it. Without a digit it could also be a term, such as AuthenticatorAssertionResponse.
	return looksRandom(value) || (/\d/.test(value) && turns(value) > 2 && randomness(value, true) >= 6);
}

// ── Formats ─────────────────────────────────────────────────────────

/** Published token formats that stand out in any text. */
const FORMATS: [SecretKind, string][] = [
	['key', '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)'],
	['token', '\\beyJ[\\w-]{8,8000}\\.[\\w-]{2,}(?:\\.[\\w-]*){1,3}'],
	['token', '\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\\w{20,}|glpat-[\\w-]{16,}|npm_[A-Za-z0-9]{30,}|xox[abeoprs]-[\\w-]{10,}|xapp-[\\w-]{10,}|(?:shp(?:at|ca|pa|ss)|hf|gsk|whsec|rzp_(?:live|test)|dop_v1|lin_api|figd|sbp|ntn)_[\\w-]{14,}|ya29\\.[\\w-]{16,}|bot\\d{6,}:[\\w-]{30,})'],
	['key', '\\b(?:A(?:KIA|SIA)[A-Z0-9]{16}\\b|AIza[\\w-]{35}|[rsp]k_(?:live|test)_\\w{10,}|sk-[\\w-]{20,}|SG\\.[\\w-]{16,}\\.[\\w-]{16,})'],
	// A scheme on its own is a word ("Basic access authentication"), so what follows must look encoded.
	['token', '\\b(?:Bearer|Basic|Token|Digest)\\s+(?=[\\w.~+/=-]*[\\d=._-])[\\w.~+/-]{8,}=*']
];
const FORMAT = new RegExp(FORMATS.map(([, source]) => `(${source})`).join('|'), 'g');

/** Replace recognisable tokens in free text. `replace` gets each kind and match. */
export function scrubFormats(text: string, replace: (kind: SecretKind, match: string) => string): string {
	return text.replace(FORMAT, (match, ...groups: unknown[]) => {
		const i = groups.slice(0, FORMATS.length).findIndex((g) => g !== undefined);
		return replace(FORMATS[i]![0], match);
	});
}

/** The first recognisable token in a value, whatever it is called. */
export function secretFormat(text: string): SecretKind | null {
	FORMAT.lastIndex = 0;
	const match = FORMAT.exec(text);
	FORMAT.lastIndex = 0;
	return match ? FORMATS[match.slice(1).findIndex((g) => g !== undefined)]![0] : null;
}

// ── Addresses ─────────────────────────────────────────────────────

/** Decodes what it can: a stray percent sign doesn't stop the rest. */
export const decodePercent = (text: string) =>
	text.replace(/(?:%[\da-f]{2})+/gi, (run) => {
		try {
			return decodeURIComponent(run);
		} catch {
			return run;
		}
	});
/** The same for names and values, where a plus is a space. */
export const decodePart = (text: string) => decodePercent(text.replace(/\+/g, ' '));

/** Encode a changed value the way it was: characters that `raw` left alone stay as they are. */
function encodeLike(raw: string, text: string): string {
	const literal = new Set(raw.replace(/%[\da-f]{2}/gi, ''));
	const twice = /%25[\da-f]{2}/i.test(raw);
	return text.replace(/%[\da-f]{2}|[^\w]/giu, (c) => (literal.has(c) || (/^%./.test(c) && !twice) ? c : encodeURIComponent(c)));
}

/** What a field in an address or a form holds, judged by its name, its format and its look. */
export function fieldKind(name: string, value: string): SecretKind | null {
	const kind = secretField(name, value) ?? secretFormat(value);
	// Fields inside this one are judged one by one, also after a word and a ?. A form's boundary is random, but not secret.
	return kind ?? (value.length >= 20 && looksRandom(value) && !/^(?:[\w./-]{1,200}\?)?[\w.-]{1,40}=[^=]/.test(value) && name !== 'boundary' ? 'token' : null);
}

export interface AddressRules {
	/** What goes in a secret's place, or null to leave it. `name` is the field, or the path step before a code: "/orders/". */
	hide(kind: SecretKind, name: string, value: string): string | null;
	/** Takes the secrets out of a value that may be an address, fields or JSON itself. */
	inside(text: string, depth: number): string;
	/** More names to hide, including path steps such as "/orders/". */
	named?(name: string): boolean;
	/** Hears of fields, and of codes in the path that could be harmless, that stay. */
	stays?(what: 'field' | 'path', name: string, value: string): void;
}

/** Steps with a one-time code beside them, even a short one or a plain number: /verify/482913, /t/…/reset. */
const ONCE = /passw|reset|forgot|recover|unlock|verif|valid|confirm|activat|accept|magic|subscribe|log-?[io]n|sign-?(?:in|up|on)|(?<![a-z])(?:join|otp|totp|2fa|mfa|pin|(?<!(?:area|pin|post|zip)[-_]?)code|sms|token)(?![-_.]?[a-z])/i;
/** Steps followed by a key or a longer code: /webhooks/1/…, /share/…. */
const KEYED = /token|secret|signature|session|auth|sso|saml|oidc|openid|invit|shar(?:e|ing)|private|hook|api-?key|welcome|regist|enrol|onboard|(?<![a-z])(?:access|key|claim|redeem|approve|links?|ical|feed)(?![-_.]?[a-z])/i;
/** Steps followed by the name of a build, a cached copy or a Git commit, which everyone gets. */
const BUILD = /^(?:_\w*|static|assets?|dist|build|bundles?|chunks?|cache|cdn-cgi|graphql|blobs?|commits?|tree|raw|ipfs)$/i;
const PROGRAM = /\.(?:m?js|css|map|wasm|woff2?|ttf|otf|eot)$/i;
const MEDIA = /\.(?:ico|cur|svgz?|png|jpe?g|jfif|gif|webp|avif|bmp|heic|ts|m4[asv]|mp[34]|m3u8|mpd|webm|aac|og[gav]|vtt)$/i;
const DOCUMENT = /\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|json|xml|html?|php|aspx?|zip|ics|vcf|rss|atom|eml)$/i;
const UUID = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi;
/** IDs from MongoDB, and ULIDs. Both start with the time they were made. */
const DATED_ID = /^(?:[4-7][\da-f]{23}|0[0-7][\dA-HJKMNP-TV-Z]{24})$/i;
const LOCATED = /^(?:(?:[a-z][a-z\d+.-]*:)?\/|[?#])/i;
const MAX_NESTED = 6;

/** Whether a code can follow in this path, because a word in it says so. */
export const leadsToCode = (path: string) => path.split('/').some((step) => step.length < 60 && (ONCE.test(step) || KEYED.test(step)) && !randomness(step));

/**
 * A value without its secrets when it's an address, fields or JSON itself, however often it's encoded. What's nested too
 * deeply to read goes. `around` is the text it came from, which has been read already.
 */
export function cleanValue(raw: string, name: string, rules: AddressRules, depth = 0, around = ''): string {
	if (!/[=/"'%]/.test(raw)) return raw;
	if (depth >= MAX_NESTED) return /[=%]/.test(raw) ? (rules.hide('token', name, raw) ?? raw) : raw;
	// When it isn't encoded as a whole, each of its parts is decoded by itself.
	if (raw !== around && (raw.includes('=') || LOCATED.test(raw))) return rules.inside(raw, depth + 1);
	const out = raw !== around && /["']/.test(raw) ? rules.inside(raw, depth + 1) : raw;
	const text = decodePercent(out);
	if (text === out || !/[=/"'@:%]/.test(text)) return out;
	// Still nothing to take apart means that it's encoded more than once.
	const clean = /[=/"'@:]/.test(text) ? rules.inside(text, depth + 1) : cleanValue(text, name, rules, depth + 1);
	return clean === text ? out : encodeLike(out, clean);
}

/**
 * An address, or a list of fields, without its secrets: sign-in details before the site's name, codes in the path, and
 * fields after ? and #. Values can be addresses too, so each is read the same way. The rest keeps its exact spelling.
 */
export function cleanAddress(address: string, rules: AddressRules, depth = 0): string {
	const located = LOCATED.test(address);
	const [, start = '', user, host = '', path = '', query = '', fragment = ''] =
		/^((?:[a-z][a-z\d+.-]*:)?\/\/(?:([^/?#]*)@)?([^/?#]*))?([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/i.exec(located ? address : `?${address}`)!;
	const steps = path.split('/').map(decodePercent);
	// Pages load these by name, so a code in the folder above usually says which version it is.
	const loaded = PROGRAM.test(steps.at(-1)!) || MEDIA.test(steps.at(-1)!);
	const hints = steps.map((s) => (s.length < 3 || randomness(s) ? '' : `${ONCE.test(s) ? 'once ' : ''}${KEYED.test(s) ? 'keyed ' : ''}${BUILD.test(s) ? 'build' : ''}`));
	const near = (hint: 'once' | 'keyed' | 'build', from: number, to: number) => {
		for (let i = Math.max(0, from); i < to && i < hints.length; i++) if (hints[i]!.includes(hint)) return true;
		return false;
	};
	/** Where a code is: the last step that's an ordinary word, or the site. */
	let place = host ? `${host}/` : '/';
	/** A step in the path, or something without a name after a ? or #, which counts as one more. */
	const step = (raw: string, i: number): string => {
		const text = decodePercent(raw);
		const last = i >= steps.length - 1;
		const media = last && MEDIA.test(text);
		const end = media || (last && DOCUMENT.test(text)) ? (/\.\w+$/.exec(raw)?.[0] ?? '') : '';
		const name = text.slice(0, text.length - end.length);
		const asked = !!rules.named?.(place);
		const after = asked || near('once', i - 3, i) || near('keyed', i - 3, i) || (i < 4 && /hook/i.test(host));
		const close = after || near('once', i + 1, i + 2) || ONCE.test(text) || KEYED.test(text);
		const others = name.replace(UUID, '');
		const id = others !== name || DATED_ID.test(name);
		const random = randomness(others, close);
		const long = random >= 12 && others.length >= 20 && (random >= 20 || random > others.length / 2) && !DATED_ID.test(name);
		const digits = near('once', i - 2, i) ? /^\d[\d -]{2,}\d$/.test(name) : ONCE.test(text) && /[-_.:](?!(?:19|20)\d\d$)\d{4,10}$/.test(name);
		const version = PROGRAM.test(text) || (near('build', i - 2, i) && !after);
		const doubt = (close || /^[A-Za-z]{20,}$/.test(others)) && unsure(others);
		const code = media ? after && long : (long && !loaded) || (close && (id || random >= 4)) || (digits && !DATE.test(name)) || (asked && doubt);
		const format = secretFormat(text);
		if (format || (code && !version)) {
			// Words before a code stay, as in "private-…" or "summer-sale-…", and so does the kind of file.
			const words = format || /^\d[\d -]*$/.test(name) ? '' : raw.slice(0, codeStart(raw));
			const hidden = rules.hide(format ?? (near('keyed', i - 3, i) ? 'token' : 'code'), place, raw.slice(words.length, raw.length - end.length));
			return hidden === null ? raw : words + hidden + end;
		}
		if ((id || random >= 12 || doubt) && !version && !media) rules.stays?.('path', place, text);
		else if (/^[\w.~-]{1,40}$/.test(text) && /[a-z]/i.test(text)) place = `/${text}/`;
		return cleanValue(raw, place, rules, depth, address);
	};
	const field = (text: string): string => {
		const at = text.indexOf('=');
		// Base64 can end in = signs, and a code can be in the place of a name.
		if (at < 1 || /^=*$/.test(text.slice(at)) || (at >= 20 && looksRandom(text.slice(0, at)))) return step(text, steps.length);
		// Web pages write & as &amp;, and some addresses and texts put a semicolon or a space between fields.
		const name = decodePart(text.slice(Math.max(...[';', ' ', '\n'].map((c) => text.lastIndexOf(c, at))) + 1, at));
		if (/[/?]/.test(name)) return cleanValue(text, place, rules, depth, address);
		const before = text.slice(0, at + 1);
		const raw = text.slice(at + 1);
		const value = decodePart(raw);
		if (!value) return text;
		// On a page such as /verify, "code=482913" isn't a country or a coupon.
		const once = near('once', steps.length - 2, steps.length) && /^(?=.*\d)[\w-]{4,}$/.test(value) ? SOMETIMES.get(name.toLowerCase()) : null;
		const kind = rules.named?.(name) ? 'token' : (fieldKind(name, value) ?? once);
		if (kind) return before + (rules.hide(kind, name, raw) ?? raw);
		rules.stays?.('field', name, value);
		return before + cleanValue(raw, name, rules, depth, address);
	};
	const fields = (text: string) => text.split('&').map(field).join('&');

	if (!located) return fields(address);
	const signIn = user ? (rules.hide('password', 'user:password@', user) ?? user) : user;
	const site = user === undefined ? start : `${start.slice(0, start.indexOf('//') + 2)}${signIn}@${host}`;
	// Fields can follow a semicolon in any step, as in /shop;jsessionid=….
	const clean = path.split('/').map((s, i) => s.split(';').map((part, n) => (n ? field(part) : step(part, i))).join(';')).join('/');
	// Pages that change without loading keep a whole address after the #.
	const hash = /^#!?(?=\/)/.exec(fragment)?.[0];
	const end = hash ? hash + cleanAddress(fragment.slice(hash.length), rules, depth) : fragment && `#${fields(fragment.slice(1))}`;
	return `${site}${clean}${query && `?${fields(query.slice(1))}`}${end}`;
}
