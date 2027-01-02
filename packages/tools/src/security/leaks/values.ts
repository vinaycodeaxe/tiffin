/** What a value looks like: a real secret, or what stands in its place in examples, templates and programs. */
import { looksRandom, randomness, secretName } from '../secrets';

/** How mixed the signs of a text are, in bits for each sign. */
export function entropy(text: string): number {
	const counts = new Map<string, number>();
	for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1);
	let sum = 0;
	for (const n of counts.values()) sum -= (n / text.length) * Math.log2(n / text.length);
	return sum;
}

/** The value comes from somewhere else: ${DB_PASSWORD}, $1, {{ token }}, process.env.KEY, <password>, ENC(…), /run/secrets/key. */
const ELSEWHERE = /^(?:\$(?:[{(]|\d*$|[a-z_]\w*(?:$|[-[.:/(]))|%\w+%|%[sdvqr(](?:\W|$)|@\w+@|\{.*\}\W*$|\[.*\]\W*$|&\w+;|!(?:ref|sub|getatt|join|select|importvalue|findinmap|if|vault|secret|env|file|include|reference)\b|\/[\w.-]+\/|\.\.?\/|~\/|[a-z]:\\|\\\\)|[$#]\{[^}]*\}|\{\{|<%|<[\w .,:$/|?&-]+>|%\(\w+\)|\$\([^)]*\)|^(?:https?|file|arn|op|ssm|vault|kv|keyring|ref\+\w+|gs|s3):|^(?:env|config|secrets?|settings|process|os|data|var|local|self|this|args?|params?|props|options|req(?:uest)?|res(?:ponse)?|ctx|context|vars|inputs|github|steps|needs)[.[(]|getenv|environ|^(?:enc|env|decrypt|encrypted|base64|lookup|file|read|get|fetch|load|require|import|function|return|await|async|new|typeof)\b[ ([]|^\w+\(.*\)$|_(?:PASSWORD|SECRET|TOKEN|KEY|HERE)$|%[sdvqr](?![\w%])/i;
/** A variable in a text: $PASSWORD, $password, $dbPassword. */
const VARIABLE = /\$\{?(?:[A-Z_]{4,}|[a-z_]{4,}|[a-z]+[A-Z][a-z]{3,})/;
/** People write these where a secret goes: changeme, your-api-key, xxxx, 1234567890, test, example. */
const INSTEAD = /x{4,}|\*{3,}|\.{3}|…|([^A])\1{5,}|(?:0?123456789|9876543210|abcdefgh|qwerty)|change[-_ ]?(?:me|it|this)|replace|insert|(?:^|[-_ ])(?:your|my|some|any|the)[-_ ]|(?:^|[^a-z])(?:your|enter)|example|sample|placeholder|dummy|fake|foobar|redacted|removed|hidden|masked|censored|todo|fixme|lorem|ipsum|p[a@4]ss?w[o0]rd$|not[-_ ](?:a|the|real|set|used|needed|required)|undefined|goes[-_ ]?here|[-_ ]here$|deadbeef|^(?:test|tests|testing|demo|secret|password|passwd|pass|pwd|token|key|api[-_ ]?key|admin|root|user|username|guest|default|string|text|none|null|nil|true|false|empty|value|optional|required|basic|bearer|foo|bar|baz|qux|abc|blah|temp|tmp|unknown|n\/a)[\d!.]{0,4}$/i;
const TEST = /(?:^|[^a-z])(?:test(?:ing|ed|er|s)?|mock(?:ed)?|stub|demo)(?![a-z])/i;
/** The same from elsewhere, in a value where signs such as $ and { mean nothing by themselves. */
const TEMPLATE = /^(?:\$\(|%\()|[$#]\{ ?[a-z_][\w.]{2,}(?::?-.*)? ?\}|\{\{.*\}\}|<%.*%>|^[a-z][a-z\d+.-]*:\/\//i;

/** It only stands for a secret. */
export const isInvented = (value: string) => INSTEAD.test(value);
export const isPlaceholder = (value: string) => ELSEWHERE.test(value) || VARIABLE.test(value) || INSTEAD.test(value);

/** Words, perhaps joined, as in a label, the name of a variable or a class. But not with many different signs. */
const WORDS = /^[\p{L}\p{M}\p{P}_ ]+$/u;
const isWords = (value: string) => WORDS.test(value) && new Set(value.match(/[!@#%&*()[\]{}?;\\]/g)).size < 3;
/** Names in a program: LAST_LOGIN_0, django.contrib.auth.hashers.Argon2PasswordHasher. */
const NAMED = /^[A-Za-z]+(?:[_-][A-Za-z]+)+[_-]?\d{0,2}$|^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*){2,}$|^[a-z]\w*\.[a-z_]{3,}$/;
/** Weak, but people really use these. */
const WEAK = /^(?:admin|root|pass|password|passwd|user|welcome|qwerty|letmein|secret|guest|master|manager|login|postgres|mysql|oracle)[-_@.]?\d{3,8}[!@#$.]?$/i;
/** get_password(1), form["pw1"]: what a program does to get one. */
const CALL = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(.*\)|\[.*\])$/;
/** Rules for passwords, and other patterns. */
const PATTERN = /^\^.*\$$|\(\?[=!:]|\\[dwsb]|\[[a-z]-[a-z]|^[#.][\w-]+(?:[ >+~.#[][\w .>#+~:[\]="'()-]*)?$/i;
/** Encrypted or hashed already: OpenSSL, Fernet, and the forms in which programs keep passwords. */
const LOCKED = /^(?:U2FsdGVkX1|gAAAAA|pbkdf2|scram-|(?:md5|sha\d+|argon2\w*|bcrypt\w*|scrypt)\$|\{[A-Za-z][\w-]{2,}\}|\$\w+\$|enc[\[(])/i;
/** Keys that are made to be seen, by their own form. */
const SEEN = /^(?:phc_|pk[_.-]|pub[_-]|pubkey-|\w+_pub(?:lic|lishable)?_|sb_publishable_|FLWPUBK|dvc_(?:client|mobile)|NRJS-|Iv\d\.|G-[A-Z\d]+$|UA-\d|GTM-|ca-pub-|(?:AC|SK|AP|PN|CA|SM|MG)[\da-f]{32}$|0x[\dA-Fa-f]{40}$)/;
/** Dates, versions, sizes, colours, and the names of algorithms or files. */
const ORDINARY = /^(?:\d{4}-\d\d-\d\d.*|[~^<>=]{0,2}v?\d+(?:\.\d+)+(?:[-+.]\w+)*|\d+(?:px|em|rem|ms|s|%|kb|mb|gb)|#?[\da-f]{3,8}|(?:rsa|aes|sha|md|hmac|hs|rs|es|ps|ed|ecdsa|secp|utf|iso|base|bcrypt|argon|pbkdf)[-_]?\d+[\w-]{0,24}|x(?:25519|448|509)[\w-]{0,24}|[\w./-]+\.(?:pem|key|crt|cer|p12|pfx|jks|json|ya?ml|js|ts|tsx|jsx|py|rb|php|html?|css|txt|md|png|svg|xml|sql|sh|env|conf|ini|log|java|go|cs|vue))$/i;

const CIPHER = /(?:^|[-_/])(?:AES|3?DES|RSA|SHA|CAMELLIA|ARIA|X?CHACHA20|X?SALSA20|SM4|PBE|PBES\d|PBKDF|HMAC|ECDH|ECDSA)(?:(?=[-_/\d]|$)|[A-Z][a-z])/;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const plain = (text: string) => text.toLowerCase().replace(/[^a-z\d]/g, '');

/** How sure it is that this is a password that somebody uses: 2, 1 or 0. Words alone could be a label. */
export function passwordWeight(name: string, text: string): 0 | 1 | 2 {
	const value = text.replace(/(?:\\[nrt])+$/, '');
	if (WEAK.test(value)) return 1;
	if (UUID.test(value)) return 0;
	if (value.length < 6 || value.length > 200 || /\s/.test(value) || isPlaceholder(value) || CALL.test(value) || TEST.test(value) || PATTERN.test(value) || ORDINARY.test(value) || LOCKED.test(value) || CIPHER.test(value)) return 0;
	// "password": "user_password2" is the name of a field again.
	if (isWords(value) || NAMED.test(value) || (plain(value).length > 3 && (plain(name).includes(plain(value)) || /^[\w.$-]*(?:password|passwd|secret|token)[\w.$-]*$/i.test(value)) && !/[!@#%^&*+=?]/.test(value) && !looksRandom(value))) return 0;
	const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((kind) => kind.test(value)).length;
	return value.length >= 8 && (kinds > 2 || looksRandom(value)) ? 2 : 1;
}

const count = (value: string, signs: RegExp) => value.match(signs)?.length ?? 0;
/** As Django and WordPress make their keys: letters, digits and all kinds of signs in no order. Sentences have few signs and many spaces. */
const isMixed = (value: string) =>
	value.length >= 40 && value.length <= 200 && /[a-z]/.test(value) && /\d/.test(value) && count(value, /[^\w\s./:'"-]/g) >= Math.max(4, value.length / 20) && count(value, /\s/g) * 10 <= value.length &&
	entropy(value) > 4 && !isInvented(value) && !TEMPLATE.test(value) && !LOCKED.test(value) && !/^\^.*\$$|\(\?[=!:]|\\[dwsb]|\s(?:&&|\|\|)\s/.test(value);

/** How sure it is that this is a key or token: 2, 1 or 0. It has to look as if a computer made it. */
export function keyWeight(value: string): 0 | 1 | 2 {
	if (isMixed(value)) return 2;
	if (value.length < 16 || value.length > 2000 || !/^[\w+/=.~:!@#$%^&*|-]+$/.test(value) || isPlaceholder(value) || NAMED.test(value) || ORDINARY.test(value) || LOCKED.test(value) || SEEN.test(value) || CIPHER.test(value) || /^sha\d+-/.test(value)) return 0;
	if (UUID.test(value)) return entropy(value) > 2.8 ? 1 : 0;
	if (randomness(value, true) < 12 || entropy(value) < 3) return 0;
	return randomness(value) >= 16 ? 2 : 1;
}

/** Words at the end of a name that say it's about a secret, or isn't one: tokenType, api_key_id, passwordField, keyboard. */
const ABOUT = new Set(
	`id ids uuid guid type types name names file files filename path paths dir url urls uri link size length len count counter index field fields column label labels title prefix suffix header headers param params parameter
	expiry expires expiration ttl timeout age date time at algorithm alg version endpoint host store storage ring pair pairs board words code codes event events listener handler callback press pressed down up
	input output form page view screen button icon hint policy rule rules pattern regex regexp format validator validation strength error message text help description placeholder status state valid required enabled
	supported changed reset hash digest fingerprint checksum thumbprint integrity class component service manager provider factory builder parser generator response request result results info data meta metadata
	scope scopes audience issuer owner map dict list set array cache bucket table row group item items object entity model schema config settings options option mode method`.split(/\s+/)
);
/** Keys and tokens that anybody may see, or that are only good for one page. */
const HARMLESS = /public|publish|pub_?key|anon|csrf|xsrf|nonce(?!_(?:key|salt)$)|captcha|site_?key|(?:page|paging|next|prev|previous|continu\w*|cancel\w*|cursor|sync|resume|start|end|syntax|lexer|parse|design|color|theme|mention|special)[-_.]?tokens?$|(?:primary|foreign|partition|sort|cache|bucket|object|row|group|index|item|composite|query|lookup|idempotency|dedup\w*|translation|i18n|storage|config|option|state|map|dict|route|event|shortcut|hot|host|known|react|unique|natural|surrogate|data|json|registry|tab|menu)[-_.]?keys?$/i;
/** More names of secrets in programs and settings than those in what a browser sends. */
const SECRET = /(?:^|[-_.])(?:app|master|private|secret|encryption|encrypt|cipher|crypto|crypt|hash|jwt|cookie|session|admin|service|license|licence|storage|signing|webhook|root|shared|aes|hmac|deploy|write|read|nonce|logged_in)[-_.]?(?:key|salt|secret)$|(?:^|[-_.])(?:salt|creds?|credentials?|psw|pw)$|secret(?!ar)/i;
const cached = new Map<string, 'password' | 'key' | null>();
/** Whether something with this name is a password, a key or token, or neither. */
export function nameKind(name: string): 'password' | 'key' | null {
	let kind = cached.get(name);
	if (kind === undefined) {
		const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
		const found = !words.length || ABOUT.has(words.at(-1)!) || HARMLESS.test(name) ? null : secretName(name);
		kind = found === 'password' || (!HARMLESS.test(name) && /^(?:pw|psw|pass|pwd)$/.test(words.at(-1) ?? '')) ? 'password' : found === 'key' || found === 'token' ? 'key' : null;
		if (!kind && words.length && !ABOUT.has(words.at(-1)!) && !HARMLESS.test(name) && SECRET.test(name)) kind = 'key';
		if (cached.size > 20_000) cached.clear();
		cached.set(name, kind);
	}
	return kind;
}
