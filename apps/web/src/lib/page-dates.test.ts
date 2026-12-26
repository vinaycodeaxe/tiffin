import { expect, it } from 'vitest';
import { fingerprint, readPageDates, sitemapEntry, withPageDates } from './page-dates';

const site = 'https://tiffin.example';
const [old, new_] = [
	fingerprint(['Merge PDF', 'Join files.']),
	fingerprint(['Merge PDF', 'Join PDFs.'])
];

it('dates new and changed pages, and keeps the date of the others', () => {
	const live = [
		sitemapEntry(`${site}/`),
		sitemapEntry(`${site}/tools/a`, { words: old, date: '2026-12-25' }),
		sitemapEntry(`${site}/tools/b`, { words: old, date: '2026-12-25' }),
		sitemapEntry(`${site}/tools/c`, { words: old }),
		sitemapEntry(`${site}/tools/gone`, { words: old })
	].join('\n');
	const built = [
		sitemapEntry(`${site}/`),
		...['a', 'c'].map((page) => sitemapEntry(`${site}/tools/${page}`, { words: old })),
		...['b', 'new'].map((page) => sitemapEntry(`${site}/tools/${page}`, { words: new_ }))
	].join('\n');
	const dated = withPageDates(built, readPageDates(live), '2027-01-02');
	const dates = Object.fromEntries(
		[...dated.matchAll(/<loc>[^<]*?\/([^/<]*)<\/loc>(?:<lastmod>(.*?)<\/lastmod>)?/g)].map(
			([, page, date]) => [page || 'home', date]
		)
	);
	expect(dates).toEqual({
		home: undefined,
		a: '2026-12-25',
		c: undefined,
		b: '2027-01-02',
		new: '2027-01-02'
	});
	// The next deployment reads what this one wrote, and changes nothing.
	expect(withPageDates(built, readPageDates(dated), '2027-02-03')).toBe(dated);
});
