import { PDFDict, PDFDocument, PDFName, rgb } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { drawShapedText, graphemes, isWinAnsi, pdfTextFonts, wrapText } from '../src/lib/pdf-text';
import { clusterTexts } from '../src/lib/shaped-text';
import { ctx, insidePdf, pdfLines } from './helpers';

/** Text items with their positions (x of the start, width), for alignment checks. */
async function pdfItems(bytes: Uint8Array): Promise<{ str: string; x: number; y: number; width: number }[]> {
	const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const content = await (await doc.getPage(1)).getTextContent({ disableNormalization: true });
	await task.destroy();
	return content.items.flatMap((it) => ('str' in it && it.str.trim() ? [{ str: it.str, x: it.transform[4] as number, y: it.transform[5] as number, width: it.width }] : []));
}

const TRICKY = [
	'क्षत्रिय',
	'हिन्दी',
	'श्री',
	'प्रार्थना',
	'कि र्कि',
	'मराठी आणि नेपाली: ज्ञ त्र द्ध',
	'বাংলা কোথায় যৌথ',
	'ਪੰਜਾਬੀ ਗੁਰਮੁਖੀ',
	'ગુજરાતી ક્ષ',
	'ଓଡ଼ିଆ କୋଣ',
	'தமிழ்',
	'கொடு தொழில் கோவில் கௌரவம்',
	'తెలుగు క్ష్మ',
	'ಕನ್ನಡ ಕ್ಷೇತ್ರ',
	'മലയാളം കൊണ്ട്',
	'Invoice ₹ 1,200.50 — “quoted” office ﬁne',
	'Mixed: नमस्ते (Hello) தமிழ் ₹99'
];

async function shapedPdf(texts: string[], draw?: (fonts: Awaited<ReturnType<typeof pdfTextFonts>>, page: ReturnType<PDFDocument['addPage']>) => void) {
	const doc = await PDFDocument.create();
	const fonts = await pdfTextFonts(doc, ctx(), texts, { mode: 'shaped', bold: true });
	const page = doc.addPage([595, 842]);
	if (draw) draw(fonts, page);
	else texts.forEach((t, i) => drawShapedText(page, t, { fonts, size: 14, x: 40, y: 800 - i * 40 }));
	return { bytes: await doc.save(), fonts };
}

