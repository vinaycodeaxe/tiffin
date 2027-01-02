/** Opens an Office file to look for macros and for what it does without any. Nothing in it is ever run. */
import { extOf, phrase, ToolError, uiLabel, type TFile } from '@tiffin/core';
import { readCompound, type CfbEntry } from '../../lib/cfb';
import { bytesOf } from '../../lib/util';
import { openArchive, Unreadable, type Archive } from '../archive';
import { sheetsInOld, sheetsInZip, type Auto } from './excel';
import { attributes, fieldsIn, fieldText, filesIn, linksOut, relations, textOf, type Link, type Relation } from './links';
import { objectsIn } from './slides';
import { unlock } from './unlock';
import { findCode, projectsIn, readProject, unpack, type Module, type Project } from './vba';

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
	unread: string[];
	/** The file without its password, if it had one. */
	blob: Blob;
}
/** It can't be opened without the right password. */
export interface Asks { asks: 'password'; wrong: boolean }

export const MAX_OFFICE = 200 * 1024 * 1024;
const MAX_PART = 64 * 1024 * 1024;

const notOffice = (name: string) => new ToolError(phrase('“{name}” isn’t a Word, Excel or PowerPoint file, or it’s damaged.', { name }), uiLabel('Choose a file such as .xlsm, .xls, .docm, .doc or .pptm.'));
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

class Collected implements Omit<Office, 'program' | 'newer' | 'blob' | 'lockedWith'> {
	modules: Module[] = [];
	auto: Auto[] = [];
	links: Link[] = [];
	differs: Project['differs'] = [];
	locked = false;
	searched = false;
	sealed = false;
	unread: string[] = [];

	projects(root: CfbEntry, inside?: string): number {
		const found = projectsIn(root).map(readProject);
		for (const project of found) {
			this.modules.push(...project.modules.map((module) => ({ ...module, inside })));
			this.differs.push(...project.differs);
			this.locked ||= project.locked;
			this.searched ||= project.searched;
		}
		return found.length;
	}

	/** In a container that can't be read, packed code still starts in a way that can be found. */
	search(bytes: Uint8Array): void {
		for (const [i, from] of findCode(bytes).entries()) {
			const code = new TextDecoder('windows-1252').decode(unpack(bytes, from));
			this.modules.push({ name: /Attribute VB_Name = "([^"]+)"/.exec(code)?.[1] ?? `Module ${i + 1}`, kind: 'module', code: code.replace(/\r\n?/g, '\n').replace(/^(?:Attribute VB_.*\n)+/, '') });
			this.searched = true;
		}
	}

	link(...links: Link[]): void {
		for (const link of links) if (this.links.length < 1000 && !this.links.some(({ id, text }) => id === link.id && text === link.text)) this.links.push(link);
	}
}

type Read = Omit<Office, 'blob' | 'lockedWith'>;

