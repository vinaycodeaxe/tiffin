/** Visual and text differences between two PDFs (pure; rendering happens in the tool). */
import { diffArrays } from 'diff';

/** Ink only in the original (removed). */
export const REMOVED: readonly [number, number, number] = [212, 54, 31];
/** Ink only in the changed file (added). */
export const ADDED: readonly [number, number, number] = [31, 111, 212];

/**
 * Overlay of two same-size RGBA renders: changed pixels in red (removed) or blue (added),
 * everything else as a faint copy of the new page.
 */
export function pixelDiff(a: ArrayLike<number>, b: ArrayLike<number>, width: number, height: number, tolerance = 56): { data: Uint8ClampedArray<ArrayBuffer>; changed: number } {
	const out = new Uint8ClampedArray(width * height * 4);
	let changed = 0;
	for (let i = 0; i < out.length; i += 4) {
		const ar = a[i] ?? 255;
		const ag = a[i + 1] ?? 255;
		const ab = a[i + 2] ?? 255;
		const br = b[i] ?? 255;
		const bg = b[i + 1] ?? 255;
		const bb = b[i + 2] ?? 255;
		const lb = 0.299 * br + 0.587 * bg + 0.114 * bb;
		if (Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb)) > tolerance) {
			changed++;
			const la = 0.299 * ar + 0.587 * ag + 0.114 * ab;
			const c = la < lb ? REMOVED : ADDED;
			out[i] = c[0];
			out[i + 1] = c[1];
			out[i + 2] = c[2];
		} else {
			const v = Math.round(255 - (255 - lb) * 0.3);
			out[i] = v;
			out[i + 1] = v;
			out[i + 2] = v;
		}
		out[i + 3] = 255;
	}
	return { data: out, changed };
}

const MARK = '\u0000page ';

/** Line-by-line text changes, grouped under the page they're on. */
export function textChanges(nameA: string, nameB: string, a: string[][], b: string[][]): { text: string; added: number; removed: number } {
	const flat = (pages: string[][]) =>
		pages.flatMap((lines, i) => [
			`${MARK}${i + 1}`,
			...lines
				.map((l) => l.replace(/\s+/g, ' ').trim())
				.filter(Boolean)
		]);
	let added = 0;
	let removed = 0;
	let pageA = 1;
	let pageB = 1;
	let header = '';
	const body: string[] = [];
	for (const part of diffArrays(flat(a), flat(b))) {
		for (const v of part.value) {
			if (v.startsWith(MARK)) {
				const n = Number(v.slice(MARK.length));
				if (!part.added) pageA = n;
				if (!part.removed) pageB = n;
				continue;
			}
			if (!part.added && !part.removed) continue;
			const h = pageA === pageB ? `@@ Page ${pageA} @@` : `@@ Page ${pageA} → ${pageB} @@`;
			if (h !== header) {
				body.push('', h);
				header = h;
			}
			body.push(`${part.added ? '+' : '-'} ${v}`);
			if (part.added) added++;
			else removed++;
		}
	}
	const summary = added || removed ? `${removed} line${removed === 1 ? '' : 's'} removed, ${added} added.` : 'No differences in the text.';
	const head = [`Comparing “${nameA}” (${a.length} page${a.length === 1 ? '' : 's'}) with “${nameB}” (${b.length} page${b.length === 1 ? '' : 's'})`, summary];
	if (added || removed) head.push('Lines starting with - are only in the original; + only in the changed file.');
	return { text: [...head, ...body].join('\n') + '\n', added, removed };
}
