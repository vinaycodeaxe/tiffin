/**
 * Rebuild document structure — headings, paragraphs, lists, simple tables and images — from
 * positioned PDF text. Pure (no pdf.js) and unit-tested; `pdf-extract.ts` produces its input.
 */

export interface TextRun {
	text: string;
	/** Left edge and baseline, in points from the top-left of the page as displayed. */
	x: number;
	y: number;
	w: number;
	size: number;
	bold?: boolean;
	italic?: boolean;
	link?: string;
}

/** An area in points from the top-left of the page as displayed. */
export interface Area {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface PageImage extends Area {
	png: Uint8Array;
}

export interface LinkArea extends Area {
	url: string;
}

export interface PageText {
	width: number;
	height: number;
	runs: TextRun[];
	images?: PageImage[];
	links?: LinkArea[];
}

export interface Span {
	text: string;
	bold?: boolean;
	italic?: boolean;
	code?: boolean;
	link?: string;
}

export type Block =
	| { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; spans: Span[] }
	| { kind: 'paragraph'; spans: Span[] }
	| { kind: 'list'; ordered: boolean; items: Span[][] }
	| { kind: 'table'; rows: string[][] }
	| { kind: 'image'; png: Uint8Array; width: number; height: number; alt?: string }
	| { kind: 'quote'; spans: Span[] }
	| { kind: 'code'; text: string }
	| { kind: 'rule' }
	| { kind: 'pagebreak' };

export interface Line {
	x: number;
	right: number;
	/** Baseline. */
	y: number;
	size: number;
	runs: TextRun[];
}

interface Cell {
	x: number;
	right: number;
	text: string;
}

// ── Lines ──────────────────────────────────────────────────────────────────

/** Group runs that share a baseline into lines, top to bottom, left to right. */
export function groupLines(runs: TextRun[]): Line[] {
	const sorted = runs.filter((r) => r.text.trim() && r.size > 0).sort((a, b) => a.y - b.y || a.x - b.x);
	const lines: Line[] = [];
	for (const r of sorted) {
		let target: Line | undefined;
		for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
			const l = lines[i]!;
			if (Math.abs(l.y - r.y) <= Math.max(l.size, r.size) * 0.4) {
				target = l;
				break;
			}
		}
		if (target) {
			target.runs.push(r);
			target.x = Math.min(target.x, r.x);
			target.right = Math.max(target.right, r.x + r.w);
			target.size = Math.max(target.size, r.size);
		} else lines.push({ x: r.x, right: r.x + r.w, y: r.y, size: r.size, runs: [r] });
	}
	for (const l of lines) l.runs.sort((a, b) => a.x - b.x);
	return lines.sort((a, b) => a.y - b.y || a.x - b.x);
}

const sameStyle = (s: Span, r: TextRun) => !!s.bold === !!r.bold && !!s.italic === !!r.italic && s.link === r.link;

function styled(r: TextRun, text: string): Span {
	const s: Span = { text };
	if (r.bold) s.bold = true;
	if (r.italic) s.italic = true;
	if (r.link) s.link = r.link;
	return s;
}

/** Runs → styled spans, with spaces wherever the gap between runs is wider than a thin space. */
export function joinRuns(runs: TextRun[]): Span[] {
	const spans: Span[] = [];
	let prev: TextRun | null = null;
	for (const r of runs) {
		const text = r.text.replace(/\s+/g, ' ');
		let sep = '';
		if (prev && !/\s$/.test(prev.text) && !/^\s/.test(text) && r.x - (prev.x + prev.w) > Math.min(prev.size, r.size) * 0.15) sep = ' ';
		const last = spans.at(-1);
		if (last && sameStyle(last, r)) last.text += sep + text;
		else {
			if (last) last.text += sep;
			spans.push(styled(r, text));
		}
		prev = r;
	}
	return trimSpans(spans);
}

export function trimSpans(spans: Span[]): Span[] {
	const out = spans.map((s) => ({ ...s, text: s.text.replace(/\s+/g, ' ') }));
	while (out.length && !out[0]!.text.trim()) out.shift();
	while (out.length && !out.at(-1)!.text.trim()) out.pop();
	if (out.length) {
		out[0]!.text = out[0]!.text.trimStart();
		out.at(-1)!.text = out.at(-1)!.text.trimEnd();
	}
	return out;
}

export const spansText = (spans: Span[]) => spans.map((s) => s.text).join('');

