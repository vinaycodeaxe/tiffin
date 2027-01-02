import { htmlDecode } from '../../lib/codec';

/**
 * What a browser would have made of a visitor's comment that a careless shop puts into its page as it is. Nothing here runs or
 * becomes HTML: it only reads the tags, to show bold words as bold and to say which code would have run.
 */
export interface Piece {
	text: string;
	bold?: boolean;
	slanted?: boolean;
	lined?: boolean;
	/** Stands for a picture. */
	picture?: boolean;
}
export interface Run {
	code: string;
	/** Right away, or once somebody touches that place. */
	when: 'open' | 'touch';
}
export interface Reading {
	pieces: Piece[];
	runs: Run[];
	/** A script without its end: the browser would still wait for it. */
	unfinished: boolean;
}

const look = (tag: string): 'bold' | 'slanted' | 'lined' | undefined =>
	/^(?:b|strong|h[1-3])$/.test(tag) ? 'bold' : /^(?:i|em)$/.test(tag) ? 'slanted' : /^(?:u|ins|a)$/.test(tag) ? 'lined' : undefined;
const BREAKS = /^(?:br|p|div|li|h[1-6]|hr|tr)$/;
/** Handlers that start by themselves when their tag can load, fail or get the focus. */
const byItself = (handler: string, name: string, has: (attribute: string) => boolean) =>
	(handler === 'onerror' && has('src')) ||
	(handler === 'onload' && /^(?:img|svg|iframe|body|link|style)$/.test(name)) ||
	(handler === 'onfocus' && has('autofocus')) ||
	(handler === 'onanimationstart') ||
	(handler === 'ontoggle' && has('open'));

export function readComment(html: string): Reading {
	const pieces: Piece[] = [];
	const runs: Run[] = [];
	const open: string[] = [];
	let unfinished = false;
	let at = 0;

	const say = (text: string, picture?: boolean) => {
		if (!text && !picture) return;
		const looks: Omit<Piece, 'text'> = {};
		for (const name of open) looks[look(name)!] = true;
		const last = pieces.at(-1);
		if (last && !picture && !last.picture && !!last.bold === !!looks.bold && !!last.slanted === !!looks.slanted && !!last.lined === !!looks.lined)
			last.text += text;
		else pieces.push({ text, ...looks, ...(picture && { picture }) });
	};

	while (at < html.length) {
		const next = html.indexOf('<', at);
		if (next < 0) {
			say(htmlDecode(html.slice(at)));
			break;
		}
		say(htmlDecode(html.slice(at, next)));
		at = next;
		if (html.startsWith('<!--', at)) {
			const end = html.indexOf('-->', at + 4);
			at = end < 0 ? html.length : end + 3;
			continue;
		}
		const name = /^<(\/?)([a-z][^\s/>]*)/i.exec(html.slice(at, at + 80));
		if (!name) {
			say('<');
			at++;
			continue;
		}
		const closes = !!name[1];
		const kind = name[2]!.toLowerCase();
		at += name[0].length;
		const attributes = new Map<string, string>();
		while (at < html.length && html[at] !== '>') {
			const rest = /^[\s/]*([^\s/>=]+)?(?:\s*=\s*(?:"([^"]*)"?|'([^']*)'?|([^\s>]*)))?/.exec(html.slice(at));
			if (!rest?.[0]) {
				at++;
				continue;
			}
			at += rest[0].length;
			const attribute = rest[1]?.toLowerCase();
			if (attribute && !attributes.has(attribute)) attributes.set(attribute, htmlDecode(rest[2] ?? rest[3] ?? rest[4] ?? ''));
		}
		// Without its end, a browser drops the tag.
		if (at >= html.length) break;
		at++;
		if (closes) {
			const last = open.lastIndexOf(kind);
			if (last >= 0) open.splice(last, 1);
			if (BREAKS.test(kind)) say('\n');
			continue;
		}
		if (kind === 'script') {
			const end = html.slice(at).search(/<\/script[\s/>]/i);
			if (end < 0) {
				unfinished = true;
				break;
			}
			const code = attributes.get('src') ?? html.slice(at, at + end).trim();
			if (code) runs.push({ code, when: 'open' });
			at += end;
			const close = html.indexOf('>', at);
			at = close < 0 ? html.length : close + 1;
			continue;
		}
		for (const [attribute, value] of attributes) {
			if (!value.trim()) continue;
			if (/^on[a-z]+$/.test(attribute))
				runs.push({ code: value.trim(), when: byItself(attribute, kind, (other) => attributes.has(other)) ? 'open' : 'touch' });
			// Browsers skip spaces and control signs in front of the address, and line breaks inside it.
			else if (/^(?:href|src|action|formaction)$/.test(attribute)) {
				const script = /^[\0- ]*javascript:(.+)$/is.exec(value.replace(/[\t\r\n]/g, ''));
				if (script?.[1]!.trim()) runs.push({ code: script[1]!.trim(), when: kind === 'iframe' ? 'open' : 'touch' });
			}
		}
		if (kind === 'img') say(attributes.get('alt') || '', true);
		else if (BREAKS.test(kind) && (pieces.length || kind === 'br')) say('\n');
		if (look(kind)) open.push(kind);
	}
	return { pieces, runs, unfinished };
}
