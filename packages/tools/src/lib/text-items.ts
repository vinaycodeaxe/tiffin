/**
 * Finds email addresses, links, domains, IP addresses, hashes and more in a text. Addresses that somebody wrote so that
 * nobody opens them by accident (hxxps://example[.]com) count like ordinary ones.
 */
import { uiLabel } from '@tiffin/core';
import { defang, refang } from '../security/defang';
import { isAddress, PART, tidyLink } from './found-links';
import { digitsOf, findPhones } from './phone-numbers';
import { readNetwork } from './subnet';
import type { Kind } from './text-kinds';

/** Those that a program may turn into a link. */
const ADDRESSES: Kind[] = ['Email addresses', uiLabel('Web links'), uiLabel('Domains'), uiLabel('IP addresses')];

export interface TextItem {
	kind: Kind;
	/** As it was written the first time. */
	text: string;
	times: number;
}

const LONGEST = 8000;
/** Up to a blank or quote, the next address in a list, or the end of its words in Markdown: "[https://a.example](https://b.example)". */
const SCHEME = new RegExp(`(?<![a-z\\d])[a-z][a-z\\d+.-]{1,24}:\\/\\/(?:(?!\\]\\(|[,;|]{1,9}(?:[a-z][a-z\\d+.-]{1,24}:\\/\\/|[^\\s,;|/@]{1,64}@))${PART})+`, 'giu');
/** Up to the end of the name and port, in front of the path. */
const FRONT = /^[^/]*\/\/([^\s/?#@]*@)?(\[[\da-f:.]+\]|[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)*)(?::\d{1,5})?/iu;
/** A name without a scheme, and the port and path after it. */
const NAME = new RegExp(
	'(?<![\\p{L}\\p{M}\\p{N}@_/\\\\-]|[\\p{L}\\p{M}\\p{N}_]\\.)(?:[\\p{L}\\p{M}\\p{N}_](?:[\\p{L}\\p{M}\\p{N}_-]{0,62}[\\p{L}\\p{M}\\p{N}_])?\\.)+(?:xn--[a-z\\d-]+|[\\p{L}\\p{M}]{2,24})(?![\\p{L}\\p{N}]|[\\p{L}\\p{N}._%+\'’-]{0,64}@)' +
		`(?::\\d{2,5})?(?:[/?#](?:(?!\\]\\()${PART})*)?`,
	'giu'
);
/** An apostrophe only stands between letters: o'brien@example.com, but 'asha@example.com' is in quotes. */
const EMAIL = /(?<![A-Z\d._%+-])[A-Z\d_%+-][A-Z\d._%+-]{0,63}(?:(?<=[A-Z\d])['’]{1,2}[A-Z\d][A-Z\d._%+-]{0,63}){0,3}@(?:[A-Z\d](?:[A-Z\d-]{0,61}[A-Z\d])?\.)+[A-Z]{2,24}(?![A-Z\d])/gi;
/** What programs and databases write in front of a text, as in N'asha@example.com'. Its quotes belong together. */
const PREFIX = /(?<![\p{L}\p{N}'’])\p{L}{1,2}(?='[^\s']{3,320}'(?!\p{L}))/gu;
// Only Latin letters and digits join them to something else: Chinese has no blanks around numbers.
const IPV4 = /(?<![a-z\d_.])(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2}(?!\d|\.\d))?(?![a-z\d_]|\.\d)/gi;
const IPV6 = /(?<![a-z\d:.])(?:[\da-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[\da-f]{1,4})?(?:\/\d{1,3})?(?![a-z\d:])/gi;
const HEX = /(?<![a-z\d])[\da-f]{32,128}(?![a-z\d])/gi;
/** How long hashes are, from MD5 to SHA-512. */
const LENGTHS = [32, 40, 56, 64, 96, 128];
/** Word and PDF files often have a longer dash in it. */
const CVE = /(?<![a-z\d])CVE[-‐‑–](\d{4})[-‐‑–](\d{4,7})(?!\d)/gi;
const DATE = /(?<![a-z\d-])\d{4}-\d{2}-\d{2}(?![\d-]|[a-su-z_])/gi;
const TAGS = /(?<=^|[\s(<["'“‘«,;:!?…])(?:#[\p{L}\p{N}][\p{L}\p{M}\p{N}_]*)+/gu;

/** What surrounds a word in italics in Markdown. */
const ITALICS = /(?<![^\s(["'*])_(\S+?)_(?=[\s.,;:!?)\]"'*]|$)/g;
/** Everything between two blanks up to the last end of such a word, so that none is looked for in vain over and over. */
const WITH_ITALICS = /(?<!\S)\S*_(?=[\s.,;:!?)\]"'*]|$)/g;
const COLOUR = /^#(?=.*\d)(?=.*[a-f])[\da-f]{6}(?:[\da-f]{2})?$/i;

/** `user:demo@example.com` is a login, but `Sales:sales@example.com` isn't. */
const LOGIN = /(?:^|[^a-z\d])(?:user(?:name)?|login|admin|root|guest|ftp|anonymous|postgres|mysql|mongodb|redis):$/i;
/** Endings that no website has, but examples and networks of companies. */
const INTERNAL = /\.(?:test|example|invalid|localhost|local|internal|intranet|lan|corp|home)$/i;
/** What JSON writes with a backslash: line breaks, quotes, and some signs as numbers. */
const ESCAPED = /\\(?:u([\da-fA-F]{4})|([bfnrt])|(["\\/]))/g;
const unescaped = (text: string) => (/^\s*\[\s*["{[]|[{,]\s*"[^"\n]{1,80}"\s*:/.test(text) ? text.replace(ESCAPED, (_, code?: string, blank?: string, sign?: string) => (code ? String.fromCharCode(parseInt(code, 16)) : blank ? ' ' : sign!)) : text);
/** Slack writes `<https://example.com|our page>`. */
const SLACK = /<((?:https?|ftp|mailto):[^\s<>|]+)\|([^<>\n]*)>/gi;
/** Names of files whose ending is also that of a country, or one that hardly any website has. */
const FILE = /^lib[^.]*\.so$|\.(?:py|sh|rs|md|zip|mov|ps)$/i;

const attempt = <T>(run: () => T): T | undefined => {
	try {
		return run();
	} catch {
		return undefined;
	}
};

/** A cell in quotes, which can have commas and line breaks in it, or anything else in quotes on one line. */
const QUOTED = '(?<=^|[\\n,;])"(?:[^"]|"")*"(?=[,;\\r\\n]|$)|"[^"\\n]*"';
/** In a table such as a CSV file, commas or semicolons part the cells, and belong to no address. There's no blank after them, unlike in a sentence. */
function withoutMarks(text: string): string {
	const lines = text.slice(0, 20_000).replace(new RegExp(QUOTED, 'g'), '').split(/\r?\n/, 40).filter((line) => line.trim());
	for (const mark of [';', ',']) {
		// A title or a sentence above the table doesn't matter.
		const border = new RegExp(`${mark}(?! )`);
		const counts = new Map<number, number>();
		for (const line of lines) counts.set(line.split(border).length, (counts.get(line.split(border).length) ?? 0) + 1);
		const [cells = 1, rows = 0] = [...counts].filter(([count]) => count > 1).sort((a, b) => b[1] - a[1])[0] ?? [];
		if (cells > 1 && rows > 1 && rows >= lines.length * 0.6) return text.replace(new RegExp(`${QUOTED}|${border.source}`, 'g'), (part) => (part === mark ? '\t' : part));
	}
	return text;
}

/** Everything in a text, each once and in the order of the text. */
export function itemsIn(text: string): TextItem[] {
	// In HTML, an & is written &amp;.
	const plain = withoutMarks(refang(unescaped(text)).replace(/&amp;/g, '&')).replace(/\\\//g, '/').replace(SLACK, '<$1> $2 ').replace(WITH_ITALICS, (part) => part.replace(ITALICS, ' $1 '));
	const found: { at: number; kind: Kind; key: string; text: string }[] = [];
	const add = (kind: Kind, at: number, key: string | undefined, text: string) => key && found.push({ at, kind, key, text });
	const addHost = (at: number, host: string) => add('Domains', at, host.toLowerCase(), host.toLowerCase());
	const addNetwork = (at: number, text: string) => {
		const ip = attempt(() => readNetwork(text));
		if (ip?.address.value) add('IP addresses', at, `${ip.address.value}/${ip.network.prefix}`, text);
		return !!ip;
	};

	// Links first. What's inside of them is no email address, hashtag or date.
	const blank = (text: string) => ' '.repeat(text.length);
	let rest = plain.replace(SCHEME, (match, at: number) => {
		const whole = tidyLink(match.slice(0, LONGEST));
		const [front = '', login, host = ''] = FRONT.exec(whole) ?? [];
		// A name ends where something stands that no name has, such as the ++ around it in AsciiDoc.
		const link = /^[/?#]/.test(whole.slice(front.length)) ? whole : front;
		const url = attempt(() => new URL(link));
		if (!url?.hostname || /[\\\p{Cc}]/u.test(link)) return blank(match);
		if (/^https?:$/.test(url.protocol) && !login) add('Web links', at, url.href, link);
		const start = at + front.indexOf(host);
		if (!addNetwork(start, host.replace(/^\[|\]$/g, '')) && host.includes('.')) addHost(start, host);
		return blank(match);
	});
	rest = rest.replace(NAME, (match, at: number) => {
		const link = tidyLink(match.slice(0, LONGEST));
		const host = link.split(/[/?#:]/, 1)[0]!;
		const isLink = /^www\.|\//i.test(link);
		if (!isAddress(link) || FILE.test(host)) return match;
		if (isLink) add('Web links', at, attempt(() => new URL(`http://${link}`).href), link);
		addHost(at, host);
		return blank(match);
	});
	for (const { 0: match, index } of rest.replace(PREFIX, blank).matchAll(EMAIL)) {
		const site = match.slice(match.indexOf('@') + 1);
		// logo@2x.png and user@1000.service look like one, too.
		if (!isAddress(site.toLowerCase()) && !INTERNAL.test(site)) continue;
		if (LOGIN.test(rest.slice(Math.max(0, index - 20), index)) || (/^git@/i.test(match) && rest[index + match.length] === ':')) continue;
		// Word files often have a curly apostrophe in it, and databases write two.
		const address = match.replace(/['’]+/g, "'");
		add('Email addresses', index, address.toLowerCase(), address);
		addHost(index + match.length - site.length, site);
	}
	// The long ones first, as they can end like the short ones. A time such as 10:30:59 isn't one.
	rest = rest.replace(IPV6, (match, at: number) => (/\d/.test(match) && /::|(?:\w+:){6}/.test(match) && addNetwork(at, match) ? blank(match) : match));
	rest = rest.replace(IPV4, (match, at: number) => (addNetwork(at, match) ? blank(match) : match));
	for (const { 0: match, index } of plain.matchAll(HEX)) if (LENGTHS.includes(match.length) && /[a-f]/i.test(match)) add('File hashes', index, match.toLowerCase(), match);
	for (const { 1: year, 2: number, index } of plain.matchAll(CVE)) add('CVE numbers', index, `CVE-${year}-${number}`, `CVE-${year}-${number}`);
	for (const { 0: date, index } of rest.matchAll(DATE)) if (attempt(() => new Date(date).toISOString().startsWith(date))) add('ISO dates', index, date, date);
	for (const { 0: tags, index } of rest.matchAll(TAGS)) for (const { 0: tag, index: inside } of tags.matchAll(/#[^#]+/g)) if (!COLOUR.test(tag)) add('Hashtags', index + inside, tag.normalize('NFC').toLowerCase(), tag);

	// At last, when everything else with long numbers in it is out of the way: CVE-2014-0160 isn't a phone.
	// And no number goes on in the next cell of a table.
	rest = rest.replace(HEX, blank).replace(CVE, blank).replace(DATE, blank).replace(/\t/g, '\n');
	for (const { start, end } of findPhones(rest)) {
		if (/[A-Z\d_]$/i.test(rest.slice(Math.max(0, start - 1), start)) || /^[A-Z\d_]/i.test(rest.slice(end, end + 1))) continue;
		const number = rest.slice(start, end);
		add('Phone numbers', start, digitsOf(number).slice(-10), number);
	}

	const items = new Map<string, TextItem>();
	for (const { kind, key, text } of found.sort((a, b) => a.at - b.at)) {
		const known = items.get(`${kind} ${key}`);
		if (known) known.times++;
		else items.set(`${kind} ${key}`, { kind, text, times: 1 });
	}
	return [...items.values()];
}
/** So that nobody opens it by accident: hxxps://example[.]com. */
export const safely = ({ kind, text }: TextItem) => (kind === 'Domains' ? text.replaceAll('.', '[.]') : ADDRESSES.includes(kind) ? defang(text) : text);
