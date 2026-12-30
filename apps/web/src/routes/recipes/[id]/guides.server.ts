import { starterTask } from '../../../lib/recipes/tasks';

// Only the title is shared with search. Keep the rest of the guide on its own page.
interface Guide {
	title: string;
	summary: string;
	hint: string;
	related: string[];
	/**
	 * For each step, the settings to choose on the page: those that decide whether a long run was worth it. They are the
	 * tool's own, and a link carries them by their ID, so two steps can't offer the same one.
	 */
	choices?: string[][];
}

const SPEECH = ['language', 'translate', 'model'];

const guides: Record<string, Omit<Guide, 'title'>> = {
	'email-ready-pdf': {
		summary:
			'Combine PDFs in the order you choose, compress the file with an 18 MB target, then add page numbers.',
		hint: 'Page numbers can increase the file size. Check the final PDF against your attachment limit.',
		related: ['word-files-to-one-pdf', 'locked-documents-zip']
	},
	'scan-to-searchable-pdf': {
		summary:
			'Straighten photos of printed pages, combine them into one A4 PDF, run English OCR and compress the result.',
		hint: 'Keep all four corners in each photo. Search the PDF for a name or date to check the text.',
		related: ['pdf-for-ai-chat', 'email-ready-pdf']
	},
	'product-photo-pack': {
		summary:
			'Place products on a white 1080 × 1080 px background and zip the JPGs. The 300 KB target applies to each photo, not the ZIP.',
		hint: 'Zoom in on fine edges, such as straps and handles, to check the cutout.',
		related: ['sharpen-small-photo', 'iphone-photos-web']
	},
	'sharpen-small-photo': {
		summary:
			'Double the width and height of a photo on your device, then save a compressed JPG at quality 85.',
		hint: 'Compare faces and lettering with the original. AI can invent details.',
		related: ['product-photo-pack', 'round-profile-photo']
	},
	'privacy-clean-photos': {
		summary:
			'Strip metadata from JPG, PNG or WebP photos, blur detected faces and download the resized JPGs in a ZIP.',
		hint: 'Check every photo before posting. Small faces and side views can escape detection.',
		related: ['clean-before-you-send', 'iphone-photos-web']
	},
	'form-upload-photo': {
		summary:
			'Crop the centre of a photo to a 35 × 45 mm ratio and compress it as a JPG, aiming for 100 KB.',
		hint: 'Small photos are not enlarged. Check both pixel dimensions and file size against your form.',
		related: ['exam-form-photo']
	},
	'exam-form-photo': {
		summary:
			'Frame a front-facing photo on white and make a 350 × 450 px JPG (3.5 × 4.5 cm), aiming for 20–50 KB.',
		hint: 'Check the final size. If your exam requires a live photo, use its camera instead.',
		related: ['form-upload-photo']
	},
	'iphone-photos-web': {
		summary:
			'Convert HEIC photos to JPG, limit the long side to 2048 px, remove location data and zip the copies.',
		hint: 'A 4000 × 3000 photo becomes 2048 × 1536 px. Smaller photos are not enlarged.',
		related: ['product-photo-pack', 'privacy-clean-photos']
	},
	'redact-and-share': {
		summary:
			'Black out detected email addresses, phone numbers and IDs in PDF text, then compress and password-protect the copy.',
		hint: 'Check every page. Private details in images or scans can remain visible.',
		related: ['clean-before-you-send', 'locked-documents-zip']
	},
	'meeting-transcript': {
		summary:
			'Turn an audio or video recording into a TXT transcript and timed SRT subtitles on your device.',
		hint: 'Check names and numbers against the recording before quoting anyone.',
		related: ['auto-caption-video', 'podcast-ready-audio'],
		choices: [SPEECH]
	},
	'secure-share-bundle': {
		summary:
			'Bundle files into a ZIP, encrypt it with a passphrase and save a separate SHA-256 checksum for the .age file.',
		hint: 'The recipient needs an age-compatible tool. Send the passphrase separately.',
		related: ['locked-documents-zip', 'clean-before-you-send']
	},
	'csv-to-api-json': {
		summary:
			'Trim cells, remove empty and duplicate rows, and convert CSV headers to snake_case keys in a formatted JSON array.',
		hint: 'Check ID types before import: 42 becomes a number but 0042 stays a string.',
		related: ['pdf-for-ai-chat', 'secure-share-bundle']
	},
	'pdf-for-ai-chat': {
		summary:
			'Use English OCR on scanned pages and export PDF text and detected tables as Markdown. Nothing is sent to a chatbot.',
		hint: 'Check the table columns and remove private details before pasting text into a chat.',
		related: ['scan-to-searchable-pdf', 'csv-to-api-json']
	},
	'clean-before-you-send': {
		summary:
			'Clean file properties in PDFs, DOCX, XLSX and PPTX files, remove photo location data and zip the copies.',
		hint: 'Review the contents too. Visible names, comments and tracked changes can remain.',
		related: ['privacy-clean-photos', 'redact-and-share']
	},
	'share-safe-video': {
		summary:
			'Make an MP4 for sharing, targeting 16 MB and removing metadata tags such as location and device information.',
		hint: 'Long clips may not fit. Trim the video first and test playback on the receiving device.',
		related: ['auto-caption-video']
	},
	'brand-kit': {
		summary:
			'Start with a PNG or JPG logo and get a ZIP with CSS, JSON, ASE and GPL palettes, favicons and app icons.',
		hint: 'Try a square logo at least 512 px wide. Check the favicons at 16 px and pick the logo, not the colour swatches.',
		related: ['round-profile-photo', 'product-photo-pack']
	},
	'round-profile-photo': {
		summary:
			'Crop the centre of a photo into a circle and save a 512 × 512 px PNG with transparent corners.',
		hint: 'Leave space around the face so the circle does not cut off hair or ears.',
		related: ['sharpen-small-photo', 'brand-kit']
	},
	'locked-documents-zip': {
		summary:
			'Compress each PDF separately and pack the copies into one ZIP protected by a password and AES-256 encryption.',
		hint: 'Use at least eight characters. Check that the recipient can open AES-encrypted ZIP files.',
		related: ['email-ready-pdf', 'secure-share-bundle']
	},
	'word-files-to-one-pdf': {
		summary:
			'Convert Word files in the order you add them, merge the pages into one PDF and compress the result.',
		hint: 'Older DOC files need the Office engine. Check fonts and page breaks in the final PDF.',
		related: ['email-ready-pdf', 'clean-before-you-send']
	},
	'auto-caption-video': {
		summary:
			'Transcribe speech on your device and save a new video with permanent captions in a box at the bottom.',
		hint: 'Check the words and timing before posting. These captions cannot be turned off.',
		related: ['meeting-transcript', 'share-safe-video'],
		choices: [SPEECH, ['size', 'position']]
	},
	'podcast-ready-audio': {
		summary:
			'Reduce background noise in a recording, normalise the peak audio level and add short fades before saving an MP3.',
		hint: 'Listen to the first and last words. The audio fades in over 0.5 s and out over 1.5 s.',
		related: ['meeting-transcript']
	}
};

export function starterGuide(id: string): Guide {
	const guide = guides[id];
	if (!guide) throw new Error(`Missing public recipe guide: ${id}`);
	return { title: starterTask(id).title, ...guide };
}
