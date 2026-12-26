/**
 * Dates in the sitemap tell search engines which pages have new words. Beside each address stands a fingerprint of what its
 * page itself says. A deployment compares it with the live sitemap's: the same words keep their date, others get today's.
 */
import { createHash } from 'node:crypto';

export interface PageWords {
	words: string;
	date?: string;
}

const ENTRY =
	/<url><loc>([^<]+)<\/loc>(?:<lastmod>([\d-]+)<\/lastmod>)?<!-- ([\da-f]{12}) --><\/url>/g;

export const fingerprint = (words: unknown) =>
	createHash('sha256').update(JSON.stringify(words)).digest('hex').slice(0, 12);

/** One page in the sitemap. Without a fingerprint it never gets a date. */
export const sitemapEntry = (address: string, page?: PageWords) =>
	`<url><loc>${address}</loc>${page?.date ? `<lastmod>${page.date}</lastmod>` : ''}${page ? `<!-- ${page.words} -->` : ''}</url>`;

export const readPageDates = (sitemap: string): Map<string, PageWords> =>
	new Map(
		[...sitemap.matchAll(ENTRY)].map(([, address, date, words]) => [
			address!,
			{ words: words!, ...(date ? { date } : {}) }
		])
	);

export const withPageDates = (sitemap: string, live: Map<string, PageWords>, today: string) =>
	sitemap.replace(ENTRY, (_, address: string, __, words: string) => {
		const before = live.get(address);
		return sitemapEntry(address, before?.words === words ? before : { words, date: today });
	});
