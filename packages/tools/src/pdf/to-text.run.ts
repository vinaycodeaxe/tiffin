import { formatCount, phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { closePdfjs, openPdfjs } from '../lib/pdfjs';
import { htmlEncode } from '../lib/codec';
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
	const format = str(params.format, 'txt');
	const html = format === 'html';
	const count = format === 'count';
	if (html || count) {
		const { reviewPdf } = await import('../lib/pdf-review');
		await reviewPdf(f, ctx.signal);
	}
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, html || count ? undefined : str(params.password) || undefined, { signal: ctx.signal, strict: html || count });
	try {
		const md = format === 'md';
		const breaks = bool(params.pageBreaks);
		const parts: string[] = [];
		const stats = count ? await import('../lib/text') : undefined;
		let words = 0;
		let characters = 0;
		let blank = 0;
		let chars = 0;
		for (let n = 1; n <= doc.numPages; n++) {
			throwIfAborted(ctx.signal);
			ctx.progress((n - 1) / doc.numPages, phrase('Reading page {count} of {numPages}', { count: n, numPages: doc.numPages }));
			const { lines, sizes } = await pageText(doc, n);
			const text = lines.join('\n');
			chars += lines.join('').length;
			if ((html || count) && chars > 1_000_000) throw new ToolError('Text layer exceeds one million characters. Choose fewer pages.');
			if (stats) {
				const w = stats.wordList(text).length;
				const c = stats.graphemeCount(lines.join(''));
				words += w;
				characters += c;
				if (!text.trim()) blank++;
				parts.push(`Page ${n}: ${w} words, ${c} characters${text.trim() ? '' : ' (no text layer)'}`);
			} else if (html) {
				const content = text.trim() ? `<pre dir="auto">${htmlEncode(text)}</pre>` : '<p>No text layer on this page.</p>';
				parts.push(`<section>${breaks ? `<h2>Page ${n}</h2>` : ''}${content}</section>`);
			} else if (md) {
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
			ctx.log(
				phrase('Extracted {chars} characters from {numPages} page(s)', { chars: formatCount(chars), numPages: doc.numPages })
			);
		}
		throwIfAborted(ctx.signal);
		if (count) {
			const report = `Text layer only (no OCR). Characters include spaces, not line breaks.\n${doc.numPages} pages, ${words} words, ${characters} characters\nPages without text: ${blank}\n\n${parts.join('\n')}\n`;
			return [makeFile(renameFile(f.name, { suffix: 'counts', ext: 'txt' }), 'text/plain', report)];
		}
		if (html) {
			const source = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'"><title>PDF text</title></head>\n<body><h1>PDF text</h1>\n${parts.join('\n')}\n</body></html>\n`;
			return [makeFile(renameFile(f.name, { ext: 'html' }), 'text/html', source)];
		}
		const text = parts.join('\n\n');
		return [makeFile(renameFile(f.name, { ext: md ? 'md' : 'txt' }), md ? 'text/markdown' : 'text/plain', text)];
	} finally {
		await closePdfjs(doc);
	}
};
