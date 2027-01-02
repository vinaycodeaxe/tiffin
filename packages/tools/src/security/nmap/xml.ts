/**
 * Reads XML from start to end without keeping it. It knows nothing of files or entities from elsewhere, so nothing in a
 * document can make it read more than the document. Broken and unfinished ones are read as far as they go.
 */
import { gunzipped } from '../../lib/gunzip';
import { isGzip, type Hooks } from '../serverlog/lines';

export type Attributes = Record<string, string>;
export interface XmlSink {
	open(name: string, attributes: Attributes): void;
	text(text: string): void;
	close(name: string): void;
}

const PIECE = 2 * 1024 * 1024;
/** One tag or comment longer than this isn't real. */
const LONGEST = 64 * 1024 * 1024;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const plain = (text: string): string =>
	text.includes('&')
		? text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,4}));/gi, (whole, ten: string | undefined, sixteen: string | undefined, name: string | undefined) => {
				if (name) return NAMED[name] ?? whole;
				const code = ten ? Number(ten) : parseInt(sixteen!, 16);
				return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
			})
		: text;
const ATTRIBUTE = /([^\s=/"'<>]{1,100})\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Where a tag ends that starts at `at`. A > inside quotes doesn't end it. */
function tagEnd(text: string, at: number): number {
	let end = -1;
	for (let p = at; ; ) {
		if (end < p && (end = text.indexOf('>', p)) < 0) return -1;
		while (p < end && text.charCodeAt(p) !== 34 && text.charCodeAt(p) !== 39) p++;
		if (p === end) return end;
		const closing = text.indexOf(text[p]!, p + 1);
		if (closing < 0) return -1;
		p = closing + 1;
	}
}

/** Returns false when the document ends in the middle of something. */
export async function readXml(blob: Blob, sink: XmlSink, { progress, signal }: Hooks = {}): Promise<boolean> {
	const packed = await isGzip(blob);
	const decoder = new TextDecoder();
	let rest = '';
	/** Looks for the end again only behind what was already searched. */
	let wait = 0;
	const open: string[] = [];
	const read = (piece: string) => {
		rest += piece;
		if (rest.length < wait) return;
		wait = 0;
		let at = 0;
		for (;;) {
			const tag = rest.indexOf('<', at);
			if (tag < 0) {
				// An entity can be cut in two here.
				const half = rest.indexOf('&', Math.max(at, rest.length - 12));
				const end = half < 0 ? rest.length : half;
				if (end > at) sink.text(plain(rest.slice(at, end)));
				at = end;
				break;
			}
			if (tag > at) sink.text(plain(rest.slice(at, tag)));
			at = tag;
			const next = rest[tag + 1];
			const until = (mark: string, from: number) => {
				const end = rest.indexOf(mark, from);
				return end < 0 ? -1 : end + mark.length;
			};
			let end: number;
			if (next === '?') end = until('?>', tag + 2);
			else if (next === '!') {
				if (rest.startsWith('<!--', tag)) end = until('-->', tag + 4);
				else if (rest.startsWith('<![CDATA[', tag)) {
					end = until(']]>', tag + 9);
					if (end > 0) sink.text(rest.slice(tag + 9, end - 3));
				} else if (rest.length < tag + 9) end = -1;
				else {
					// A document type, whose rules are left out as a whole.
					const first = rest.indexOf('>', tag);
					const inside = rest.slice(tag, first < 0 ? undefined : first).indexOf('[');
					end = inside >= 0 ? until(']>', tag + inside) : first < 0 ? -1 : first + 1;
				}
			} else {
				const last = tagEnd(rest, tag);
				end = last < 0 ? -1 : last + 1;
				if (last > 0) {
					if (next === '/') {
						const name = rest.slice(tag + 2, last).trim();
						// Tags that somebody forgot to close end with the one around them.
						const deep = open.lastIndexOf(name);
						if (deep >= 0) while (open.length > deep) sink.close(open.pop()!);
					} else {
						const own = rest[last - 1] === '/';
						const inside = rest.slice(tag + 1, own ? last - 1 : last);
						const name = /^[^\s/]*/.exec(inside)![0];
						const attributes: Attributes = Object.create(null) as Attributes;
						if (inside.length > name.length) for (const match of inside.matchAll(ATTRIBUTE)) attributes[match[1]!] = plain(match[2] ?? match[3]!);
						sink.open(name, attributes);
						if (own) sink.close(name);
						else if (open.length < 200) open.push(name);
					}
				}
			}
			if (end < 0) {
				if (rest.length - at > LONGEST) throw new RangeError('XML');
				wait = (rest.length - at) * 2;
				break;
			}
			at = end;
		}
		rest = rest.slice(at);
	};
	if (packed)
		for await (const block of gunzipped(blob, { progress })) {
			signal?.throwIfAborted();
			read(decoder.decode(block, { stream: true }));
		}
	else
		for (let at = 0; at < blob.size; at += PIECE) {
			signal?.throwIfAborted();
			progress?.(at / blob.size);
			read(decoder.decode(await blob.slice(at, at + PIECE).arrayBuffer(), { stream: true }));
		}
	wait = 0;
	read(decoder.decode());
	const whole = !open.length && !rest.includes('<');
	while (open.length) sink.close(open.pop()!);
	return whole;
}
