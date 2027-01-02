/** Opens an Office file to look for macros and for what it does without any. Nothing in it is ever run. */
import { extOf, phrase, ToolError, uiLabel, type TFile } from '@tiffin/core';
import { readCompound, type CfbEntry } from '../../lib/cfb';
import { canRun } from '../../lib/email';
import { isGone } from '../../lib/gone';
import { bytesOf } from '../../lib/util';
import { openArchive, Unreadable, type Archive, type Part } from '../archive';
import { visible } from '../certificate';
import { ddeInBinary, ddeInXml, sheetsInOld, sheetsInZip, type Auto } from './excel';
import { connectionsIn, connectionsInBinary, fieldsIn, fieldText, filesIn, isAway, isWanted, linksOut, relations, ribbonMacros, slideActions, type Link, type Relation } from './links';
import { folderOf, mainPart, Pack, partName } from './pack';
import { slidesIn } from './slides';
import { unlock } from './unlock';
import { findCode, newRoom, projectsIn, readProject, unpackInto, type Module, type Project, type Room } from './vba';
import { oldWord } from './word-old';
import { tagsIn, textOf } from './xml';

export type Program = 'word' | 'excel' | 'powerpoint';
export interface Office {
	program: Program;
	/** The format since 2007, a ZIP with parts. */
	newer: boolean;
	modules: Module[];
	auto: Auto[];
	links: Link[];
	/** Texts in the compiled copy of a module that its code doesn't have. One can be left over from before a change. */
	differs: Project['differs'];
	/** Its macros ask for a password before they show their code. */
	locked: boolean;
	/** The list of its modules is damaged or gone, so the code was searched for. */
	searched: boolean;
	/** Its contents are locked with a password. In old files, macros aren't. */
	sealed: boolean;
	/** It was opened with the password that Excel has for everybody, or with one that somebody typed. */
	lockedWith: 'excel' | 'password' | null;
	/** Parts that can't be read. */
	unread: string[];
	/** Something else couldn't be looked at: it came after a limit, or its place in the file isn't clear. */
	cut: boolean;
	/** The file without its password, if it had one. */
	blob: Blob;
}
/** It can't be opened without the right password. */
export interface Asks { asks: 'password'; wrong: boolean }

export const MAX_OFFICE = 200 * 1024 * 1024;
/** Files in files. Nobody needs more. */
const MAX_DEPTH = 3;
const MAX_LINKS = 1000;

