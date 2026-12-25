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
	signature: uiLabel('Signature'),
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
	['code', /^otp|otp$|^(?:mfa|2fa|tfa|cv[vc]2?)$|(?:verification|verify|otp|mfa|2fa|onetime|twofactor|sms|auth|authorization|confirm|confirmation|activation|invite|invitation|security|access|reset|recovery|login|magic|device|user|backup|oob)code$/]
];
const known = new Map<string, SecretKind | null>();

/** What a header, address field or JSON property with this name usually holds. */
export function secretName(name: string): SecretKind | null {
	let kind = known.get(name);
	if (kind === undefined) {
		const n = name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
		kind = ABOUT.test(n) ? null : (NAMES.find(([, pattern]) => pattern.test(n))?.[0] ?? null);
		// Scripts repeat the same names thousands of times.
		if (known.size > 5000) known.clear();
		known.set(name, kind);
	}
	return kind;
}

/** Names that hold a secret only when the value looks like one: OAuth's `code` is also a country or a coupon. */
const SOMETIMES = new Map<string, SecretKind>([['code', 'code'], ['state', 'token'], ['key', 'key'], ['auth', 'token'], ['id', 'session'], ['hash', 'signature'], ['s', 'signature'], ['t', 'token']]);

const DATE = /^\d{4}-\d{2}(?:-\d{2}|$)/;
/** Hardly any vowels, as in "xkqjzvbn", which isn't a word in any language. Joined words need more proof: "sharedStrings" has few. */
const unspoken = (letters: string, joined: boolean) => letters.replace(/[^aeiouy]/gi, '').length < letters.length / (joined ? 5 : 4) || (!joined && /[^aeiouy]{6}/i.test(letters));
/** How often upper case, lower case and digits take turns. In random text it's every second character, in words every fifth. */
const turns = (text: string) => text.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g)?.length ?? 0;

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
			const letters = !/\d/.test(part);
			const mixed = part.length / n < (part.length < 12 ? 3 : letters ? 3.4 : 4) && n > (near || letters ? 2 : 3);
			const code = near && !letters && part.length >= 6 && /\d{3}/.test(part);
			const joined = !letters && part.length >= 16 && (n > 2 || part === part.toUpperCase());
			const odd = part.length >= (near ? 8 : 16) && unspoken(part.replace(/\d/g, ''), n > 1);
			if (mixed || code || joined || odd) count += part.length;
		}
		// Hyphens and other signs can cut a token into pieces that are too short to judge alone.
		const whole = count < 12 && run.length >= 16 ? run.replace(/[-_+/=]/g, '') : '';
		if (/^[A-Za-z\d]{16,}$/.test(whole) && whole.length / turns(whole) < (count && /[A-Z]/.test(whole) ? 3.2 : 2.5)) count = whole.length;
		most = Math.max(most, count);
	}
	return most;
}

/** Long and mixed enough to be made by a computer rather than written. */
export const looksRandom = (value: string) => value.length >= 16 && !/[\s"{}<>]|^https?:/i.test(value) && randomness(value) >= 12;

/** What a named value holds, using the value to settle names that could be harmless. */
export function secretField(name: string, value: string): SecretKind | null {
	if (!value || /^(?:true|false|null|undefined|![01])$/i.test(value)) return null;
	const kind = secretName(name);
	if (kind) return kind;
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

/** `replace` gets each name and value, and returns what goes in the value's place, or null to leave it. */
const replaceNamed = (pattern: RegExp) => (text: string, replace: (name: string, value: string, before: string) => string | null) =>
	text.replace(pattern, (whole: string, before: string, name: string, value: string) => {
		const other = replace(name, value, before);
		return other === null ? whole : before + other;
	});

/** A multipart form as browsers copy it: name="…", perhaps more header lines, a blank line, then the value. */
export const replaceParts = replaceNamed(/(\bname="([^"\r\n]{1,200})"[^\r\n]*\r?\n(?:[^\r\n]+\r?\n){0,10}\r?\n)([\s\S]*?)(?=\r?\n--|$)/g);
/** <Password>…</Password> in XML, with or without a prefix, attributes and CDATA. */
export const replaceElements = replaceNamed(/(<(?:[\w.-]{1,50}:)?([\w.-]{1,100})(?:\s[^<>]{0,2000})?>(?:<!\[CDATA\[)?)((?<=\[)[\s\S]{1,4000}?(?=\]\]>)|[^<>]{1,20000}(?=<\\*\/))/g);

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
	// Fields inside this one are judged one by one. A form's boundary is random, but not secret.
	return kind ?? (value.length >= 20 && looksRandom(value) && !/^[\w.-]{1,40}=[^=]/.test(value) && name !== 'boundary' ? 'token' : null);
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
		const after = !!rules.named?.(place) || near('once', i - 3, i) || near('keyed', i - 3, i) || (i < 4 && /hook/i.test(host));
		const close = after || near('once', i + 1, i + 2) || ONCE.test(text) || KEYED.test(text);
		const others = name.replace(UUID, '');
		const id = others !== name || DATED_ID.test(name);
		const random = randomness(others, close);
		const long = random >= 12 && others.length >= 20 && (random >= 20 || random > others.length / 2) && !DATED_ID.test(name);
		const digits = near('once', i - 2, i) ? /^\d[\d -]{2,8}\d$/.test(name) : ONCE.test(text) && /[-_.:](?!(?:19|20)\d\d$)\d{4,10}$/.test(name);
		const version = PROGRAM.test(text) || (near('build', i - 2, i) && !after);
		const code = media ? after && long : (long && !loaded) || (close && (id || random >= 4)) || (digits && !DATE.test(name));
		const format = secretFormat(text);
		if (format || (code && !version)) {
			// Words before a code stay, as in "private-…" or "summer-sale-…", and so does the kind of file.
			const words = format || /^\d[\d -]*$/.test(name) ? '' : raw.slice(0, codeStart(raw));
			const hidden = rules.hide(format ?? (near('keyed', i - 3, i) ? 'token' : 'code'), place, raw.slice(words.length, raw.length - end.length));
			return hidden === null ? raw : words + hidden + end;
		}
		if ((id || random >= 12) && !version && !media) rules.stays?.('path', place, text);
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
