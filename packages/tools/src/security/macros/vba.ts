/**
 * The macros in an Office file: a small project of text modules, each packed in its own way (MS-OVBA). Only their text is
 * read. Nothing here can run it. https://learn.microsoft.com/openspecs/office_file_formats/ms-ovba
 */
import { codePage } from '../../lib/rtf-body';
import type { CfbEntry } from '../../lib/cfb';
import { viewOf } from '../archive';

export type ModuleKind =
	/** Code on its own. */
	| 'module'
	/** Code that belongs to the document, a sheet or a class. */
	| 'class'
	/** A window with buttons and boxes, and the texts on them. */
	| 'form' | 'texts'
	/** A sheet with Excel 4 macros. */
	| 'sheet';
export interface Module {
	name: string;
	kind: ModuleKind;
	code: string;
	/** In the file, but not in the project's own list. */
	unlisted?: boolean;
	/** A sheet that isn't shown. 2 is for one that Excel's menus don't offer either. */
	hidden?: number;
	/** The document inside this file that it belongs to. */
	inside?: string;
}
export interface Project {
	modules: Module[];
	/** Texts that are in the compiled copy of a module, but not in its code, and how many it has in all. `more`: it has more lines. */
	differs: { module: string; texts: string[]; of: number; more: boolean }[];
	/** It asks for a password before it shows its code. */
	locked: boolean;
	/** The list of modules couldn't be read, so they were looked for. */
	searched: boolean;
	/** Modules that are in the list, and can't be read. */
	unread: string[];
}

/** Of one module, and of all of a file. A few bytes can unpack to thousands. */
const MAX_MODULE = 8 * 1024 * 1024;
const MAX_ALL = 32 * 1024 * 1024;
const MAX_MODULES = 2000;

/** How much code may still come out of one file, and whether something didn't fit. */
export interface Room { code: number; cut: boolean }
export const newRoom = (): Room => ({ code: MAX_ALL, cut: false });
/** Unpacks code as long as there's room for it. */
export function unpackInto(room: Room, packed: Uint8Array, from: number): Uint8Array {
	const limit = Math.min(MAX_MODULE, room.code);
	const code = unpack(packed, from, limit);
	room.code -= code.length;
	if (code.length + 4096 > limit) room.cut = true;
	return code;
}

/** Unpacks from a place on, as far as it makes sense. Each chunk holds up to 4 KB and repeats what came before in it. */
export function unpack(packed: Uint8Array, from = 0, limit = MAX_MODULE): Uint8Array {
	let out = new Uint8Array(Math.min(limit, Math.max(4096, (packed.length - from) * 4)));
	let size = 0;
	if (packed[from] !== 1) return out.subarray(0, 0);
	for (let at = from + 1; at + 2 <= packed.length && size + 4096 <= limit; ) {
		const head = packed[at]! | (packed[at + 1]! << 8);
		const end = Math.min(packed.length, at + (head & 0xfff) + 3);
		if (((head >> 12) & 7) !== 3) break;
		if (size + 8192 > out.length) {
			const larger = new Uint8Array(Math.min(limit, out.length * 2 + 8192));
			larger.set(out);
			out = larger;
		}
		at += 2;
		const start = size;
		if (!(head & 0x8000)) {
			out.set(packed.subarray(at, at + 4096), size);
			size += Math.min(4096, packed.length - at);
			at += 4096;
			continue;
		}
		while (at < end && size - start < 4096) {
			const flags = packed[at++]!;
			for (let bit = 0; bit < 8 && at < end && size - start < 4096; bit++) {
				if (!((flags >> bit) & 1)) {
					out[size++] = packed[at++]!;
					continue;
				}
				// How many bits say where to copy from grows with what's there already.
				const bits = Math.max(4, 32 - Math.clz32(size - start - 1));
				const token = packed[at]! | ((packed[at + 1] ?? 0) << 8);
				at += 2;
				const back = (token >> (16 - bits)) + 1;
				const length = Math.min((token & (0xffff >> bits)) + 3, start + 4096 - size);
				if (back > size - start) return out.subarray(0, size);
				for (let i = 0; i < length; i++, size++) out[size] = out[size - back]!;
			}
		}
		at = end;
	}
	return out.subarray(0, size);
}

const child = (folder: CfbEntry | undefined, name: string) => folder?.children.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
const readable = (entry: CfbEntry | undefined): Uint8Array | null => {
	try {
		return entry?.read?.() ?? null;
	} catch {
		return null;
	}
};

const decoder = (page: number | undefined) => {
	try {
		return new TextDecoder(codePage(page));
	} catch {
		return new TextDecoder('windows-1252');
	}
};
/** Module files start with lines that VBA itself doesn't show. */
const shown = (code: string) => code.replace(/^(?:Attribute VB_\w+ = .*(?:\r\n?|\n|$)|\s*(?:\r\n?|\n))+/, '').replace(/\r\n?/g, '\n').trimEnd();

