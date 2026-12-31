import { graphemes } from './wrap';

/** Names Windows keeps for devices, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i;

/** A file name every system can store: no path, control or direction-changing characters, no reserved names. */
export function portableName(name: string): string {
	const clean = name.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '_').trim().replace(/(?<![. ])[. ]+$/, '') || 'file';
	return RESERVED.test(clean) ? `_${clean}` : clean;
}

/**
 * A title as the start of a file name every system can store: at most 60 letters, never cut inside one.
 * `fallback` replaces a title with nothing left to use, and one that would be a reserved name.
 */
export function fileTitle(title: string, fallback = ''): string {
	const clean = title
		.normalize('NFC')
		.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
		.replace(/(?<=[\p{L}\p{M}\p{N}])[\\/:*?"<>|]+(?=[\p{L}\p{N}])|[\\/|]+/gu, '-')
		.replace(/[:*?"<>]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	const name = graphemes(clean).slice(0, 60).join('').replace(/^[\s.-]+|[\s.-]+$/g, '');
	return !name || (fallback && RESERVED.test(name)) ? fallback : name;
}

/** How each source is named in the source column and as a sheet: only as much as tells them apart. */
export function sourceLabels(sources: readonly { file: string; sheet: string; sheets: number }[]): string[] {
	return sources.map(({ file, sheet, sheets }) => (sheets > 1 ? `${file} – ${sheet}` : file));
}
