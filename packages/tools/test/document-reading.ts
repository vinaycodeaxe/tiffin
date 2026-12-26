import { PDFArray, PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { strFromU8, unzipSync } from 'fflate';
import type { SetPage } from '../src/lib/typeset';
import { insidePdf } from './helpers';

/** What programs read in a PDF: its tags with their text in order, its fonts, links and languages. */
export async function readPdf(data: Uint8Array) {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: data.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const tagged: string[] = [];
	const links: string[] = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const { items } = await page.getTextContent({ includeMarkedContent: true, disableNormalization: true });
		const texts = new Map<string, string>();
		const open: string[] = [];
		for (const item of items) {
			if ('str' in item) for (const id of open) if (id) texts.set(id, (texts.get(id) ?? '') + item.str + (item.hasEOL ? ' ' : ''));
			if ('type' in item && item.type.startsWith('begin')) open.push(item.id ?? '');
			else if ('type' in item) open.pop();
		}
		type Node = { role?: string; type?: string; id?: string; children?: Node[] };
		const text = (node: Node): string => (node.type === 'content' ? (texts.get(node.id!) ?? '') : (node.children ?? []).map(text).join(''));
		const walk = (node: Node) => {
			if (/^(H\d|P|LI|Figure)$/.test(node.role ?? '')) tagged.push(`${node.role}: ${text(node).replace(/ +/g, ' ').trim()}`.trim());
			else node.children?.forEach(walk);
		};
		const tree = (await page.getStructTree()) as Node | null;
		if (tree) walk(tree);
		links.push(...(await page.getAnnotations()).flatMap((a: { url?: string; unsafeUrl?: string }) => a.unsafeUrl ?? a.url ?? []));
	}
	const { info } = await doc.getMetadata();
	const pages = doc.numPages;
	await task.destroy();
	const inside = await insidePdf(data);
	const all = (pattern: RegExp) => [...new Set([...inside.matchAll(pattern)].map((match) => match[1]!))].sort();
	return { pages, tagged, links: [...new Set(links)], title: (info as { Title?: string }).Title, fonts: all(/\/BaseFont \/([\w+-]+)/g), languages: all(/\/Lang \(([^)]*)\)/g) };
}

/** Where a link can be pressed, line by line: from and to, in points from the left. */
export async function pressable(data: Uint8Array, address: string): Promise<{ page: number; x: number; end: number; y: number }[]> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: data.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const out = [];
	for (let i = 1; i <= doc.numPages; i++)
		for (const { unsafeUrl, rect } of (await (await doc.getPage(i)).getAnnotations()) as { unsafeUrl?: string; rect: number[] }[])
			if (unsafeUrl === address) out.push({ page: i, x: rect[0]!, end: rect[2]!, y: rect[1]! });
	await task.destroy();
	return out;
}

/** How many points each list has, by the PDF's tags. */
export async function listLengths(data: Uint8Array): Promise<number[]> {
	const doc = await PDFDocument.load(data);
	return doc.context.enumerateIndirectObjects().flatMap(([, object]) => {
		if (!(object instanceof PDFDict) || String(object.get(PDFName.of('S'))) !== '/L') return [];
		const kids = object.get(PDFName.of('K'));
		return [kids instanceof PDFArray ? kids.size() : 1];
	});
}

/** The parts of a Word file, and its paragraphs as “style: text”. */
export async function readWord(blob: Blob) {
	const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
	const part = (name: string) => (parts[name] ? strFromU8(parts[name]) : '');
	const plain = (xml: string) => xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<w:tabs>.*?<\/w:tabs>|<[^>]+>/g, '')
		.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
	const document = part('word/document.xml');
	return {
		names: Object.keys(parts), part, document,
		paragraphs: [...document.matchAll(/<w:p>.*?<\/w:p>|<w:p [^>]*>.*?<\/w:p>/gs)].map(([xml]) => {
			const style = /<w:pStyle w:val="(\w+)"/.exec(xml)?.[1];
			return `${style && style !== 'ListParagraph' ? style : xml.includes('<w:numPr>') ? 'Point' : 'Text'}: ${plain(xml)}`;
		}).filter((line) => !line.endsWith(': '))
	};
}

/** Texts that stand outside the margins or on something else, and headings that are left alone at the bottom of a page. */
export function misplaced(pages: SetPage[], margin: number): string[] {
	const out: string[] = [];
	pages.forEach((page, i) => {
		const groups = page.groups.filter((group) => group.role !== 'Artifact');
		for (const mark of groups.flatMap((group) => group.marks))
			if (mark.kind === 'text' && (mark.x < margin || mark.x + mark.width > page.width - margin + 0.1 || mark.y > page.height - margin || mark.y < margin))
				out.push(`page ${i + 1}: “${mark.text}” is outside the margins`);
		const boxes = page.groups.flatMap((group) => group.marks).flatMap((mark) => {
			if (mark.kind === 'path') return [];
			const text = mark.kind === 'text';
			// The middle of the letters, which no other text may touch.
			return [{ name: text ? mark.text : 'the photo', x: mark.x + 0.5, end: mark.x + mark.width - 0.5, y: text ? mark.y - mark.size * 0.55 : mark.y, bottom: text ? mark.y : mark.y + mark.height }];
		});
		boxes.forEach((a, k) => {
			for (const b of boxes.slice(k + 1)) if (a.x < b.end && b.x < a.end && a.y < b.bottom && b.y < a.bottom) out.push(`page ${i + 1}: “${a.name}” is on “${b.name}”`);
		});
		if (i === pages.length - 1) return;
		// The lowest text in each column.
		const lowest = new Map<number, { role: string; y: number }>();
		for (const { role, marks } of groups)
			for (const mark of marks)
				if (mark.kind === 'text') {
					const column = Math.round(mark.x / 40);
					if (mark.y > (lowest.get(column)?.y ?? 0)) lowest.set(column, { role, y: mark.y });
				}
		const deepest = [...lowest.values()].sort((a, b) => b.y - a.y)[0];
		if (deepest && /^H\d/.test(deepest.role)) out.push(`page ${i + 1} ends with a heading`);
	});
	return out;
}
