import { ToolError } from '@tiffin/core';
import type { WorkKind } from '@tiffin/tools/lib/work-file';

/** Drafts of a resume or biodata that someone chose to keep. The Privacy center lists and erases them without the makers. */
const keys: Record<WorkKind, string> = {
	resume: 'tiffin:draft:resume',
	biodata: 'tiffin:draft:biodata'
};
const kinds = Object.keys(keys) as WorkKind[];

/** Which draft a tab goes on with. */
export interface Held {
	/** Stays the same while the draft is one and the same work. */
	line: string;
	/** Changes with every write, so a tab can tell whether another one was faster. */
	mark: string;
}

export interface Draft extends Held {
	/**
	 * As in a saved file (work-file.ts), and empty while the form is. A draft without text is only there so that
	 * erasing everything ends it in every open tab. On the next visit nobody has asked for it.
	 */
	text: string;
}

const ID = 36;

export function readDraft(kind: WorkKind): Draft | null {
	let raw;
	try {
		raw = localStorage.getItem(keys[kind]);
	} catch {
		throw new ToolError('Storage unavailable', 'Save your work as a file instead.');
	}
	if (raw === null) return null;
	return { line: raw.slice(0, ID), mark: raw.slice(ID, 2 * ID), text: raw.slice(2 * ID) };
}

/** Those with something in them. */
export const savedDrafts = () => kinds.filter((kind) => readDraft(kind)?.text);

/**
 * Writes the next version of the draft a tab holds, or a new draft when it holds none. Returns what the tab holds then,
 * or undefined when another tab was first or everything was erased.
 */
export function writeDraft(kind: WorkKind, text: string, held: Held | null): Held | undefined {
	if (readDraft(kind)?.mark !== held?.mark) return undefined;
	const next = { line: held?.line ?? crypto.randomUUID(), mark: crypto.randomUUID() };
	try {
		localStorage.setItem(keys[kind], next.line + next.mark + text);
	} catch {
		throw new ToolError(
			'There’s no room for this draft in your browser.',
			'Save your work as a file instead.'
		);
	}
	return next;
}

export function removeDraft(kind?: WorkKind): void {
	for (const each of kind ? [kind] : kinds) localStorage.removeItem(keys[each]);
}

/** Whether a change in another tab was to this draft. */
export const isDraft = (kind: WorkKind, event: StorageEvent) =>
	event.key === null || event.key === keys[kind];

/** Work set aside while its PDF is checked, to come back to. It's only in this tab's memory. */
const aside = new Map<WorkKind, unknown>();
/** Closing the tab there would lose it, so the browser asks. */
const ask = (event: BeforeUnloadEvent) => event.preventDefault();

export function setAside(kind: WorkKind, work: unknown): void {
	aside.set(kind, work);
	addEventListener('beforeunload', ask);
}

export function takeAside(kind: WorkKind): unknown {
	const work = aside.get(kind);
	aside.delete(kind);
	if (!aside.size) removeEventListener('beforeunload', ask);
	return work;
}

export const forgetAside = () => kinds.forEach(takeAside);
