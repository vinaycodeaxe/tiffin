/**
 * The XML in newer Office files, read the way Office does: comments don't count, text can stand in a CDATA section, and
 * prefixes are up to whoever wrote it. Patterns over the raw text would miss what's written in an unusual way.
 */
import { Unreadable } from '../archive';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const plain = (xml: string): string => xml.replace(/&(?:#0*(\d{1,7})|#x0*([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
	if (name) return ENTITIES[name.toLowerCase()]!;
	const code = decimal ? Number(decimal) : parseInt(hex!, 16);
	return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

/** A part as text. They're nearly always UTF-8. Throws when it's in something that browsers don't know. */
export function textOf(bytes: Uint8Array): string {
	const [a, b] = bytes;
	const wide = (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0) ? 'utf-16le' : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c) ? 'utf-16be' : '';
	if (wide) return new TextDecoder(wide).decode(bytes);
	const start = String.fromCharCode(...bytes.subarray(0, 300));
	const own = /^[^<]{0,3}<\?xml\s[^>]*?\sencoding\s*=\s*["']([^"']+)/i.exec(start)?.[1] ?? 'utf-8';
	// Some programs say UTF-16 and write UTF-8.
	return new TextDecoder(/^utf-?16/i.test(own) ? 'utf-8' : own).decode(bytes);
}

/**
 * The attributes of one tag, by their names without prefixes. Where two have the same name then, the one without a prefix
 * counts, or else the one with the prefix of the tag. Anything else was added by somebody, and Office passes over it.
 */
export function attributes(tag: string): Record<string, string> {
	const out = Object.create(null) as Record<string, string>;
	const ranks: Record<string, number> = Object.create(null) as Record<string, number>;
	const [name = '', prefix] = /^<([^\s<>/:]+:)?[^\s<>/]*/.exec(tag) ?? [];
	for (const [, own, double, single] of tag.slice(name.length).matchAll(ATTRIBUTE)) {
		const colon = own!.indexOf(':') + 1;
		const key = own!.slice(colon).toLowerCase();
		const rank = !colon ? 3 : own!.slice(0, colon) === prefix ? 2 : 1;
		if (rank <= (ranks[key] ?? 0)) continue;
		ranks[key] = rank;
		out[key] = plain(double ?? single ?? '');
	}
	return out;
}
const ATTRIBUTE = /\s*([^\s=<>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;
/** What all its attributes say, also those that another one covers. */
export const valuesIn = (tag: string): string[] => Array.from(tag.replace(/^<[^\s<>/]*/, '').matchAll(ATTRIBUTE), ([, , double, single]) => plain(double ?? single ?? ''));

export interface Tag {
	/** Without its prefix. */
	name: string;
	/** </name> */
	isEnd: boolean;
	/** <name/> */
	isEmpty: boolean;
	/** All of it, for its attributes. */
	source: string;
	/** What stands between it and the next tag. */
	text: string;
}

/**
 * The tags with these names, one after another, or all of them. It goes through the file once, so none can keep it busy.
 * Only pictures may have a list of entities.
 */
export function* tagsIn(xml: string, wanted?: ReadonlySet<string>, pictures = true): Generator<Tag> {
	let last: Tag | undefined;
	let from = 0;
	/** Where the next piece starts, after something that ends like this. */
	const after = (end: string, at: number) => {
		const found = xml.indexOf(end, at);
		return found < 0 ? xml.length : found + end.length;
	};
	for (let at = xml.indexOf('<'); at >= 0; at = xml.indexOf('<', from)) {
		if (last) last.text += plain(xml.slice(from, at));
		const next = xml.charCodeAt(at + 1);
		if (next === 33) {
			if (xml.startsWith('<![CDATA[', at)) {
				from = after(']]>', at + 9);
				if (last) last.text += xml.slice(at + 9, from).replace(/\]\]>$/, '');
			} else if (xml.startsWith('<!--', at)) from = after('-->', at + 4);
			else {
				// A list that gives names to texts. Pictures in SVG can have one. Office refuses it everywhere else.
				if (!pictures || !/^<!DOCTYPE\s+svg/i.test(xml.slice(at, at + 40))) throw new Unreadable('A list of entities');
				const list = xml.indexOf('[', at);
				const end = xml.indexOf('>', at);
				from = list >= 0 && list < end ? after('>', after(']', list)) : after('>', at);
			}
			continue;
		}
		if (next === 63) {
			from = after('?>', at + 2);
			continue;
		}
		if (last) yield last;
		last = undefined;
		// It ends at the first > that isn't in quotes.
		let quote = 0;
		let to = at + 1;
		for (; to < xml.length; to++) {
			const c = xml.charCodeAt(to);
			if (quote) quote = c === quote ? 0 : quote;
			else if (c === 34 || c === 39) quote = c;
			else if (c === 62) break;
		}
		if (to >= xml.length) return;
		const isEnd = next === 47;
		let end = at + (isEnd ? 2 : 1);
		let start = end;
		for (; end < to; end++) {
			const c = xml.charCodeAt(end);
			if (c === 58) start = end + 1;
			else if (c <= 32 || c === 47) break;
		}
		from = to + 1;
		const name = xml.slice(start, end);
		if (!wanted || wanted.has(name)) last = { name, isEnd, isEmpty: xml.charCodeAt(to - 1) === 47, source: xml.slice(at, from), text: '' };
	}
	if (last) yield last;
}
