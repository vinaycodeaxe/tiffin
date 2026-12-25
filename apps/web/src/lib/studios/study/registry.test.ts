import { expect, it } from 'vitest';
import { compatibleTools, searchTools } from '#lib/registry.js';

it('finds the study, form and money tools by the words people use, and keeps earlier tools first for theirs', () => {
	for (const [id, queries] of [
		['text.typing', ['typing speed test', 'hindi typing test', 'wpm']],
		[
			'text.handwriting',
			['handwriting generator', 'typed text to handwriting', 'hindi handwriting']
		],
		['image.name-date', ['name and date on photo', 'date on photo', 'photo with name and date']],
		['calc.cgpa', ['cgpa to percentage', 'sgpa calculator', 'gpa calculator']],
		['calc.attendance', ['75 attendance', 'bunk calculator', 'attendance percentage']],
		['calc.number-words', ['amount in words', 'number in words', 'rupees in words']],
		['calc.deposits', ['fd calculator', 'rd calculator', 'recurring deposit', 'fixed deposit']],
		['utility.rent-receipt', ['rent receipt generator', 'hra rent receipt', 'house rent receipt']],
		['utility.invoice', ['receipt maker', 'invoice']],
		['calc.returns', ['simple interest']],
		['calc.sip', ['compound interest', 'sip']],
		['calc.savings', ['savings goal']],
		['calc.percentage', ['percentage']],
		['calc.units', ['unit converter', 'lakh to million']],
		['image.passport', ['passport photo', 'photo 20kb 50kb']],
		['image.signature', ['signature']],
		['text.count', ['word counter']],
		['pdf.edit-sign', ['sign pdf']]
	] as const) {
		for (const query of queries) expect(searchTools(query, 1)[0]?.id, query).toBe(id);
	}
});

it('offers the photo stamp for one photo and handwriting for one text file, and nothing else for files', () => {
	const ids = new Set([
		'text.typing',
		'text.handwriting',
		'image.name-date',
		'calc.cgpa',
		'calc.attendance',
		'calc.number-words',
		'calc.deposits',
		'utility.rent-receipt'
	]);
	const offered = (...types: string[]) =>
		compatibleTools(types.map((type) => ({ type })))
			.filter((t) => ids.has(t.id))
			.map((t) => t.id);
	expect(offered('image/jpeg')).toEqual(['image.name-date']);
	expect(offered('image/heic')).toEqual(['image.name-date']);
	expect(offered('image/jpeg', 'image/jpeg')).toEqual([]);
	expect(offered('image/gif')).toEqual([]);
	expect(offered('text/plain')).toEqual(['text.handwriting']);
	expect(offered('text/csv')).toEqual([]);
	expect(offered('application/pdf')).toEqual([]);
});
