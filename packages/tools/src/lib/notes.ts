/** Rules for the Private notepad: titles, search, and moving notes in and out of the browser. Storage is the app's. */
import { phrase, ToolError } from '@tiffin/core';
import { fileTitle } from './names';

export interface Note {
	id: string;
	text: string;
	created: number;
	updated: number;
	pinned: boolean;
}

export const NOTE_LIMITS = {
	/** UTF-16 units in one note, which is also what a text box counts. */
	chars: 100_000,
	notes: 500,
	/** All notes together. Every backup within this limit can be imported again. */
	total: 5_000_000,
	/** Undo and other tabs can take the notes this many over the limits. A backup of them still fits an empty notepad. */
	spare: 10,
	file: 40 * 1024 * 1024
};
const FORMAT = 'tiffin-notes';

export const newNote = (text = '', now = Date.now()): Note => ({ id: crypto.randomUUID(), text, created: now, updated: now, pinned: false });

const lines = (text: string) => text.split(/\r?\n/, 200).map((l) => l.trim()).filter(Boolean);
/** Whole characters, so a cut never splits an emoji. */
const cut = (text: string, max: number) => {
	const chars = [...text];
	return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : text;
};

/** The first line with something in it, without Markdown marks. Empty for a blank note. */
export const noteTitle = (note: Pick<Note, 'text'>): string => cut((lines(note.text.slice(0, 4000))[0] ?? '').replace(/^(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s*)?|>\s+)/, ''), 80);
/** What follows the title, on one line. */
export const noteSnippet = (note: Pick<Note, 'text'>): string => cut(lines(note.text.slice(0, 4000)).slice(1).join(' '), 120);

/** Pinned notes first, then the most recently changed. */
export const sortNotes = (notes: readonly Note[]): Note[] => [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated || (a.id < b.id ? -1 : 1));

/** Ignores case and accents, so "resume" finds "Résumé". */
const folded = (text: string) => text.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Notes with every word of the search, in any order. */
export function searchNotes(notes: readonly Note[], query: string): Note[] {
	const words = folded(query).split(/\s+/).filter(Boolean);
	return sortNotes(words.length ? notes.filter((n) => {
		const text = folded(n.text);
		return words.every((w) => text.includes(w));
	}) : notes);
}

/** Why these notes can't all be kept, or null. */
export function overLimit(notes: readonly Note[], spare = 0): ToolError | null {
	if (notes.length > NOTE_LIMITS.notes + spare) return new ToolError(phrase('The notepad holds up to {limit} notes. Export and delete some first.', { limit: NOTE_LIMITS.notes }));
	if (notes.some((n) => n.text.length > NOTE_LIMITS.chars)) return new ToolError(phrase('One note can have up to {limit} characters.', { limit: NOTE_LIMITS.chars.toLocaleString('en-US') }));
	if (notes.reduce((sum, n) => sum + n.text.length, 0) > NOTE_LIMITS.total + spare * NOTE_LIMITS.chars) return new ToolError(phrase('All notes together can have up to {limit} characters. Export and delete some first.', { limit: NOTE_LIMITS.total.toLocaleString('en-US') }));
	return null;
}

const iso = (time: number) => new Date(time).toISOString();

export function exportNotes(notes: readonly Note[], now = Date.now()): string {
	return `${JSON.stringify({ format: FORMAT, version: 1, exported: iso(now), notes: sortNotes(notes).map((n) => ({ text: n.text, created: iso(n.created), updated: iso(n.updated), pinned: n.pinned })) }, null, 2)}\n`;
}

export const noteFileName = (note: Pick<Note, 'text'>) => `${fileTitle(noteTitle(note).replace(/…$/, ''), 'note')}.txt`;

/** Notes in a file: a backup made here, or any text file as one note. Notes with the same text aren't added twice. */
export function importNotes(existing: readonly Note[], fileName: string, source: string, now = Date.now()): { notes: Note[]; skipped: number } {
	const text = source.replace(/^\uFEFF/, '');
	const found: Note[] = [];
	let backup: unknown;
	if (/\.json$/i.test(fileName) || text.slice(0, 200).includes(`"${FORMAT}"`))
		try {
			backup = JSON.parse(text);
		} catch {
			throw new ToolError('This backup is damaged or cut short. Nothing was imported.');
		}
	if (backup === undefined) found.push(newNote(text, now));
	else {
		const { format, version, notes } = (typeof backup === 'object' && backup !== null ? backup : {}) as Record<string, unknown>;
		if (format !== FORMAT || !Array.isArray(notes)) throw new ToolError('This JSON file isn’t a notepad backup. Export one here, or choose a text file.');
		if (version !== 1) throw new ToolError('This backup was made by a newer version. Reload this page and try again.');
		const time = (value: unknown) => {
			const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
			return parsed > 0 && parsed <= now ? parsed : now;
		};
		for (const item of notes as unknown[]) {
			const note = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
			if (typeof note.text !== 'string') throw new ToolError('This backup is damaged or cut short. Nothing was imported.');
			const updated = time(note.updated);
			found.push({ ...newNote(note.text, now), created: Math.min(time(note.created), updated), updated, pinned: note.pinned === true });
		}
	}
	const seen = new Set(existing.map((n) => n.text));
	const notes = found.filter((n) => n.text.trim() && !seen.has(n.text) && !!seen.add(n.text));
	const problem = overLimit([...existing, ...notes], existing.length ? 0 : NOTE_LIMITS.spare);
	if (problem) throw problem;
	return { notes, skipped: found.length - notes.length };
}
