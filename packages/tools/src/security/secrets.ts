/**
 * Names and formats that usually hold a secret, shared by the HAR cleaner and the cURL converter. Both say that
 * matching like this misses secrets: it only knows common names and published token formats.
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

/** What a header, address field or JSON property with this name usually holds. */
export function secretName(name: string): SecretKind | null {
	const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
	if (/cookie/.test(n)) return 'cookie';
	// "tokens" counts usage and "token_type" is just "Bearer".
	if (/^(?:tokentype|tokenizer|passwordless)|tokens$/.test(n)) return null;
	if (/password|passwd|passphrase|passcode|^pwd$|^pass$|^pin$/.test(n)) return 'password';
	if (/^x(?:amz|goog)(?:signature|credential)|signature$|hmac|^sig$|^keypairid$/.test(n)) return 'signature';
	if (/token|^(?:proxy|www)?authorization$|^x?auth$|bearer|jwt|^saml(?:request|response)$|assertion|^sso|ticket$|csrf|xsrf|^nonce$/.test(n)) return 'token';
	if (/api_?key|secret|accesskey|privatekey|subscriptionkey|appkey|authkey|encryptionkey|^credentials?$|functionskey$/.test(n)) return 'key';
	if (/session|^(?:j|php|asp)?sess?id$|^sid$|^connectsid$/.test(n)) return 'session';
	if (/^(?:otp|totp|mfa|mfacode|otpcode|verificationcode|onetimecode|twofactorcode|smscode)$/.test(n)) return 'code';
	return null;
}

/** Names that hold a secret only when the value looks like one: OAuth's `code` is also a country or a coupon. */
const SOMETIMES = new Map<string, SecretKind>([['code', 'code'], ['state', 'token'], ['key', 'key'], ['auth', 'token'], ['id', 'session'], ['hash', 'signature'], ['s', 'signature'], ['t', 'token']]);

/** Some part mixes letters and digits, unlike dates or words and numbers joined with hyphens and slashes. */
export const generated = (text: string) => !/^\d{4}-\d{2}-\d{2}/.test(text) && text.split(/[-_./~%+:,;=]/).some((part) => part.length >= 6 && /\d/.test(part) && /[a-z]/i.test(part));

/** Long and mixed enough to be made by a computer rather than written. */
export const looksRandom = (value: string) => value.length >= 16 && !/[\s"{}<>]|^https?:/i.test(value) && generated(value);

/** What a named value holds, using the value to settle names that could be harmless. */
export function secretField(name: string, value: string): SecretKind | null {
	if (!value) return null;
	const kind = secretName(name);
	if (kind) return kind;
	const maybe = SOMETIMES.get(name.toLowerCase());
	return maybe && looksRandom(value) ? maybe : null;
}

/** Published token formats that stand out in any text. */
const FORMATS: [SecretKind, string][] = [
	['key', '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)'],
	['token', '\\beyJ[\\w-]{8,8000}\\.[\\w-]{2,}(?:\\.[\\w-]*){1,3}'],
	['token', '\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\\w{20,}|glpat-[\\w-]{16,}|npm_[A-Za-z0-9]{30,}|xox[abeoprs]-[\\w-]{10,}|xapp-[\\w-]{10,}|ya29\\.[\\w-]{16,}|bot\\d{6,}:[\\w-]{30,})'],
	['key', '\\b(?:A(?:KIA|SIA)[A-Z0-9]{16}\\b|AIza[\\w-]{35}|[rsp]k_(?:live|test)_\\w{10,}|sk-[\\w-]{20,}|SG\\.[\\w-]{16,}\\.[\\w-]{16,})'],
	// A scheme on its own is a word ("Basic access authentication"), so what follows must look encoded.
	['token', '\\b(?:Bearer|Basic|Token|Digest)\\s+(?=[\\w.~+/=-]*[\\d=._-])[\\w.~+/-]{8,}=*']
];
const FORMAT = new RegExp(FORMATS.map(([, source]) => `(${source})`).join('|'), 'g');

/** `replace` gets each name and value, and returns what goes in the value's place, or null to leave it. */
const replaceNamed = (pattern: RegExp) => (text: string, replace: (name: string, value: string) => string | null) =>
	text.replace(pattern, (whole: string, before: string, name: string, value: string) => {
		const other = replace(name, value);
		return other === null ? whole : before + other;
	});

/** A multipart form as browsers copy it: name="…", perhaps more header lines, a blank line, then the value. */
export const replaceParts = replaceNamed(/(\bname="([^"\r\n]{1,200})"[^\r\n]*\r?\n(?:[^\r\n]+\r?\n){0,10}\r?\n)([\s\S]*?)(?=\r?\n--|$)/g);
/** <Password>…</Password> in XML, with or without a prefix and attributes. */
export const replaceElements = replaceNamed(/(<(?:[\w.-]{1,50}:)?([\w.-]{1,100})(?:\s[^<>]{0,2000})?>)([^<>]{1,20000})(?=<\\*\/)/g);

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
