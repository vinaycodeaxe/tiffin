/** What a link in a text looks like, and where it begins and ends. */
import { parse as splitHost } from 'tldts';

/** The longest name that the internet knows. */
export const LONGEST_NAME = 253;
/** A character that can be part of an address in a text. */
export const INSIDE = '[^\\s<>"\'“”‘’«»`]';
/** Marks of other scripts, which no address has: text in Chinese, Hindi or Arabic goes on right after a link. */
export const MARKS = '，；：！？、（）「」『』【】《》〈〉।॥،؛؟۔';
/** The same without these, for what follows the name. */
export const PART = INSIDE.replace(']', `。${MARKS}]`);
const PICTURES = '\\p{Extended_Pictographic}\\u{1f1e6}-\\u{1f1ff}\\u{1f3fb}-\\u{1f3ff}\\ufe0f\\u200d';

const OPENING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const ENDING = new RegExp(`[.,;:!?…。*~|"'“”‘’«»\`\ufeff${MARKS}${PICTURES}]`, 'u');
/** Everything in front of the name: http://, and perhaps a sign-in name. */
const FRONT = '(?:[a-z][a-z\\d+.-]*:[\\\\/]*)?(?:[^\\\\/?#@\\s]*@)?';
const IS_FRONT_OF = new RegExp(`^${FRONT}`, 'iu');

/** Marks that end a sentence, or that chats put around bold text. A bracket stays if it was opened in the address. */
export function withoutEnd(text: string): string {
	// "https://example.com/news[our report]" in a document with markup. A sign-in name and an IPv6 address have brackets, too.
	const open = text.lastIndexOf('[');
	const isMarkup = open > IS_FRONT_OF.exec(text)![0].length && (!text.includes(']', open) || text[open - 1] === '/');
	const link = [...(isMarkup ? text.slice(0, open) : text)];
	const count = new Map<string, number>();
	for (const c of link) if ('()[]{}'.includes(c)) count.set(c, (count.get(c) ?? 0) + 1);
	let end = link.length;
	for (; end > 0; end--) {
		const last = link[end - 1]!;
		const opening = OPENING[last];
		if (opening ? (count.get(opening) ?? 0) >= count.get(last)! : !ENDING.test(last)) break;
		if (opening) count.set(last, count.get(last)! - 1);
	}
	return link.slice(0, end).join('');
}

