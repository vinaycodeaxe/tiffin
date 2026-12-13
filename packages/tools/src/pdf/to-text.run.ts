import { renameFile, type RunFn } from '@tiffin/core';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { closePdfjs, openPdfjs } from '../lib/pdfjs';
import { bool, bytesOf, makeFile, str, throwIfAborted } from '../lib/util';

interface TextItemLike {
	str: string;
	hasEOL?: boolean;
	height?: number;
}

export async function pageText(doc: PDFDocumentProxy, n: number): Promise<{ lines: string[]; sizes: number[] }> {
	const page = await doc.getPage(n);
	const content = await page.getTextContent();
	const lines: string[] = [];
	const sizes: number[] = [];
	let line = '';
	let size = 0;
	for (const raw of content.items as TextItemLike[]) {
		if (typeof raw.str !== 'string') continue;
		line += raw.str;
		size = Math.max(size, raw.height ?? 0);
		if (raw.hasEOL) {
			lines.push(line.trimEnd());
			sizes.push(size);
			line = '';
			size = 0;
		}
	}
	if (line.trim()) {
		lines.push(line.trimEnd());
		sizes.push(size);
	}
	page.cleanup();
	return { lines, sizes };
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, str(params.password) || undefined);
	try {
		const md = str(params.format, 'txt') === 'md';
		const breaks = bool(params.pageBreaks);
		const parts: string[] = [];
		let chars = 0;
		for (let n = 1; n <= doc.numPages; n++) {
			throwIfAborted(ctx.signal);
			ctx.progress((n - 1) / doc.numPages, `Reading page ${n} of ${doc.numPages}`);
			const { lines, sizes } = await pageText(doc, n);
			chars += lines.join('').length;
			if (md) {
				const body = [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 0;
				const mdLines = lines.map((l, i) => (l && sizes[i]! > body * 1.35 && l.length < 120 ? `### ${l.trim()}` : l));
				parts.push((breaks ? `## Page ${n}\n\n` : '') + mdLines.join('\n'));
			} else {
				parts.push((breaks ? `--- Page ${n} ---\n` : '') + lines.join('\n'));
			}
		}
		if (chars === 0) {
			ctx.log('No text layer found — this looks like a scan. Try “OCR PDF” first.');
		} else {
			ctx.log(`Extracted ${chars.toLocaleString()} characters from ${doc.numPages} page(s)`);
		}
		const text = parts.join(md ? '\n\n' : '\n\n');
		return [makeFile(renameFile(f.name, { ext: md ? 'md' : 'txt' }), md ? 'text/markdown' : 'text/plain', text)];
	} finally {
		await closePdfjs(doc);
	}
};
