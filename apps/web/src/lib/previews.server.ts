import type { PublicTaskPath } from './site';

// The two headline lines and caption printed on each static card by scripts/make-preview.mjs.
export const previewText: Partial<Record<PublicTaskPath, [string, string, string]>> = {
	'/recipes/brand-kit': [
		'One logo.',
		'A brand kit.',
		'Get a palette, favicons and app icons in a ZIP.'
	],
	'/tools/organize-pages': ['Organize', 'PDF pages.', 'Reorder, rotate, delete or split pages.'],
	'/tools/extract-frames-from-video': [
		'Video to',
		'still images.',
		'Pick moments or capture frames at intervals.'
	],
	'/tools/compress-pdf': ['Compress', 'a PDF.', 'Set a target like 200 KB. Check the final size.'],
	'/es/tools/compress-pdf': ['Comprime', 'tu PDF.', 'Elige un límite y comprueba el tamaño final.'],
	'/hi/tools/compress-pdf': ['PDF का आकार', 'घटाएँ', '200 KB का लक्ष्य रखें और नतीजा जाँचें।'],
	'/es/tools/application-file-checker': [
		'Tus archivos',
		'de solicitud.',
		'Revisa tu foto, tu firma y el PDF.'
	],
	'/hi/tools/application-file-checker': ['आवेदन की', 'फ़ाइलें जाँचें', 'फ़ोटो, हस्ताक्षर और PDF की जाँच करें।'],
	'/tools/screen-recording-redactor': [
		'Redact screen',
		'recordings.',
		'Cover details and mute selected moments.'
	],
	'/tools/duration-calculator': [
		'Time totals',
		'past 24 hours.',
		'Add durations and subtract breaks.'
	],
	'/tools/percentage-calculator': [
		'Reverse a',
		'percentage.',
		'Find the price before a discount or tax.'
	],
	'/tools/watermark-page-numbers': [
		'Number your',
		'PDF pages.',
		'Add text watermarks, headers and footers.'
	]
};

export const benefits = {
	en: ['No uploads', 'No sign-up', 'Works offline'],
	es: ['Sin subidas', 'Sin registro', 'Sin conexión'],
	hi: ['अपलोड नहीं', 'पंजीकरण नहीं', 'ऑफ़लाइन भी']
};

export function previewFor(path: PublicTaskPath) {
	const lines = previewText[path];
	if (!lines) return;
	const locale = path.startsWith('/hi/') ? 'hi' : path.startsWith('/es/') ? 'es' : 'en';
	const prefix = locale === 'en' ? '' : `${locale}-`;
	const end = locale === 'hi' ? '।' : '.';
	return {
		path: `/previews/${prefix}${path.split('/').pop()}.png` as const,
		alt: `Tiffin — ${lines.join(' ')} ${benefits[locale].join(`${end} `)}${end}`
	};
}