const notOffice = (name: string) => new ToolError(phrase('“{name}” isn’t a Word, Excel or PowerPoint file, or it’s damaged.', { name }), uiLabel('Choose a file such as .xlsm, .xls, .docm, .doc or .pptm.'));
/** Office goes by what a file contains, and not by its name: RTF, a web page, XML, a list for Excel, or a table from before 1993. */
const OTHERS = /^\s*(?:\{\\rt|MIME-Version:|<(?:!doctype\s|html|\?xml|\w+:wordDocument|\w*:?Workbook)|ID;P|[\t\0][\0\x02\x04][\x04\x06\x08]\0)/i;
const otherKind = (name: string) => new ToolError(phrase('“{name}” is another kind of file, such as RTF or a web page. It can’t be checked here.', { name }), uiLabel('Word or Excel may open it all the same. Don’t open it if you didn’t expect it.'));
const otherLock = (name: string) => new ToolError(phrase('“{name}” is locked in a way that can’t be opened here.', { name }));
/** Excel tries this one before it asks. Antivirus programs look for it in one word, and that's what join() or replace() would become in the minified code. */
const EXCEL = ['Velvet', 'Sweatshop'].reduce((a, b) => a + b);

/** Streams of an old file, or of one inside a newer file. */
const streamIn = (root: CfbEntry, name: RegExp) => root.children.find((entry) => entry.read && name.test(entry.name));
const safely = <T>(read: () => T): T | undefined => {
	try {
		return read();
	} catch {
		return undefined;
	}
};

/** A document with macros of its own, by its name. */
const WITH_MACROS = /\.(?:docm|dotm|xlsm|xltm|xlsb|xlam|pptm|ppsm|potm|ppam)$/i;
/** Objects of other programs end in .bin, which would be a program in a mail. */
const mayRun = (name: string) => WITH_MACROS.test(name) || (!/\.bin$/i.test(name) && canRun(name));
const documentIn = (root: CfbEntry) => root.children.some((entry) => entry.read && /^(?:PowerPoint Document|WordDocument|Workbook|Book)$/i.test(entry.name));

class Collected {
	readonly modules: Module[] = [];
	readonly auto: Auto[] = [];
	readonly links: Link[] = [];
	readonly differs: Project['differs'] = [];
	locked = false;
	searched = false;
	sealed = false;
	cut = false;
	readonly unread: string[] = [];

	projects(root: CfbEntry, room: Room, inside?: string): number {
		const found = projectsIn(root).map((project) => readProject(project, room));
		for (const project of found) {
			this.modules.push(...project.modules.map((module) => ({ ...module, inside })));
			this.differs.push(...project.differs);
			this.lost(...project.unread);
			this.locked ||= project.locked;
			this.searched ||= project.searched;
		}
		return found.length;
	}

	/** In a container that can't be read, packed code still starts in a way that can be found. */
	search(bytes: Uint8Array, room: Room, inside?: string): boolean {
		const found = findCode(bytes);
		for (const [i, from] of found.entries()) {
			const code = new TextDecoder('windows-1252').decode(unpackInto(room, bytes, from));
			this.modules.push({ name: /Attribute VB_Name = "([^"]+)"/.exec(code)?.[1] ?? `Module ${i + 1}`, kind: 'module', code: code.replace(/\r\n?/g, '\n').replace(/^(?:Attribute VB_.*\n)+/, ''), inside });
			this.searched = true;
		}
		return found.length > 0;
	}

	link(...links: readonly Link[]): void {
		for (const { id, text, runs } of links) {
			if (this.links.some((other) => id === other.id && text === other.text && runs === other.runs)) continue;
			if (this.links.length < MAX_LINKS) this.links.push({ id, text: text.slice(0, 2000), runs });
			else this.cut = true;
		}
	}

	lost(...parts: readonly string[]): void {
		this.unread.push(...parts.map((part) => visible(part.slice(0, 300))));
	}

	/** What a document inside this one brings, once somebody opens it. Whether it can run something then. */
	adopt(inner: Read, name: string): boolean {
		this.modules.push(...inner.modules.map((module) => ({ ...module, inside: module.inside ? `${name}: ${module.inside}` : name })));
		this.differs.push(...inner.differs);
		this.lost(...inner.unread.map((part) => `${name}: ${part}`));
		this.cut ||= inner.cut || inner.sealed;
		this.searched ||= inner.searched;
		return inner.modules.some(({ code }) => code.trim()) || inner.differs.length > 0 || inner.auto.length > 0 || inner.links.some(({ id, runs }) => runs || id === 'template' || id === 'dde');
	}
}

type Read = Omit<Office, 'blob' | 'lockedWith'>;

async function readOld(bytes: Uint8Array, name: string, root: CfbEntry | undefined, room: Room, depth = 0): Promise<Read> {
	const found = new Collected();
	const ending = extOf(name);
	const byName = /^x/.test(ending) ? 'excel' : /^p/.test(ending) ? 'powerpoint' : 'word';
	if (!root) {
		if (!found.search(bytes, room)) throw notOffice(name);
		found.lost(name);
		return { program: byName, newer: false, ...found };
	}
	const streams = { powerpoint: streamIn(root, /^PowerPoint Document$/i), word: streamIn(root, /^WordDocument$/i), excel: streamIn(root, /^(?:Workbook|Book)$/i) };
	const read = (entry: CfbEntry) => {
		const own = safely(() => entry.read!());
		if (!own) found.lost(entry.name);
		return own ?? new Uint8Array();
	};
	const projects = found.projects(root, room);
	found.link(...filesIn(root));
	// A file that's built to mislead can be one for several programs.
	if (streams.powerpoint) {
		found.sealed = !!streamIn(root, /^EncryptedSummary$/i);
		const { objects, programs, macros, lost } = slidesIn(read(streams.powerpoint));
		found.cut ||= lost > 0;
		found.link(...programs.map((text): Link => ({ id: 'program', text: text || '…', runs: true })));
		found.auto.push(...macros.filter(Boolean).map((text): Auto => ({ when: 'over', name: text, place: '' })));
		for (const object of objects) {
			const inner = safely(() => readCompound(object));
			// Other programs keep their own data here.
			if (!inner) continue;
			if (!found.projects(inner, room)) await inside(found, object, inner, '', room, depth);
		}
	}
	if (streams.word) {
		const stream = read(streams.word);
		found.sealed ||= ((stream[11] ?? 0) & 1) === 1;
		const { texts, templates } = oldWord(stream, root.children.filter((entry) => entry.read && /^[01]Table$/i.test(entry.name)).map((entry) => ({ name: entry.name, bytes: read(entry) })));
		for (const text of texts) found.link(...fieldsIn(text));
		found.link(...templates.filter(isAway).map((text): Link => ({ id: 'template', text })));
	}
	if (streams.excel) {
		const { modules, auto, links, unread, sealed, older } = await sheetsInOld(bytes, root).catch(() => {
			found.lost(streams.excel!.name);
			return { modules: [], auto: [], links: [], unread: [], sealed: false, older: [] };
		});
		found.sealed ||= sealed;
		found.modules.push(...modules);
		found.auto.push(...auto);
		found.link(...links);
		found.lost(...unread, ...(projects ? [] : older));
	}
	const program = streams[byName] ? byName : (['powerpoint', 'word', 'excel'] as const).find((own) => streams[own]);
	if (!program && !found.modules.length) throw notOffice(name);
	return { program: program ?? 'word', newer: false, ...found };
}

/** What's in a container: files that somebody put there, or a whole document. Without a name, it's only told what runs. */
async function inside(found: Collected, bytes: Uint8Array, root: CfbEntry, name: string, room: Room, depth: number): Promise<void> {
	const files = filesIn(root);
	found.link(...files);
	if (!documentIn(root)) {
		if (!files.length && name) found.link({ id: 'file', text: name, runs: mayRun(name) });
		return;
	}
	if (depth >= MAX_DEPTH) {
		found.cut = true;
		return;
	}
	const runs = found.adopt(await readOld(bytes, name || 'x', root, room, depth + 1), name || '…');
	if (name || runs) found.link({ id: 'file', text: name || '…', runs });
}

const start = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 64));
/** By its first bytes, in one of the ways that XML can be written. */
const isXml = (bytes: Uint8Array) => /^(?:\xef\xbb\xbf)?\s*<|^\xff\xfe|^\xfe\xff|^\0<|^\s{64}/.test(start(bytes));

