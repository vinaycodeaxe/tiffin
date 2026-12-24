import { expect, it } from 'vitest';
import {
	compatibleTools,
	fileSuggestions,
	registry,
	searchTools,
	toolPath
} from '#lib/registry.js';

it('finds the print and classroom tools by what people call them', () => {
	for (const [id, queries] of [
		[
			'utility.paper',
			['graph paper', 'printable graph paper', 'lined paper', 'dot grid', 'isometric paper']
		],
		['utility.paper', ['blank sheet music', 'handwriting paper', 'Hindi handwriting']],
		['utility.word-search', ['word search', 'word search generator', 'word find', 'puzzle maker']],
		['pdf.poster', ['poster', 'print poster', 'print on multiple pages', 'poster printer']],
		[
			'utility.certificates',
			['certificate maker', 'bulk certificate maker', 'mail merge', 'certificate from excel']
		],
		['utility.flashcards', ['flash cards', 'flashcard maker', 'study cards', 'revision cards']],
		// Neighbours keep their own names.
		['image.tile-splitter', ['split image', 'instagram grid']],
		['image.print-size', ['print size calculator', 'dpi calculator']],
		['image.contact-sheet', ['contact sheet']],
		['media.visualiser', ['spectrogram', 'audio flag']],
		['utility.application', ['exam form', 'upload requirements']],
		['pdf.compress', ['compress certificate pdf 200kb']]
	] as const)
		for (const query of queries) expect(searchTools(query, 1)[0]?.id, query).toBe(id);
});

it('keeps the addresses and icons other pages rely on', () => {
	const ids = ['utility.paper', 'utility.word-search', 'pdf.poster', 'utility.certificates'];
	expect([...ids, 'utility.flashcards'].map((id) => toolPath(registry.require(id)))).toEqual([
		'/tools/printable-paper-maker',
		'/tools/word-search-maker',
		'/tools/poster-print-splitter',
		'/tools/certificates-from-a-list',
		'/tools/flashcards'
	]);
	for (const id of [...ids, 'utility.flashcards']) {
		const tool = registry.require(id);
		const alike = registry.byCategory(tool.category).filter((t) => t.icon === tool.icon);
		expect(
			alike.map((t) => t.id),
			tool.icon
		).toEqual([id]);
	}
});

it('offers lists and pictures to the tools that use all of them', () => {
	const offered = (...types: string[]) =>
		compatibleTools(types.map((type) => ({ type })))
			.filter((t) => ['utility.certificates', 'utility.flashcards', 'pdf.poster'].includes(t.id))
			.map((t) => t.id)
			.sort();
	expect(offered('text/csv')).toEqual(['utility.certificates', 'utility.flashcards']);
	expect(offered('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toEqual([
		'utility.certificates',
		'utility.flashcards'
	]);
	expect(offered('image/heic')).toEqual(['pdf.poster']);
	expect(offered('application/pdf')).toEqual(['pdf.poster']);
	expect(offered('text/csv', 'text/csv')).toEqual([]);
	// Common jobs stay first for a file dropped on Home.
	expect(fileSuggestions([{ type: 'image/png' }]).tools[0]?.id).toBe('image.compress');
	expect(fileSuggestions([{ type: 'application/pdf' }]).tools[0]?.id).toBe('pdf.compress');
});