/** Join neighbouring spans that share a style (fewer, longer runs in the output). */
export function mergeSpans(spans: Span[]): Span[] {
	const out: Span[] = [];
	for (const s of spans) {
		const last = out.at(-1);
		if (last && !!last.bold === !!s.bold && !!last.italic === !!s.italic && !!last.code === !!s.code && last.link === s.link) last.text += s.text;
		else out.push({ ...s });
	}
	return out;
}

/** Split a line into cells wherever there's a gap of about an em or more. */
export function lineCells(line: Line): Cell[] {
	const groups: { x: number; right: number; runs: TextRun[] }[] = [];
	for (const r of line.runs) {
		const last = groups.at(-1);
		if (last && r.x - last.right <= Math.max(8, line.size * 0.9)) {
			last.runs.push(r);
			last.right = Math.max(last.right, r.x + r.w);
		} else groups.push({ x: r.x, right: r.x + r.w, runs: [r] });
	}
	return groups.map((g) => ({ x: g.x, right: g.right, text: spansText(joinRuns(g.runs)) }));
}

/** Font size most characters use (character-weighted median). */
export function bodySize(runs: TextRun[]): number {
	const weighted = runs.filter((r) => r.text.trim()).map((r) => ({ size: r.size, n: r.text.trim().length })).sort((a, b) => a.size - b.size);
	const total = weighted.reduce((n, w) => n + w.n, 0);
	let seen = 0;
	for (const w of weighted) {
		seen += w.n;
		if (seen * 2 >= total) return w.size;
	}
	return 11;
}

// ── Columns ────────────────────────────────────────────────────────────────

/** Detect a two-column layout (a gutter almost no line crosses) and return each column's lines. */
export function splitColumns(lines: Line[], pageWidth: number): Line[][] {
	if (lines.length < 8) return [lines];
	let best: { x: number; crossing: number } | null = null;
	for (let x = pageWidth * 0.3; x <= pageWidth * 0.7; x += 3) {
		let crossing = 0;
		let left = 0;
		let right = 0;
		for (const l of lines) {
			if (l.runs.some((r) => r.x < x - 2 && r.x + r.w > x + 2)) crossing++;
			else if (l.right <= x) left++;
			else if (l.x >= x) right++;
			else {
				left++;
				right++;
			}
		}
		if (crossing <= lines.length * 0.1 && left >= lines.length * 0.25 && right >= lines.length * 0.25 && (!best || crossing < best.crossing)) best = { x, crossing };
	}
	if (!best) return [lines];
	const gutter = best.x;
	const leftCol: Line[] = [];
	const rightCol: Line[] = [];
	for (const l of lines) {
		const a = l.runs.filter((r) => r.x + r.w / 2 < gutter);
		const b = l.runs.filter((r) => r.x + r.w / 2 >= gutter);
		if (a.length) leftCol.push(lineOf(a, l));
		if (b.length) rightCol.push(lineOf(b, l));
	}
	// Columns of prose have long lines; short cells on both sides are a table, not a layout.
	const medianLength = (col: Line[]) => {
		const lengths = col.map((l) => spansText(joinRuns(l.runs)).length).sort((x, y) => x - y);
		return lengths[Math.floor(lengths.length / 2)] ?? 0;
	};
	if (medianLength(leftCol) < 15 || medianLength(rightCol) < 15) return [lines];
	return [leftCol, rightCol];
}

function lineOf(runs: TextRun[], like: Line): Line {
	return {
		x: Math.min(...runs.map((r) => r.x)),
		right: Math.max(...runs.map((r) => r.x + r.w)),
		y: like.y,
		size: Math.max(...runs.map((r) => r.size)),
		runs
	};
}

// ── Tables ─────────────────────────────────────────────────────────────────

export interface TableSpan {
	/** Line range [start, end). */
	start: number;
	end: number;
	rows: string[][];
}