const PROGRAMS: Record<string, Program> = { document: 'word', workbook: 'excel', presentation: 'powerpoint' };
/** What the document is, by its first tag, or else by what the file says about it. */
async function programOf(pack: Pack, main: Part): Promise<Program | undefined> {
	const first = await pack.archive.start(main).catch(() => new Uint8Array());
	const root = isXml(first) ? tagsIn(textOf(first)).next().value?.name : undefined;
	if (root && Object.hasOwn(PROGRAMS, root)) return PROGRAMS[root];
	const types = pack.find('[Content_Types].xml');
	const said = types ? await pack.text(types).catch(() => '') : '';
	return /\.bin$/i.test(main.name) && /ms-excel/i.test(said) ? 'excel' : (['word', 'excel', 'powerpoint'] as const).find((own) => main.name.toLowerCase().startsWith({ word: 'word/', excel: 'xl/', powerpoint: 'ppt/' }[own]));
}

/**
 * Whoever made the file chose the names of its parts. So what's in them decides, and what other parts call them. Office
 * goes by that, too.
 */
async function readNewer(archive: Archive, name: string, room: Room, depth = 0): Promise<Read> {
	const found = new Collected();
	const pack = new Pack(archive);
	found.cut = archive.odd.size > 0 || pack.isDouble;
	/** Reads something, and says so when that fails. */
	const attempt = async (part: Part, work: () => Promise<void>) => {
		try {
			await work();
		} catch (error) {
			// The file itself can't be read any more.
			if (isGone(error)) throw error;
			found.lost(part.name);
		}
	};
	const main = await mainPart(pack);
	const program = main && (await programOf(pack, main));
	if (!main || !program) throw notOffice(name);

	const links = new Map<string, Relation[]>();
	const types = new Map<Part, string>();
	for (const part of archive.parts)
		if (/\.rels$/i.test(part.name))
			await attempt(part, async () => {
				const list = relations(await pack.text(part));
				const owner = part.name.replace(/_rels\/([^/]*)\.rels$/i, '$1');
				links.set(partName('', owner).toLowerCase(), list);
				found.link(...linksOut(list));
				for (const { type, target, external } of list) {
					const own = external ? undefined : pack.find(partName(folderOf(owner), target));
					if (own) types.set(own, `${types.get(own) ?? ''} ${type}`);
				}
			});

	const books: string[] = [];
	const macroSheets = new Set<Part>();
	const readXml = async (part: Part, first: Uint8Array) => {
		const whole = first.length === part.size;
		let xml = textOf(first);
		let root = tagsIn(xml).next().value?.name;
		if (program === 'excel' && root && !isWanted(root)) return;
		if (!whole) {
			xml = await pack.text(part);
			root = tagsIn(xml).next().value?.name;
		}
		if (root === 'customUI') found.auto.push(...ribbonMacros(xml).map((own): Auto => ({ when: 'open', name: own, place: '' })));
		else if (root === 'workbook') books.push(xml);
		else if (root === 'macrosheet') macroSheets.add(part);
		else if (root === 'externalLink') found.link(...ddeInXml(xml));
		else if (root === 'connections') found.link(...connectionsIn(xml));
		if (program === 'word') found.link(...fieldsIn(fieldText(xml)));
		if (program === 'powerpoint') {
			const { programs, macros } = slideActions(xml, links.get(partName('', part.name).toLowerCase()) ?? []);
			found.link(...programs.map((text): Link => ({ id: 'program', text, runs: true })));
			found.auto.push(...macros.map((own): Auto => ({ when: 'over', name: own, place: '' })));
		}
	};
	const look = async (part: Part) => {
		const type = types.get(part) ?? '';
		const own = visible(part.name.slice(folderOf(part.name).length).slice(0, 300));
		const isInside = /\/embeddings\//i.test(part.name) || /\b(?:oleObject|package|aFChunk)\b/i.test(type);
		const first = await archive.start(part);
		const begin = start(first);
		if (begin.startsWith('\xd0\xcf\x11\xe0')) {
			const bytes = await pack.read(part);
			const root = safely(() => readCompound(bytes));
			if (!root) {
				if (!found.search(bytes, room, isInside ? own : undefined)) throw new Unreadable('A damaged container');
			} else if (documentIn(root)) await inside(found, bytes, root, own, room, depth);
			else {
				const projects = found.projects(root, room, isInside ? own : undefined);
				if (isInside) await inside(found, bytes, root, projects ? '' : own, room, depth);
				else found.link(...filesIn(root));
				if (isInside && projects) found.link({ id: 'file', text: own, runs: true });
			}
		} else if (begin.startsWith('PK\x03\x04')) {
			const inner = await archive.inside(part);
			if (!inner) throw new Unreadable('Not a ZIP');
			if (depth >= MAX_DEPTH) found.cut = true;
			const read = depth < MAX_DEPTH ? await readNewer(inner, own, room, depth + 1).catch((error: unknown) => {
				if (error instanceof ToolError) return null;
				throw error;
			}) : null;
			const runs = (read && found.adopt(read, own)) || mayRun(own) || (!read && inner.parts.some((entry) => canRun(entry.name)));
			// Word puts such a text into its own, with everything in it.
			if (read && /\baFChunk\b/i.test(type)) found.link(...read.links);
			found.link({ id: 'file', text: own, runs });
		// Word opens it along with the document. It can have objects and templates, too.
		} else if (begin.startsWith('{\\rt')) throw new Unreadable('RTF');
		else if (isXml(first) && !/^\s*<(?:!doctype\s+html|html)/i.test(begin)) {
			await readXml(part, first);
			if (isInside) found.link({ id: 'file', text: own, runs: mayRun(own) });
		} else if (/vbaProject(?!Signature)/i.test(`${type} ${own}`)) {
			if (!found.search(await pack.read(part), room)) throw new Unreadable('No code');
		} else if (/\bexternalLink\b/i.test(type)) found.link(...ddeInBinary(await pack.read(part)));
		else if (/\bconnections\b/i.test(type)) found.link(...connectionsInBinary(await pack.read(part)));
		else if (isInside || begin.startsWith('MZ')) found.link({ id: 'file', text: own, runs: mayRun(own) || begin.startsWith('MZ') });
	};
	for (const part of archive.parts) if (!/(?:\/|\.rels)$/i.test(part.name)) await attempt(part, () => look(part));

	if (program === 'excel')
		await attempt(main, async () => {
			const { modules, auto, links: others, unread } = await sheetsInZip(pack, main, books, macroSheets);
			found.modules.push(...modules);
			found.auto.push(...auto);
			found.link(...others);
			found.lost(...unread);
		});
	return { program, newer: true, ...found };
}

