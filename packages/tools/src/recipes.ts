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
			{ tool: 'pdf.compress', v: 2, params: { mode: 'target', targetMB: 18, strip: true } },
			{ tool: 'pdf.stamp', v: 2, params: { numbers: true, numberFormat: 'n-of-total', watermark: '' } }
		]
	},
	{
		id: 'scan-to-searchable-pdf',
		schema: 'recipe/1',
		name: 'Scan → searchable PDF',
		emoji: '🔎',
		description: 'Straighten phone photos of pages into one compact PDF you can search, copy from and share.',
		audience: 'Notes, receipts, contracts',
		steps: [
			{ tool: 'pdf.scan', v: 1, params: { enhance: 'color', pageSize: 'a4', detect: true, name: 'scan.pdf' } },
			{ tool: 'pdf.ocr', v: 1, params: { lang: 'eng', skipText: true } },
			{ tool: 'pdf.compress', v: 2, params: { mode: 'balanced', strip: true } }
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
			{ tool: 'image.resize', v: 3, params: { preset: 'custom', fit: 'pad', width: 1080, height: 1080, background: '#ffffff', upscale: true } },
			{ tool: 'image.compress', v: 3, params: { mode: 'target', targetKB: 300, format: 'jpeg' } },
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
			{ tool: 'image.compress', v: 3, params: { mode: 'quality', quality: 85, format: 'jpeg' } }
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
			{ tool: 'image.resize', v: 3, params: { preset: 'custom', fit: 'contain', width: 2048, height: 2048 } },
			{ tool: 'image.compress', v: 3, params: { mode: 'quality', quality: 80, format: 'jpeg' } },
			{ tool: 'archive.zip', v: 1, params: { name: 'clean-photos.zip' } }
		]
	},
	{
		id: 'form-upload-photo',
		schema: 'recipe/1',
		name: 'Form photo under 100 KB',
		emoji: '🪪',
		description: 'Crop to a 35×45 mm passport ratio and target 100 KB. Check the file against your upload rules.',
		audience: 'Exam, visa and job applications',
		steps: [
			{ tool: 'image.resize', v: 3, params: { preset: 'passport-35x45', fit: 'cover' } },
			{ tool: 'image.compress', v: 3, params: { mode: 'target', targetKB: 100, format: 'jpeg' } }
		]
	},
	{
		id: 'exam-form-photo',
		schema: 'recipe/1',
		name: 'Exam-form photo',
		emoji: '🎓',
		description: 'Frame a photo on white at 3.5 × 4.5 cm and target 20–50 KB. For uploads only, not live capture.',
		audience: 'Applicants whose form requests this photo size',
		steps: [{ tool: 'image.passport', v: 1, params: { preset: 'in-exam', background: 'white', sheet: 'none' } }]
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
			{ tool: 'image.resize', v: 3, params: { preset: 'custom', fit: 'contain', width: 2048, height: 2048 } },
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
			{ tool: 'pdf.compress', v: 2, params: { mode: 'balanced', strip: true } },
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
	},
	{
		id: 'pdf-for-ai-chat',
		schema: 'recipe/1',
		name: 'PDF for AI chat',
		emoji: '💬',
		description: 'Turn a PDF — scanned or not — into clean Markdown that chat assistants read well, so you share only the text.',
		audience: 'Students, researchers, analysts',
		steps: [
			{ tool: 'pdf.ocr', v: 1, params: { lang: 'eng', skipText: true } },
			{ tool: 'pdf.to-markdown', v: 1, params: { tables: true, pageMarkers: false } }
		]
	},
	{
		id: 'clean-before-you-send',
		schema: 'recipe/1',
		name: 'Clean before you send',
		emoji: '🧼',
		description: 'Remove hidden authors, comments, revision data and photo locations from documents and images, then zip them.',
		audience: 'Job applications, tenders, HR and legal',
		steps: [
			{ tool: 'security.scrub', v: 1, params: { keepColor: true } },
			{ tool: 'archive.zip', v: 1, params: { name: 'clean-files.zip' } }
		]
	},
	{
		id: 'share-safe-video',
		schema: 'recipe/1',
		name: 'Share-safe video',
		emoji: '📲',
		description: 'Fit a video under WhatsApp’s 16 MB as an MP4 that plays everywhere, with location and device details removed.',
		audience: 'Families, schools, community groups',
		steps: [{ tool: 'media.compress', v: 1, params: { target: 'whatsapp', resolution: 'auto', strip: true } }]
	},
	{
		id: 'brand-kit',
		schema: 'recipe/1',
		name: 'Brand kit from a logo',
		emoji: '🎨',
		description: 'Pull the brand colours out of your logo and make every favicon and app icon, zipped and ready.',
		audience: 'Small businesses, freelancers, web developers',
		steps: [
			{ tool: 'image.palette', v: 1, params: { count: 6, export: 'all', keep: true } },
			{ tool: 'image.favicon', v: 2, params: { output: 'files' } },
			{ tool: 'archive.zip', v: 1, params: { name: 'brand-kit.zip' } }
		]
	},
	{
		id: 'round-profile-photo',
		schema: 'recipe/1',
		name: 'Round profile picture',
		emoji: '🟣',
		description: 'Crop a centred circle with a transparent background, 512 px wide and optimised.',
		audience: 'WhatsApp, LinkedIn, Slack and team pages',
		steps: [
			{ tool: 'image.crop', v: 2, params: { aspect: '1:1', shape: 'circle', width: 512 } },
			{ tool: 'image.compress', v: 3, params: { mode: 'quality', format: 'keep' } }
		]
	},
	{
		id: 'locked-documents-zip',
		schema: 'recipe/1',
		name: 'Locked documents ZIP',
		emoji: '🗝️',
		description: 'Shrink PDFs for email, then lock them together in an AES-256 password-protected ZIP.',
		audience: 'Sending ID proofs, statements and contracts',
		steps: [
			{ tool: 'pdf.compress', v: 2, params: { mode: 'balanced', strip: true } },
			{ tool: 'archive.zip-encrypt', v: 1, params: { name: 'documents.zip', encryption: 'aes256' } }
		]
	},
	{
		id: 'word-files-to-one-pdf',
		schema: 'recipe/1',
		name: 'Word files → one PDF',
		emoji: '🗂️',
		description: 'Turn Word documents into PDFs that look like the originals, combine them and keep the file small.',
		audience: 'Applications, reports, college submissions',
		steps: [
			{ tool: 'office.word-to-pdf', v: 1, params: { merge: true } },
			{ tool: 'pdf.compress', v: 2, params: { mode: 'balanced', strip: true } }
		]
	},
	{
		id: 'auto-caption-video',
		schema: 'recipe/1',
		name: 'Auto-caption a video',
		emoji: '💬',
		description: 'Transcribe the speech and burn the captions into the video — for reels, lectures and WhatsApp forwards watched on mute.',
		audience: 'Creators, teachers, NGOs',
		steps: [
			{ tool: 'media.transcribe', v: 1, params: { model: 'tiny', language: 'auto', outputs: 'vtt', keep: true } },
			{ tool: 'media.subtitles', v: 1, params: { size: 'medium', style: 'box', position: 'bottom', color: '#ffffff' } }
		]
	},
	{
		id: 'podcast-ready-audio',
		schema: 'recipe/1',
		name: 'Podcast-ready audio',
		emoji: '🎙️',
		description: 'Take the background noise out of a recording, even out the volume, add gentle fades and save it as MP3.',
		audience: 'Podcasters, teachers, voice notes',
		steps: [
			{ tool: 'media.denoise', v: 1, params: { strength: 90 } },
			{ tool: 'media.audio', v: 2, params: { to: 'mp3', normalize: true, fadeIn: 0.5, fadeOut: 1.5, quality: 'high' } }
		]
	}
];