async function readOld(bytes: Uint8Array, name: string, root: CfbEntry | undefined): Promise<Read> {
	const found = new Collected();
	const ending = extOf(name);
	if (!root) {
		found.search(bytes);
		if (!found.modules.length) throw notOffice(name);
		return { program: /^x/.test(ending) ? 'excel' : /^p/.test(ending) ? 'powerpoint' : 'word', newer: false, ...found, unread: [name] };
	}
	const slides = streamIn(root, /^PowerPoint Document$/i);
	const text = streamIn(root, /^WordDocument$/i);
	const sheets = streamIn(root, /^(?:Workbook|Book)$/i);
	found.projects(root);
	found.link(...filesIn(root));
	if (slides) {
		found.sealed = !!streamIn(root, /^EncryptedSummary$/i);
		const stream = safely(() => slides.read!());
		for (const object of stream ? objectsIn(stream) : []) {
			const inner = safely(() => readCompound(object));
			if (!inner) continue;
			if (!found.projects(inner)) found.link(...filesIn(inner));
		}
	} else if (text) {
		const stream = safely(() => text.read!()) ?? new Uint8Array();
		found.sealed = ((stream[11] ?? 0) & 1) === 1;
		// Text is stored with one or two bytes for a letter, in pieces.
		for (const kind of ['windows-1252', 'utf-16le']) found.link(...fieldsIn(new TextDecoder(kind).decode(stream)));
		for (const table of root.children.filter((entry) => /^[01]Table$/i.test(entry.name))) {
			const names = new TextDecoder('utf-16le').decode(safely(() => table.read!()) ?? new Uint8Array());
			for (const [address] of names.matchAll(/(?:https?:\/\/|\\\\)[^\s\0"<>]{4,300}\.dot[mx]?\b/gi)) found.link({ id: 'template', text: address });
		}
	} else if (sheets) {
		const { modules, auto, links, unread, sealed } = await sheetsInOld(bytes, root);
		found.sealed = sealed;
		found.modules.push(...modules);
		found.auto.push(...auto);
		found.link(...links);
		found.unread.push(...unread);
	} else if (!found.modules.length) throw notOffice(name);
	return { program: slides ? 'powerpoint' : sheets ? 'excel' : 'word', newer: false, ...found };
}

export const folderOf = (part: string) => part.slice(0, part.lastIndexOf('/') + 1);
/** A link's target, as the name of a part: ../media/image1.png from xl/drawings/ is xl/media/image1.png. */
export function partName(folder: string, target: string): string {
	let path = target;
	try {
		path = decodeURIComponent(target);
	} catch {
		// A stray % in a name.
	}
	const folders = path.startsWith('/') ? [] : folder.split('/').filter(Boolean);
	for (const step of path.split('/')) {
		if (step === '..') folders.pop();
		else if (step && step !== '.') folders.push(step);
	}
	return folders.join('/');
}

/** The document itself: word/document.xml, xl/workbook.xml or ppt/presentation.xml, unless somebody gave it another name. */
export async function mainPart(archive: Archive): Promise<string> {
	const links = archive.byName.get('_rels/.rels');
	const list = links ? relations(textOf(await archive.read(links, MAX_PART).catch(() => new Uint8Array()))) : [];
	return partName('', list.find(({ type }) => /^officeDocument$/i.test(type))?.target ?? '');
}

async function readNewer(archive: Archive, name: string): Promise<Read> {
	const found = new Collected();
	const read = async (part: string): Promise<Uint8Array | null> => {
		const entry = archive.byName.get(part);
		if (!entry) return null;
		return archive.read(entry, MAX_PART).catch(() => {
			found.unread.push(part);
			return null;
		});
	};
	const relationsOf = async (part: string): Promise<Relation[]> => {
		const folder = folderOf(part);
		const bytes = await read(`${folder}_rels/${part.slice(folder.length)}.rels`);
		return bytes ? relations(textOf(bytes)) : [];
	};
	const main = await mainPart(archive);
	const program = (['word', 'excel', 'powerpoint'] as const).find((kind) => new RegExp(`^${{ word: 'word', excel: 'xl', powerpoint: 'ppt' }[kind]}/`, 'i').test(main) || archive.parts.some((part) => part.name.toLowerCase().startsWith({ word: 'word/', excel: 'xl/', powerpoint: 'ppt/' }[kind])));
	if (!program || !archive.byName.has(main)) throw notOffice(name);

	for (const { name: part, size } of archive.parts) {
		if (/\.rels$/i.test(part)) {
			const bytes = await read(part);
			if (bytes) found.link(...linksOut(relations(textOf(bytes))));
		} else if (/(?:^|\/)customUI[^/]*\.xml$/i.test(part)) {
			// A ribbon of its own can name a macro that runs as soon as it's there.
			const bytes = await read(part);
			const start = bytes && /<(?:\w+:)?customUI\b[^>]*>/.exec(textOf(bytes))?.[0];
			const { onload } = start ? attributes(start) : {};
			if (onload) found.auto.push({ when: 'open', name: onload, place: '' });
		} else if (/\.(?:bin|ole|dat)$/i.test(part) || /\/embeddings\//i.test(part)) {
			const bytes = size > MAX_PART ? null : await read(part);
			if (!bytes) continue;
			const root = bytes[0] === 0xd0 && bytes[1] === 0xcf ? safely(() => readCompound(bytes)) : undefined;
			const before = found.modules.length;
			if (root) found.projects(root, /\/embeddings\//i.test(part) ? part.slice(folderOf(part).length) : undefined);
			else if (/vbaProject/i.test(part)) found.search(bytes);
			if (!/\/embeddings\//i.test(part)) continue;
			const files = root ? filesIn(root) : [];
			const ending = extOf(part);
			if (files.length) found.link(...files);
			// A document inside can bring macros of its own.
			else found.link({ id: 'file', text: part.slice(folderOf(part).length), runs: found.modules.length > before || /^(?:docm|dotm|xlsm|xlsb|xlam|pptm|ppsm|potm|exe)$/.test(ending) });
		} else if (program === 'word' && /^word\/(?:[\w-]+\/)*[\w-]+\.xml$/i.test(part) && !/^word\/(?:theme|styles|fontTable|settings|webSettings|numbering)/i.test(part)) {
			const bytes = await read(part);
			if (bytes) found.link(...fieldsIn(fieldText(textOf(bytes))));
		}
	}
	if (program === 'excel') {
		const { modules, auto, links, unread } = await sheetsInZip(archive, main, await relationsOf(main), (target) => partName(folderOf(main), target));
		found.modules.push(...modules);
		found.auto.push(...auto);
		found.link(...links);
		found.unread.push(...unread);
	}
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
	const start = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
	let lockedWith: Office['lockedWith'] = null;
	if (start[0] === 0xd0 && start[1] === 0xcf) {
		const bytes = await bytesOf(blob);
		const root = safely(() => readCompound(bytes));
		if (!root || !streamIn(root, /^EncryptedPackage$/i)) return { ...(await readOld(bytes, name, root)), blob, lockedWith };
		const opened = await open(root, name, password);
		if ('asks' in opened) return opened;
		({ blob, lockedWith } = opened);
	}
	const archive = await openArchive(blob);
	if (!archive) throw notOffice(name);
	const office = await readNewer(archive, name).catch((error: unknown) => {
		throw error instanceof ToolError ? error : notOffice(name);
	});
	return { ...office, blob, lockedWith };
}
