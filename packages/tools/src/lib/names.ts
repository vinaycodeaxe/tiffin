/** A file name every system can store: no path, control or direction-changing characters, no reserved names. */
export function portableName(name: string): string {
	const clean = name.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '_').trim().replace(/[. ]+$/, '') || 'file';
	return /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/** How each source is named in the source column and as a sheet: only as much as tells them apart. */
export function sourceLabels(sources: readonly { file: string; sheet: string; sheets: number }[]): string[] {
	return sources.map(({ file, sheet, sheets }) => (sheets > 1 ? `${file} – ${sheet}` : file));
}
