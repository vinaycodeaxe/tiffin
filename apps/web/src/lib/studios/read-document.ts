import type { TFile } from '@tiffin/core';
import { executor } from '#lib/engine/executor.js';
import { catalogue } from '#lib/catalogue.js';

/** Accepted by the text studios' drop zones (extensions too: browsers often leave .srt/.md untyped). */
export const TEXT_ACCEPT = [
	'text/*',
	'.txt',
	'.md',
	'.markdown',
	'.srt',
	'.vtt',
	'.csv',
	'application/pdf'
];

const MAX_TEXT_BYTES = 5 * 1024 * 1024;

const isPdf = (f: { name: string; type: string }) =>
	f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Read a text, Markdown, subtitle or PDF file as plain text (PDFs via the PDF-to-text tool). */
export async function readDocument(file: File | TFile): Promise<string> {
	const f: TFile =
		file instanceof File
			? { name: file.name, type: file.type || 'application/octet-stream', blob: file }
			: file;
	if (isPdf(f)) {
		const [out] = await executor.run(
			(await catalogue()).registry.require('pdf.to-text'),
			[{ ...f, type: 'application/pdf' }],
			{ format: 'txt', pageBreaks: false, password: '' },
			{ signal: new AbortController().signal, onProgress: () => {}, onLog: () => {} }
		);
		const text = out ? (await out.blob.text()).trim() : '';
		if (!text) throw new Error('This PDF has no text layer — run “OCR PDF” on it first.');
		return text;
	}
	if (f.blob.size > MAX_TEXT_BYTES) throw new Error('That file has more than 5 MB of text.');
	return (await f.blob.text()).replace(/^\uFEFF/, '');
}

/** "notes.srt" + "hi" → "notes.hi.srt"; other files (e.g. PDFs) become .txt. */
export function translatedName(name: string, lang: string): string {
	const dot = name.lastIndexOf('.');
	const base = (dot > 0 ? name.slice(0, dot) : name) || 'translation';
	const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
	const keep = ['srt', 'vtt', 'md', 'markdown', 'txt', 'csv'].includes(ext) ? ext : 'txt';
	return `${base}.${lang}.${keep}`;
}
