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

export function previewFor(path: PublicTaskPath) {
	const lines = previewText[path];
	if (!lines) return;
	return {
		path: `/previews/${path.split('/').pop()}.png` as const,
		alt: `Tiffin — ${lines.join(' ')} No uploads. No sign-up. Works offline.`
	};
}
