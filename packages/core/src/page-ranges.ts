import { phrase } from './message';
import { ToolError } from './types';

/** Parse "1-3, 5, 8-" against a page count into zero-based indices (in given order, de-duplicated). */
export function parsePageRanges(input: string, pageCount: number): number[] {
	const out: number[] = [];
	const seen = new Set<number>();
	const add = (i: number) => {
		if (i >= 0 && i < pageCount && !seen.has(i)) {
			seen.add(i);
			out.push(i);
		}
	};
	const text = input.trim().toLowerCase();
	if (!text || text === 'all') {
		for (let i = 0; i < pageCount; i++) add(i);
		return out;
	}
	for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
		if (part === 'odd' || part === 'even') {
			for (let i = part === 'odd' ? 0 : 1; i < pageCount; i += 2) add(i);
			continue;
		}
		const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
		if (m) {
			const start = m[1] ? parseInt(m[1], 10) : 1;
			const end = m[2] ? parseInt(m[2], 10) : pageCount;
			// "3-" is every page from the third: none in a two-page document, not its last page backwards.
			if (!m[2] && start > pageCount) continue;
			// Intersect with the document before iterating, even for endpoints larger than safe integers.
			if (start <= end) {
				for (let p = Math.max(1, start); p <= Math.min(pageCount, end); p++) add(p - 1);
			} else {
				for (let p = Math.min(pageCount, start); p >= Math.max(1, end); p--) add(p - 1);
			}
			continue;
		}
		const n = parseInt(part, 10);
		if (!Number.isNaN(n)) add(n - 1);
		else throw new ToolError(phrase('Couldn\'t read page range "{part}". Try something like 1-3, 5, 8-.', { part }));
	}
	return out;
}

/** The reverse, for messages: zero-based indices → "2, 5-7" (sorted). */
export function formatPageRanges(indices: Iterable<number>): string {
	const sorted = [...new Set(indices)].sort((a, b) => a - b);
	const parts: string[] = [];
	for (let i = 0; i < sorted.length; i++) {
		const start = i;
		while (sorted[i + 1] === sorted[i]! + 1) i++;
		parts.push(start === i ? `${sorted[i]! + 1}` : `${sorted[start]! + 1}-${sorted[i]! + 1}`);
	}
	return parts.join(', ');
}
