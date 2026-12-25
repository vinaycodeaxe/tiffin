/** What the Grammar checker does with an engine's findings: tidy them, apply fixes and keep positions right. */
import { uiLabel } from '@tiffin/core';

/** Longer text is slow on phones, and the list of findings stops being useful. */
export const GRAMMAR_LIMIT = 50_000;
export const MAX_ISSUES = 300;

export type GrammarDialect = 'us' | 'uk' | 'in' | 'au' | 'ca';
export const GRAMMAR_DIALECTS: { id: GrammarDialect; label: string; tag: string }[] = [
	{ id: 'us', label: uiLabel('American English'), tag: 'en-US' },
	{ id: 'uk', label: uiLabel('British English'), tag: 'en-GB' },
	{ id: 'in', label: uiLabel('Indian English'), tag: 'en-IN' },
	{ id: 'au', label: uiLabel('Australian English'), tag: 'en-AU' },
	{ id: 'ca', label: uiLabel('Canadian English'), tag: 'en-CA' }
];

/** The dialect of the reader's own English, or American. */
export const dialectFor = (languages: readonly string[]): GrammarDialect => {
	const own = languages.find((l) => /^en-/i.test(l))?.toLowerCase();
	return GRAMMAR_DIALECTS.find((d) => d.tag.toLowerCase() === own)?.id ?? (own && !own.startsWith('en-us') ? 'uk' : languages.some((l) => /-in$/i.test(l)) ? 'in' : 'us');
};

export type IssueGroup = 'spelling' | 'grammar' | 'punctuation' | 'style';
export const ISSUE_GROUPS: Record<IssueGroup, string> = {
	spelling: uiLabel('Spelling'),
	grammar: uiLabel('Grammar'),
	punctuation: uiLabel('Punctuation marks'),
	style: uiLabel('Style')
};

/** A finding as the engine reports it. Positions are UTF-16 units, as in JavaScript. */
export interface Finding {
	start: number;
	end: number;
	/** The engine's own category, such as Spelling or Agreement. */
	kind: string;
	message: string;
	fixes: { type: 'replace' | 'remove' | 'after'; text: string }[];
}

interface Span {
	start: number;
	end: number;
}

export interface Issue extends Span {
	id: number;
	group: IssueGroup;
	message: string;
	/** What could stand in place of the marked text. */
	fixes: string[];
}

const GROUPS: Record<string, IssueGroup> = {
	Spelling: 'spelling', Typo: 'spelling', Capitalization: 'punctuation', Punctuation: 'punctuation', Formatting: 'punctuation',
	Enhancement: 'style', Readability: 'style', Redundancy: 'style', Style: 'style', Regionalism: 'style'
};

/**
 * Parts to check one at a time: whole paragraphs where possible. The engine's time grows faster than the length
 * of a paragraph, so this keeps every step short and lets people stop.
 */
export function passages(text: string, max = 3000): { start: number; text: string }[] {
	const parts: { start: number; text: string }[] = [];
	for (let start = 0; start < text.length; ) {
		let end = text.length;
		if (end - start > max) {
			const part = text.slice(start, start + max);
			const line = part.lastIndexOf('\n') + 1;
			const sentence = Math.max(...['. ', '? ', '! '].map((s) => part.lastIndexOf(s) + 2 * Number(part.includes(s))));
			const space = part.lastIndexOf(' ') + 1;
			end = start + (line > max / 4 ? line : sentence > max / 4 ? sentence : space || line || max);
		}
		parts.push({ start, text: text.slice(start, end) });
		start = end;
	}
	return parts.filter((p) => p.text.trim());
}

/** A letter of another script, or one with a separate accent mark. */
const OTHER_LETTER = /(?!\p{Script=Latin})\p{L}|\p{L}\p{M}/u;

/**
 * What the engine can't read: runs longer than any English word, such as pasted Base64, which can use up all its
 * memory; and words in other scripts or with separate accent marks, which it splits up and calls misspelled.
 */
