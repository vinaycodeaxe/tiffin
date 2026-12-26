/** What “Remove hidden metadata” names, but leaves in a file, because the document uses it or people work with it. */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';

export interface Finding {
	label: string;
	/** Plain text is what the file itself says. */
	value: UiMessage;
	/** It's only named: the document uses it, or it can't be checked. */
	stays?: true;
}

/** In the order in which they're listed. */
const ORDER = {
	people: uiLabel('Names of people'),
	changes: uiLabel('Tracked changes'),
	comments: uiLabel('Comments in the document'),
	dates: uiLabel('Dates of comments and changes'),
	history: uiLabel('Change history'),
	notes: uiLabel('Speaker notes'),
	slides: uiLabel('Hidden slides'),
	sheets: uiLabel('Hidden sheets'),
	rows: uiLabel('Hidden rows'),
	columns: uiLabel('Hidden columns'),
	text: uiLabel('Hidden text'),
	objects: uiLabel('Hidden objects'),
	pivot: uiLabel('Data behind pivot tables'),
	links: uiLabel('Links to other files'),
	connections: uiLabel('Data connections'),
	merge: uiLabel('Mail merge source'),
	paths: uiLabel('File path'),
	pictures: uiLabel('File names of pictures and videos'),
	cropped: uiLabel('Cropped parts of pictures and pages'),
	variables: uiLabel('Custom properties'),
	label: uiLabel('Sensitivity label'),
	signature: uiLabel('Digital signature (not valid after cleaning)'),
	macros: uiLabel('Macros'),
	files: uiLabel('Embedded files'),
	unknown: uiLabel('Files that can’t be checked')
};
export type Kind = keyof typeof ORDER;

const SHOWN = 5;
/** The first few, and how many more. */
export function someOf(values: readonly string[]): string {
	const more = values.length - SHOWN;
	return values.slice(0, SHOWN).join(', ') + (more > 0 ? ` +${more}` : '');
}

/** Days, or the first and the last if there are many. */
export function daysOf(days: Iterable<string>): string {
	const all = [...new Set(days)].sort();
	return all.length > 2 ? `${all[0]} – ${all.at(-1)}` : all.join(', ');
}

/** On a computer or in an office's network. */
export const PATH = /(?:file:\/\/|\b[a-z]:\\|\\\\[\w.-]+\\)[^"<>|;*?]+/i;

/** A file's address the way people know it: file:///C:\\My%20files\\a.xlsx is C:\\My files\\a.xlsx */
export function shownPath(address: string): string {
	const path = address.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/(?=[a-z]:|\\)/i, '');
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
}

export class Remains {
	private readonly values = new Map<Kind, Set<string>>();
	private readonly counts = new Map<Kind, number>();

	/** It's there, even if nothing more can be said about it. */
	mark(kind: Kind): Set<string> {
		const values = this.values.get(kind) ?? new Set();
		this.values.set(kind, values);
		return values;
	}

	add(kind: Kind, value: string) {
		if (value) this.mark(kind).add(value);
	}

	count(kind: Kind, more: number) {
		if (more > 0) this.counts.set(kind, (this.counts.get(kind) ?? 0) + more);
	}

	/** What a document inside this one has is listed with the rest. */
	join(other: Remains) {
		for (const [kind, values] of other.values) {
			const all = this.mark(kind);
			for (const value of values) all.add(value);
		}
		for (const [kind, count] of other.counts) this.count(kind, count);
	}

	findings(): Finding[] {
		return (Object.keys(ORDER) as Kind[]).flatMap((kind): Finding[] => {
			const found = this.values.get(kind);
			const count = this.counts.get(kind);
			if (!found && !count) return [];
			const values = [...(found ?? [])];
			if (kind === 'slides') values.sort((a, b) => Number(a) - Number(b));
			const said = count ? String(count) : kind === 'dates' ? daysOf(values) : someOf(values);
			return [{ label: ORDER[kind], value: said || phrase('present'), stays: true }];
		});
	}
}
