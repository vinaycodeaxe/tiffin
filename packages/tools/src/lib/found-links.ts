/** What a link in a text looks like, and where it ends. */
import { parse as splitHost } from 'tldts';

/** The longest name that the internet knows. */
export const LONGEST_NAME = 253;
/** A character that can be part of an address in a text. */
export const INSIDE = '[^\\s<>"\'“”‘’«»`]';
const OPENING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
/** Marks that end a sentence, or that chats put around bold text. A bracket stays if it was opened in the address. */
export function withoutEnd(text: string): string {
	// "https://example.com/news[our report]" in a document with markup.
	const open = text.lastIndexOf('[');
	const link = open > 0 && (!text.includes(']', open) || text[open - 1] === '/') ? text.slice(0, open) : text;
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
export function isAddress(link: string): boolean {
	const host = link.split(/[/?#:]/, 1)[0]!;
	if (host.length > LONGEST_NAME) return false;
	if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').every((part) => Number(part) < 256);
	if (/\.\p{Lu}\p{Ll}+$/u.test(host)) return false;
	const { domain, isIcann, isPrivate: isShared } = splitHost(host.toLowerCase(), { allowPrivateDomains: true, validateHostname: false });
	return !!domain && !!(isIcann || isShared);
}
