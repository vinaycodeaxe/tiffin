/**
 * Reads links without opening them: where each one really goes, and what in it is meant to deceive. Pure: it only ever works
 * with the text. The tool's texts never call a link safe, as nothing in a link could show that.
 */
import { parse as splitHost } from 'tldts';
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { decodeEntities } from '../lib/entities';
import { refang } from './defang';
import { cheapEndings, knownSites, officialWords, openHosts, shorteners, type KnownSite } from './known-sites';
import { LOOKALIKES } from './lookalike-letters';
import { paymentIn, type PaymentRequest } from './payment-link';

export { CHECKED } from './known-sites';

export interface Sign {
	/** Whether it speaks against the link, or is only good to know. */
	isWarning: boolean;
	title: UiMessage;
	text: UiMessage;
}
export interface CheckedLink {
	kind: 'site' | 'payment' | 'app' | 'code';
	/** As it was written, with what can't be seen spelled out. */
	written: string;
	/** What stands before and after the part that counts. */
	before: string;
	domain: string;
	after: string;
	/** The part that counts as computers write it, where that's different. */
	ascii: string;
	/** Sites that only pass people on to it. */
	through: string[];
	signs: Sign[];
	payment?: PaymentRequest;
	/** Further addresses in the message that go to the same place with the same signs. */
	others: string[];
}

/** Longer messages are cut. Nobody gets one by SMS or chat, and mails are shorter, too. */
export const MESSAGE_LIMIT = 200_000;
/** Enough to look through. */
export const LINK_LIMIT = 50;
/** How many a message can have in all, how long one of them can be, and a name in the internet. */
const [MOST, LONGEST, LONGEST_NAME] = [1000, 8000, 253];

// ── Letters ────────────────────────────────────────────────────────────────

const ordinary = new Map(Object.entries(LOOKALIKES).flatMap(([like, letters]) => [...letters].map((letter) => [letter, like] as const)));
/** What takes no room, or turns the direction of the text: nobody sees it. */
const HIDDEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e007f}]/gu;
const codeOf = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
/** Alphabets with such letters, by the codes that Intl.DisplayNames knows their names for. */
const SCRIPTS = Object.entries({ Cyrl: 'Cyrillic', Grek: 'Greek', Armn: 'Armenian', Cher: 'Cherokee', Geor: 'Georgian', Copt: 'Coptic', Latn: 'Latin', Hebr: 'Hebrew', Arab: 'Arabic', Lisu: 'Lisu' }).map(([code, name]) => [code, new RegExp(`\\p{Script=${name}}`, 'u')] as const);
/** "а, е (Cyrillic)". `nameOf` says an alphabet's name in the reader's language. */
function byAlphabet(letters: string[], nameOf: (script: string) => string): string {
	const groups = new Map<string, string[]>();
	for (const letter of letters) {
		const script = SCRIPTS.find(([, all]) => all.test(letter))?.[0] ?? '';
		groups.set(script, [...(groups.get(script) ?? []), letter]);
	}
	return [...groups].map(([script, all]) => `${all.join(', ')}${script && ` (${nameOf(script)})`}`).join(', ');
}

/** A name in ordinary letters, as it looks at first glance. */
const plain = (name: string) => [...name.normalize('NFKD').toLowerCase()].map((c) => ordinary.get(c) ?? c).join('').replace(/\p{M}/gu, '');
/** The same with what people mix up made one: rn and m, 0 and o, 1, i and l. */
const glance = (name: string) =>
	plain(name).replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/[1i|!]/g, 'l').replace(/0/g, 'o').replace(/5/g, 's').replace(/3/g, 'e').replace(/4/g, 'a').replace(/8/g, 'b');

