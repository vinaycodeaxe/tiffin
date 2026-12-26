import { OFFICE_TYPES, type ToolMeta } from '@tiffin/core';
import { defineTool } from '../lib/util';

/** Documents made from a form. What's typed stays in this tab until it's saved. */
const written = {
	category: 'office',
	version: 1,
	kind: 'studio',
	accepts: [],
	maxFiles: 0,
	batch: 'none',
	env: 'main',
	temporary: true,
	offlineReady: true,
	params: []
} as const satisfies Partial<ToolMeta>;

const kept = {
	q: 'Where are my details kept?',
	a: 'Only in this tab, until you close it. To go on later, save your work as a file, or choose to keep a draft in this browser. Nothing is uploaded.'
};
const word = 'The Word file has the same text in a slightly simpler design. Lines may break elsewhere, as Word uses its own fonts.';
const scripts = 'The PDF covers Latin, Greek, Cyrillic and nine Indian scripts. Words written from right to left are not supported.';

export const resume = defineTool({
	...written,
	id: 'office.resume',
	title: 'Resume and CV maker',
	summary: 'Fill in a form, see each page as you type and save a PDF or Word file. No account.',
	keywords: ['resume', 'résumé', 'cv', 'resume maker', 'resume builder', 'cv maker', 'cv builder', 'curriculum vitae', 'resume format', 'resume template', 'resume for freshers', 'job biodata', 'biodata for job', 'job application', 'resume pdf', 'resume word', 'one page resume', 'resume with photo', 'make a resume', 'make resume', 'create a resume', 'create resume', 'free resume', 'resume online', 'make a cv', 'make cv', 'create a cv', 'create cv'],
	icon: 'file-user',
	ui: 'resume-maker',
	produces: ['application/pdf', OFFICE_TYPES.docx],
	seo: {
		title: 'Resume maker and CV builder: save a PDF or Word file',
		answer: 'Make a resume or CV without an account. Fill in the parts you need, choose one of three designs, check every page as you type, and save a PDF with real text or a Word file you can edit. Your details stay on your device.',
		steps: [
			'Fill in your details, or try the sample first. You can reorder, hide or rename every section.',
			'Choose a design, a colour and a paper size. The preview shows each page as it will be saved.',
			'Download the PDF or the Word file. Save your work as a file too, to change it later.'
		],
		limits: [
			'“One column” sets real text in a single column, which programs read more reliably. No design can promise what a hiring system makes of it.',
			word,
			scripts,
			'Up to 20 sections with 30 entries each.'
		],
		faq: [
			kept,
			{ q: 'How do I keep it to one page?', a: 'Turn on “Fit on one page”. The text and the margins get smaller, but only as far as the text stays easy to read.' }
		]
	}
});

export const biodata = defineTool({
	...written,
	id: 'office.biodata',
	title: 'Marriage biodata maker',
	summary: 'Fill in a form in English or Hindi, add a photo and save a PDF, Word file or picture.',
	keywords: ['biodata', 'bio data', 'marriage biodata', 'biodata maker', 'biodata format', 'marriage biodata format', 'biodata for marriage', 'wedding biodata', 'matrimonial biodata', 'matrimony', 'shaadi biodata', 'vivah biodata', 'rishta', 'hindi biodata', 'biodata with photo', 'biodata pdf', 'biodata word', 'बायोडाटा', 'विवाह बायोडाटा', 'शादी का बायोडाटा'],
	icon: 'contact-round',
	ui: 'biodata-maker',
	produces: ['application/pdf', OFFICE_TYPES.docx, 'image/png'],
	seo: {
		title: 'Marriage biodata maker: PDF, Word or picture format',
		answer: 'Make a marriage biodata without an account. Choose your own fields in English or Hindi, add a photo and a border, and save a PDF, a Word file or a picture for messaging apps. Your details and your photo stay on your device.',
		steps: [
			'Fill in the fields you want, or try the sample first. You can rename, reorder or remove each one and add your own.',
			'Add a photo and choose a design, a colour and any words to put at the top.',
			'Download a PDF, a Word file or a picture. Save your work as a file too, to change it later.'
		],
		limits: [
			'Only the field names change between English and Hindi. What you type is printed as you typed it.',
			'Fields for religion, community, caste and horoscope are only there if you add them.',
			word,
			scripts
		],
		faq: [kept]
	}
});