const split = (host: string) => splitHost(host, { allowPrivateDomains: true, validateHostname: false });
const hasEnding = (host: string) => {
	const { domain, isIcann, isPrivate: isShared } = split(host.toLowerCase());
	return !!domain && !!(isIcann || isShared);
};
/** Whether a bare name is meant as an address: with an ending that exists, and not just a sentence without a space after it. */
export function isAddress(link: string): boolean {
	const host = link.split(/[/?#:]/, 1)[0]!;
	if (host.length > LONGEST_NAME) return false;
	if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').every((part) => Number(part) < 256);
	// "end.Next", "e-KYC.Click" and "java.util.Map" are none, but "Bit.Ly/3xYz", "Paypal.Com", "Sbi-Kyc.Online" and "Irctc.Co.In" are.
	const isSentence = host === link && /\.\p{Lu}\p{Ll}+$/u.test(host) && !/^www\.|\.(?:com|org)$|^[^.-]{3,}(?:-[^.-]{3,})+\./i.test(host) && !split(host.toLowerCase()).publicSuffix?.includes('.');
	return !isSentence && hasEnding(host);
}

const SCHEME = /^(?:(?:https?|ftp):[\\/]*|[a-z][a-z\d+.-]*:[\\/]+)/i;
/** Marks that no name can have. Three others are a dot for a browser, and a few belong to words. */
const NO_NAME = /(?![。．｡·׳״・])[^\x00-\x7f\P{P}]/gu;
/** The same with emoji, which stand between two bare names in a list more often than in one. */
const NO_BARE_NAME = /(?![。．｡·׳״・])[^\x00-\x7f\p{L}\p{M}\p{N}\p{DI}]|\u20e3/gu;
/** Ends in what could be an ending that's newer than the list. */
const LIKE_NAME = /(?:^|\.)[a-z\d-]+\.(?:[a-z]{2,}|[A-Z]{2,})(?::\d*)?$/;
/** The domain or IP address that a browser goes to, or nothing where no site can be. */
export function siteAt(link: string): string {
	const rest = link.replace(SCHEME, '');
	const isBare = rest === link;
	// A browser takes names with marks in them, but nobody can register one.
	const marked = rest.replace(isBare ? NO_BARE_NAME : NO_NAME, ',');
	try {
		const { hostname } = new URL(`https://${rest}`);
		const { domain: registered, publicSuffix, isIp, isIcann, isPrivate: isShared } = split(marked === rest ? hostname : new URL(`https://${marked}`).hostname);
		if (isIp) return !isBare || rest.startsWith(hostname) ? hostname : '';
		// Some, such as gov.uk, are an ending for others and a site, too.
		const domain = registered ?? (publicSuffix?.includes('.') ? publicSuffix : '');
		if (!domain || /[^a-z\d.-]/.test(domain) || (isBare && /[^.]{64}/.test(hostname))) return '';
		return isIcann || isShared || LIKE_NAME.test(rest.split(/[\\/?#]/, 1)[0]!.replace(/^.*@/, '')) ? domain : '';
	} catch {
		return '';
	}
}

/** Where some apps end a name: after what nobody sees, where other letters than a to z begin, and at an emoji or a mark, unless a port follows. */
const BORDER = /(\p{DI}+|[a-z\d.](?=(?![\x00-\x7f\p{DI}])[\p{L}\p{M}\p{N}]))|[^\p{L}\p{M}\p{N}\p{DI}_.:-]+|:(?!\d+(?![a-z\d.-]))/giu;
/** All ways to read a link that lead to a site, the shortest first. A browser takes it as a whole, but apps don't agree on where it ends. */
export function readings(link: string): string[] {
	const start = IS_FRONT_OF.exec(link)![0].length;
	const name = link.slice(start, start + LONGEST_NAME).split(/[\\/?#]/, 1)[0]!;
	const ends = [...name.matchAll(BORDER)].slice(0, 8).map(({ 1: kept = '', index }) => withoutEnd(link.slice(0, start + index + kept.length)));
	return [...ends, link].filter(siteAt);
}

/** "Pay at www.sbi-kyc.in.Thank you": the last word is the next sentence. But "Www.Amazon.In" is written like this by phones. */
const NEXT_SENTENCE = new RegExp(`^(${FRONT.replaceAll('a-z', 'A-Za-z')})([^\\s\\\\/?#:@]+\\.[^.]*\\p{Ll})\\.\\p{Lu}\\p{Ll}+$`, 'u');
/** Chinese, Japanese and Thai words stand right in front of a name, and so do the numbers of a list in little boxes. */
const WORDS = /^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー]+|\d\ufe0f?\u20e3)(?=[a-z\d])/iu;
/** What goes on with a dot after an emoji or a mark is still the same name: "sbi.co.in👈.evil.example". */
const GOES_ON = /^[^\p{L}\p{N}]*[.-][\p{L}\p{N}]/u;

/** A link as it was found in a text, without what only stands next to it. What a browser can open as a whole stays whole. */
export function tidyLink(found: string): string {
	let link = withoutEnd(found).replace(WORDS, '');
	// "_irctc.co.in_" in italics. Names such as _dmarc.example.com begin with one, too.
	if (link.startsWith('_') && !siteAt(link)) link = link.replace(/^_+/, '');
	// In Japanese, the sentence goes on right after a link: "https://example.jp/1をご覧ください".
	const [latin = ''] = /^[\x21-\x7e]+(?=\p{Script=Hiragana})/u.exec(link) ?? [];
	const bare = latin.replace(IS_FRONT_OF, '');
	if (/[/?#].*[a-z\d]$/i.test(bare) && isAddress(bare)) link = latin;
	const site = siteAt(link);
	const [, front = '', before = ''] = NEXT_SENTENCE.exec(link) ?? [];
	const isTitle = /(?:^|\.)\p{Lu}[\p{L}\d-]*\.\p{Lu}\p{Ll}+$/u.test(link);
	if (before && hasEnding(before) && (!site || siteAt(front + before) === site || !(front || isTitle))) return front + before;
	if (site) return link;
	// "https://example.com_" in italics, or "https://example.com-Call now".
	const shorter = link.replace(/[-_][\p{L}_-]*$/u, '');
	if (siteAt(shorter)) return shorter;
	const ways = readings(link);
	return ways.find((way) => !GOES_ON.test(link.slice(way.length))) ?? ways.at(-1) ?? link;
}
