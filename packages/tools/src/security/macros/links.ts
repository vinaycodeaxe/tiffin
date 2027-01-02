/**
 * What an Office file does without any macro: it can take its template or an object from the internet, ask other programs
 * for data (DDE, which has been used to start them), and carry files of any kind.
 */
import type { CfbEntry } from '../../lib/cfb';
import { canRun } from '../../lib/email';
import { viewOf } from '../archive';

export interface Link {
	id:
		/** A template that can bring its own macros. */
		| 'template'
		/** Another program is asked for data. */
		| 'dde'
		/** Something from the internet that's loaded into it. */
		| 'object' | 'picture'
		/** Data from a file on a computer or a network drive. */
		| 'book'
		/** A file inside. */
		| 'file';
	text: string;
	/** For a file inside: it can run code when it's opened. */
	runs?: boolean;
}

export const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const plain = (xml: string): string => xml.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
	if (name) return ENTITIES[name.toLowerCase()]!;
	const code = decimal ? Number(decimal) : parseInt(hex!, 16);
	return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
/** The attributes of one tag. Prefixes are up to whoever wrote the file, so they're left out. */
export function attributes(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [, name, double, single] of tag.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[name!.replace(/^.*:/, '').toLowerCase()] = plain(double ?? single ?? '');
	return out;
}
/** A part of a newer Office file. They're nearly always UTF-8. */
export function textOf(bytes: Uint8Array): string {
	const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
	return new TextDecoder(wide).decode(bytes);
}

/** On another computer: with a protocol, or a server's name after two strokes. Opening the file fetches it. */
const AWAY = /^(?:(?:https?|ftps?|mhtml|ms-[\w-]+|search-ms|x-[\w-]+|webdav):|\\\\|file:(?:\/\/(?![/\\])|\/*\\\\|\/{5}))/i;
export const isAway = (target: string) => AWAY.test(target.trim());

export interface Relation {
	id: string;
	/** The last word of its type, such as worksheet or attachedTemplate. */
	type: string;
	target: string;
	external: boolean;
}
export function relations(xml: string): Relation[] {
	return Array.from(xml.matchAll(/<(?:[\w.-]+:)?Relationship\b[^>]*>/g), ([tag]) => {
		const { id = '', type = '', target = '', targetmode } = attributes(tag);
		return { id, type: type.replace(/^.*\//, ''), target, external: /^external$/i.test(targetmode ?? '') };
	});
}

/** Links that lead out of the file. Those that people have to click aren't meant here. */
export function linksOut(list: readonly Relation[]): Link[] {
	return list.flatMap(({ type, target, external }): Link[] => {
		if (!external || !target || /^hyperlink$/i.test(type)) return [];
		if (/template$/i.test(type)) return isAway(target) ? [{ id: 'template', text: target }] : [];
		if (isAway(target)) return [{ id: /^(?:image|video|audio|media)$/i.test(type) ? 'picture' : 'object', text: target }];
		return /^(?:externalLinkPath|oleObject|package)$/i.test(type) ? [{ id: 'book', text: target }] : [];
	});
}

// ── Fields ────────────────────────────────────────────────────────

/** How old Word files mark a field, and how the XML of new ones is written here: start, what it shows, end. */
const [START, SHOWN, END] = ['\x13', '\x14', '\x15'];

/** Word calculates these when it opens a file or updates it. One can be built from others, letter by letter. */
export function fieldsIn(text: string): Link[] {
	const out: Link[] = [];
	const open: { text: string; code: boolean }[] = [];
	const done = (field: string): string => {
		const letters = /^\s*QUOTE\s+((?:\d{1,7}\s*)+)$/i.exec(field)?.[1];
		if (letters) return letters.trim().split(/\s+/).map((n) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : '')).join('');
		const quoted = /^\s*QUOTE\s+"?([^"]*)"?\s*$/i.exec(field)?.[1];
		if (quoted !== undefined) return quoted;
		const clean = field.replace(/[\0-\x1f]+/g, ' ').trim();
		if (/^DDE(?:AUTO)?\s/i.test(clean)) out.push({ id: 'dde', text: clean.slice(0, 2000) });
		const [, kind, rest] = /^(INCLUDE(?:PICTURE|TEXT)|IMPORT|LINK)\s+(.+)$/i.exec(clean) ?? [];
		const target = rest && /(?:"([^"]+)"|(\S+))/.exec(rest.replace(/^(?:[A-Z]\w*\.\S+\s+)/i, ''));
		const address = (target?.[1] ?? target?.[2] ?? '').replaceAll('\\\\', '\\');
		if (address && isAway(address)) out.push({ id: /PICTURE/i.test(kind!) ? 'picture' : 'object', text: address });
		return '';
	};
	for (const [piece] of text.matchAll(/[\x13-\x15]|[^\x13-\x15]+/g)) {
		const last = open.at(-1);
		if (piece === START) {
			if (open.length < 50) open.push({ text: '', code: true });
		} else if (piece === SHOWN) {
			if (last) last.code = false;
		} else if (piece === END) {
			const field = open.pop();
			const made = field ? done(field.text) : '';
			const outer = open.at(-1);
			if (outer?.code) outer.text += made;
		} else if (last?.code && last.text.length < 10_000) last.text += piece.slice(0, 10_000);
	}
	// In a damaged file, or one that's built to mislead, a field may not end.
	while (open.length) done(open.pop()!.text);
	return out;
}

