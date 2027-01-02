/** What the links in a PDF say, next to where they go, and what's odd about the addresses. */
import { phrase, renderMessage } from '@tiffin/core';
import { canRun } from '../../lib/email';
import { elsewhere } from '../../lib/email-text';
import type { PDFDocumentProxy } from '../../lib/pdfjs';
import { tick } from '../../lib/util';
import type { checkLink, Sign as LinkSign } from '../link-check';
import { hostIn, plainly, type Link, type Sign, type Spot } from './actions';

/** The words under each link, by spotKey(). */
export type Words = ReadonlyMap<string, string>;
export interface Said extends Look {
	/** Empty for a link on a picture, or without anything. Null when that isn't known. */
	words: string[] | null;
	/** Words that name another site than the one it goes to. */
	lie: string;
}
/** What the link checker finds in an address. */
export interface Look {
	/** The site's name in its own letters, when the address has it in code: "müller.example" for "xn--mller-kva.example". */
	name: string;
	remarks: Remark[];
}
export interface Remark extends LinkSign {
	/** It speaks against the whole PDF. */
	isTelling: boolean;
}

/** By their titles in the link checker. Honest PDFs have short links, free websites and links without encryption, too. */
export const TELLING: ReadonlySet<string> = new Set([
	'Looks like {name}', 'Letters from another alphabet', 'Characters that can’t be seen', 'An address in disguise', 'A name before an @', 'Numbers instead of a name',
	'A program, not an address', 'It downloads a program'
]);
const spotKey = (page: number | null, box: number[]) => `${page} ${box.map((side) => Math.round(side)).join(' ')}`;

/** pdf.js knows which words a link lies on. */
export async function wordsOn(doc: PDFDocumentProxy, links: Link[], signal: AbortSignal): Promise<Words> {
	const words = new Map<string, string>();
	for (const page of new Set(links.flatMap(({ places }) => places.map(({ page }) => page)))) {
		if (page === null || signal.aborted) continue;
		const sheet = await doc.getPage(page);
		for (const { rect, overlaidText } of (await sheet.getAnnotations()) as { rect?: number[]; overlaidText?: string }[])
			if (rect && overlaidText !== undefined) words.set(spotKey(page, rect), plainly(overlaidText).replace(/\s+/g, ' ').trim().slice(0, 300));
		sheet.cleanup();
	}
	return words;
}

const wordsAt = ({ page, name, box }: Spot, words: Words) => (page === null ? name : words.get(spotKey(page, box)));
const short = (text: string) => (text.length > 100 ? `${text.slice(0, 100).trimEnd()}…` : text);

function look(address: string, check: typeof checkLink, nameOf?: (script: string) => string): Look {
	// Mail and telephone are what links in documents are for.
	const found = /^(?:mailto|tel|sms):/i.test(address) ? undefined : check(address, '', nameOf);
	const runs = /^file:/i.test(address) && canRun(address.replace(/[?#].*$/, ''));
	return {
		name: found?.ascii ? found.domain : '',
		remarks: (found?.signs ?? []).map((sign) => ({ ...sign, isWarning: sign.isWarning || runs, isTelling: runs || TELLING.has(typeof sign.title === 'string' ? sign.title : sign.title.source) })).filter(({ title }) => title !== 'Not encrypted')
	};
}

/** In the order of the links. Thousands of them take a second or two, so the page gets a break in between. */
export async function looks(links: Link[], signal: AbortSignal, nameOf?: (script: string) => string): Promise<Look[]> {
	const { checkLink } = await import('../link-check');
	const all: Look[] = [];
	for (const { address } of links) {
		if (all.length % 30 === 29) await tick();
		if (signal.aborted) break;
		all.push(look(address, checkLink, nameOf));
	}
	return all;
}

/** In the order of the links, as far as that's known by now. */
export function said(links: Link[], words: Words, known: Look[] = []): Said[] {
	return links.map(({ address, places }, i) => {
		const all = places.map((place) => wordsAt(place, words)).filter((one): one is string => one !== undefined);
		const own = [...new Set(all.filter(Boolean))];
		return {
			words: all.length ? own.slice(0, 5).map(short) : null, lie: short(own.find((one) => elsewhere(address, one)) ?? ''),
			...(known[i] ?? { name: '', remarks: [] })
		};
	});
}

/** What the links add to the signs. A link that names another site is what many frauds are about. */
export function signsIn(links: Link[], all: Said[]): Sign[] {
	const at = all.findIndex(({ lie }) => lie);
	const telling = new Map(all.flatMap(({ remarks }) => remarks.filter(({ isTelling }) => isTelling)).map(({ title, text }) => [renderMessage(title) + renderMessage(text), { id: 'link' as const, title, text }]));
	return [
		...(at < 0 ? [] : [{ id: 'other' as const, text: phrase('A link says “{text}”, but it opens {host}.', { text: all[at]!.lie, host: hostIn(links[at]!.address) }) }]),
		...[...telling.values()].slice(0, 5)
	];
}