/** Punycode (RFC 3492): "xn--pple-43d" is "аpple" with a Cyrillic а. Browsers offer no way to read it. */
function fromPunycode(label: string): string {
	if (!/^xn--/i.test(label)) return label;
	const text = label.slice(4);
	const split = text.lastIndexOf('-');
	const out = [...text.slice(0, Math.max(0, split))];
	let [n, i, bias] = [128, 0, 72];
	for (let at = split + 1, isFirst = true; at < text.length; isFirst = false) {
		const before = i;
		for (let w = 1, k = 36; ; k += 36) {
			const c = text.charCodeAt(at++) | 32;
			const digit = c >= 97 && c <= 122 ? c - 97 : c >= 48 && c <= 57 ? c - 22 : 36;
			if (digit > 35 || i > 2 ** 31) return label;
			i += digit * w;
			const t = Math.min(26, Math.max(1, k - bias));
			if (digit < t) break;
			w *= 36 - t;
		}
		let delta = Math.floor((i - before) / (isFirst ? 700 : 2));
		delta += Math.floor(delta / (out.length + 1));
		let k = 0;
		for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
		bias = k + Math.floor((36 * delta) / (delta + 38));
		n += Math.floor(i / (out.length + 1));
		i %= out.length + 1;
		if (n > 0x10ffff) return label;
		out.splice(i++, 0, String.fromCodePoint(n));
	}
	return out.join('');
}
export const readableHost = (host: string) => host.split('.').map(fromPunycode).join('.');

// ── Known names ────────────────────────────────────────────────────────────