/** The fields in a part of a newer Word file, written like those in an old one. */
export function fieldText(xml: string): string {
	let out = '';
	for (const [tag, text] of xml.matchAll(/<(?:[\w.-]+:)?(?:fldChar|fldSimple)\b[^>]*>|<(?:[\w.-]+:)?(?:instrText|delInstrText)\b[^>]*>([^<]*)</g)) {
		if (text !== undefined) out += plain(text);
		else {
			const { fldchartype, instr } = attributes(tag);
			if (instr !== undefined) out += `${START}${instr}${END}`;
			else out += fldchartype === 'begin' ? START : fldchartype === 'separate' ? SHOWN : fldchartype === 'end' ? END : '';
		}
	}
	return out;
}

// ── Files inside ──────────────────────────────────────────────────

const FIRST: [start: string, name: string][] = [['MZ', '.exe'], ['L\0\0\0\x01\x14\x02\0', '.lnk'], ['PK\x03\x04', '.zip'], ['%PDF', '.pdf'], ['{\\rtf', '.rtf'], ['\xd0\xcf\x11\xe0', '.doc']];

/** Files that someone dropped into the document. Double-clicking one opens it. */
export function filesIn(root: CfbEntry): Link[] {
	const out: Link[] = [];
	const visit = (entry: CfbEntry, depth: number) => {
		for (const inner of entry.children) {
			if (!inner.read) {
				if (depth < 20) visit(inner, depth + 1);
			} else if (/^\x01Ole10Native$/i.test(inner.name) && out.length < 500) {
				try {
					out.push(readPackage(inner.read()));
				} catch {
					// Not a file that somebody put there.
				}
			}
		}
	};
	visit(root, 0);
	return out;
}

function readPackage(bytes: Uint8Array): Link {
	const view = viewOf(bytes);
	// Other programs keep their own data here, without a name.
	if (view.getUint16(4, true) !== 2) throw new RangeError();
	let at = 6;
	const text = () => {
		const end = bytes.indexOf(0, at);
		if (end < 0) throw new RangeError();
		const own = new TextDecoder('windows-1252').decode(bytes.subarray(at, end));
		at = end + 1;
		return own;
	};
	const name = text().slice(0, 300);
	const path = text();
	at += 4;
	at += 4 + view.getUint32(at, true);
	const start = String.fromCharCode(...bytes.subarray(at + 4, at + 12));
	const real = FIRST.find(([first]) => start.startsWith(first))?.[1];
	// The name that's shown can be anything. Windows opens the file by what the path ends in, or what it contains.
	const ending = /\.\w{1,8}$/.exec(path)?.[0] ?? '';
	return { id: 'file', text: name + (ending && !name.toLowerCase().endsWith(ending.toLowerCase()) ? ` (${ending.slice(1)})` : ''), runs: canRun(name) || canRun(`a${ending}`) || real === '.exe' || real === '.lnk' };
}
