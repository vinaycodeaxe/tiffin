import type { Recipe } from '@tiffin/core';

export interface StarterRecipe extends Recipe {
	id: string;
	audience: string;
}

/** Ready-made recipes: each is a stack of tools that runs in one click. */
export const recipes: StarterRecipe[] = [
	{
		id: 'email-ready-pdf',
		schema: 'recipe/1',
		name: 'Email-ready PDF',
		emoji: '📧',
		description: 'Merge documents, squeeze them under the 18 MB attachment limit and number the pages.',
		audience: 'Applications, invoices, visa packets',
		steps: [
			{ tool: 'pdf.merge', v: 1, params: { name: 'documents.pdf' } },
			{ tool: 'pdf.compress', v: 1, params: { mode: 'target', targetMB: 18, strip: true } },
			{ tool: 'pdf.stamp', v: 1, params: { numbers: true, numberFormat: 'n-of-total', watermark: '' } }
		]
	},
	{
		id: 'scan-to-searchable-pdf',
		schema: 'recipe/1',
		name: 'Scan → searchable PDF',
		emoji: '🔎',
		description: 'Turn phone photos of pages into one compact PDF you can search and copy from.',
		audience: 'Notes, receipts, contracts',
		steps: [
			{ tool: 'pdf.from-images', v: 1, params: { pageSize: 'a4', margin: 'none', name: 'scan.pdf' } },
			{ tool: 'pdf.ocr', v: 1, params: { lang: 'eng', skipText: true } },
			{ tool: 'pdf.compress', v: 1, params: { mode: 'balanced', strip: true } }
		]
	},
	{
		id: 'product-photo-pack',
		schema: 'recipe/1',
		name: 'Product photo pack',
		emoji: '🛍️',
		description: 'Cut out the background, square it on white, keep it under 300 KB and zip the set.',
		audience: 'Online sellers and marketplaces',
		steps: [
			{ tool: 'image.remove-bg', v: 1, params: { model: 'fast', output: 'transparent', crop: true } },
			{ tool: 'image.resize', v: 1, params: { preset: 'custom', fit: 'pad', width: 1080, height: 1080, background: '#ffffff', upscale: true } },
			{ tool: 'image.compress', v: 1, params: { mode: 'target', targetKB: 300, format: 'jpeg' } },
			{ tool: 'archive.zip', v: 1, params: { name: 'product-photos.zip' } }
		]
	},
	{
		id: 'sharpen-small-photo',
		schema: 'recipe/1',
		name: 'Sharpen a small photo',
		emoji: '🔍',
		description: 'Double the resolution with on-device AI, then save a compact, high-quality JPG.',
		audience: 'Old photos, product shots, profile pictures',
		steps: [
			{ tool: 'image.upscale', v: 1, params: { scale: '2', format: 'png' } },
			{ tool: 'image.compress', v: 1, params: { mode: 'quality', quality: 85, format: 'jpeg' } }
		]
	},
	{
		id: 'privacy-clean-photos',
		schema: 'recipe/1',
		name: 'Privacy-clean photos',
		emoji: '🫥',
		description: 'Strip GPS and camera data, blur faces and shrink before you post.',
		audience: 'Parents, teachers, event organisers',
		steps: [
			{ tool: 'image.exif', v: 1, params: { keepColor: true } },
			{ tool: 'image.blur-faces', v: 1, params: { style: 'blur', strength: 75 } },
			{ tool: 'image.resize', v: 1, params: { preset: 'custom', fit: 'contain', width: 2048, height: 2048 } },
			{ tool: 'image.compress', v: 1, params: { mode: 'quality', quality: 80, format: 'jpeg' } },
			{ tool: 'archive.zip', v: 1, params: { name: 'clean-photos.zip' } }
		]
	},
	{
		id: 'form-upload-photo',
		schema: 'recipe/1',
		name: 'Form photo under 100 KB',
		emoji: '🪪',
		description: 'Crop to a 35×45 mm passport ratio and compress below 100 KB for application portals.',
		audience: 'Exam, visa and job applications',
		steps: [
			{ tool: 'image.resize', v: 1, params: { preset: 'passport-35x45', fit: 'cover' } },
			{ tool: 'image.compress', v: 1, params: { mode: 'target', targetKB: 100, format: 'jpeg' } }
		]
	},
	{
		id: 'iphone-photos-web',
		schema: 'recipe/1',
		name: 'iPhone photos → web-ready',
		emoji: '📱',
		description: 'Convert HEIC to JPG, resize for the web and drop location data.',
		audience: 'Bloggers, sellers, anyone with an iPhone',
		steps: [
			{ tool: 'image.convert', v: 1, params: { format: 'jpeg', quality: 88 } },
			{ tool: 'image.resize', v: 1, params: { preset: 'custom', fit: 'contain', width: 2048, height: 2048 } },
			{ tool: 'image.exif', v: 1, params: { keepColor: true } },
			{ tool: 'archive.zip', v: 1, params: { name: 'photos.zip' } }
		]
	},
	{
		id: 'redact-and-share',
		schema: 'recipe/1',
		name: 'Redact & share',
		emoji: '🕶️',
		description: 'Black out emails, phone numbers and ID numbers, compress, then add a password.',
		audience: 'HR, legal, support teams',
		steps: [
			{ tool: 'pdf.redact', v: 1, params: { emails: true, phones: true, ids: true } },
			{ tool: 'pdf.compress', v: 1, params: { mode: 'balanced', strip: true } },
			{ tool: 'pdf.protect', v: 1, params: { strip: true } }
		]
	},
	{
		id: 'meeting-transcript',
		schema: 'recipe/1',
		name: 'Meeting → transcript',
		emoji: '🎙️',
		description: 'Transcribe a recording into text and subtitles without sending audio anywhere.',
		audience: 'Students, journalists, researchers',
		steps: [{ tool: 'media.transcribe', v: 1, params: { model: 'tiny', language: 'auto', outputs: 'txt+srt' } }]
	},
	{
		id: 'secure-share-bundle',
		schema: 'recipe/1',
		name: 'Secure share bundle',
		emoji: '🔐',
		description: 'Zip files, encrypt the archive with a passphrase, and add a checksum.',
		audience: 'Sending sensitive files by email or chat',
		steps: [
			{ tool: 'archive.zip', v: 1, params: { name: 'bundle.zip' } },
			{ tool: 'security.encrypt', v: 1, params: {} },
			{ tool: 'security.checksum', v: 1, params: { algorithm: 'sha256', keep: true } }
		]
	},
	{
		id: 'csv-to-api-json',
		schema: 'recipe/1',
		name: 'CSV → clean JSON',
		emoji: '🧹',
		description: 'Trim, de-duplicate and snake_case a CSV export, then convert it to typed JSON.',
		audience: 'Developers and analysts',
		steps: [
			{ tool: 'data.csv-clean', v: 1, params: { trim: true, dropEmpty: true, dedupe: true, headers: 'snake' } },
			{ tool: 'data.convert', v: 1, params: { to: 'json', types: true } },
			{ tool: 'data.json-format', v: 1, params: { style: 'pretty', indent: '2' } }
		]
	}
];
