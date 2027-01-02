/** What a link in a text looks like, and where it begins and ends. */
import { parse as splitHost } from 'tldts';

/** The longest name that the internet knows. */
export const LONGEST_NAME = 253;
/** A character that can be part of an address in a text. */
export const INSIDE = '[^\\s<>"\'“”‘’«»`]';
/** Marks of other scripts, which no address has: text in Chinese, Hindi or Arabic goes on right after a link. */
const MARKS = '，；：！？、（）「」『』【】《》〈〉।॥،؛؟۔';
/** The same without these, for what follows the name. */
export const PART = INSIDE.replace(']', `。${MARKS}]`);
const PICTURES = '\\p{Extended_Pictographic}\\u{1f1e6}-\\u{1f1ff}\\u{1f3fb}-\\u{1f3ff}\\ufe0f\\u200d';

const OPENING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const ENDING = new RegExp(`[.,;:!?…。*~|${MARKS}${PICTURES}]`, 'u');
/** Everything in front of the name: http://, and perhaps a sign-in name. */
const FRONT = '(?:[a-z][a-z\\d+.-]*:[\\\\/]*)?(?:[^\\\\/?#@\\s]*@)?';
const IS_FRONT = new RegExp(`^${FRONT}$`, 'iu');
const IS_FRONT_OF = new RegExp(`^${FRONT}`, 'iu');

/** Marks that end a sentence, or that chats put around bold text. A bracket stays if it was opened in the address. */
export function withoutEnd(text: string): string {
	// "https://example.com/news[our report]" in a document with markup. An IPv6 address has brackets, too.
	const open = text.lastIndexOf('[');
	const isMarkup = open > 0 && !IS_FRONT.test(text.slice(0, open)) && (!text.includes(']', open) || text[open - 1] === '/');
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

const hasEnding = (host: string) => {
	const { domain, isIcann, isPrivate: isShared } = splitHost(host.toLowerCase(), { allowPrivateDomains: true, validateHostname: false });
	return !!domain && !!(isIcann || isShared);
};
/** Whether a bare name is meant as an address: with an ending that exists, and not just a sentence without a space after it. */
export function isAddress(link: string): boolean {
	const host = link.split(/[/?#:]/, 1)[0]!;
	if (host.length > LONGEST_NAME) return false;
	if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').every((part) => Number(part) < 256);
	// "end.Next" and "java.util.Map" are none, but "Bit.Ly/3xYz" and "Www.Sbi.Co.In" are.
	if (host === link && /\.\p{Lu}\p{Ll}+$/u.test(host) && !/^www\./i.test(host)) return false;
	return hasEnding(host);
}

/** A name ends at an emoji or a mark if it's one already: "👉https://sbi.co.in👈". A 。 between Latin letters is a dot for browsers. */
const NAME_END = new RegExp(`^${FRONT}([^\\\\/?#]*?)(?=[${MARKS}${PICTURES}]|。(?![a-z\\d]))`, 'iu');
/** "Pay at www.sbi-kyc.in.Thank you": the last word is the next sentence. But "Www.Amazon.In" is written like this by phones. */
const NEXT_SENTENCE = new RegExp(`^(${FRONT.replaceAll('a-z', 'A-Za-z')})([^\\s\\\\/?#:@]+\\.[^.]*\\p{Ll})\\.\\p{Lu}\\p{Ll}+$`, 'u');
/** Chinese, Japanese and Thai words stand right in front of a name. */
const WORDS = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー]+(?=[a-z\d])/iu;

/** Up to where Latin letters stop, as in "https://www.naver.com에서", and the name in it. Letters that nobody sees are no end, but a trick. */
const LATIN = new RegExp(`^${FRONT}([^\\\\/?#:]*?[a-z])(?=(?![\\x00-\\x7f\\u115f\\u1160\\u3164\\uffa0])\\p{L})`, 'iu');
const NAME = new RegExp(`^${FRONT}([^\\\\/?#:]*)`, 'iu');
/** A link as it was found in a text, without what only stands next to it. */
export function tidyLink(found: string): string {
	let link = withoutEnd(found).replace(WORDS, '');
	// In Japanese, the sentence goes on right after a link: "https://example.jp/1をご覧ください".
	const [latin = ''] = /^[\x21-\x7e]+(?=\p{Script=Hiragana})/u.exec(link) ?? [];
	if (/[a-z\d]$/i.test(latin) && isAddress(latin.replace(IS_FRONT_OF, ''))) link = latin;
	const name = NAME_END.exec(link);
	if (name && isAddress(name[1]!)) link = name[0];
	const start = LATIN.exec(link);
	if (start && !hasEnding(NAME.exec(link)![1]!) && isAddress(start[1]!)) link = start[0];
	const [, front = '', before = ''] = NEXT_SENTENCE.exec(link) ?? [];
	const isTitle = /(?:^|\.)\p{Lu}[\p{L}\d-]*\.\p{Lu}\p{Ll}+$/u.test(link);
	return before && !isTitle && hasEnding(before) ? front + before : link;
}
