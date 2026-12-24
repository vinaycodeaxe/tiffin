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
	/** Lucide icon name, listed in ui/icons.ts. */
	icon: string;
	groups: (typeof recipeFilters)[number]['value'][];
}

const tasks: Record<string, Task> = {
	'email-ready-pdf': {
		title: 'Merge, compress and number PDFs for email',
		icon: 'mail',
		groups: ['apply']
	},
	'scan-to-searchable-pdf': {
		title: 'Turn page photos into a searchable PDF',
		icon: 'scan-search',
		groups: ['study']
	},
	'product-photo-pack': {
		title: 'Remove backgrounds and resize product photos',
		icon: 'shopping-bag',
		groups: ['sell']
	},
	'sharpen-small-photo': {
		title: 'Upscale a small photo 2× with AI',
		icon: 'image-upscale',
		groups: ['design', 'sell']
	},
	'privacy-clean-photos': {
		title: 'Blur faces and remove GPS data from photos',
		icon: 'scan-face',
		groups: ['privacy']
	},
	'form-upload-photo': {
		title: 'Resize a form photo with a 100 KB target',
		icon: 'id-card',
		groups: ['apply']
	},
	'exam-form-photo': {
		title: 'Prepare an exam photo with a 20–50 KB target',
		icon: 'graduation-cap',
		groups: ['apply']
	},
	'iphone-photos-web': {
		title: 'Convert iPhone HEIC photos to JPG for the web',
		icon: 'smartphone',
		groups: ['design', 'sell']
	},
	'redact-and-share': {
		title: 'Redact and password-protect a PDF',
		icon: 'eye-off',
		groups: ['privacy']
	},
	'meeting-transcript': {
		title: 'Transcribe a meeting to TXT and SRT',
		icon: 'mic',
		groups: ['study', 'media']
	},
	'secure-share-bundle': {
		title: 'Encrypt a ZIP with age and add a checksum',
		icon: 'lock-keyhole',
		groups: ['privacy']
	},
	'csv-to-api-json': {
		title: 'Clean a CSV and convert it to JSON',
		icon: 'braces',
		groups: ['data']
	},
	'pdf-for-ai-chat': {
		title: 'Convert a PDF to Markdown for AI chat',
		icon: 'message-square-text',
		groups: ['study', 'data']
	},
	'clean-before-you-send': {
		title: 'Remove metadata from documents and photos',
		icon: 'brush-cleaning',
		groups: ['privacy', 'apply']
	},
	'share-safe-video': {
		title: 'Compress video for WhatsApp with a 16 MB target',
		icon: 'video',
		groups: ['media', 'privacy']
	},
	'brand-kit': {
		title: 'Make a colour palette and favicons from a logo',
		icon: 'palette',
		groups: ['design', 'sell']
	},
	'round-profile-photo': {
		title: 'Crop a round 512 px profile picture',
		icon: 'circle-user-round',
		groups: ['design', 'apply']
	},
	'locked-documents-zip': {
		title: 'Compress PDFs into a password-protected ZIP',
		icon: 'folder-lock',
		groups: ['privacy', 'apply']
	},
	'word-files-to-one-pdf': {
		title: 'Combine Word documents into one PDF',
		icon: 'files',
		groups: ['apply', 'study']
	},
	'auto-caption-video': {
		title: 'Generate subtitles and burn them into a video',
		icon: 'captions',
		groups: ['media', 'study']
	},
	'podcast-ready-audio': {
		title: 'Reduce podcast noise and export an MP3',
		icon: 'podcast',
		groups: ['media']
	}
};

export function starterTask(id: string): Task {
	const task = tasks[id];
	if (!task) throw new Error(`Missing public recipe task: ${id}`);
	return task;
}
