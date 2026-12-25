import { degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from '@cantoo/pdf-lib';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import type { PageText } from '../src/lib/pdf-form';
import {
	BOOKMARK_LIMIT, bookmarksText, branchEnd, headingsIn, indentBookmark, moveBookmark, outdentBookmark, parseBookmarks, readBookmarks, removeBookmark, saveBookmarks, settleBookmarks, sortBookmarks, writeBookmarks,
	type Bookmark
} from '../src/lib/pdf-outline';
import { reviewPdf } from '../src/lib/pdf-review';
import { sampleReport } from '../src/lib/pdf-samples';
import { u8Part } from '../src/lib/util';
import { bytes, file } from './helpers';

const n = PDFName.of;
const signal = new AbortController().signal;

async function blank(pages = 5) {
	const doc = await PDFDocument.create({ updateMetadata: false });
	for (let i = 0; i < pages; i++) doc.addPage([300, 400]);
	return doc;
}

type Entry = Record<string, unknown> & { inside?: Entry[] };

/** An outline as another program would write it. */
function outline(doc: PDFDocument, entries: Entry[]) {
	const { context } = doc;
	const level = (list: Entry[], parent: PDFDict, parentRef: unknown) => {
		const refs = list.map(() => context.nextRef());
		for (const [i, { inside, ...entry }] of list.entries()) {
			const item = context.obj({ ...entry, Parent: parentRef } as never) as unknown as PDFDict;
			if (i) item.set(n('Prev'), refs[i - 1]!);
			if (refs[i + 1]) item.set(n('Next'), refs[i + 1]!);
			context.assign(refs[i]!, item);
			if (inside) level(inside, item, refs[i]!);
		}
		if (refs.length) {
			parent.set(n('First'), refs[0]!);
			parent.set(n('Last'), refs.at(-1)!);
		}
		return refs;
	};
	const root = context.obj({ Type: 'Outlines' });
	const ref = context.register(root);
	doc.catalog.set(n('Outlines'), ref);
	return level(entries, root, ref);
}

const open = async (doc: PDFDocument) => reviewPdf(file('book.pdf', 'application/pdf', u8Part(await doc.save())), signal);

async function save(doc: PDFDocument, change: (list: Bookmark[]) => Bookmark[], show = false) {
	const pdf = await open(doc);
	const data = await bytes(await saveBookmarks(pdf, change(readBookmarks(pdf.doc).list), show, 'out.pdf', signal));
	return { data, doc: await PDFDocument.load(data) };
}

/** What a reader would show and where it would go, from pdf.js. */
async function seen(data: Uint8Array) {
	const task = getDocument({ data: data.slice(), verbosity: VerbosityLevel.ERRORS });
	const doc = await task.promise;
	const lines: string[] = [];
	const visit = async (items: Awaited<ReturnType<typeof doc.getOutline>>, depth: number) => {
		for (const item of items ?? []) {
			const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
			const page = dest ? (typeof dest[0] === 'object' ? await doc.getPageIndex(dest[0] as never) : Number(dest[0])) : null;
			lines.push(`${'  '.repeat(depth)}${item.title} → ${item.url ?? (page === null ? '-' : page + 1)}${dest ? ` ${(dest[1] as { name: string }).name}` : ''}${item.bold ? ' bold' : ''} ${item.count ?? 0}`);
			await visit(item.items as never, depth + 1);
		}
	};
	await visit(await doc.getOutline(), 0);
	const mode = await doc.getPageMode();
	await task.destroy();
	return { lines, mode };
}

const mark = (title: string, depth: number, page: number | null = 0): Bookmark => ({ id: title, title, depth, page, kind: page === null ? 'none' : 'page', open: true });
const shape = (list: Bookmark[] | null) => list?.map(({ title, depth }) => '-'.repeat(depth) + title).join(' ') ?? null;

/** A book with every kind of target, nested and folded. */
async function book() {
	const doc = await blank();
	const page = (i: number) => doc.getPage(i).ref;
	doc.catalog.set(n('Dests'), doc.context.obj({ Old: [page(1), 'Fit'] }));
	doc.catalog.set(n('Names'), doc.context.obj({ Dests: { Kids: [{ Limits: [PDFString.of('a'), PDFString.of('z')], Names: [PDFString.of('new'), { D: [page(2), 'FitH', 300] }] }] } } as never));
	outline(doc, [
		{ Title: PDFString.of('Cover'), Dest: [page(0), 'XYZ', 10, 390, 1.5], F: 2, C: [1, 0, 0] },
		{
			Title: PDFHexString.fromText('प्रस्तावना'), Dest: n('Old'), Count: -2,
			inside: [{ Title: PDFString.of('Named'), Dest: PDFString.of('new') }, { Title: PDFString.of('By action'), A: { S: 'GoTo', D: [page(3), 'Fit'] } }]
		},
		{ Title: PDFString.of('Website'), A: { S: 'URI', URI: PDFString.of('https://example.com/book') } },
		{ Title: PDFString.of('Print'), A: { S: 'Named', N: 'Print' } },
		{ Title: PDFString.of('Lost'), Dest: PDFString.of('nowhere') }
	]);
	return doc;
}

describe('reading PDF bookmarks', () => {
	it('follows places by page, by both kinds of name and through actions', async () => {
		const { list, lost, shown } = readBookmarks(await book());
		expect(list.map(({ title, depth, page, kind, open: unfolded }) => [title, depth, page, kind, unfolded])).toEqual([
			['Cover', 0, 0, 'page', false], ['प्रस्तावना', 0, 1, 'page', false], ['Named', 1, 2, 'page', false], ['By action', 1, 3, 'page', false],
			['Website', 0, null, 'web', false], ['Print', 0, null, 'action', false], ['Lost', 0, null, 'none', false]
		]);
		expect(list[4]!.detail).toBe('https://example.com/book');
		expect([lost, shown]).toEqual([0, false]);
	});

	it('survives loops, missing titles and links to nothing', async () => {
		const doc = await blank(1);
		const [first, second] = outline(doc, [{ Title: PDFString.of('One') }, {}]);
		(doc.context.lookup(second!) as PDFDict).set(n('Next'), first!);
		const { list, lost } = readBookmarks(doc);
		expect(list.map((item) => item.title)).toEqual(['One', '']);
		expect(lost).toBe(1);
		expect(readBookmarks(await blank(1))).toEqual({ list: [], lost: 0, over: 0, shown: false });
		doc.catalog.set(n('Outlines'), PDFString.of('damaged'));
		expect(readBookmarks(doc).list).toEqual([]);
	});

	it('counts what is beyond the limit, as saving would delete it', async () => {
		const doc = await blank(1);
		outline(doc, Array.from({ length: BOOKMARK_LIMIT + 3 }, (_, i) => ({ Title: PDFString.of(`Part ${i}`) })));
		const { list, lost, over } = readBookmarks(doc);
		expect([list.length, lost, over]).toEqual([BOOKMARK_LIMIT, 0, 3]);
	});
});

describe('saving PDF bookmarks', () => {
	it('leaves every destination, colour and style as it was when nothing changes', async () => {
		const doc = await book();
		const before = await seen(await doc.save());
		const { data } = await save(doc, (list) => list);
		expect(await seen(data)).toEqual(before);
		expect(before.lines.slice(0, 5)).toEqual(['Cover → 1 XYZ bold 0', 'प्रस्तावना → 2 Fit -2', '  Named → 3 FitH 0', '  By action → 4 Fit 0', 'Website → https://example.com/book 0']);
	});

	it('changes only what was edited and forgets old titles', async () => {
		const { data, doc } = await save(await book(), (list) => {
			const next = removeBookmark(moveBookmark(list, 1, -1)!, 3);
			return next.map((item) => (item.title === 'Cover' ? { ...item, title: 'Front cover' } : item.title === 'Named' ? { ...item, page: 4 } : item));
		}, true);
		const { lines, mode } = await seen(data);
		expect(lines).toEqual([
			'प्रस्तावना → 2 Fit -2', '  Named → 5 XYZ 0', '  By action → 4 Fit 0', 'Website → https://example.com/book 0', 'Print → - 0', 'Lost → - 0'
		]);
		expect(mode).toBe('UseOutlines');
		for (const [, object] of doc.context.enumerateIndirectObjects()) expect(String(object)).not.toMatch(/\(Cover\)/);
	});

	it('writes new and nested bookmarks with the counts readers need', async () => {
		const doc = await blank();
		doc.getPage(2).setRotation(degrees(90));
		const { data, doc: made } = await save(doc, () => [mark('Part 1', 0, 0), mark('Chapter ₹', 1, 1), mark('Section', 2, 2), { ...mark('Part 2', 0, 3), open: false }, mark('Inside', 1, 4)]);
		expect((await seen(data)).lines).toEqual(['Part 1 → 1 XYZ 2', '  Chapter ₹ → 2 XYZ 1', '    Section → 3 XYZ 0', 'Part 2 → 4 XYZ -1', '  Inside → 5 XYZ 0']);
		const root = made.catalog.lookup(n('Outlines'), PDFDict);
		expect(String(root.lookup(n('Count')))).toBe('4');
		// On a page turned a quarter to the right, the top left corner is the bottom left one of the sheet.
		const section = root.lookup(n('First'), PDFDict).lookup(n('First'), PDFDict).lookup(n('First'), PDFDict);
		expect(String(section.lookup(n('Dest'), PDFArray)).replace(/\d+ 0 R/, 'page')).toBe('[ page /XYZ 0 0 null ]');
	});

	it('removes the outline when nothing is left, and never opens an empty panel', async () => {
		const { data, doc } = await save(await PDFDocument.load(await sampleReport(true)), () => [], true);
		expect(await seen(data)).toEqual({ lines: [], mode: 'UseNone' });
		expect(doc.catalog.has(n('Outlines'))).toBe(false);
		expect(doc.getPageCount()).toBe(6);
	});

	it('refuses signed files, too many bookmarks and cancelled work', async () => {
		const doc = await blank(1);
		expect(() => writeBookmarks(doc, Array.from({ length: 5001 }, (_, i) => mark(`${i}`, 0)), false)).toThrow(/5,?000/);
		await expect(saveBookmarks(await open(doc), [mark('One', 0)], false, 'x.pdf', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
		doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8] }));
		await expect(save(doc, () => [mark('One', 0)])).rejects.toThrow(/signed/);
	});

	it('handles thousands of bookmarks quickly', async () => {
		const doc = await blank(3);
		const started = performance.now();
		const { doc: made } = await save(doc, () => Array.from({ length: 4000 }, (_, i) => mark(`Item ${i}`, i % 4 ? 1 : 0, i % 3)));
		expect(readBookmarks(made).list).toHaveLength(4000);
		expect(performance.now() - started).toBeLessThan(20_000);
	}, 40_000);
});

