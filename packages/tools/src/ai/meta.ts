import { defineTool } from '../lib/util';

const textInputs = ['text/plain', 'text/markdown', 'text/csv', 'application/x-subrip', 'text/vtt', 'application/pdf'];

export const translate = defineTool({
	id: 'ai.translate',
	version: 1,
	title: 'Translate text',
	summary: 'Translate text, documents and subtitles with the AI built into Chrome — on your device.',
	category: 'ai',
	keywords: ['translate', 'translation', 'translator', 'hindi to english', 'english to hindi', 'tamil', 'telugu', 'bengali', 'marathi', 'subtitles', 'srt', 'language', 'google translate'],
	icon: 'languages',
	kind: 'studio',
	accepts: textInputs,
	produces: ['text/plain'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'translate',
	needs: ['chrome-ai'],
	params: [],
	seo: {
		title: 'Translate text, PDFs and subtitles with Chrome’s own AI',
		answer: 'Translate text, documents and subtitle files between 39 languages — including Hindi, Bengali, Marathi, Tamil, Telugu and Kannada — using the translation model built into Google Chrome, so your text never leaves your device.',
		steps: ['Open this page in Chrome (version 138 or newer).', 'Paste text or drop a .txt, .md, .srt, .vtt or PDF file.', 'Pick the languages and press Translate — Chrome downloads each language pair once.'],
		limits: ['Works only in Google Chrome on desktop (and newer Android); other browsers don’t include a translation model.', 'Chrome downloads and manages the language models itself.'],
		faq: [
			{ q: 'Is my text sent to Google Translate?', a: 'No. The model runs inside Chrome on your device. Chrome downloads the model once; your text is never sent anywhere.' },
			{ q: 'Can it translate subtitles?', a: 'Yes — drop an .srt or .vtt file. Only the spoken lines are translated; numbers and timestamps stay exactly as they were.' }
		]
	}
});

export const summarize = defineTool({
	id: 'ai.summarize',
	version: 1,
	title: 'Summarize text',
	summary: 'Key points, TL;DR or a headline for long text and PDFs — using Chrome’s on-device AI.',
	category: 'ai',
	keywords: ['summarize', 'summary', 'summarise', 'tldr', 'key points', 'headline', 'article summary', 'pdf summary', 'ai', 'gemini nano'],
	icon: 'scroll-text',
	kind: 'studio',
	accepts: textInputs,
	produces: ['text/plain'],
	batch: 'none',
	maxFiles: 1,
	env: 'main',
	ui: 'summarize',
	needs: ['chrome-ai'],
	params: [],
	seo: {
		title: 'Summarize text or a PDF with Chrome’s built-in AI',
		answer: 'Summarize articles, notes, transcripts and PDFs into key points, a TL;DR, a teaser or a headline with the Gemini Nano model built into Google Chrome — processed entirely on your device.',
		steps: ['Open this page in Chrome (version 138 or newer) on a computer.', 'Paste text or drop a text, subtitle or PDF file.', 'Choose the kind and length of summary and press Summarize.'],
		limits: ['Needs Google Chrome on Windows, macOS, Linux or ChromeOS with a capable GPU or at least 16 GB of memory; Chrome downloads the model once and needs about 22 GB of free disk space to install it.', 'Very long texts are summarized in parts first.'],
		faq: [{ q: 'Does the text go to a cloud AI?', a: 'No. The model runs inside Chrome on your device; Tiffin never sends your text anywhere.' }]
	}
});
