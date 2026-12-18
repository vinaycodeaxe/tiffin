import { ToolError, uiLabel } from '@tiffin/core';


const regexLimit = 5000;
const resultLimit = 2_000_000;

export interface RegexOptions {
	pattern: string;
	flags: string;
	literal: boolean;
	text: string;
	view: 'highlight' | 'list' | 'split' | 'replace';
	replacement: string;
}

export interface RegexMatch {
	index: number;
	end: number;
	value: string;
	groups: (string | undefined)[];
	named: Record<string, string | undefined> | null;
}

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function sizeError({ pattern, text, replacement }: RegexOptions) {
	if (pattern.length > 4096 || replacement.length > 4096) return uiLabel('Use up to 4,096 characters for the pattern and replacement.');
	if (text.length > 1_000_000) return uiLabel('Use up to 1,000,000 characters of test text.');
	return null;
}

function checkSize(size: number) {
	if (size > resultLimit) throw new ToolError('The result is too large. Shorten the test text or use fewer capture groups.');
}

/** Worker only. Bound both the number of results and repeated captures (for example in lookaheads). */
export function evaluateRegex(options: RegexOptions) {
	const problem = sizeError(options);
	if (problem) throw new ToolError(problem);
	const { pattern, flags, literal, text, view, replacement } = options;
	const re = new RegExp(literal ? escapeRegExp(pattern) : pattern, flags);
	const unicode = re.unicode || flags.includes('v');
	const matches: RegexMatch[] = [];
	let truncated = false;
	let units = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (matches.length === regexLimit) {
			truncated = true;
			break;
		}
		for (const part of m) units += 16 + (part?.length ?? 0);
		for (const [name, value] of Object.entries(m.groups ?? {})) units += 16 + name.length + (value?.length ?? 0);
		checkSize(units);
		matches.push({
			index: m.index,
			end: m.index + m[0].length,
			value: m[0],
			groups: m.slice(1),
			named: m.groups ?? null
		});
		if (!re.global) break;
		if (!m[0]) re.lastIndex += unicode && (text.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1;
	}

	let replaced: string | null = null;
	let split: string | null = null;
	let list: string | null = null;
	re.lastIndex = 0;
	if (view === 'split') {
		const parts = text.split(re, regexLimit + 2);
		if (parts.length > regexLimit + 1) throw new ToolError('Split output exceeds 5,001 items. Shorten the text or use fewer captures.');
		checkSize(parts.reduce((total, part) => total + (part?.length ?? 0), 0));
		split = JSON.stringify(parts, null, 2);
		checkSize(split.length);
	} else if (!truncated && view === 'list') {
		list = JSON.stringify(matches, (_, value) => value === undefined ? null : value, 2);
		checkSize(list.length);
	} else if (!truncated && view === 'replace') {
		// Bound expansion before calling replace: $` and $' can repeat most of the input per match.
		const contexts = replacement.match(/\$['`]/g)?.length ?? 0;
		const references = replacement.match(/\$[&<\d]/g)?.length ?? 0;
		checkSize(text.length + matches.length * (replacement.length + contexts * text.length) + references * units);
		replaced = text.replace(re, replacement);
	}
	return { matches, truncated, replaced, split, list, source: `/${re.source}/${flags}` };
}
