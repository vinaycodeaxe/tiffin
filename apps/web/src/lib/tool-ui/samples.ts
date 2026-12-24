import { OFFICE_TYPES, type TFile } from '@tiffin/core';
import { u8Part } from '@tiffin/tools/lib/util';

/** Example files for “Try a sample”, made here when asked for: nothing to download, nothing kept. */
export const samples: Record<string, () => Promise<TFile[]>> = {
	'pdf.print-colours': async () => {
		const { sampleSlides } = await import('@tiffin/tools/lib/pdf-samples');
		return [made('night-market-slides.pdf', 'application/pdf', await sampleSlides())];
	},
	'office.to-markdown': async () => {
		const { sampleGuide } = await import('@tiffin/tools/lib/office-samples');
		return [made('Stallholder guide.docx', OFFICE_TYPES.docx, sampleGuide())];
	}
};

export async function sampleFiles(tool: string): Promise<TFile[]> {
	const make = samples[tool];
	if (!make) throw new Error(`No sample for ${tool}`);
	return make();
}

const made = (name: string, type: string, bytes: Uint8Array): TFile => ({
	name,
	type,
	blob: new Blob([u8Part(bytes)], { type })
});
