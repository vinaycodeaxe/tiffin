import { renderMessage, type DeviceInfo, type RunContext, type TFile } from '@tiffin/core';
import { assetUrl, serveFonts } from './assets';

export const device: DeviceInfo = { platform: 'desktop', memoryBudget: 2 ** 31, poolSize: 2, webgpu: false, threads: false, opfs: false };

/** A run context; its assets are the vendored ones (HarfBuzz, fonts), see assets.ts. */
export function ctx(logs: string[] = []): RunContext {
	serveFonts();
	return {
		signal: new AbortController().signal,
		progress: () => {},
		log: (m) => logs.push(renderMessage(m)),
		device,
		assetUrl
	};
}

export const file = (name: string, type: string, data: BlobPart | BlobPart[]): TFile => ({
	name,
	type,
	blob: new Blob(Array.isArray(data) ? data : [data], { type })
});

export const bytes = async (f: TFile) => new Uint8Array(await f.blob.arrayBuffer());

/** Every page's text as pdf.js extracts it (as copying or searching it would), one string per line. */
export async function pdfLines(bytes: Uint8Array): Promise<string[][]> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const pages: string[][] = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent({ disableNormalization: true });
		let text = '';
		for (const item of content.items) if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
		pages.push(text.split('\n').filter((l) => l.trim()));
	}
	await task.destroy();
	return pages;
}
