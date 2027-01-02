/** What the links in a PDF say, next to where they go. */
import { phrase } from '@tiffin/core';
import { elsewhere } from '../../lib/email-text';
import type { PDFDocumentProxy } from '../../lib/pdfjs';
import { hostIn, plainly, type Link, type Sign, type Spot } from './actions';

/** The words under each link, by spotKey(). */
export type Words = ReadonlyMap<string, string>;
export interface Said {
	/** Empty for a link on a picture, or without anything. Null when that isn't known. */
	words: string[] | null;
	/** Words that name another site than the one it goes to. */
	lie: string;
}

const MOST_PAGES = 200;
const spotKey = (page: number | null, box: number[]) => `${page} ${box.map((side) => Math.round(side)).join(' ')}`;

/** pdf.js knows which words a link lies on. */
export async function wordsOn(doc: PDFDocumentProxy, links: Link[], signal: AbortSignal): Promise<Words> {
	const words = new Map<string, string>();
	const pages = new Set(links.flatMap(({ places }) => places.map(({ page }) => page)));
	for (const page of [...pages].slice(0, MOST_PAGES)) {
		if (page === null || signal.aborted) continue;
		const sheet = await doc.getPage(page);
		for (const { rect, overlaidText } of (await sheet.getAnnotations()) as { rect?: number[]; overlaidText?: string }[])
			if (rect && overlaidText !== undefined) words.set(spotKey(page, rect), plainly(overlaidText).replace(/\s+/g, ' ').trim().slice(0, 300));
		sheet.cleanup();
	}
	return words;
}

const wordsAt = ({ page, name, box }: Spot, words: Words) => (page === null ? name : words.get(spotKey(page, box)));

/** In the order of the links. */
export function said(links: Link[], words: Words): Said[] {
	return links.map(({ address, places }) => {
		const all = places.map((place) => wordsAt(place, words)).filter((one): one is string => one !== undefined);
		const own = [...new Set(all.filter(Boolean))];
		const short = (text: string) => (text.length > 100 ? `${text.slice(0, 100).trimEnd()}…` : text);
		return { words: all.length ? own.slice(0, 5).map(short) : null, lie: short(own.find((one) => elsewhere(address, one)) ?? '') };
	});
}

/** A link that names another site is what many frauds are about. */
export function lies(links: Link[], all: Said[]): Sign[] {
	const at = all.findIndex(({ lie }) => lie);
	return at < 0 ? [] : [{ id: 'other', text: phrase('A link says “{text}”, but it opens {host}.', { text: all[at]!.lie, host: hostIn(links[at]!.address) }) }];
}