export const unreadable = (text: string): Span[] =>
	[...text.matchAll(/\S+/g)].flatMap(({ 0: run, index }) => {
		const span = (word: string, at: number) => ({ start: index + at, end: index + at + word.length });
		if (/[\p{L}\p{N}_'’]{46}/u.test(run)) return [span(run, 0)];
		// Some scripts join letters with zero-width characters.
		return [...run.matchAll(/[\p{L}\p{M}\p{N}\u200c\u200d]+/gu)].filter(([word]) => OTHER_LETTER.test(word)).map((m) => span(m[0], m.index));
	});

/** The text with something else in place of these parts. */
export const swapped = (text: string, parts: Span[], by: string): string => parts.map(({ start }, i) => text.slice(parts[i - 1]?.end ?? 0, start) + by).join('') + text.slice(parts.at(-1)?.end ?? 0);

/** Whether most words are English. Names don't count, as they start with a capital. A few words are too little to tell. */
export function looksEnglish(text: string, findings: readonly Finding[]): boolean {
	const other = unreadable(text);
	const words = swapped(text, other, ' ').match(/\p{L}[\p{L}'’]*/gu) ?? [];
	const judged = other.length + words.filter((w) => /^\p{Ll}/u.test(w)).length;
	const unknown = other.length + findings.filter((f) => GROUPS[f.kind] === 'spelling' && /\p{Ll}/u.test(text[f.start] ?? '')).length;
	return other.length <= words.length && (judged < 8 || unknown <= judged * 0.6);
}

export function toIssues(text: string, findings: Finding[]): Issue[] {
	const seen = new Set<string>();
	return findings
		.filter(({ start, end }) => start >= 0 && start < end && end <= text.length)
		.sort((a, b) => a.start - b.start || a.end - b.end)
		.map(({ start, end, kind, message, fixes }): Omit<Issue, 'id'> => {
			const marked = text.slice(start, end);
			const options = fixes.map((f) => (f.type === 'remove' ? '' : f.type === 'after' ? marked + f.text : f.text));
			return { start, end, group: GROUPS[kind] ?? 'grammar', message, fixes: [...new Set(options)].filter((o) => o !== marked).slice(0, 5) };
		})
		.filter((i) => {
			const key = `${i.start} ${i.end} ${i.fixes.join('\n')}`;
			return !seen.has(key) && !!seen.add(key);
		})
		.slice(0, MAX_ISSUES)
		.map((issue, id) => ({ ...issue, id }));
}

/** Keep findings on the same words after someone types, and drop those whose words changed. */
export function moveIssues<T extends Span>(issues: T[], before: string, after: string): T[] {
	if (before === after) return issues;
	const shorter = Math.min(before.length, after.length);
	let start = 0;
	while (start < shorter && before[start] === after[start]) start++;
	let same = 0;
	while (same < shorter - start && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
	const end = before.length - same;
	const shift = after.length - before.length;
	return issues.flatMap((i) => (i.end < start || (i.end === start && !/[\p{L}\p{N}]/u.test(after[start] ?? '')) ? [i] : i.start >= end && (i.start > end || shift < 0 || !/[\p{L}\p{N}]/u.test(after[i.start + shift - 1] ?? '')) ? [{ ...i, start: i.start + shift, end: i.end + shift }] : []));
}

/** Text put in place of other text. `start` and `end` are where it is now, and `before` is what it replaced. */
export interface Change extends Span {
	before: string;
}

export const replaceAt = (text: string, { start, end }: Span, value: string): { text: string; change: Change } => ({
	text: text.slice(0, start) + value + text.slice(end),
	change: { start, end: start + value.length, before: text.slice(start, end) }
});

/** Where things are after a change. Any that overlap it are dropped. */
export function follow<T extends Span>(spans: T[], { start, end, before }: Change): T[] {
	const old = start + before.length;
	return spans.flatMap((s) => (s.start < old && s.end > start ? [] : s.start >= old ? [{ ...s, start: s.start + end - old, end: s.end + end - old }] : [s]));
}

/** Apply one fix. Removing a word also removes a space it would leave doubled. */
export function applyFix(text: string, issue: Span, fix: string): { text: string; change: Change } {
	let { start, end } = issue;
	if (!fix) {
		if (/\s/.test(text[start - 1] ?? ' ') && text[end] === ' ') end++;
		else if (text[start - 1] === ' ' && (end === text.length || /[\s.,;:!?)]/.test(text[end]!))) start--;
	}
	return replaceAt(text, { start, end }, fix);
}

/** Ignoring one finding also ignores the same words with the same message elsewhere. */
export const ignoreKey = (text: string, issue: Issue) => `${issue.group}|${text.slice(issue.start, issue.end).toLowerCase()}|${issue.message}`;

/** The words around a finding, cut at word edges, so a list makes sense on its own. */
export function excerpt(text: string, { start, end }: Pick<Issue, 'start' | 'end'>, around = 40): { before: string; marked: string; after: string } {
	const line = text.lastIndexOf('\n', start - 1) + 1;
	const next = text.indexOf('\n', end);
	const stop = next < 0 ? text.length : next;
	let from = Math.max(line, start - around);
	if (from > line) from = Math.min(start, Math.max(from, text.slice(from, start).search(/\s/) + from + 1));
	let to = Math.min(stop, end + around);
	if (to < stop) to = Math.max(end, text.slice(0, to).search(/\s\S*$/));
	return { before: (from > line ? '…' : '') + text.slice(from, start), marked: text.slice(start, end), after: text.slice(end, to) + (to < stop ? '…' : '') };
}

/** Messages quote words with Markdown code marks. */
export const messageParts = (message: string): { text: string; quoted: boolean }[] =>
	message.split('`').map((text, i) => ({ text, quoted: i % 2 === 1 })).filter((p) => p.text);

/** Text split where findings start and end. Overlapping findings are marked once. */
export function marks(text: string, issues: Issue[]): { text: string; issue: Issue | null }[] {
	const parts: { text: string; issue: Issue | null }[] = [];
	let at = 0;
	for (const issue of issues) {
		if (issue.start < at) continue;
		if (issue.start > at) parts.push({ text: text.slice(at, issue.start), issue: null });
		parts.push({ text: text.slice(issue.start, issue.end), issue });
		at = issue.end;
	}
	if (at < text.length) parts.push({ text: text.slice(at), issue: null });
	return parts;
}

export const GRAMMAR_SAMPLE = 'I recieved teh parcel yesterday, but it have a problem. Could of been worse. The the box was open and an unit was missing.';