/** Whether one letter is wrong, missing or too many, or two are swapped. Not the first one: nobody reads over that. */
function isOneOff(a: string, b: string): boolean {
	if (a === b || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
	let from = 1;
	while (from < a.length && a[from] === b[from]) from++;
	let end = 0;
	while (end < Math.min(a.length, b.length) - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
	const [restA, restB] = [a.slice(from, a.length - end), b.slice(from, b.length - end)];
	return (restA.length <= 1 && restB.length <= 1) || (restA.length === 2 && restA[0] === restB[1] && restA[1] === restB[0]);
}

interface Name {
	site: KnownSite;
	word: string;
	isAlone: boolean;
}
const words = (list?: string) => list?.split(' ').filter(Boolean) ?? [];
/** Longer names first: what's nearly "kotakbank" is that, and not only "kotak". */
const names: Name[] = knownSites
	.flatMap((site) => [...words(site.words).map((word) => ({ site, word, isAlone: false })), ...words(site.alone).map((word) => ({ site, word, isAlone: true }))])
	.sort((a, b) => b.word.length - a.word.length);
const own = new Map(knownSites.flatMap((site) => [site.at, ...words(site.also)].map((domain) => [domain, site] as const)));

/** The complete ones, without endings and names that stand for every country. */
const addresses = [...own.keys()].filter((one) => !one.startsWith('.') && !one.endsWith('*'));

/** Whose address this is, if it's one of those we know. */
function ownerOf(domain: string): KnownSite | undefined {
	const [label = '', ...ending] = domain.split('.');
	const last = ending.at(-1) ?? '';
	// Some have their name in every country.
	const isCountry = last.length === 2 && (ending.length === 1 || /^(?:co|com|net|org)$/.test(ending[0]!));
	return own.get(domain) ?? own.get(`.${last}`) ?? (isCountry ? own.get(`${label}.*`) : undefined);
}

type Likeness = 'same' | 'inside' | 'nearly';
/** Which known name a part of an address has, or nearly has. */
function knownIn(label: string, isStrict = false): { site: KnownSite; how: Likeness } | undefined {
	const shown = label.normalize('NFC').toLowerCase().replace(/^www\d?-?(?=.{3})/, '');
	const whole = shown.replace(/[-_]/g, '');
	const parts = [whole, ...shown.split(/[-_]/).map((part) => part.replace(/^\d+|\d+$/g, ''))];
	const isReal = (site: KnownSite) => parts.some((part) => words(site.not).includes(part));
	for (const { site, word } of names) if (whole === word) return { site, how: 'same' };
	for (const { site, word, isAlone } of names) if (!isReal(site) && (isAlone ? parts.includes(word) : whole.includes(word))) return { site, how: 'inside' };
	const looks = parts.map(glance);
	const letters = parts.map(plain);
	for (const { site, word, isAlone } of names) {
		const look = glance(word);
		const isAlike = word.length > 3 && (looks.includes(look) || (!isAlone && word.length > 5 && looks[0]!.includes(look)));
		const isOff = !isStrict && word.length > 4 && letters.some((part) => part.length > 4 && isOneOff(part, word));
		if ((isAlike || isOff) && !isReal(site)) return { site, how: 'nearly' };
	}
	return undefined;
}

/** Only banks and only public bodies get an address with one of these endings. */
const RESERVED = /(?:^|\.)(bank\.in|gov\.in|nic\.in|mil\.in)$/;
/** In other countries, too. Nobody can register a known name there just like that. */
const IS_OFFICIAL = /(?:^|\.)(?:gov|mil|edu|bank)(?:\.[a-z]{2})?$|\.(?:gob|gouv|gv|govt|go|ac)\.[a-z]{2}$/;

function signsOfName(host: string, domain: string, front: string, path: string): Sign[] {
	if (ownerOf(domain) || RESERVED.test(domain) || IS_OFFICIAL.test(domain)) return [];
	const shown = readableHost(domain);
	const warn = (site: KnownSite, text: UiMessage): Sign[] => [{ isWarning: true, title: phrase(uiLabel('Looks like {name}'), { name: site.name }), text: phrase(text, { name: site.name, address: site.at, domain: shown }) }];
	const like = knownIn(shown.split('.')[0]!);
	const found = like && !words(like.site.not).includes(domain) ? like : undefined;
	if (found?.how === 'same') return warn(found.site, uiLabel('{name} is at {address}, not at {domain}. Anybody can register the same name with another ending.'));
	if (found?.how === 'inside') return warn(found.site, uiLabel('{name} is at {address}. Anybody can register an address that has the name in it, such as {domain}.'));
	if (found) return warn(found.site, uiLabel('At first glance it reads like {name}, but some letters are different. {name} is at {address}.'));
	// A whole address in front, such as sbi.co.in, or only a name.
	const whole = addresses.find((one) => `.${front}.`.includes(`.${one}.`));
	const inFront = (whole && own.get(whole)) ?? readableHost(front).split('.').reverse().map((part) => knownIn(part, true)).find((one) => one)?.site;
	if (inFront) return warn(inFront, uiLabel('{name} is at {address}. This link belongs to {domain}, and its owner can put any name in front.'));
	const behind = addresses.find((one) => path.includes(one) && new RegExp(`(?:^|[^a-z0-9.-])(?:www\\.)?${one.replaceAll('.', '\\.')}(?![a-z0-9.-])`).test(path));
	if (behind && !host.includes(behind)) return warn(own.get(behind)!, uiLabel('{name} is at {address}. After {domain}, the name is only part of the page’s own address.'));
	return [];
}

// ── The address ────────────────────────────────────────────────────────────

/** What installs or runs something when it's opened. */
const RUNS = /\.(apk|xapk|apks|apkm|exe|msi|msix|appx|scr|pif|bat|cmd|ps1|vbs|vbe|wsf|hta|jar|lnk|reg|dmg|pkg|deb|rpm|iso|img|vhd|docm|xlsm|pptm|mobileconfig)$/i;
/** Sites that only pass people on, such as from a search result, and where they keep the address. */
const PASSES: [host: RegExp, path: RegExp, keys: string[]][] = [
	[/^(?:www\.)?google\.[a-z.]+$/, /^\/url$/, ['q', 'url']],
	[/^(?:lm?|l)\.(?:facebook|instagram|messenger|threads)\.(?:com|net)$/, /^/, ['u']],
	[/\.safelinks\.protection\.outlook\.com$/, /^/, ['url']],
	[/^(?:www\.)?youtube\.com$/, /^\/redirect$/, ['q']],
	[/^(?:www\.)?linkedin\.com$/, /^\/(?:redir|safety)\//, ['url']],
	[/^(?:slack-redir\.net|steamcommunity\.com|out\.reddit\.com|t\.umblr\.com|translate\.google\.com)$/, /^\/(?:link|linkfilter\/?|redirect|translate)?$/, ['url', 'u', 'z']]
];

const decoded = (text: string) => {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
};
/** A complete address in a value, also one that was encoded twice or in Base64. */
function addressIn(value: string): string | undefined {
	let text = value;
	for (let i = 0; i < 3; i++) {
		if (/^(?:https?:)?[\\/]{2}[^\\/\s]/i.test(text)) return text.replace(/^[\\/]{2}/, 'https://');
		const next = decoded(text);
		if (next === text) break;
		text = next;
	}
	if (/^(?:a1)?aHR0c[\w+/=-]{8,}$/.test(text))
		try {
			return addressIn(atob(text.replace(/^a1/, '').replace(/-/g, '+').replace(/_/g, '/')));
		} catch {
			return undefined;
		}
	return undefined;
}
/** Another address inside this one, and whether this site does nothing but pass people on to it. */
function innerLink(url: URL): { link: string; isPassed: boolean } | undefined {
	const host = url.hostname;
	// Two services that mail programs put in front of every link spell it in their own way.
	const defence = /^\/v3\/__(.+?)__;/.exec(url.pathname)?.[1];
	if (host === 'urldefense.com' && defence) return { link: decoded(defence).replace(/^(https?:)\/(?!\/)/, '$1//'), isPassed: true };
	if (host === 'urldefense.proofpoint.com') return { link: decoded((url.searchParams.get('u') ?? '').replace(/-/g, '%').replace(/_/g, '/')), isPassed: true };
	const amp = /^(?:www\.)?google\.[a-z.]+$/.test(host) && /^\/amp\/(s\/)?(.+)/.exec(url.pathname);
	if (amp) return { link: `http${amp[1] ? 's' : ''}://${amp[2]}`, isPassed: true };
	for (const [hosts, paths, keys] of PASSES) {
		if (!hosts.test(host) || !paths.test(url.pathname)) continue;
		const link = keys.map((key) => url.searchParams.get(key)).find((value) => value && /[.:]/.test(value));
		if (link) return { link: addressIn(link) ?? `https://${link}`, isPassed: true };
	}
	const values = [...url.searchParams.values(), url.search.slice(1), url.hash.slice(1), ...new URLSearchParams(url.hash.slice(1)).values()];
	const link = values.map(addressIn).find((value) => value) ?? /https?:\/{1,2}[^/].*/i.exec(decoded(url.pathname))?.[0].replace(/^(https?:)\/(?!\/)/i, '$1//');
	return link ? { link, isPassed: false } : undefined;
}

const ANYBODY = [uiLabel('A page that anybody can make'), uiLabel('{service} gives everybody a page within minutes, under any name. Never type a password or card number into it.')] as const;
const DISGUISED = [uiLabel('An address in disguise'), uiLabel('{written} is another way to write {address}. Nobody writes an address like this without a reason.')] as const;

/** A device in somebody's own network, or the device itself. */
const isPrivate = (ip: string) => /^(?:10|127|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))\./.test(ip) || /^\[(?:::1|f[cd]|fe80)/i.test(ip);

/** How an address was written before the browser tidied it up: sign-in name, and the site without its port. */
function asWritten(link: string): { user: string; host: string } {
	const whole = /^[a-z][a-z\d+.-]*:[\\/]*([^\\/?#]*)/i.exec(link)?.[1] ?? '';
	const at = whole.lastIndexOf('@');
	return { user: at < 0 ? '' : whole.slice(0, at), host: whole.slice(at + 1).replace(/:\d*$/, '') };
}

/** Everything about one address. `hasScheme`: http or https was written, and not only added here. */
function checkSite(link: string, written: string, hasScheme: boolean, deep: number, nameOf: (script: string) => string): CheckedLink | undefined {
	const url = URL.parse(link);
	if (!url?.hostname || url.hostname.length > LONGEST_NAME) return undefined;
	const host = url.hostname.replace(/\.$/, '');
	const { domain: registered, isPrivate: isShared, publicSuffix, isIp } = splitHost(host, { allowPrivateDomains: true, validateHostname: false });
	const domain = registered ?? host;
	const front = host.slice(0, -domain.length).replace(/\.$/, '');
	const shown = readableHost(domain);
	const { user, host: typed } = asWritten(link);
	const signs: Sign[] = [];
	const add = (isWarning: boolean, title: UiMessage, text: UiMessage, values?: Parameters<typeof phrase>[1]) => signs.push({ isWarning, title, text: values ? phrase(text, values) : text });

	const inner = deep < 4 ? innerLink(url) : undefined;
	const next = inner && checkSite(inner.link, inner.link, true, deep + 1, nameOf);
	if (next && inner.isPassed) return { ...next, written, through: [shown, ...next.through] };

	if (user) add(true, uiLabel('A name before an @'), uiLabel('The browser takes everything before the @ for a sign-in name and goes to {domain}.'), { domain: shown });
	const hidden = [...new Set(link.match(HIDDEN))];
	if (hidden.length) add(true, uiLabel('Characters that can’t be seen'), uiLabel('Hidden in the link: {codes}. Nobody needs them in an address.'), { codes: hidden.map(codeOf).join(', ') });
	const visible = typed.replace(HIDDEN, '').replace(/\.$/, '');
	if (isIp) {
		if (visible.toLowerCase() !== host) add(true, ...DISGUISED, { written: visible.slice(0, 80), address: host });
		if (visible.toLowerCase() === host && !isPrivate(host)) add(true, uiLabel('Numbers instead of a name'), uiLabel('Banks, shops and public bodies have a name in their address, not just numbers.'));
	} else {
		const typedName = decoded(visible).normalize('NFC').toLowerCase();
		const foreign = [...new Set([...readableHost(host)].filter((c) => c > '\x7f' && ordinary.has(c)))];
		const isMixed = readableHost(host).split('.').some((label) => foreign.some((c) => label.includes(c)) && (/[a-z]/.test(label) || /^[\x00-\x7f]+$/.test(plain(label))));
		if (foreign.length && isMixed) add(true, uiLabel('Letters from another alphabet'), uiLabel('These only look like ordinary letters: {letters}. For the browser, it’s another address: {real}.'), { letters: byAlphabet(foreign, nameOf), real: host });
		else if (/%/.test(visible) || (typedName !== readableHost(host).normalize('NFC') && typedName !== host)) add(true, ...DISGUISED, { written: visible.slice(0, 80), address: readableHost(host) });
		signs.push(...signsOfName(host, domain, front, decoded(url.pathname + url.search).toLowerCase()));
	}

	if (!isIp && !signs.length && !RESERVED.test(domain) && !IS_OFFICIAL.test(domain)) {
		const parts = shown.split('.')[0]!.split('-');
		const reassuring = parts.length > 1 ? parts.filter((part) => officialWords.has(part)) : [];
		if (reassuring.length) add(true, uiLabel('Words that sound official'), uiLabel('Words such as “{words}” in an address prove nothing. Anybody can register them.'), { words: reassuring.join(', ') });
	}
	const ending = [...cheapEndings].find((one) => domain.endsWith(`.${one}`));
	if (ending && !ownerOf(domain)) add(true, uiLabel('An ending with many false pages'), uiLabel('Among reported links, .{ending} is far more common than among well-known sites. That alone proves nothing.'), { ending });
	if (shorteners.has(host) || shorteners.has(domain)) add(true, uiLabel('A shortened link'), uiLabel('{domain} hides where it goes. Ask the sender for the whole address.'), { domain: shown });
	else if (openHosts.has(host.replace(/^www\./, '')) || openHosts.has(domain)) add(true, ...ANYBODY, { service: host.replace(/^www\./, '') });
	else if (isShared && publicSuffix && host !== publicSuffix) add(true, ...ANYBODY, { service: publicSuffix });
	if (next && next.domain !== shown) add(true, uiLabel('Another link inside it'), uiLabel('From {domain}, you can be sent on to {other}.'), { domain: shown, other: next.domain });
	const file = RUNS.exec(decoded(url.pathname).replace(/\/$/, ''))?.[1] ?? [...url.searchParams.values()].map((value) => RUNS.exec(value)?.[1]).find((value) => value);
	if (file) add(true, uiLabel('It downloads a program'), /^(?:x?apk[sm]?)$/i.test(file) ? uiLabel('This is an Android app from outside the Play Store. Fake wedding invitations, traffic fines and bank apps arrive like this. Don’t install it.') : uiLabel('A file ending in .{ending} can install a program or change settings. Don’t open it if you didn’t ask for it.'), { ending: file.toLowerCase() });
	const parts = front.split('.').filter((part) => part && part !== 'www').length;
	if (parts > 3) add(true, uiLabel('Many subdomains'), uiLabel('There are {count} names in front of {domain}. They draw attention away from the part that counts.'), { count: parts, domain: shown });
	if (url.port && !isPrivate(host)) add(true, uiLabel('An unusual port'), uiLabel('{port} after the address is the port of a technical service. Ordinary websites don’t show one.'), { port: `:${url.port}` });
	if (hasScheme && url.protocol === 'http:' && !isPrivate(host)) add(true, uiLabel('Not encrypted'), uiLabel('It starts with http, not https. Others on the way can read what you type there.'));
	const chat = /^(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|t\.me|telegram\.me|m\.me)$/.test(host);
	if (chat) add(false, uiLabel('A chat, not a website'), uiLabel('It opens a chat or group. Anybody can have one, and no bank or public body settles anything there.'));
	const reserved = RESERVED.exec(domain)?.[1];
	if (reserved) add(false, uiLabel('A reserved ending'), reserved === 'bank.in' ? uiLabel('Only banks in India get an address that ends in .bank.in.') : uiLabel('Only public bodies in India get an address that ends in .{ending}.'), { ending: reserved });

	const name = `${url.protocol}//${user && `${url.username}${url.password && `:${url.password}`}@`}${front && `${readableHost(front)}.`}`;
	const after = `${url.port && `:${url.port}`}${url.pathname === '/' && !url.search && !url.hash ? '' : url.pathname}${url.search}${url.hash}`;
	return { kind: 'site', written, before: hasScheme ? name : name.replace(/^https:\/\//, ''), domain: shown, after, ascii: shown === domain ? '' : domain, through: [], signs, others: [] };
}

/** Checks one link, as it stands in a message or a QR code. `text`: what the message showed in its place. */
export function checkLink(link: string, text = '', nameOf = (script: string) => script): CheckedLink | undefined {
	const trimmed = link.trim();
	const written = trimmed.replace(HIDDEN, (c) => `[${codeOf(c)}]`);
	const empty = { written, before: '', domain: '', after: '', ascii: '', through: [], signs: [] as Sign[], others: [] };
	const payment = paymentIn(trimmed);
	if (payment) return { ...empty, kind: 'payment', payment };
	const scheme = /^\s*([a-z][a-z\d+.-]*):/i.exec(trimmed.replace(HIDDEN, ''))?.[1]?.toLowerCase() ?? '';
	if (/^(?:javascript|data|vbscript)$/.test(scheme))
		return { ...empty, kind: 'code', signs: [{ isWarning: true, title: uiLabel('A program, not an address'), text: uiLabel('It runs in the page that’s open, or makes a page of its own. Never paste it into the address bar.') }] };
	const isWeb = /^(?:https?|ftp)$/.test(scheme);
	// "example.com:8080" and "localhost:3000" look as if they had a scheme.
	if (scheme && !isWeb && !/^[a-z\d.-]+:\d+(?:[/?#]|$)/i.test(trimmed))
		return { ...empty, kind: 'app', domain: scheme, signs: [{ isWarning: false, title: uiLabel('It opens an app'), text: phrase(uiLabel('“{scheme}” isn’t a website. It asks an app on your device to do something.'), { scheme }) }] };
	const site = checkSite(isWeb ? trimmed : `https://${trimmed}`, written, isWeb, 0, nameOf);
	const claimed = site && text && checkSite(/^https?:/i.test(text) ? text : `https://${text}`, text, true, 4, nameOf);
	if (claimed && site.domain !== claimed.domain)
		site.signs.unshift({ isWarning: true, title: uiLabel('Another link behind the text'), text: phrase(uiLabel('The message shows {shown}, but the link goes to {domain}.'), { shown: claimed.domain, domain: site.domain }) });
	return site;
}

// ── The message ────────────────────────────────────────────────────────────

const INSIDE = '[^\\s<>"\'“”‘’«»`]';
/** An address with its scheme, a bare one, or what a mail program wrote as "text <address>". Payment codes often have blanks in their names. */
const FOUND = new RegExp(
	`\\b(?:upi|gpay|tez|phonepe|paytmmp|paytm|bhim|cred|credpay):\\/\\/[^\\s<>]+(?:[ \\t][^\\n&<>]{0,100}(?:&[\\w.]+=[^\\s&<>]*)+)*` +
		`|(?:(?:https?|ftp):[\\\\/]*|[a-z][a-z\\d+.-]{1,24}:\\/\\/|javascript:|data:text\\/|intent:)${INSIDE}+` +
		`|(?<![\\p{L}\\p{M}\\p{N}@._/-])(?:[\\p{L}\\p{M}\\p{N}_](?:[\\p{L}\\p{M}\\p{N}_\\u200b-\\u200d-]{0,62}[\\p{L}\\p{M}\\p{N}_])?\\.)+(?:xn--[a-z\\d-]+|[\\p{L}\\p{M}]{2,24})(?::\\d{2,5})?(?![\\p{L}\\p{N}@])(?:[/?#]${INSIDE}*)?` +
		`|(?<![\\d.:/@-])(?:\\d{1,3}\\.){3}\\d{1,3}(?![\\d.]*\\d)(?::\\d{2,5})?(?:[/?#]${INSIDE}*)?`,
	'giu'
);
const OPENING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
/** Marks that end a sentence, or that chats put around bold text. A bracket stays if it was opened in the address. */
function withoutEnd(link: string): string {
	const count = new Map<string, number>();
	for (const c of link) if ('()[]{}'.includes(c)) count.set(c, (count.get(c) ?? 0) + 1);
	let end = link.length;
	for (; end > 0; end--) {
		const last = link[end - 1]!;
		const opening = OPENING[last];
		if (opening ? (count.get(opening) ?? 0) >= count.get(last)! : !/[.,;:!?…।॥。、，*~|]/u.test(last)) break;
		if (opening) count.set(last, count.get(last)! - 1);
	}
	return link.slice(0, end);
}
/** Whether a bare name is meant as an address: with an ending that exists, and not just a sentence without a space after it. */
function isAddress(link: string): boolean {
	const host = link.split(/[/?#:]/, 1)[0]!;
	if (host.length > LONGEST_NAME) return false;
	if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').every((part) => Number(part) < 256);
	if (/\.\p{Lu}\p{Ll}+$/u.test(host)) return false;
	const { domain, isIcann, isPrivate: isShared } = splitHost(host.toLowerCase(), { allowPrivateDomains: true, validateHostname: false });
	return !!domain && !!(isIcann || isShared);
}

/** A printed shop code (EMVCo), which has a line of its own. */
const SHOP_CODE = /^000201\d{4}.{16,600}$/gm;

/** All links in a message, each once, those with the most warnings first. */
export function checkMessage(message: string, nameOf?: (script: string) => string): CheckedLink[] {
	const seen = new Set<string>();
	const links: CheckedLink[] = [];
	const add = (checked: CheckedLink | undefined) => {
		if (!checked || seen.has(checked.written)) return;
		seen.add(checked.written);
		// A newsletter has dozens that all go the same way.
		const like = links.find((one) => one.kind === 'site' && one.domain === checked.domain && String(one.signs.map((sign) => sign.title)) === String(checked.signs.map((sign) => sign.title)));
		if (like) like.others.push(checked.written);
		else links.push(checked);
	};
	const text = refang(message.slice(0, MESSAGE_LIMIT)).replace(SHOP_CODE, (code) => {
		const isPayment = !!paymentIn(code);
		if (isPayment) add(checkLink(code));
		return isPayment ? '' : code;
	});
	const found = [...text.matchAll(FOUND)].map((match) => ({ link: withoutEnd(match[0].slice(0, LONGEST)), at: match.index, end: match.index + match[0].length }));
	const done = new Set<string>();
	for (const [i, { link, at, end }] of found.entries()) {
		if (links.length >= LINK_LIMIT || done.size >= MOST) break;
		if (!/^[a-z][a-z\d+.-]*:/i.test(link) && !isAddress(link)) continue;
		// The text in front of <address> is what the message shows for it.
		const next = found[i + 1];
		if (next && /^\s*<$/.test(text.slice(end, next.at))) continue;
		const before = found[i - 1];
		const label = before && /^\s*<$/.test(text.slice(before.end, at)) && isAddress(before.link.replace(/^https?:\/\//i, '')) ? before.link : '';
		if (done.has(`${label} ${link}`)) continue;
		done.add(`${label} ${link}`);
		add(checkLink(link, label, nameOf));
	}
	const warnings = (link: CheckedLink) => (link.kind === 'payment' ? 2 : 0) + link.signs.filter((sign) => sign.isWarning).length;
	return links.sort((a, b) => warnings(b) - warnings(a));
}

// ── Pasted mails ───────────────────────────────────────────────────────────

const BLOCK = /^\/?(?:p|div|br|tr|li|ul|ol|h\d|table|blockquote)\b/i;
/** A mail as it's copied from a mail program, as text in which each link's real address follows its words: "sbi.co.in <http://other.example>". */
export function textWithLinks(html: string): string {
	let out = '';
	let link = '';
	let from = 0;
	let hidden = '';
	for (let at = 0; at < html.length; ) {
		const open = html.indexOf('<', at);
		if (!hidden) out += decodeEntities(html.slice(at, open < 0 ? undefined : open).replace(/\s+/g, ' '));
		if (open < 0) break;
		const isComment = html.startsWith('<!--', open);
		const close = html.indexOf(isComment ? '-->' : '>', open);
		if (close < 0) break;
		at = close + (isComment ? 3 : 1);
		const tag = isComment ? '' : html.slice(open + 1, close);
		const name = /^\/?[a-z\d]+/i.exec(tag)?.[0].toLowerCase() ?? '';
		if (hidden) {
			if (name === `/${hidden}`) hidden = '';
		} else if (name === 'style' || name === 'script' || name === 'title') hidden = name;
		else if (name === 'a') {
			const [, , quoted, bare] = /\shref\s*=\s*(?:(["'])(.*?)\1|([^\s"'>]+))/is.exec(tag) ?? [];
			link = decodeEntities(quoted ?? bare ?? '').trim();
			from = out.length;
		} else if (name === '/a' && link) {
			const bare = (text: string) => text.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
			if (!/^(?:mailto|tel|sms|cid):|^#/i.test(link) && bare(out.slice(from)) !== bare(link)) out += ` <${link}> `;
			link = '';
		} else if (BLOCK.test(tag)) out += '\n';
	}
	return out.replace(/[ \t]*\n\s*/g, '\n').replace(/ {2,}/g, ' ').trim();
}
