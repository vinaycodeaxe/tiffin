import fontkit from '@cantoo/fontkit';
import { PDFDocument } from '@cantoo/pdf-lib';
import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isBold, isItalic } from '../src/lib/pdf-fonts';
import { run as toMarkdown } from '../src/pdf/to-markdown.run';
import { run as toWord } from '../src/pdf/to-word.run';
import { fontFile } from './assets';
import { bytes, ctx, file } from './helpers';

// The converters as they are, with PDF.js's build for Node.
vi.mock('pdfjs-dist', () => import('pdfjs-dist/legacy/build/pdf.mjs'));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', async () => {
	const [{ createRequire }, { pathToFileURL }] = await Promise.all([import('node:module'), import('node:url')]);
	return { default: pathToFileURL(createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href };
});

/** Regular, bold, italic and both, as these programs name the fonts they embed. */
const PROGRAMS: Record<string, [string, string, string, string]> = {
	'Microsoft Word': ['ABCDEE+Calibri', 'ABCDEE+Calibri,Bold', 'ABCDEE+Calibri,Italic', 'ABCDEE+Calibri,BoldItalic'],
	'Google Docs and Chrome': ['AAAAAA+ArialMT', 'CAAAAA+Arial-BoldMT', 'BAAAAA+Arial-ItalicMT', 'DAAAAA+Arial-BoldItalicMT'],
	'LaTeX with Times': ['VWFUEL+NimbusRomNo9L-Regu', 'TACTGM+NimbusRomNo9L-Medi', 'SFVSBI+NimbusRomNo9L-ReguItal', 'NWBJZL+NimbusRomNo9L-MediItal'],
	'LaTeX with its own fonts': ['QWERTY+CMR10', 'QWERTY+CMBX10', 'QWERTY+CMTI10', 'QWERTY+CMBXTI10'],
	'Adobe InDesign': ['OKAJSW+HelveticaNeueLTStd-Roman', 'OKAJSW+HelveticaNeueLTStd-Bd', 'OKAJSW+HelveticaNeueLTStd-It', 'OKAJSW+HelveticaNeueLTStd-BdIt']
};

async function letter(names: [string, string, string, string]) {
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	const [regular, bold, italic, both] = await Promise.all(
		['Regular', 'Bold', 'Italic', 'BoldItalic'].map((style, i) => doc.embedFont(readFileSync(fontFile(`/vendor/fonts/Arimo-${style}.ttf`)), { subset: true, customName: names[i] }))
	);
	const page = doc.addPage([500, 400]);
	const line = (y: number, ...parts: [string, typeof regular][]) => {
		let x = 50;
		for (const [text, font] of parts) {
			page.drawText(text, { x, y, size: 12, font });
			x += font!.widthOfTextAtSize(text, 12);
		}
	};
	line(340, ['2.1 Pickup points', bold]);
	line(300, ['The ', regular], ['van leaves', bold], [' at ', regular], ['six', italic], [' and ', regular], ['cannot wait', both], ['.', regular]);
	line(260, ['Everyone else can take the later bus from the station.', regular]);
	return file('letter.pdf', 'application/pdf', (await doc.save()) as BlobPart);
}

describe('bold and italic from PDFs with embedded fonts', () => {
	it.each(Object.entries(PROGRAMS))('keeps them in Markdown and Word: %s', async (_, names) => {
		const pdf = await letter(names);
		const [md] = await toMarkdown([pdf], { tables: true, pageMarkers: false }, ctx());
		expect(strFromU8(await bytes(md!)).trim().split(/\n+/)).toEqual([
			'#### 2.1 Pickup points',
			'The **van leaves** at *six* and ***cannot wait***.',
			'Everyone else can take the later bus from the station.'
		]);

		const [docx] = await toWord([pdf], { images: false, tables: true, pageBreaks: false }, ctx());
		const xml = strFromU8(unzipSync(await bytes(docx!))['word/document.xml']!);
		const runs = [...xml.matchAll(/<w:r>(.*?)<\/w:r>/gs)].map(([, run]) => ({
			text: [...run!.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('').trim(),
			style: `${run!.includes('<w:b/>') ? 'b' : ''}${run!.includes('<w:i/>') ? 'i' : ''}`
		}));
		expect(runs.filter((r) => r.style)).toEqual([{ text: 'van leaves', style: 'b' }, { text: 'six', style: 'i' }, { text: 'cannot wait', style: 'bi' }]);
		expect(xml).toMatch(/w:val="Heading4".*2\.1 Pickup points/s);
	});

	it.each<[string, boolean, boolean]>([
		['ABCDEF+HelveticaNeue-Medium', false, false], ['Roboto-Light', false, false], ['Arial-Black', true, false], ['MyriadPro-Semibold', true, false], ['QWERTY+CMMI10', false, true], ['', false, false]
	])('reads the name %s', (name, bold, italic) => expect([isBold({ name }), isItalic({ name })]).toEqual([bold, italic]));
});
