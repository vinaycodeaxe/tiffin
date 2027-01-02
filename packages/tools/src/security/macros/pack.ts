/** A newer Office file: its parts by their names, and how they refer to each other. */
import type { Archive, Part } from '../archive';
import { relations, unescaped, type Relation } from './links';
import { textOf } from './xml';

/** The largest part that's read. */
export const MAX_PART = 64 * 1024 * 1024;

export const folderOf = (part: string) => part.slice(0, part.lastIndexOf('/') + 1);
/** A link's target, as the name of a part: ../media/image1.png from xl/drawings/ is xl/media/image1.png. */
export function partName(folder: string, target: string): string {
	const path = unescaped(target.replace(/#.*$/, '')).replaceAll('\\', '/');
	const folders = path.startsWith('/') ? [] : folder.split('/').filter(Boolean);
	for (const step of path.split('/')) {
		if (step === '..') folders.pop();
		else if (step && step !== '.') folders.push(step);
	}
	return folders.join('/');
}

/** Office makes no difference between small and capital letters, and a part's name can have %20 for a space. */
const keyOf = (name: string) => partName('', name).toLowerCase();

export class Pack {
	private readonly byKey = new Map<string, Part>();
	/** Two parts have the same name for Office. Nobody can say which of them it takes. */
	readonly isDouble: boolean;

	constructor(readonly archive: Archive) {
		for (const part of archive.parts) if (!this.byKey.has(keyOf(part.name))) this.byKey.set(keyOf(part.name), part);
		this.isDouble = this.byKey.size < archive.parts.length;
	}

	find(name: string): Part | undefined {
		return this.byKey.get(keyOf(name));
	}

	read(part: Part): Promise<Uint8Array> {
		return this.archive.read(part, MAX_PART);
	}

	async text(part: Part): Promise<string> {
		return textOf(await this.read(part));
	}

	/** What a part refers to. That stands in a part of its own. Without a name, it's what the whole file refers to. */
	async linksOf(part = ''): Promise<Relation[]> {
		const folder = folderOf(part);
		const own = this.find(`${folder}_rels/${part.slice(folder.length)}.rels`);
		return own ? relations(await this.text(own)) : [];
	}
}

/** The document itself: word/document.xml, xl/workbook.xml or ppt/presentation.xml, unless somebody gave it another name. */
export async function mainPart(pack: Pack): Promise<Part | undefined> {
	const list = await pack.linksOf().catch(() => []);
	return list.filter(({ type }) => /^officeDocument$/i.test(type)).map(({ target }) => pack.find(partName('', target))).find(Boolean);
}