const LIST_RE = /^\s*(?:[•●◦▪▫■□‣⁃∙·–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?(?:i|ii|iii|iv|v|vi|vii|viii|ix|x)[.)])\s+/;
const MARKER_ONLY = /^\s*(?:[•●◦▪▫■□‣⁃∙·–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s*$/;

/** Column ranges from overlapping cell extents across rows. */
function columnRanges(rows: Cell[][]): { left: number; right: number; n: number }[] {
	const all = rows
		.flat()
		.map((c) => ({ left: c.x, right: c.right, n: 1 }))
		.sort((a, b) => a.left - b.left);
	const merged: { left: number; right: number; n: number }[] = [];
	for (const c of all) {
		const last = merged.at(-1);
		if (last && c.left <= last.right + 2) {
			last.right = Math.max(last.right, c.right);
			last.n++;
		} else merged.push({ ...c });
	}
	return merged;
}

/** Find runs of aligned multi-cell lines and lay them out as rows × columns. */
export function findTables(lines: Line[]): TableSpan[] {
	const cells = lines.map(lineCells);
	const out: TableSpan[] = [];
	let i = 0;
	while (i < lines.length) {
		if (cells[i]!.length < 2) {
			i++;
			continue;
		}
		let j = i + 1;
		while (j < lines.length && cells[j]!.length >= 2 && lines[j]!.y - lines[j - 1]!.y <= Math.max(lines[j]!.size, lines[j - 1]!.size) * 3) j++;
		const rows = cells.slice(i, j);
		if (rows.length >= 2 && !rows.every((r) => MARKER_ONLY.test(r[0]!.text))) {
			const columns = columnRanges(rows).filter((c) => c.n >= 2);
			if (columns.length >= 2) {
				const grid = rows.map((r) => {
					const row = columns.map(() => '');
					for (const c of r) {
						const mid = (c.x + c.right) / 2;
						let k = columns.findIndex((col) => mid >= col.left - 2 && mid <= col.right + 2);
						if (k < 0) k = columns.reduce((best, col, idx) => (Math.abs((col.left + col.right) / 2 - mid) < Math.abs((columns[best]!.left + columns[best]!.right) / 2 - mid) ? idx : best), 0);
						row[k] = row[k] ? `${row[k]} ${c.text}` : c.text;
					}
					return row;
				});
				out.push({ start: i, end: j, rows: grid });
			}
		}
		i = j;
	}
	return out;
}

// ── Blocks ─────────────────────────────────────────────────────────────────

export interface BlockOptions {
	/** Insert a page break between PDF pages. */
	pageBreaks?: boolean;
	/** Detect simple tables from column alignment. */
	tables?: boolean;
}

const inArea = (a: Area, x: number, y: number) => x >= a.x - 1 && x <= a.x + a.w + 1 && y >= a.y - 1 && y <= a.y + a.h + 1;

function stripMarker(spans: Span[], length: number): Span[] {
	const out = spans.map((s) => ({ ...s }));
	let left = length;
	while (left > 0 && out.length) {
		const s = out[0]!;
		if (s.text.length <= left) {
			left -= s.text.length;
			out.shift();
		} else {
			s.text = s.text.slice(left);
			left = 0;
		}
	}
	return trimSpans(out);
}

function appendSpans(target: Span[], next: Span[]): void {
	if (!next.length) return;
	const last = target.at(-1);
	if (!last) {
		target.push(...next.map((s) => ({ ...s })));
		return;
	}
	const first = { ...next[0]! };
	// Re-join words hyphenated across lines ("inter-\nnational").
	if (/[a-z]-$/.test(last.text) && /^[a-z]/.test(first.text)) last.text = last.text.slice(0, -1);
	else last.text += ' ';
	target.push(first, ...next.slice(1).map((s) => ({ ...s })));
}

interface Context {
	body: number;
	headingSizes: number[];
	tables: boolean;
}

const round = (s: number) => Math.round(s * 2) / 2;

function headingLevel(line: Line, text: string, ctx: Context, prev: Line | undefined, next: Line | undefined): number {
	if (!text || text.length > 150 || /^[\d\s.,%$€£₹-]+$/.test(text)) return 0;
	const idx = ctx.headingSizes.indexOf(round(line.size));
	if (idx >= 0) return Math.min(3, idx + 1);
	if (line.size >= ctx.body * 1.15) return 3;
	// A short, fully bold line standing on its own reads as a minor heading.
	const bold = line.runs.every((r) => r.bold || !r.text.trim());
	const alone = (!prev || line.y - prev.y > line.size * 1.6) && (!next || next.y - line.y > line.size * 1.6);
	if (bold && alone && text.length <= 80 && !/[.,;:]$/.test(text) && line.size >= ctx.body * 0.95) return 4;
	return 0;
}

function columnBlocks(lines: Line[], ctx: Context): { y: number; block: Block }[] {
	const out: { y: number; block: Block }[] = [];
	if (!lines.length) return out;
	const tables = ctx.tables ? findTables(lines) : [];
	const left = Math.min(...lines.map((l) => l.x));
	const right = Math.max(...lines.map((l) => l.right));
	let para: { y: number; spans: Span[]; last: Line } | null = null;
	let list: { y: number; ordered: boolean; items: Span[][]; last: Line; textX: number } | null = null;
	const flushPara = () => {
		if (para?.spans.length) out.push({ y: para.y, block: { kind: 'paragraph', spans: mergeSpans(para.spans) } });
		para = null;
	};
	const flushList = () => {
		if (list?.items.length) out.push({ y: list.y, block: { kind: 'list', ordered: list.ordered, items: list.items.map(mergeSpans) } });
		list = null;
	};
	let t = 0;
	for (let i = 0; i < lines.length; i++) {
		const table = tables[t];
		if (table && i === table.start) {
			flushPara();
			flushList();
			out.push({ y: lines[i]!.y, block: { kind: 'table', rows: table.rows } });
			i = table.end - 1;
			t++;
			continue;
		}
		const line = lines[i]!;
		const spans = joinRuns(line.runs);
		const text = spansText(spans);
		if (!text) continue;
		const level = headingLevel(line, text, ctx, lines[i - 1], lines[i + 1]);
		if (level) {
			flushPara();
			flushList();
			out.push({ y: line.y, block: { kind: 'heading', level: level as 1 | 2 | 3 | 4, spans } });
			continue;
		}
		const marker = LIST_RE.exec(text);
		if (marker) {
			flushPara();
			const ordered = /\d|^[\s(]*[a-zA-Z][.)]|^[\s(]*[ivx]+[.)]/.test(marker[0]) && !/^[\s(]*[•●◦▪▫■□‣⁃∙·–—*-]/.test(marker[0]);
			const item = stripMarker(spans, marker[0].length);
			const markerRun = line.runs[0]!;
			if (list && list.ordered === ordered && line.y - list.last.y <= line.size * 2.2) {
				list.items.push(item);
				list.last = line;
			} else {
				flushList();
				const textRun = line.runs.find((r, k) => k > 0 || r.text.trim().length > marker[0].trim().length) ?? markerRun;
				list = { y: line.y, ordered, items: [item], last: line, textX: textRun === markerRun ? line.x + line.size : textRun.x };
			}
			continue;
		}
		if (list && line.x >= list.textX - 3 && line.y - list.last.y <= line.size * 1.7) {
			appendSpans(list.items.at(-1)!, spans);
			list.last = line;
			continue;
		}
		flushList();
		if (para) {
			const prev = para.last;
			const size = Math.max(prev.size, line.size);
			const prevText = spansText(joinRuns(prev.runs));
			const gap = line.y - prev.y;
			const continues =
				gap > 0 &&
				gap <= size * 1.75 &&
				Math.abs(prev.size - line.size) <= size * 0.15 &&
				!(prev.right < right - size * 4 && /[.!?:]["”’)]?$/.test(prevText)) &&
				!(line.x - left > size * 1.2 && prev.x - left < size * 0.5);
			if (continues) {
				appendSpans(para.spans, spans);
				para.last = line;
				continue;
			}
			flushPara();
		}
		para = { y: line.y, spans: spans.map((s) => ({ ...s })), last: line };
	}
	flushPara();
	flushList();
	return out;
}

/** Positioned text of every page → document blocks. */
export function buildBlocks(pages: PageText[], opts: BlockOptions = {}): Block[] {
	const linked = pages.map((p) => ({
		...p,
		runs: p.runs.map((r) => {
			const area = r.link ? undefined : p.links?.find((l) => inArea(l, r.x + r.w / 2, r.y - r.size / 3));
			return area ? { ...r, link: area.url } : r;
		})
	}));
	const body = bodySize(linked.flatMap((p) => p.runs));
	const pageLines = linked.map((p) => groupLines(p.runs));
	const sizes = new Set<number>();
	for (const lines of pageLines)
		for (const l of lines) if (l.size >= body * 1.18 && spansText(joinRuns(l.runs)).length <= 150) sizes.add(round(l.size));
	const ctx: Context = { body, headingSizes: [...sizes].sort((a, b) => b - a).slice(0, 3), tables: opts.tables !== false };

	const blocks: Block[] = [];
	linked.forEach((page, pi) => {
		if (pi > 0 && opts.pageBreaks) blocks.push({ kind: 'pagebreak' });
		const columns = splitColumns(pageLines[pi]!, page.width);
		const bounds = columns.map((c) => (c.length ? Math.min(...c.map((l) => l.x)) : 0));
		const perColumn = columns.map((c) => columnBlocks(c, ctx));
		for (const img of page.images ?? []) {
			const mid = img.x + img.w / 2;
			let k = 0;
			bounds.forEach((b, idx) => {
				if (mid >= b) k = idx;
			});
			perColumn[k]!.push({ y: img.y + img.h / 2, block: { kind: 'image', png: img.png, width: img.w, height: img.h } });
		}
		for (const col of perColumn) blocks.push(...col.sort((a, b) => a.y - b.y).map((x) => x.block));
	});
	return blocks;
}

// ── Markdown ───────────────────────────────────────────────────────────────

const escapeMd = (s: string) => s.replace(/([\\`*_[\]])/g, '\\$1');

export function spansToMarkdown(spans: Span[]): string {
	return spans
		.map((s, i) => {
			if (!s.text.trim()) return s.text;
			let lead = /^\s*/.exec(s.text)![0];
			let trail = s.text.slice(s.text.trimEnd().length);
			let core = s.text.trim();
			if ((s.bold || s.italic) && !s.code && !s.link) {
				// Between a letter and punctuation, Markdown takes a marker for a plain asterisk: “1**: Results**”.
				// Punctuation on that side goes outside the markers: “1: **Results**”.
				const before = !lead && /[^\s\p{P}\p{S}]$/u.test(spans[i - 1]?.text ?? '') ? /^[\s\p{P}\p{S}]*/u.exec(core)![0] : '';
				lead += escapeMd(before);
				core = core.slice(before.length);
				const after = !trail && /^[^\s\p{P}\p{S}]/u.test(spans[i + 1]?.text ?? '') ? (/[^\s\p{P}\p{S}]([\s\p{P}\p{S}]*)$/u.exec(core)?.[1] ?? core) : '';
				trail = escapeMd(after) + trail;
				core = core.slice(0, core.length - after.length);
				if (!core) return lead + trail;
			}
			let md = s.code ? `\`${core.replace(/`/g, 'ˋ')}\`` : escapeMd(core);
			if (!s.code) {
				if (s.bold && s.italic) md = `***${md}***`;
				else if (s.bold) md = `**${md}**`;
				else if (s.italic) md = `*${md}*`;
			}
			if (s.link && /^(https?:|mailto:)/i.test(s.link)) md = `[${md}](${s.link.replace(/[()\s]/g, (c) => encodeURIComponent(c))})`;
			return lead + md + trail;
		})
		.join('');
}

/** Keep paragraphs from accidentally turning into headings, quotes or lists. */
const guardStart = (s: string) => s.replace(/^(\d+)([.)] )/, '$1\\$2').replace(/^([#>]|[-+] )/, '\\$1');

function tableMarkdown(rows: string[][]): string {
	const cols = Math.max(...rows.map((r) => r.length));
	const cell = (s: string | undefined) => (s ?? '').replace(/[\\|]/g, '\\$&').replace(/\n/g, '<br>').trim();
	const line = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => cell(r[i])).join(' | ')} |`;
	return [line(rows[0]!), `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
}

export function blocksToMarkdown(blocks: Block[], opts: { pageMarkers?: boolean } = {}): string {
	const out: string[] = [];
	let page = 1;
	for (const b of blocks) {
		switch (b.kind) {
			case 'heading':
				out.push(`${'#'.repeat(b.level)} ${spansToMarkdown(b.spans.map((s) => ({ ...s, bold: false }))).trim()}`);
				break;
			case 'paragraph':
				out.push(guardStart(spansToMarkdown(b.spans).trim()));
				break;
			case 'quote':
				out.push(
					spansToMarkdown(b.spans)
						.trim()
						.split('\n')
						.map((l) => `> ${l}`)
						.join('\n')
				);
				break;
			case 'list':
				out.push(b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : '-'} ${spansToMarkdown(it).trim()}`).join('\n'));
				break;
			case 'table':
				if (b.rows.length) out.push(tableMarkdown(b.rows));
				break;
			case 'code':
				out.push(`\`\`\`\n${b.text}\n\`\`\``);
				break;
			case 'rule':
				out.push('---');
				break;
			case 'image':
				if (b.alt) out.push(`*[${escapeMd(b.alt)}]*`);
				break;
			case 'pagebreak':
				page++;
				if (opts.pageMarkers) out.push(`---\n\n<!-- Page ${page} -->`);
				break;
		}
	}
	return out.filter(Boolean).join('\n\n') + '\n';
}

/** Counts for the work log: "3 headings · 12 paragraphs · 1 table". */
export function describeBlocks(blocks: Block[]): string {
	const n = (k: Block['kind']) => blocks.filter((b) => b.kind === k).length;
	const parts = [
		[n('heading'), 'heading'],
		[n('paragraph'), 'paragraph'],
		[n('list'), 'list'],
		[n('table'), 'table'],
		[n('image'), 'image']
	] as const;
	return parts
		.filter(([c]) => c > 0)
		.map(([c, w]) => `${c} ${w}${c === 1 ? '' : 's'}`)
		.join(' · ');
}
