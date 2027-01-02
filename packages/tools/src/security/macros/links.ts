/**
 * What an Office file does without any macro: it can take its template or an object from the internet, ask other programs
 * for data (DDE, which has been used to start them), and carry files of any kind.
 */
import type { CfbEntry } from '../../lib/cfb';
import { canRun } from '../../lib/email';
import { viewOf } from '../archive';
import { attributes, tagsIn, valuesIn } from './xml';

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
		/** A program that a click starts, or only the mouse. */
		| 'program'
		/** A file inside. */
		| 'file';
	text: string;
	/** For a file inside: it can run code when it's opened. */
	runs?: boolean;
}

/**
 * On another computer: with a protocol, or a server's name after two strokes, in any of the ways that Windows takes for it.
 * Opening the file fetches it.
 */
export function isAway(target: string): boolean {
	const own = target.trim();
	const scheme = /^([a-z][a-z\d+.-]+):/i.exec(own)?.[1]?.toLowerCase();
	if (scheme && scheme !== 'file') return /^[\\/]/.test(own.slice(scheme.length + 1)) || /^(?:https?|ftps?|mhtml|mk|its|ms-[\w-]+|search(?:-ms)?|x-[\w-]+|(?:java|vb)script)$/.test(scheme);
	const path = own.slice(scheme ? 5 : 0).replaceAll('\\', '/');
	// \\?\C:\ is this computer, and \\?\UNC\server isn't.
	if (/^\/\/[?.]\//.test(path)) return /^\/\/[?.]\/unc\//i.test(path);
	const strokes = /^\/*/.exec(path)![0].length;
	// file:///C:/ has three, and a server comes after two, or after more than three.
	return strokes >= 2 && !(scheme && strokes === 3) && /^\/+(?![a-z][:|]|localhost\/)[^/]/i.test(path);
}

export interface Relation {
	id: string;
	/** The last word of its type, such as worksheet or attachedTemplate. */
	type: string;
	target: string;
	external: boolean;
}
const RELATIONSHIP = new Set(['Relationship']);
export function relations(xml: string): Relation[] {
	return Array.from(tagsIn(xml, RELATIONSHIP)).flatMap(({ source, isEnd }) => {
		if (isEnd) return [];
		const { id = '', type = '', target = '', targetmode } = attributes(source);
		// With a protocol, it isn't a part of this file, whatever else it says.
		return [{ id, type: type.trim().replace(/^.*\//, ''), target, external: /^\s*external\s*$/i.test(targetmode ?? '') || /^\s*(?:[a-z][a-z\d+.-]+:|\\\\)/i.test(target) }];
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

const ROOT = /^(?:workbook|macrosheet|externalLink|connections|customUI)$/;
/** What a part of a workbook is, by its first tag. The others, such as sheets, can be large and have nothing to look for. */
export const isWanted = (root: string): boolean => ROOT.test(root);

/** A ribbon of its own can name macros that run as soon as it's there, or to find out what stands on its buttons. */
export function ribbonMacros(xml: string): string[] {
	const out = new Set<string>();
	for (const { source, isEnd } of tagsIn(xml)) if (!isEnd) for (const [name, value] of Object.entries(attributes(source))) if (/^(?:onload|loadimage|get\w+)$/.test(name) && value) out.add(value);
	return [...out];
}

const CONNECTIONS = new Set(['connection', 'webPr', 'textPr']);
/** Where a workbook gets its tables from. Some of them come as soon as it's opened. */
export function connectionsIn(xml: string): Link[] {
	const out: Link[] = [];
	let atOnce = false;
	for (const { name, source, isEnd } of tagsIn(xml, CONNECTIONS)) {
		if (isEnd) continue;
		const own = attributes(source);
		if (name === 'connection') atOnce = /^(?:1|true)$/.test(own.refreshonload ?? '');
		for (const address of [own.url, own.sourcefile, own.odcfile]) if (address && isAway(address)) out.push({ id: atOnce ? 'object' : 'book', text: address });
	}
	return out;
}

/** The same in an .xlsb, where only the addresses can be read, and not when they're used. */
export function connectionsInBinary(bytes: Uint8Array): Link[] {
	const names = [bytes, bytes.subarray(1)].flatMap((own) => new TextDecoder('utf-16le').decode(own).match(/(?:https?:\/\/|\\\\)[\x21-\x7e]{4,300}/gi) ?? []);
	return [...new Set(names)].filter(isAway).map((text) => ({ id: 'book', text }));
}

// ── Slides ────────────────────────────────────────────────────────

/** %20 in an address is a space. */
export function unescaped(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		// A stray % in a name.
		return text;
	}
}

/** What a click or the mouse starts: a program, or a macro that runs without a click. */
export function slideActions(xml: string, list: readonly Relation[]): { programs: string[]; macros: string[] } {
	const [programs, macros] = [new Set<string>(), new Set<string>()];
	for (const { name, source, isEnd } of tagsIn(xml)) {
		if (isEnd || !source.includes('action')) continue;
		const { action = '' } = attributes(source);
		const own = valuesIn(source);
		if (/^\s*ppaction:\/\/program/i.test(action)) programs.add(unescaped(list.find(({ id, target }) => target && own.includes(id))?.target ?? action));
		const macro = /^\s*ppaction:\/\/macro\?name=(.+)$/i.exec(action)?.[1];
		if (macro && !/click/i.test(name)) macros.add(macro);
	}
	return { programs: [...programs], macros: [...macros] };
}

// ── Fields ────────────────────────────────────────────────────────

/** How old Word files mark a field, and how the XML of new ones is written here: start, what it shows, end. */
const [START, SHOWN, END] = ['\x13', '\x14', '\x15'];

/** Word calculates these when it opens a file or updates it. One can be built from others, letter by letter. */
export function fieldsIn(text: string): Link[] {
	const out: Link[] = [];
	const open: { text: string; code: boolean }[] = [];
	/** Texts that one field keeps for others. */
	const kept = new Map<string, string>();
	const done = (field: string): string => {
		const clean = field.replace(/[\0-\x1f\s]+/g, ' ').replace(/(?: ?\\[*@#!] ?\w+)+ ?$/, '').trim();
		const [, command = '', rest = ''] = /^([a-z]+)\b ?(.*)$/is.exec(clean) ?? [];
		const own = /^"?([^"]*)"?$/.exec(rest)?.[1];
		if (/^QUOTE$/i.test(command)) {
			if (/^(?:0x[\da-f]{1,6}|\d{1,7})(?: (?:0x[\da-f]{1,6}|\d{1,7}))*$/i.test(rest)) return rest.split(' ').map((n) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : '')).join('');
			return own ?? '';
		}
		const [, name, value] = (/^SET$/i.test(command) && /^(\S+) "?([^"]*)"?$/.exec(rest)) || [];
		if (name) {
			kept.set(name.toLowerCase(), value!);
			return '';
		}
		if (/^DDE(?:AUTO)?$/i.test(command) && rest) out.push({ id: 'dde', text: clean.slice(0, 2000) });
		if (/^(?:INCLUDE(?:PICTURE|TEXT)|IMPORT|LINK)$/i.test(command)) {
			const address = Array.from(rest.matchAll(/"([^"]+)"|(\S+)/g), ([, quoted, bare]) => (quoted ?? bare)!.replaceAll('\\\\', '\\')).find(isAway);
			if (address) out.push({ id: /PICTURE/i.test(command) ? 'picture' : 'object', text: address });
		}
		return kept.get((/^REF$/i.test(command) ? rest : clean).toLowerCase()) ?? '';
	};
	for (const [piece] of text.matchAll(/[\x13-\x15]|[^\x13-\x15]+/g)) {
		const last = open.at(-1);
		if (piece === START) {
			if (open.length < 1000) open.push({ text: '', code: true });
		} else if (piece === SHOWN) {
			if (last) last.code = false;
		} else if (piece === END) {
			const field = open.pop();
			const made = field ? done(field.text) : '';
			const outer = open.at(-1);
			if (outer?.code) outer.text += made;
		// Any number of spaces is one.
		} else if (last?.code && last.text.length < 10_000) last.text += piece.replace(/\s+/g, ' ').slice(0, 10_000);
	}
	// In a damaged file, or one that's built to mislead, a field may not end.
	while (open.length) done(open.pop()!.text);
	return out;
}

const FIELDS = new Set(['fldChar', 'fldSimple', 'instrText', 'delInstrText']);
/** The fields in a part of a newer Word file, written like those in an old one. */
export function fieldText(xml: string): string {
	let out = '';
	for (const { name, source, text, isEnd } of tagsIn(xml, FIELDS)) {
		if (isEnd) continue;
		const { fldchartype, instr = '' } = attributes(source);
		if (name === 'fldSimple') out += `${START}${instr}${END}`;
		else if (name === 'fldChar') out += fldchartype === 'begin' ? START : fldchartype === 'separate' ? SHOWN : fldchartype === 'end' ? END : '';
		else out += text;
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
			} else if (/^\x01Ole10Native$/i.test(inner.name)) {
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
