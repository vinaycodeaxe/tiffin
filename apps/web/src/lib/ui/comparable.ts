import { OFFICE_TYPES } from '@tiffin/core';

const OFFICE = new Set<string>(Object.values(OFFICE_TYPES));

/** Pictures, videos, sounds and Office files are each one kind, whatever their format. Other files are what their type says. */
const kind = (type: string) =>
	OFFICE.has(type) ? 'office' : (/^(image|video|audio)\//.exec(type)?.[1] ?? type);

/**
 * Whether the size of the files before says something about the size of a result: it's the same kind of thing, or they were
 * packed into a ZIP. A transcript isn't a smaller recording.
 */
export function comparable(before: string[], after: string[]): boolean {
	const kinds = new Set(before.map(kind));
	return after.every((type) => type === 'application/zip' || kinds.has(kind(type)));
}
