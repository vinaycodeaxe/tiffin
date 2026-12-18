import { phrase, ToolError } from '@tiffin/core';

export const checklistKey = 'tiffin:checklists';
const maxSaved = 24;

/** Keep the same bounded, rule-only representation on disk and in links. */
export function savedCodes(): string[] {
	const raw = localStorage.getItem(checklistKey);
	if (raw === null) return [];
	if (raw.length > 5000) throw new ToolError('Saved checklists are too large to open.');
	const codes: unknown = JSON.parse(raw);
	if (
		!Array.isArray(codes) ||
		codes.length > maxSaved ||
		new Set(codes).size !== codes.length ||
		!codes.every((c): c is string => typeof c === 'string' && c.length <= 200)
	)
		throw new ToolError('Saved checklists could not be read.');
	return codes;
}

export function saveCode(code: string): void {
	const codes = savedCodes().filter((c) => c !== code);
	if (codes.length >= maxSaved)
		throw new ToolError(
			phrase('Delete a checklist on Home before saving more than {maxSaved}.', { maxSaved })
		);
	localStorage.setItem(checklistKey, JSON.stringify([code, ...codes]));
}

export function removeCode(code?: string): void {
	const keep = code === undefined ? [] : savedCodes().filter((c) => c !== code);
	if (keep.length) localStorage.setItem(checklistKey, JSON.stringify(keep));
	else localStorage.removeItem(checklistKey);
}