/** How packed code starts: a 1, two bytes of size, a zero, and "Attribut" letter by letter. */
const START = [0, 65, 116, 116, 114, 105, 98, 117, 116];
export function findCode(bytes: Uint8Array): number[] {
	const found: number[] = [];
	for (let at = bytes.indexOf(0); at >= 0 && found.length < MAX_MODULES; at = bytes.indexOf(0, at + 1))
		if (at >= 3 && bytes[at - 3] === 1 && START.every((v, i) => bytes[at + i] === v)) found.push(at - 3);
	return found;
}

interface Listed { name: string; stream: string; offset: number; kind: ModuleKind }
/** The project's list of modules, with where the text starts in each one's stream. */
function readList(dir: Uint8Array, room: Room): { page: number | undefined; list: Listed[] } {
	const view = viewOf(dir);
	let page: number | undefined;
	const list: Listed[] = [];
	const wide = new TextDecoder('utf-16le');
	for (let at = 0; at + 6 <= dir.length; ) {
		const id = view.getUint16(at, true);
		// The version has no size of its own, though it looks like one.
		const size = id === 9 ? 6 : view.getUint32(at + 2, true);
		const data = dir.subarray(at + 6, at + 6 + size);
		const text = () => decoder(page).decode(data);
		const last = list.at(-1);
		if (id === 3 && size === 2) page = view.getUint16(at + 6, true);
		else if (id === 0x19) {
			if (list.length === MAX_MODULES) {
				room.cut = true;
				break;
			}
			list.push({ name: text(), stream: text(), offset: 0, kind: 'module' });
		}
		else if (last) {
			if (id === 0x47) last.name = wide.decode(data) || last.name;
			else if (id === 0x1a) last.stream = text();
			else if (id === 0x32) last.stream = wide.decode(data) || last.stream;
			else if (id === 0x31 && size === 4) last.offset = view.getUint32(at + 6, true);
			else if (id === 0x22) last.kind = 'class';
		}
		at += 6 + size;
	}
	return { page, list };
}

/** Texts of four letters or more in a form's streams, in the order they're in the file. */
function textsIn(bytes: Uint8Array): string[] {
	const out: string[] = [];
	const add = (text: string) => {
		if (/[\p{L}\p{N}]{3}/u.test(text) && !/^(?:Tahoma|MS Sans Serif|Segoe UI|Calibri|Arial)\W?$/i.test(text)) out.push(text.trim());
	};
	const plain = Array.from({ length: Math.ceil(bytes.length / 8192) }, (_, i) => String.fromCharCode(...bytes.subarray(i * 8192, i * 8192 + 8192))).join('');
	for (const [text] of plain.matchAll(/[\x20-\x7e]{4,2000}|(?:[\x20-\x7e]\0){4,2000}/g)) add(text.replaceAll('\0', ''));
	return out;
}
/** A form's own streams, and those of the frames and pages on it. */
const streamsIn = (form: CfbEntry, depth = 0): CfbEntry[] => form.children.flatMap((entry) => (entry.read ? (/^[fo]$/i.test(entry.name) ? [entry] : []) : depth < 20 ? streamsIn(entry, depth + 1) : []));

/**
 * How many lines a module's compiled copy has. Their list comes after this mark, with the length of each. Office runs the copy
 * whether or not the text beside it still says the same, and no copy that Office made has more lines than its text.
 */
function compiledLines(bytes: Uint8Array): number {
	const view = viewOf(bytes);
	for (let at = bytes.indexOf(0xfe); at >= 0 && at + 16 <= bytes.length; at = bytes.indexOf(0xfe, at + 1)) {
		if (bytes[at + 1] !== 0xca || bytes[at + 2] !== 1 || bytes[at + 3] !== 0) continue;
		const count = view.getUint16(at + 4, true);
		if (at + 16 + count * 12 > bytes.length) continue;
		// Only empty lines are no code.
		for (let i = 0; i < count; i++) if (view.getUint16(at + 10 + i * 12, true)) return count;
		return 0;
	}
	return 0;
}
/** The same for the text. Lines that describe something aren't in the copy. */
const textLines = (source: string) => source.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).filter((line) => !/^Attribute /.test(line)).length;

/**
 * Compares a module's text with its compiled copy, which is in the same stream. Office runs the copy if it was made by the
 * same version, so some harmful files keep it and change the text. Long texts stand in the copy as they are.
 */
