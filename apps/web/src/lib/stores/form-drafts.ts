import { ToolError } from '@tiffin/core';
import type { WorkKind } from '@tiffin/tools/lib/work-file';

/** Drafts of a resume or biodata that someone chose to keep. The Privacy center lists and erases them without the makers. */
const keys: Record<WorkKind, string> = {
	resume: 'tiffin:draft:resume',
	biodata: 'tiffin:draft:biodata'
};
const kinds = Object.keys(keys) as WorkKind[];

/** Every write gives a draft a new mark, so a tab can tell whether another one changed or erased it. */
const MARK = 36;

export interface Draft {
	mark: string;
	/** As in a saved file (work-file.ts). */
	text: string;
}

export function readDraft(kind: WorkKind): Draft | null {
	const raw = localStorage.getItem(keys[kind]);
	return raw === null ? null : { mark: raw.slice(0, MARK), text: raw.slice(MARK) };
}

export const savedDrafts = () => kinds.filter((kind) => localStorage.getItem(keys[kind]) !== null);

/**
 * Replaces the draft with this mark, or no draft at all when that's null. Without a text it's deleted. Returns its new
 * mark, or undefined when another tab was first.
 */
export function writeDraft(
	kind: WorkKind,
	text: string | null,
	over: string | null
): string | null | undefined {
	if ((readDraft(kind)?.mark ?? null) !== over) return undefined;
	if (text === null) {
		removeDraft(kind);
		return null;
	}
	const mark = crypto.randomUUID();
	try {
		localStorage.setItem(keys[kind], mark + text);
	} catch {
		throw new ToolError(
			'There’s no room for this draft in your browser.',
			'Save your work as a file instead.'
		);
	}
	return mark;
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
