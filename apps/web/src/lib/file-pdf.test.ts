import { expect, it } from 'vitest';
import { compatibleTools, searchTools, toolBySlug } from './registry';

it('finds the six file and PDF tasks without changing the default PDF action', () => {
	for (const [query, slug] of [
		['bulk rename', 'batch-rename'],
		['find duplicate files', 'duplicate-file-finder'],
		['folder size', 'folder-storage-report'],
		['pdf fonts', 'pdf-inspector'],
		['interleave pdf', 'duplex-scan-interleaver'],
		['highlight pdf', 'pdf-annotator'],
		['pdf', 'merge-pdf']
	] as const) {
		expect(searchTools(query, 1)[0], query).toBe(toolBySlug(slug));
	}
});

it('only offers whole-selection handoffs, including in a mixed batch', () => {
	const pdf = { type: 'application/pdf' };
	const other = { type: 'image/png' };
	const picks = (...files: (typeof pdf)[]) => compatibleTools(files).map((t) => t.id);
	expect(picks(pdf)).toEqual(
		expect.arrayContaining(['pdf.inspect', 'pdf.annotate', 'archive.rename', 'archive.storage'])
	);
	expect(picks(pdf)).not.toContain('pdf.duplex');
	expect(picks(pdf)).not.toContain('archive.duplicates');
	expect(picks(pdf, pdf)).toContain('pdf.duplex');
	expect(picks(pdf, pdf, pdf)).not.toContain('pdf.duplex');
	expect(picks(pdf, other)).toContain('archive.duplicates');
	expect(picks(pdf, other)).not.toContain('pdf.duplex');
	for (const id of ['pdf.inspect', 'pdf.annotate']) expect(picks(pdf, pdf)).not.toContain(id);
});
