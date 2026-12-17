import { ToolError } from '@tiffin/core';
import { findPii } from '../lib/pii';
import { makeFile } from '../lib/util';

export const textLimit = 128 * 1024;
export type Span = { start: number; end: number };
export type Marker = 'label' | 'block';

function validate(text: string) {
	if (!text.trim()) throw new ToolError('Enter some plain text first.');
	if (text.length > textLimit) throw new ToolError('Review up to 131,072 characters at a time.');
	if (/[\0\p{Cs}]/u.test(text)) throw new ToolError('Use valid Unicode plain text.');
}

const suggest = (text: string) => findPii(text, { emails: true, phones: true, ids: true });

export function suggestions(text: string) {
	validate(text);
	const matches = suggest(text);
	if (matches.length > 500) throw new ToolError('More than 500 suggestions. Review a smaller section at a time.');
	return matches;
}

export async function redact(text: string, spans: Span[], marker: Marker) {
	validate(text);
	if (!spans.length) throw new ToolError('Mark at least one passage to redact.');
	const ranges: Span[] = [];
	for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
		if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || start >= end ||
			/[\uDC00-\uDFFF]/.test(text[start]!) || /[\uD800-\uDBFF]/.test(text[end - 1]!))
			throw new ToolError('Select complete characters in the original text.');
		const previous = ranges.at(-1);
		if (previous && start < previous.end) previous.end = Math.max(previous.end, end);
		else ranges.push({ start, end });
	}
	const replacement = marker === 'block' ? '\u2588'.repeat(4) : '[REDACTED]';
	let copy = '';
	let pos = 0;
	for (const { start, end } of ranges) {
		copy += text.slice(pos, start) + replacement;
		pos = end;
	}
	copy += text.slice(pos);
	const file = makeFile('redacted.txt', 'text/plain', copy);
	const reopened = await file.blob.text();
	if (reopened !== copy) throw new ToolError('Could not recheck the exported text. No copy was saved.');
	return { file, copy: reopened, count: ranges.length, remaining: suggest(reopened).length };
}