/** A locked file, opened. */
async function open(root: CfbEntry, name: string, password?: string): Promise<{ blob: Blob; lockedWith: 'excel' | 'password' } | Asks> {
	try {
		for (const [own, lockedWith] of [[EXCEL, 'excel'], [password, 'password']] as const) {
			const bytes = own && (await unlock(root, own));
			if (bytes) return { blob: new Blob([bytes]), lockedWith };
		}
	} catch (error) {
		throw error instanceof Unreadable ? otherLock(name) : notOffice(name);
	}
	return { asks: 'password', wrong: !!password };
}

export async function openOfficeFile({ name, blob }: TFile, password?: string): Promise<Office | Asks> {
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	if (blob.size > MAX_OFFICE) throw new ToolError(phrase('“{name}” is larger than {count} MB, the most this device can open here.', { name, count: MAX_OFFICE / 1024 / 1024 }));
	const begin = new Uint8Array(await blob.slice(0, 300).arrayBuffer());
	const room = newRoom();
	let lockedWith: Office['lockedWith'] = null;
	if (begin[0] === 0xd0 && begin[1] === 0xcf) {
		const bytes = await bytesOf(blob);
		const root = safely(() => readCompound(bytes));
		if (!root || !streamIn(root, /^EncryptedPackage$/i)) {
			const office = await readOld(bytes, name, root, room);
			return { ...office, cut: office.cut || room.cut, blob, lockedWith };
		}
		const opened = await open(root, name, password);
		if ('asks' in opened) return opened;
		({ blob, lockedWith } = opened);
	}
	const archive = await openArchive(blob);
	if (!archive) throw OTHERS.test(String.fromCharCode(...begin)) ? otherKind(name) : notOffice(name);
	const office = await readNewer(archive, name, room).catch((error: unknown) => {
		throw error instanceof ToolError ? error : notOffice(name);
	});
	return { ...office, cut: office.cut || room.cut, blob, lockedWith };
}