describe('editing the list', () => {
	const list = () => [mark('a', 0, 5), mark('b', 1, 7), mark('c', 1, 6), mark('d', 0, 2), mark('e', 1, null), mark('f', 2, 3), mark('g', 0, null)];

	it('moves whole branches, in and out, up and down', () => {
		expect(shape(moveBookmark(list(), 3, -1))).toBe('d -e --f a -b -c g');
		expect(shape(moveBookmark(list(), 0, 1))).toBe('d -e --f a -b -c g');
		expect(shape(moveBookmark(list(), 2, 1))).toBeNull();
		expect(shape(moveBookmark(list(), 0, -1))).toBeNull();
		expect(shape(indentBookmark(list(), 3))).toBe('a -b -c -d --e ---f g');
		expect(shape(indentBookmark(list(), 1))).toBeNull();
		expect(shape(outdentBookmark(list(), 1))).toBe('a -c b d -e --f g');
		expect(shape(outdentBookmark(list(), 0))).toBeNull();
		expect(shape(removeBookmark(list(), 3))).toBe('a -b -c g');
		expect(branchEnd(list(), 3)).toBe(6);
	});

	it('sorts by page within each level and keeps items without a page beside the one before them', () => {
		expect(shape(sortBookmarks(list()))).toBe('d -e --f g a -c -b');
	});

	it('names empty titles and closes gaps between levels', () => {
		expect(shape(settleBookmarks([mark(' ', 2), mark('x', 3), mark('y', 1), mark('z', 5)], 'Untitled'))).toBe('Untitled -x -y --z');
	});
});

