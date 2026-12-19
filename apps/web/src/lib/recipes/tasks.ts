// Shared by the prerendered guides and the lazy search catalogue, not saved recipes or share codes.
export const recipeFilters = [
	{ value: 'apply', label: 'Applications' },
	{ value: 'study', label: 'Study' },
	{ value: 'sell', label: 'Selling' },
	{ value: 'design', label: 'Design' },
	{ value: 'data', label: 'Data' },
	{ value: 'privacy', label: 'Privacy' },
	{ value: 'media', label: 'Video & audio' }
] as const;

interface Task {
	title: string;
	groups: (typeof recipeFilters)[number]['value'][];
}

const tasks: Record<string, Task> = {
	'email-ready-pdf': {
		title: 'Merge, compress and number PDFs for email',
		groups: ['apply']
	},
	'scan-to-searchable-pdf': {
		title: 'Turn page photos into a searchable PDF',
		groups: ['study']
	},
	'product-photo-pack': {
		title: 'Remove backgrounds and resize product photos',
		groups: ['sell']
	},
	'sharpen-small-photo': {
		title: 'Upscale a small photo 2× with AI',
		groups: ['design', 'sell']
	},
	'privacy-clean-photos': {
		title: 'Blur faces and remove GPS data from photos',
		groups: ['privacy']
	},
	'form-upload-photo': {
		title: 'Resize a form photo with a 100 KB target',
		groups: ['apply']
	},
	'exam-form-photo': {
		title: 'Prepare an exam photo with a 20–50 KB target',
		groups: ['apply']
	},
	'iphone-photos-web': {
		title: 'Convert iPhone HEIC photos to JPG for the web',
		groups: ['design', 'sell']
	},
	'redact-and-share': {
		title: 'Redact and password-protect a PDF',
		groups: ['privacy']
	},
	'meeting-transcript': {
		title: 'Transcribe a meeting to TXT and SRT',
		groups: ['study', 'media']
	},
	'secure-share-bundle': {
		title: 'Encrypt a ZIP with age and add a checksum',
		groups: ['privacy']
	},
	'csv-to-api-json': {
		title: 'Clean a CSV and convert it to JSON',
		groups: ['data']
	},
	'pdf-for-ai-chat': {
		title: 'Convert a PDF to Markdown for AI chat',
		groups: ['study', 'data']
	},
	'clean-before-you-send': {
		title: 'Remove metadata from documents and photos',
		groups: ['privacy', 'apply']
	},
	'share-safe-video': {
		title: 'Compress video for WhatsApp with a 16 MB target',
		groups: ['media', 'privacy']
	},
	'brand-kit': {
		title: 'Make a colour palette and favicons from a logo',
		groups: ['design', 'sell']
	},
	'round-profile-photo': {
		title: 'Crop a round 512 px profile picture',
		groups: ['design', 'apply']
	},
	'locked-documents-zip': {
		title: 'Compress PDFs into a password-protected ZIP',
		groups: ['privacy', 'apply']
	},
	'word-files-to-one-pdf': {
		title: 'Combine Word documents into one PDF',
		groups: ['apply', 'study']
	},
	'auto-caption-video': {
		title: 'Generate subtitles and burn them into a video',
		groups: ['media', 'study']
	},
	'podcast-ready-audio': {
		title: 'Reduce podcast noise and export an MP3',
		groups: ['media']
	}
};

export function starterTask(id: string): Task {
	const task = tasks[id];
	if (!task) throw new Error(`Missing public recipe task: ${id}`);
	return task;
}
