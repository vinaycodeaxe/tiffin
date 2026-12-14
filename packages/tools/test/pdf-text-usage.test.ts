import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Text drawn into PDFs goes through lib/pdf-text.ts, which writes any script (shaped by HarfBuzz) and keeps
// the standard fonts for text they can write. pdf-lib's own drawText and showText only write what the
// standard fonts cover: anything else prints as "?" or as broken Indian scripts. So outside lib/pdf-text
// they may only draw constant text, or text that a `// pdf-text: ascii-only` (or `latin-only`, for text
// checked against the standard fonts) comment on the line or the one before says can't be anything else.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCES = ['packages/core/src', 'packages/tools/src', 'apps/web/src'];
const ALLOWED = new Set(['packages/tools/src/lib/pdf-text.ts', 'packages/tools/src/lib/shaped-text.ts']);
const MARKER = /\/\/\s*pdf-text:\s*(ascii|latin)-only\b/;

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(path);
		return /\.(ts|js|mjs|svelte)$/.test(e.name) && !e.name.endsWith('.test.ts') ? [path] : [];
	});
}

/** Lines (1-based) of pdf-lib text calls that could write text the standard fonts lack. */
function unsafeTextCalls(source: string): number[] {
	const lines = source.split('\n');
	const found: number[] = [];
	for (const m of source.matchAll(/\.drawText\(|\bshowText\(/g)) {
		const rest = source.slice(m.index + m[0].length).trimStart();
		if (/^(['"])(?:\\.|(?!\1).)*\1\s*[,)]/.test(rest) || /^`[^`$]*`\s*[,)]/.test(rest)) continue;
		const line = source.slice(0, m.index).split('\n').length;
		if (MARKER.test(lines[line - 1]!) || MARKER.test(lines[line - 2] ?? '')) continue;
		found.push(line);
	}
	return found;
}

describe('text in PDFs', () => {
	it('finds pdf-lib text calls that could print "?" or broken scripts', () => {
		expect(unsafeTextCalls('page.drawText(name, { font });')).toEqual([1]);
		expect(unsafeTextCalls('ops.push(showText(font.encodeText(word)));')).toEqual([1]);
		expect(unsafeTextCalls('const label = `Page ${n}`;\npage.drawText(`Page ${n}`, { font });')).toEqual([2]);
		expect(unsafeTextCalls("page.drawText('Cut along the marks.', { font });\npage.drawText(`✔`, { font });")).toEqual([]);
		expect(unsafeTextCalls('// pdf-text: ascii-only — page numbers\npage.drawText(label, { font });')).toEqual([]);
		expect(unsafeTextCalls('page.drawText(part, { font }); // pdf-text: latin-only (checked above)')).toEqual([]);
	});

	it('is drawn through lib/pdf-text everywhere else', () => {
		const offenders = SOURCES.flatMap((dir) => files(join(root, dir))).flatMap((file) => {
			const path = relative(root, file).split('\\').join('/');
			return ALLOWED.has(path) ? [] : unsafeTextCalls(readFileSync(file, 'utf8')).map((line) => `${path}:${line}`);
		});
		expect(
			offenders,
			'Draw text with pdfTextFonts / drawShapedText (lib/pdf-text.ts), or mark text that can only be ASCII (or was checked against the standard fonts) with // pdf-text: ascii-only (or latin-only)'
		).toEqual([]);
	});
});