describe('bookmarks as text', () => {
	it('reads tabs, spaces, dots and list marks, and only takes a number set apart as the page', () => {
		const text = 'Preface\t2\r\n  Chapter 1\n    - Lists ..... 4\n    • Tables 1984  5\n  Chapter 2 (p. 9)\n\nAppendix | 12\nIndex  99';
		expect(parseBookmarks(text, 12)).toEqual([
			{ title: 'Preface', depth: 0, page: 1, outside: false },
			{ title: 'Chapter 1', depth: 1, page: 1, outside: false },
			{ title: 'Lists', depth: 2, page: 3, outside: false },
			{ title: 'Tables 1984', depth: 2, page: 4, outside: false },
			{ title: 'Chapter 2 (p. 9)', depth: 1, page: 4, outside: false },
			{ title: 'Appendix', depth: 0, page: 11, outside: false },
			{ title: 'Index', depth: 0, page: null, outside: true }
		]);
	});

	it('counts from the page numbered 1 on paper', () => {
		expect(parseBookmarks('Start\t1\nNext page 3', 20, 9).map((line) => line.page)).toEqual([8, 10]);
	});

	it('comes back the same after being copied out', () => {
		const items = [mark('Part 1', 0, 0), mark('Chapter 1', 1, 1), mark('Notes, 2', 2, 1), mark('Part 2', 0, 3)];
		expect(parseBookmarks(bookmarksText(items), 5).map(({ title, depth, page }) => mark(title, depth, page))).toEqual(items);
	});
});

describe('suggesting bookmarks from headings', () => {
	const line = (text: string, y: number, h = 10): PageText => ({ text, x: 40, y, w: text.length * h * 0.5, h });
	const body = (y: number) => line('An ordinary sentence that goes on for long enough to be the body text of this page.', y);

	it('takes large lines that aren’t headers, and nests smaller ones', () => {
		const page = (heading: PageText[]) => [line('Annual report', 10, 14), ...heading, body(200), body(214), body(228)];
		const found = headingsIn([
			page([line('Water', 60, 24), line('Rain', 120, 16)]), page([line('Soil', 120, 16)]), page([line('A long heading that', 60, 24), line('needs two lines', 86, 24)]), page([line('2024', 60, 24)])
		]);
		expect(found.map(({ title, depth, page: at }) => [title, depth, at])).toEqual([['Water', 0, 0], ['Rain', 1, 0], ['Soil', 1, 1], ['A long heading that needs two lines', 0, 2]]);
	});

	it('finds nothing where all text is the same size', () => {
		expect(headingsIn([[body(10), body(30)], []])).toEqual([]);
	});
});
