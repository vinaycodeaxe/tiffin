/** 'Video & audio' → 'video-audio' */
export function slugify(s: string): string {
	return s
		.toLowerCase()
		.replace(/&/g, ' ')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}
