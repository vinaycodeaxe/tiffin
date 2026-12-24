/**
 * The footer's links on every page. Written out because no page may load the catalogue just to show them;
 * registry.test.ts checks them against it, so a new category or a renamed tool can't be missed.
 */
export const categoryLinks = [
	{ title: 'PDF', path: '/tools/pdf' },
	{ title: 'Office', path: '/tools/office' },
	{ title: 'Images', path: '/tools/images' },
	{ title: 'Video & audio', path: '/tools/video-audio' },
	{ title: 'On-device AI', path: '/tools/on-device-ai' },
	{ title: 'Text', path: '/tools/text' },
	{ title: 'Data', path: '/tools/data' },
	{ title: 'Developer', path: '/tools/developer' },
	{ title: 'Security', path: '/tools/security' },
	{ title: 'Files', path: '/tools/files' },
	{ title: 'Utilities', path: '/tools/utilities' },
	{ title: 'Calculators', path: '/tools/calculators' }
] as const;

export const popularLinks = [
	{ title: 'Compress PDF', path: '/tools/compress-pdf' },
	{ title: 'Merge PDF', path: '/tools/merge-pdf' },
	{ title: 'PDF to Word', path: '/tools/pdf-to-word' },
	{ title: 'Fill & sign PDF', path: '/tools/fill-sign-pdf' },
	{ title: 'Compress image', path: '/tools/compress-image' },
	{ title: 'Convert image', path: '/tools/convert-image' },
	{ title: 'Remove background', path: '/tools/remove-background' },
	{ title: 'Compress video', path: '/tools/compress-video' },
	{ title: 'QR codes', path: '/tools/qr-codes' }
] as const;
