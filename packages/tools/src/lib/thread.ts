import { phrase, ToolError } from '@tiffin/core';
import { segmenter } from './text';

export const threadBytes = 64_000;
const maxPosts = 300;

interface Unit {
	end: number;
	length: number;
	space: boolean;
	link: boolean;
}

/** Count graphemes over the whole string, then coalesce the ones inside a link into one unit. */
function units(text: string): Unit[] {
	const seg = segmenter('grapheme');
	if (!seg) throw new ToolError('This browser cannot keep emoji and joined characters together. Try a newer browser.');
	const links = text.matchAll(/(?:https?:\/\/|www\.)\S+/giu);
	let match = links.next().value;
	const out: Unit[] = [];
	for (const { index, segment } of seg.segment(text)) {
		const end = index + segment.length;
		if (match && index >= match.index + match[0].length) match = links.next().value;
		const link = !!match && end > match.index;
		const previous = out[out.length - 1];
		if (link && previous?.link) {
			previous.end = end;
			previous.length++;
		} else out.push({ end, length: 1, space: /^\s/u.test(segment), link });
	}
	return out;
}

export function postPrefix(position: number, total: number) {
	return `${position}/${total} `;
}

/** Keep every character, including whitespace at a break, so joining the bodies restores the input. */
export function splitThread(text: string, limit: number): string[] {
	if (!Number.isInteger(limit) || limit < 5 || limit > 10_000)
		throw new ToolError('Use a whole character limit from 5 to 10,000, including numbering.');
	if (text.length > threadBytes || new TextEncoder().encode(text).length > threadBytes)
		throw new ToolError('Use up to 64 KB of UTF-8 text.');
	if (!text.trim()) throw new ToolError('Enter some text to split.');
	const parts = units(text);
	// Only the digit count of the denominator matters. Reflow on crossing 9 or 99 posts.
	let total = 1;
	for (;;) {
		const bodies: string[] = [];
		let start = 0;
		while (start < parts.length) {
			if (bodies.length === maxPosts) throw new ToolError(
				phrase('More than {maxPosts} posts. Raise the limit or shorten the text.', { maxPosts })
			);
			const prefix = postPrefix(bodies.length + 1, total).length;
			let room = limit - prefix;
			if (room < 1) throw new ToolError('Numbering leaves no room for text. Raise the character limit.');
			let end = start;
			let wordBreak = start;
			let content = false;
			while (end < parts.length && parts[end]!.length <= room) {
				const unit = parts[end++]!;
				room -= unit.length;
				if (!unit.space) content = true;
				else if (content) wordBreak = end;
			}
			if (start === end) {
				throw new ToolError(
					phrase(
						'A link cannot fit in one post. It needs {value} characters including numbering. Raise the limit or shorten the link.',
						{ value: prefix + parts[start]!.length }
					)
				);
			}
			if (end < parts.length && !parts[end]!.link && !parts[end]!.space && wordBreak > start)
				end = wordBreak;
			bodies.push(text.slice(start ? parts[start - 1]!.end : 0, parts[end - 1]!.end));
			start = end;
		}
		if (String(bodies.length).length <= String(total).length) return bodies;
		total = bodies.length;
	}
}
