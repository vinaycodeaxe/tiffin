import { defineTool } from '../lib/util';

export const qr = defineTool({
	id: 'utility.qr',
	version: 1,
	title: 'QR codes',
	summary: 'Make QR codes for links, Wi-Fi and contacts — or scan one from an image.',
	category: 'utility',
	keywords: ['qr code generator', 'qr scanner', 'wifi qr', 'vcard', 'barcode', 'scan qr'],
	icon: 'qr-code',
	kind: 'studio',
	accepts: ['image/*'],
	produces: ['image/png', 'image/svg+xml'],
	batch: 'none',
	env: 'main',
	ui: 'qr',
	offlineReady: true,
	params: [],
	seo: {
		answer: 'Create permanent QR codes (no tracking redirects) for links, Wi-Fi and contacts, export PNG or SVG, and decode QR codes from images.',
		steps: ['Pick a type and fill in the details.', 'Adjust colours and size.', 'Download PNG or SVG — or switch to Scan and drop an image.'],
		faq: [{ q: 'Do these QR codes expire?', a: 'Never. The data is encoded directly in the code — there is no redirect service.' }]
	}
});
