/** A title as a file name that works on any system, in whatever script it's written. */
export function fileStem(title: string, fallback: string): string {
	const name = title
		.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 60)
		.replace(/[. ]+$/, '');
	return name || fallback;
}