function missingTexts(compiled: Uint8Array, code: string, text: TextDecoder): { texts: string[]; of: number } {
	const texts: string[] = [];
	let of = 0;
	const known = code.toLowerCase();
	// Nearly all of them stand between quotes. Looking through the whole code for thousands of others would take forever.
	const quoted = new Set(Array.from(known.matchAll(/"((?:[^"\r\n]|"")*)"/g), ([, own]) => own!));
	const asked = new Map<string, boolean>();
	const isThere = (own: string) => {
		const wanted = own.replaceAll('"', '""').toLowerCase();
		let there = quoted.has(wanted) || asked.get(wanted);
		if (there === undefined && asked.size < 2000) asked.set(wanted, (there = known.includes(wanted) || known.includes(own.toLowerCase())));
		return there ?? false;
	};
	// A text in the compiled copy: the number of its command, its length, and then its letters. Versions of Office differ.
	for (let at = 0; at + 4 < compiled.length; at++) {
		if (compiled[at + 1] !== 0 || (compiled[at] !== 0xb9 && compiled[at] !== 0xb6)) continue;
		const size = compiled[at + 2]! | (compiled[at + 3]! << 8);
		if (size < 6 || size > 2000 || at + 4 + size > compiled.length) continue;
		const own = text.decode(compiled.subarray(at + 4, at + 4 + size));
		if (!/^[^\0-\x08\x0e-\x1f\ufffd]+$/.test(own)) continue;
		of++;
		if (texts.length < 50 && !isThere(own)) texts.push(own);
	}
	return { texts, of };
}

/** The folder with the streams "dir" and "_VBA_PROJECT", wherever it is. */
export function projectsIn(root: CfbEntry): { folder: CfbEntry; outer: CfbEntry }[] {
	const out: { folder: CfbEntry; outer: CfbEntry }[] = [];
	const visit = (entry: CfbEntry, depth: number) => {
		for (const inner of entry.children) {
			if (inner.read || depth > 20) continue;
			if (/^vba$/i.test(inner.name) && inner.children.some((c) => c.read)) out.push({ folder: inner, outer: entry });
			else visit(inner, depth + 1);
		}
	};
	visit(root, 0);
	return out;
}

export function readProject({ folder, outer }: { folder: CfbEntry; outer: CfbEntry }, room = newRoom()): Project {
	const project: Project = { modules: [], differs: [], locked: false, searched: false, unread: [] };
	const take = (bytes: Uint8Array, from: number) => unpackInto(room, bytes, from);
	const dir = readable(child(folder, 'dir'));
	const { page, list } = dir ? readList(take(dir, 0), room) : { page: undefined, list: [] };
	const text = decoder(page);
	const settings = text.decode(readable(child(outer, 'PROJECT')) ?? new Uint8Array());
	const forms = new Set([...settings.matchAll(/^BaseClass=(.+?)\r?$/gm)].map(([, name]) => name!.toLowerCase()));
	// Protected projects have a longer value here (MS-OVBA 2.3.1.16), which hides a password.
	project.locked = (/^DPB="([\dA-F]+)"/m.exec(settings)?.[1]?.length ?? 0) > 50;
	const used = new Set<string>();
	for (const { name, stream, offset, kind } of list) {
		const bytes = readable(child(folder, stream));
		used.add(stream.toLowerCase());
		if (!bytes) {
			project.unread.push(name);
			continue;
		}
		let code = take(bytes, offset);
		if (!code.length) {
			const [from] = findCode(bytes);
			if (from !== undefined) code = take(bytes, from);
			else project.unread.push(name);
		}
		const source = text.decode(code);
		project.modules.push({ name, kind: forms.has(name.toLowerCase()) ? 'form' : kind, code: shown(source) });
		const copy = bytes.subarray(0, offset);
		const missing = missingTexts(copy, source, text);
		const more = compiledLines(copy) > textLines(source);
		if (missing.texts.length || more) project.differs.push({ module: name, ...missing, more });
	}
	for (const entry of folder.children) {
		if (!entry.read || used.has(entry.name.toLowerCase()) || /^(?:dir|_VBA_PROJECT|__SRP_\w+)$/i.test(entry.name)) continue;
		const bytes = readable(entry);
		if (!bytes) project.unread.push(entry.name);
		for (const from of bytes ? findCode(bytes) : []) project.modules.push({ name: entry.name, kind: 'module', code: shown(text.decode(take(bytes!, from))), unlisted: list.length > 0 });
	}
	project.searched = !list.length && project.modules.length > 0;
	for (const form of outer.children) {
		if (form.read || form === folder) continue;
		const texts = streamsIn(form).flatMap((entry) => textsIn(readable(entry) ?? new Uint8Array()));
		if (texts.length) project.modules.push({ name: form.name, kind: 'texts', code: texts.join('\n') });
	}
	return project;
}
