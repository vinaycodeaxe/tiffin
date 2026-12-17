import { expect, it } from 'vitest';
import { compatibleTools, searchTools, toolBySlug } from './registry';

it('distinguishes page exports, object extraction and SQL text from the existing tools', () => {
	for (const [query, slug] of [
		['PDF reader', 'pdf-reader-and-presenter'],
		['binding margin', 'pdf-page-layout'],
		['extract images from PDF', 'embedded-pdf-image-export'],
		['pdf to png', 'pdf-to-images'],
		['pdf to html', 'pdf-to-text'],
		['duplicate PDF pages', 'organize-pages'],
		['Bates numbering', 'watermark-page-numbers'],
		['CSV to SQL', 'table-to-sql-export'],
		['JSON to SQL', 'table-to-sql-export'],
		['SQL on files', 'sql-on-files'],
		['outliers', 'csv-studio'],
		['unflatten JSON', 'json-studio'],
		['list ZIP', 'extract-zip']
	] as const) {
		expect(searchTools(query, 1)[0], query).toBe(toolBySlug(slug));
	}
	const matches = (...types: string[]) =>
		compatibleTools(types.map((type) => ({ type })))
			.filter((tool) => tool.temporary)
			.map((tool) => tool.id);
	for (const id of ['pdf.reader', 'pdf.layout', 'pdf.embedded-images']) {
		expect(matches('application/pdf')).toContain(id);
		expect(matches('application/pdf', 'application/pdf')).not.toContain(id);
	}
	for (const type of ['text/csv', 'application/json', 'text/tab-separated-values'])
		expect(matches(type)).toContain('data.to-sql');
	expect(matches('text/csv', 'application/json')).not.toContain('data.to-sql');
});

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