describe('shaped PDF text', () => {
	it('copies back exactly as typed, in every script', { timeout: 60_000 }, async () => {
		const { bytes } = await shapedPdf(TRICKY);
		expect((await pdfLines(bytes))[0]).toEqual(TRICKY);
	});

	it('in bold, rotated, translucent and coloured too: a watermark keeps its words apart from the page’s', { timeout: 60_000 }, async () => {
		const texts = ['Page body text हिन्दी', 'गोपनीय கொடு', 'Footer line'];
		const { bytes } = await shapedPdf(texts, (fonts, page) => {
			fonts.draw(page, texts[0]!, { x: 40, y: 700, size: 14 });
			fonts.draw(page, texts[1]!, { x: 150, y: 300, size: 60, bold: true, rotate: 45, opacity: 0.2, color: rgb(0.8, 0.2, 0.1) });
			fonts.draw(page, texts[2]!, { x: 40, y: 50, size: 10 });
		});
		const words = (await pdfLines(bytes))[0]!.join(' ').split(/\s+/);
		expect(words).toEqual(texts.join(' ').split(' '));
	});

	it('wraps to the width and aligns where asked', { timeout: 60_000 }, async () => {
		// pdf.js measures text as if glyphs standing for non-spacing marks (like े) had no width, so its item
		// widths are checked on text with spacing vowel signs only.
		const para = 'Tiffin बाजार राजा रानी कहानी, ₹1,200 का हिसाब किताब बाकी राजा का बाजार';
		const { bytes, fonts } = await shapedPdf([para], (fonts, page) => {
			const r = fonts.draw(page, para, { x: 100, y: 700, size: 12, maxWidth: 200, align: 'right' });
			expect(r.lines.length).toBeGreaterThan(1);
			expect(r.lines.join(' ')).toBe(para);
			fonts.draw(page, 'हिसाब', { x: 300, y: 400, size: 12, align: 'center' });
		});
		for (const line of fonts.wrap(para, 12, 200)) expect(fonts.measure(line, 12)).toBeLessThanOrEqual(200);
		const items = await pdfItems(bytes);
		// Each wrapped line ends at x + maxWidth (pdf.js splits a line into items where the font changes).
		const ends = new Map<number, number>();
		for (const i of items.filter((i) => i.y > 500)) ends.set(i.y, Math.max(ends.get(i.y) ?? 0, i.x + i.width));
		expect(ends.size).toBe(2);
		for (const end of ends.values()) expect(end).toBeCloseTo(300, 1);
		const centred = items.find((i) => i.y === 400)!;
		expect(centred.x + centred.width / 2).toBeCloseTo(300, 1);
	});

	it('keeps a danda in the font of the script around it', { timeout: 60_000 }, async () => {
		const texts = ['বাংলা ভাষা। আমার দেশ॥'];
		const { bytes } = await shapedPdf(texts);
		expect((await pdfLines(bytes))[0]).toEqual(texts);
		const doc = await PDFDocument.load(bytes);
		const embedded = doc.context
			.enumerateIndirectObjects()
			.flatMap(([, o]) => (o instanceof PDFDict && o.get(PDFName.of('Subtype'))?.toString() === '/Type0' ? [String(o.get(PDFName.of('BaseFont')))] : []));
		expect(embedded).toHaveLength(1);
		expect(embedded[0]).toMatch(/NotoSansBengali/);
	});

	it('reports characters no font has, which still copy as themselves', { timeout: 60_000 }, async () => {
		const texts = ['Done ✓ हाँ'];
		const { bytes, fonts } = await shapedPdf(texts);
		expect(fonts.unsupported(texts)).toEqual(['✓']);
		expect((await pdfLines(bytes))[0]).toEqual(texts);
	});

	it('keeps letters with a separate accent in the text’s own font, and reports marks and fillers that no font has', { timeout: 60_000 }, async () => {
		// As in names of files on a Mac. Carlito has ü, but no accents of their own. Arimo has both.
		const text = 'Mu\u0308ller, Jose\u0301';
		const doc = await PDFDocument.create();
		const fonts = await pdfTextFonts(doc, ctx(), [text], { mode: 'shaped', family: 'calibri' });
		expect(fonts.unsupported([text])).toEqual([]);
		await fonts.prepare!(['Heading'], { family: 'sans' });
		fonts.draw(doc.addPage([595, 842]), text, { x: 40, y: 700, size: 12 });
		const inside = await insidePdf(await doc.save());
		expect(inside).toContain('+Carlito');
		expect(inside).not.toContain('+Arimo');
		expect(fonts.unsupported(['Asha\u3164Verma', 'A\u20de'])).toEqual(['\u3164', '\u20de']);
		expect(fonts.unsupported(['क्\u200dष, ❤\ufe0e'])).toEqual(expect.not.arrayContaining(['\u200d', '\ufe0e']));
	});

	it('stores each glyph once, however often it is drawn', { timeout: 60_000 }, async () => {
		const once = (await shapedPdf(['हिन्दी'])).bytes.length;
		const often = (
			await shapedPdf(['हिन्दी'], (fonts, page) => {
				for (let i = 0; i < 200; i++) fonts.draw(page, 'हिन्दी', { x: 40, y: 800 - i * 4, size: 10 });
			})
		).bytes.length;
		// Only the page content grows (a few bytes per line), not the font.
		expect(often - once).toBeLessThan(200 * 40);
	});

	it('uses the standard fonts when they can write everything', async () => {
		const doc = await PDFDocument.create();
		expect((await pdfTextFonts(doc, ctx(), ['Café — “ok” €5'])).shaped).toBe(false);
		expect((await pdfTextFonts(doc, ctx(), ['Café ₹5'])).shaped).toBe(true);
		expect((await pdfTextFonts(doc, null, ['हिन्दी'])).shaped).toBe(false);
	});
});

describe('cluster texts', () => {
	it('shares a cluster’s characters over its glyphs; extra glyphs get none', () => {
		// "कि": two glyphs in one cluster (the vowel sign drawn first); "क्ष": one glyph for three characters.
		expect(clusterTexts('कि', [0, 0])).toEqual(['क', 'ि']);
		expect(clusterTexts('क्ष', [0])).toEqual(['क्ष']);
		// Tamil கொ: ெ + க + ா for two characters.
		expect(clusterTexts('கொ', [0, 0, 0])).toEqual(['க', 'ொ', '']);
		expect(clusterTexts('ab', [0, 1])).toEqual(['a', 'b']);
	});
});

describe('line breaking', () => {
	it('never splits a conjunct or a letter from its marks', () => {
		expect(graphemes('क्षत्रिय')).toEqual(['क्ष', 'त्रि', 'य']);
		expect(graphemes('தொழில்')).toEqual(['தொ', 'ழி', 'ல்']);
		expect(graphemes('e\u0301a')).toEqual(['e\u0301', 'a']);
	});

	it('wraps at spaces, and splits words wider than a line between graphemes', () => {
		const w = (s: string) => [...s].length;
		expect(wrapText('one two three four', 7, w)).toEqual(['one two', 'three', 'four']);
		expect(wrapText('abcdefghij', 4, w)).toEqual(['abcd', 'efgh', 'ij']);
		expect(wrapText('a\nb', 100, w)).toEqual(['a', 'b']);
		expect(wrapText('', 100, w)).toEqual(['']);
	});

	it('doesn’t measure the rest of a long word again for every line', () => {
		let measured = 0;
		const lines = wrapText('ab'.repeat(20_000), 50, (s) => {
			measured += s.length;
			return s.length;
		});
		expect(lines).toHaveLength(800);
		expect(measured).toBeLessThan(40_000 * 30);
	});

	it('knows what the standard fonts can write', () => {
		expect(isWinAnsi('Café — “ok” €5\n')).toBe(true);
		expect(isWinAnsi('₹ 5')).toBe(false);
		expect(isWinAnsi('हिन्दी')).toBe(false);
	});
});
