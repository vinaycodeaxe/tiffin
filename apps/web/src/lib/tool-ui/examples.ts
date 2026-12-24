import { OFFICE_TYPES, type TFile } from '@tiffin/core';

const file = (name: string, type: string, bytes: Uint8Array): TFile => ({
	name,
	type,
	blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type })
});

/** Invented files to try a tool with, by tool. Each is made on the device when it is asked for. */
export const EXAMPLES: Record<string, () => Promise<TFile>> = {
	'pdf.print-colours': async () => {
		const { sampleSlides } = await import('@tiffin/tools/lib/pdf-samples');
		return file('night-market-slides.pdf', 'application/pdf', await sampleSlides());
	},
	'office.to-markdown': async () => {
		const { sampleGuide } = await import('@tiffin/tools/lib/office-samples');
		return file('Stallholder guide.docx', OFFICE_TYPES.docx, sampleGuide());
	}
};
