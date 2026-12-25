import type { ToolMeta } from '@tiffin/core';
import { listTypes } from '../lib/print-limits';
import { defineTool } from '../lib/util';

/** Printable studios that keep what's typed or opened in this tab. */
const printable = {
	category: 'utility',
	version: 1,
	kind: 'studio',
	produces: ['application/pdf'],
	batch: 'none',
	env: 'main',
	temporary: true,
	offlineReady: true
} as const satisfies Partial<ToolMeta>;

export const paper = defineTool({
	...printable,
	id: 'utility.paper',
	title: 'Printable paper maker',
	summary: 'Make graph, ruled, dotted, isometric or music paper and handwriting guides at true size.',
	keywords: ['graph paper', 'printable graph paper', 'grid paper', 'lined paper', 'ruled paper', 'dot grid', 'bullet journal', 'isometric paper', 'blank sheet music', 'manuscript paper', 'staff paper', 'guitar tab', 'handwriting paper', 'handwriting practice', 'four line copy', 'hindi handwriting practice', 'cursive practice', 'millimetre paper'],
	icon: 'grid-3x3',
	ui: 'paper-maker',
	accepts: [],
	maxFiles: 0,
	params: [],
	seo: {
		title: 'Printable graph paper, lined paper and dot grid PDFs',
		answer: 'Make graph, ruled, dotted, isometric or music paper, or handwriting guides for Latin and Devanagari letters. Set the spacing in millimetres and save a sharp PDF that measures the same on paper.',
		steps: [
			'Choose a kind of paper and start from a preset, such as 5 mm squares.',
			'Change the spacing, margins, line colour and paper size. The preview shows what fits.',
			'Download the PDF and print it at “Actual size” or 100%.'
		],
		limits: [
			'“Fit to page” in the print dialog changes the spacing. Add the 5 cm check line to measure a print with a ruler.',
			'Most printers leave about 5 mm blank at each edge. Pale lines can look dotted on a black-and-white laser printer, so choose black for those.'
		],
		faq: [{ q: 'Why are my squares smaller than I set?', a: 'The print dialog shrank the page to fit. Choose “Actual size”, “100%” or “Do not scale”, and select the same paper size as here.' }]
	}
});

export const wordSearch = defineTool({
	...printable,
	id: 'utility.word-search',
	title: 'Word search maker',
	summary: 'Hide your own words in a printable puzzle with an answer key, in English, Hindi and more.',
	keywords: ['word search generator', 'word search puzzle', 'word find', 'wordsearch', 'puzzle maker', 'worksheet maker', 'classroom puzzle', 'hidden words', 'hindi word search', 'vocabulary game', 'spelling words'],
	icon: 'text-search',
	ui: 'word-search',
	accepts: [],
	maxFiles: 0,
	params: [],
	seo: {
		title: 'Word search generator with your own words',
		answer: 'Turn your own list of words into a word search to print, with the answers on a second page. Choose the grid size and which way words run. Hindi and other Indian scripts go in by visible character.',
		steps: [
			'Type up to 60 words, one on each line.',
			'Choose the columns and rows, and whether words also run diagonally or backwards.',
			'Check the puzzle and its answers, make a new one if you like, then download the PDF.'
		],
		limits: [
			'Each listed word is hidden once. A short word inside a longer one, such as CAT in CATALOGUE, is found there.',
			'Random letters fill the gaps. Some common swear words are kept out, but look over a puzzle before you give it to a class.',
			'The PDF covers Latin, Greek, Cyrillic and nine Indian scripts. Words written from right to left are not supported.'
		],
		faq: [{ q: 'What if a word doesn’t fit?', a: 'It’s listed under the puzzle and left out of the word list. Use a bigger grid, more directions or fewer words.' }]
	}
});

export const certificates = defineTool({
	...printable,
	id: 'utility.certificates',
	title: 'Certificates from a list',
	summary: 'Put names from a pasted list, CSV or Excel file onto a design or your own page, all at once.',
	keywords: ['certificate', 'certificate maker', 'bulk certificate maker', 'certificate generator', 'mail merge', 'participation certificate', 'award certificate', 'certificate from excel', 'certificate from csv', 'student certificates', 'event certificates', 'names on certificates'],
	icon: 'scroll-text',
	ui: 'certificates',
	produces: ['application/pdf', 'application/zip'],
	accepts: listTypes,
	maxFiles: 1,
	params: [],
	seo: {
		title: 'Bulk certificate maker from a name list, CSV or Excel',
		answer: 'Make a certificate for everyone on a list. Paste names or open a CSV or Excel file, choose a design or use your own picture or PDF, and save one PDF or a ZIP with a file for each person.',
		steps: [
			'Paste the list or open a CSV or Excel file, and check that the headings are right.',
			'Choose a design, or add your own picture or PDF as the background.',
			'Move each text into place. Write a column’s name in braces, such as {Name}, where its value goes.',
			'Check the longest entry, then download one PDF or a ZIP.'
		],
		limits: [
			'Up to 500 rows and 20 texts. Long entries print smaller, and you’re told if one still doesn’t fit.',
			'The designs have no seals, crests or signatures. Only add a logo or signature you’re allowed to use.',
			'Excel dates in the standard format print as 14 November 2026. Type a date as text to show it another way.',
			'The PDF covers Latin, Greek, Cyrillic and nine Indian scripts. Words written from right to left are not supported.'
		],
		faq: [{ q: 'How do I give each person their own file?', a: 'Download the ZIP. It holds one PDF for each row, named after the column you choose, such as the person’s name.' }]
	}
});

export const flashcards = defineTool({
	...printable,
	id: 'utility.flashcards',
	title: 'Flashcards',
	summary: 'Make cards from typed text or CSV, study what you don’t know yet and print them double-sided.',
	keywords: ['flash cards', 'flashcard maker', 'study cards', 'revision cards', 'memorise', 'memorize', 'vocabulary cards', 'quiz cards', 'printable flashcards', 'index cards', 'learn words', 'exam revision'],
	icon: 'gallery-vertical-end',
	ui: 'flashcards',
	produces: ['application/pdf', 'text/csv'],
	accepts: listTypes,
	maxFiles: 1,
	params: [],
	seo: {
		title: 'Flashcard maker: study online or print double-sided',
		answer: 'Type or paste questions and answers to make flashcards. Flip through them, sort them into known and not yet, and print sheets whose backs line up with their fronts.',
		steps: [
			'Type one card on each line, such as “dog - कुत्ता”, or open a CSV or Excel file.',
			'Choose “Study cards” and flip each card, then “Know it” or “Not yet”. Go over the ones you don’t know again.',
			'To print, choose the cards on each sheet and the edge your printer flips on, then download the PDF.'
		],
		limits: [
			'Up to 500 cards with 500 characters on each side.',
			'The PDF covers Latin, Greek, Cyrillic and nine Indian scripts. Words written from right to left are not supported.',
			'Cards stay in this tab unless you save the deck in this browser. A browser can clear saved data, so export a CSV of decks you want to keep.'
		],
		faq: [
			{ q: 'How do I make the backs line up?', a: 'Print double-sided at actual size, and choose the same flip edge here and in the print dialog. Try one sheet first. Many printers shift the back by a millimetre or two, so the cut lines are only on the fronts.' },
			{ q: 'Where are saved decks kept?', a: 'Only in this browser. Delete one here or in the Privacy center.' }
		]
	}
});
