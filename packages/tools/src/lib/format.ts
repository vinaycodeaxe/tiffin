import { phrase, type UiMessage, MessageError } from '@tiffin/core';
/** Code formatting and minifying: Prettier (lazy plugins), sql-formatter, terser, csso, plus XML/HTML helpers. */

export type Lang = 'javascript' | 'typescript' | 'json' | 'css' | 'scss' | 'less' | 'html' | 'vue' | 'markdown' | 'yaml' | 'graphql' | 'sql' | 'xml';

type PluginName = 'babel' | 'estree' | 'typescript' | 'postcss' | 'html' | 'markdown' | 'yaml' | 'graphql';

export const LANGS: { id: Lang; label: string; parser?: string; plugins?: PluginName[]; minify: boolean; ext: string }[] = [
	{ id: 'javascript', label: 'JavaScript', parser: 'babel', plugins: ['babel', 'estree'], minify: true, ext: 'js' },
	{ id: 'typescript', label: 'TypeScript', parser: 'typescript', plugins: ['typescript', 'estree'], minify: false, ext: 'ts' },
	{ id: 'json', label: 'JSON', parser: 'json', plugins: ['babel', 'estree'], minify: true, ext: 'json' },
	{ id: 'css', label: 'CSS', parser: 'css', plugins: ['postcss'], minify: true, ext: 'css' },
	{ id: 'scss', label: 'SCSS', parser: 'scss', plugins: ['postcss'], minify: false, ext: 'scss' },
	{ id: 'less', label: 'Less', parser: 'less', plugins: ['postcss'], minify: false, ext: 'less' },
	{ id: 'html', label: 'HTML', parser: 'html', plugins: ['html', 'babel', 'estree', 'postcss'], minify: true, ext: 'html' },
	{ id: 'vue', label: 'Vue', parser: 'vue', plugins: ['html', 'babel', 'estree', 'postcss', 'typescript'], minify: false, ext: 'vue' },
	{ id: 'markdown', label: 'Markdown', parser: 'markdown', plugins: ['markdown'], minify: false, ext: 'md' },
	{ id: 'yaml', label: 'YAML', parser: 'yaml', plugins: ['yaml'], minify: false, ext: 'yaml' },
	{ id: 'graphql', label: 'GraphQL', parser: 'graphql', plugins: ['graphql'], minify: false, ext: 'graphql' },
	{ id: 'sql', label: 'SQL', minify: true, ext: 'sql' },
	{ id: 'xml', label: 'XML / SVG', minify: true, ext: 'xml' }
];

export const SQL_DIALECTS = [
	{ value: 'sql', label: 'Standard SQL' },
	{ value: 'postgresql', label: 'PostgreSQL' },
	{ value: 'mysql', label: 'MySQL' },
	{ value: 'mariadb', label: 'MariaDB' },
	{ value: 'sqlite', label: 'SQLite' },
	{ value: 'transactsql', label: 'SQL Server (T-SQL)' },
	{ value: 'plsql', label: 'Oracle PL/SQL' },
	{ value: 'bigquery', label: 'BigQuery' },
	{ value: 'snowflake', label: 'Snowflake' },
	{ value: 'redshift', label: 'Redshift' },
	{ value: 'spark', label: 'Spark' },
	{ value: 'trino', label: 'Trino / Presto' }
] as const;

export interface FormatOptions {
	indent: '2' | '4' | 'tab';
	printWidth: number;
	semi: boolean;
	singleQuote: boolean;
	trailingComma: 'all' | 'es5' | 'none';
	sqlDialect: string;
	keywordCase: 'upper' | 'lower' | 'preserve';
}

export const DEFAULT_OPTIONS: FormatOptions = { indent: '2', printWidth: 80, semi: true, singleQuote: false, trailingComma: 'all', sqlDialect: 'sql', keywordCase: 'upper' };

/** An error with an optional 1-based position, safe to show. */
export class CodeError extends MessageError {
	constructor(
		message: UiMessage,
		readonly line?: number,
		readonly column?: number
	) {
		super(message);
		this.name = 'CodeError';
	}
}

const PLUGINS: Record<PluginName, () => Promise<unknown>> = {
	babel: () => import('prettier/plugins/babel'),
	estree: () => import('prettier/plugins/estree'),
	typescript: () => import('prettier/plugins/typescript'),
	postcss: () => import('prettier/plugins/postcss'),
	html: () => import('prettier/plugins/html'),
	markdown: () => import('prettier/plugins/markdown'),
	yaml: () => import('prettier/plugins/yaml'),
	graphql: () => import('prettier/plugins/graphql')
};

function firstLine(message: string): string {
	return message.split('\n')[0]!.replace(/\s*\(\d+:\d+\)\s*$/, '').trim();
}

/**
 * Load the engines an action needs (Prettier and its plugins, sql-formatter, terser or csso) without
 * running them, so callers can time the work itself separately from a first, possibly slow, download.
 */
export async function loadEngines(action: 'format' | 'minify', lang: Lang): Promise<void> {
	const spec = LANGS.find((l) => l.id === lang);
	if (!spec) return;
	if (action === 'minify') {
		if (lang === 'javascript') await import('terser');
		else if (lang === 'css') await import('csso/dist/csso.esm');
		return;
	}
	if (lang === 'sql') await import('sql-formatter');
	else if (spec.plugins) await Promise.all([import('prettier/standalone'), ...spec.plugins.map((p) => PLUGINS[p]())]);
}

export async function formatCode(lang: Lang, code: string, o: FormatOptions = DEFAULT_OPTIONS): Promise<string> {
	const spec = LANGS.find((l) => l.id === lang);
	if (!spec) throw new CodeError(phrase('Unknown language “{lang}”.', { lang }));
	const indentWidth = o.indent === '4' ? 4 : 2;
	if (lang === 'sql') {
		const { format } = await import('sql-formatter');
		try {
			return (
				format(code, {
					language: o.sqlDialect as never,
					tabWidth: indentWidth,
					useTabs: o.indent === 'tab',
					keywordCase: o.keywordCase,
					linesBetweenQueries: 1
				}).trimEnd() + '\n'
			);
		} catch (e) {
			const msg = (e as Error).message ?? String(e);
			const m = /line (\d+) column (\d+)/i.exec(msg);
			throw new CodeError(firstLine(msg), m ? Number(m[1]) : undefined, m ? Number(m[2]) : undefined);
		}
	}
	if (lang === 'xml') return formatXml(code, o.indent === 'tab' ? '\t' : ' '.repeat(indentWidth));
	const [prettier, ...plugins] = await Promise.all([import('prettier/standalone'), ...spec.plugins!.map((p) => PLUGINS[p]())]);
	try {
		return await prettier.format(code, {
			parser: spec.parser!,
			plugins: plugins as never,
			printWidth: o.printWidth,
			tabWidth: indentWidth,
			useTabs: o.indent === 'tab',
			semi: o.semi,
			singleQuote: o.singleQuote,
			trailingComma: o.trailingComma
		});
	} catch (e) {
		const err = e as Error & { loc?: { start?: { line: number; column: number } } };
		const start = err.loc?.start;
		throw new CodeError(firstLine(err.message ?? String(e)), start?.line, start ? start.column : undefined);
	}
}

export async function minifyCode(lang: Lang, code: string): Promise<string> {
	switch (lang) {
		case 'javascript':
			return minifyJs(code);
		case 'json':
			try {
				return JSON.stringify(JSON.parse(code));
			} catch (e) {
				const { locateJsonError } = await import('./json-locate');
				const at = locateJsonError(code);
				throw new CodeError(
					at ? phrase('Expected {expected}', { expected: phrase(at.expected) }) : (e as Error).message,
					at?.line,
					at?.column
				);
			}
		case 'css':
			return minifyCss(code);
		case 'html':
			return minifyHtml(code);
		case 'xml':
			return minifyXml(code);
		case 'sql':
			return minifySql(code);
		default:
			throw new CodeError(
				phrase("Minifying {value} isn't supported — format it instead.", {
					value: LANGS.find((l) => l.id === lang)?.label ?? lang
				})
			);
	}
}

export async function minifyJs(code: string, module = /^[^\S\n]*(import|export)\b/m.test(code)): Promise<string> {
	const { minify } = await import('terser');
	try {
		const out = await minify(code, { module, compress: { passes: 2 }, mangle: true, format: { comments: /^!|@license|@preserve/i } });
		return out.code ?? '';
	} catch (e) {
		const err = e as Error & { line?: number; col?: number };
		throw new CodeError(firstLine(err.message ?? String(e)), err.line, err.col !== undefined ? err.col + 1 : undefined);
	}
}

export async function minifyCss(code: string): Promise<string> {
	// The pre-bundled browser build (csso + css-tree) avoids Node-only data loading.
	const csso = await import('csso/dist/csso.esm');
	try {
		return csso.minify(code, { restructure: true, comments: 'exclamation' }).css;
	} catch (e) {
		const err = e as Error & { line?: number; column?: number };
		throw new CodeError(firstLine(err.message ?? String(e)), err.line, err.column);
	}
}

// ── SQL minify ───────────────────────────────────────────────────

/** Strip comments and collapse whitespace, leaving strings and quoted names untouched. */
export function minifySql(sql: string): string {
	let out = '';
	let pendingSpace = false;
	const emit = (s: string) => {
		if (pendingSpace && out && !/[(,]$/.test(out) && !/^[),;]/.test(s)) out += ' ';
		pendingSpace = false;
		out += s;
	};
	for (let i = 0; i < sql.length; ) {
		const c = sql[i]!;
		if (/\s/.test(c)) {
			pendingSpace = true;
			i++;
		} else if (c === '-' && sql[i + 1] === '-') {
			while (i < sql.length && sql[i] !== '\n') i++;
			pendingSpace = true;
		} else if (c === '/' && sql[i + 1] === '*') {
			const end = sql.indexOf('*/', i + 2);
			i = end < 0 ? sql.length : end + 2;
			pendingSpace = true;
		} else if (c === "'" || c === '"' || c === '`' || c === '[') {
			const close = c === '[' ? ']' : c;
			let j = i + 1;
			while (j < sql.length) {
				if (sql[j] === close) {
					if (sql[j + 1] === close && close !== ']') j += 2;
					else break;
				} else j++;
			}
			emit(sql.slice(i, j + 1));
			i = j + 1;
		} else {
			let j = i + 1;
			if (/[\w$@#.]/.test(c)) while (j < sql.length && /[\w$@#.]/.test(sql[j]!)) j++;
			emit(sql.slice(i, j));
			i = j;
		}
	}
	return out.trim();
}

// ── XML ───────────────────────────────────────────────────────────

type XNode = { kind: 'el'; name: string; attrs: string; children: XNode[]; selfClose: boolean } | { kind: 'text' | 'comment' | 'cdata' | 'pi' | 'doctype'; value: string };

function lineCol(src: string, index: number): { line: number; column: number } {
	const before = src.slice(0, index).replace(/\r\n?/g, '\n');
	const line = before.split('\n').length;
	return { line, column: before.length - before.lastIndexOf('\n') };
}

// XML 1.0 (fifth edition), NameStartChar, NameChar and Char. A colon is an ordinary name character here.
const nameStart = String.raw`:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}`;
const xmlName = new RegExp(`[${nameStart}][${nameStart}0-9.\\u00B7\\u0300-\\u036F\\u203F-\\u2040-]*`, 'uy');
const invalidChar = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const nonSpace = /[^ \t\r\n]/;

function nameAt(value: string, at: number) {
	xmlName.lastIndex = at;
	return xmlName.exec(value)?.[0] ?? '';
}

type XmlFailure = (message: UiMessage, index: number) => never;

function checkReferences(text: string, offset: number, fail: XmlFailure) {
	const entity = /&(?:amp|apos|gt|lt|quot|#(\d+)|#x([0-9A-Fa-f]+));/y;
	for (let i = text.indexOf('&'); i >= 0; i = text.indexOf('&', i + 1)) {
		entity.lastIndex = i;
		const m = entity.exec(text);
		if (!m) fail('Invalid XML reference. Use &amp; for a literal ampersand.', offset + i);
		if (m[1] || m[2]) {
			const n = m[1] ? Number(m[1]) : parseInt(m[2]!, 16);
			if (n > 0x10ffff || invalidChar.test(String.fromCodePoint(n))) fail('Invalid XML character reference.', offset + i);
		}
	}
}

function checkAttributes(text: string, offset: number, fail: XmlFailure) {
	let i = 0;
	const names = new Set<string>();
	const space = () => {
		while (i < text.length && !nonSpace.test(text[i]!)) i++;
	};
	while (i < text.length) {
		if (nonSpace.test(text[i]!)) fail('Expected a space before the attribute.', offset + i);
		space();
		if (i === text.length) break;
		const key = nameAt(text, i);
		if (!key) fail('Invalid attribute name.', offset + i);
		if (names.has(key)) fail(phrase('Duplicate attribute "{key}".', { key }), offset + i);
		names.add(key);
		i += key.length;
		space();
		if (text[i] !== '=') fail('Expected = after the attribute name.', offset + i);
		i++;
		space();
		const quote = text[i];
		if (quote !== '"' && quote !== "'") fail('Put quotes around the attribute value.', offset + i);
		const end = text.indexOf(quote, i + 1);
		if (end < 0) fail('Unclosed attribute value.', offset + i);
		const value = text.slice(i + 1, end);
		const lt = value.indexOf('<');
		if (lt >= 0) fail('Use &lt; inside an attribute value.', offset + i + 1 + lt);
		checkReferences(value, offset + i + 1, fail);
		i = end + 1;
	}
}

/** Check a single XML 1.0 document without a DOM, entity expansion or external resources. */
export function checkXml(src: string) {
	if (src.length > 1_000_000) throw new CodeError('Check up to 1,000,000 characters of XML at a time.');
	parseXml(src, true);
}

/** The formatter and document readers also accept fragments; only Check XML requires a single document. */
export function parseXml(src: string, check = false): XNode[] {
	const root: XNode & { kind: 'el' } = { kind: 'el', name: '#root', attrs: '', children: [], selfClose: false };
	const stack: (XNode & { kind: 'el' })[] = [root];
	const start = check && src.startsWith('\ufeff') ? 1 : 0;
	let i = start;
	let seenRoot = false;
	const fail = (msg: UiMessage, at: number): never => {
		const { line, column } = lineCol(src, at);
		throw new CodeError(msg, line, column);
	};
	if (check) {
		const invalid = src.search(invalidChar);
		if (invalid >= 0) fail('Character not allowed in XML 1.0.', invalid);
	}
	while (i < src.length) {
		const top = stack[stack.length - 1]!;
		if (src.startsWith('<!--', i)) {
			const end = src.indexOf('-->', i + 4);
			if (end < 0) fail('Unclosed comment.', i);
			if (check && src.indexOf('--', i + 4) !== end) fail('Comments cannot contain --.', src.indexOf('--', i + 4));
			top.children.push({ kind: 'comment', value: src.slice(i, end + 3) });
			i = end + 3;
		} else if (src.startsWith('<![CDATA[', i)) {
			if (check && top === root) fail('CDATA must be inside the root element.', i);
			const end = src.indexOf(']]>', i);
			if (end < 0) fail('Unclosed CDATA section.', i);
			top.children.push({ kind: 'cdata', value: src.slice(i, end + 3) });
			i = end + 3;
		} else if (src.startsWith('<?', i)) {
			const end = src.indexOf('?>', i);
			if (end < 0) fail('Unclosed processing instruction.', i);
			if (check) {
				const pi = src.slice(i + 2, end).replace(/[\t\r\n]/g, ' ');
				const target = nameAt(pi, 0);
				if (!target || (target.length < pi.length && pi[target.length] !== ' ')) fail('Invalid processing instruction.', i);
				if (target.toLowerCase() === 'xml') {
					if (i !== start) fail('The XML declaration must come first.', i);
					if (!/^xml +version *= *(['"])1\.0\1(?: +encoding *= *(['"])[A-Za-z][A-Za-z0-9._-]*\2)?(?: +standalone *= *(['"])(?:yes|no)\3)? *$/.test(pi))
						fail('Expected an XML 1.0 declaration.', i);
				}
			}
			top.children.push({ kind: 'pi', value: src.slice(i, end + 2) });
			i = end + 2;
		} else if (/^<!DOCTYPE/i.test(src.slice(i, i + 9))) {
			if (check) fail('DOCTYPE and DTD declarations are not supported by this check.', i);
			let depth = 0;
			let j = i;
			for (; j < src.length; j++) {
				if (src[j] === '[') depth++;
				else if (src[j] === ']') depth--;
				else if (src[j] === '>' && depth <= 0) break;
			}
			top.children.push({ kind: 'doctype', value: src.slice(i, j + 1) });
			i = j + 1;
		} else if (src[i] === '<' && src[i + 1] === '/') {
			const end = src.indexOf('>', i);
			if (end < 0) fail('Unclosed end tag.', i);
			const name = src.slice(i + 2, end).trim();
			if (check && (!name || nameAt(src, i + 2) !== name || nonSpace.test(src.slice(i + 2 + name.length, end))))
				fail('Invalid closing tag.', i);
			if (top === root) fail(phrase('Unexpected closing tag </{name}>.', { name }), i);
			if (name !== top.name) fail(phrase('Expected </{name}> but found </{name2}>.', { name: top.name, name2: name }), i);
			stack.pop();
			i = end + 1;
		} else if (src[i] === '<') {
			if (check && top === root && seenRoot) fail('An XML document must have only one root element.', i);
			seenRoot = true;
			let j = i + 1;
			let quote = '';
			for (; j < src.length; j++) {
				const ch = src[j]!;
				if (quote) {
					if (ch === quote) quote = '';
				} else if (ch === '"' || ch === "'") quote = ch;
				else if (ch === '>') break;
			}
			if (j >= src.length) fail('Unclosed tag.', i);
			let inner = src.slice(i + 1, j);
			const selfClose = inner.endsWith('/');
			if (selfClose) inner = inner.slice(0, -1);
			const name = nameAt(inner, 0);
			if (!name) fail('Invalid tag name.', i);
			const raw = inner.slice(name.length);
			if (check) checkAttributes(raw, i + 1 + name.length, fail);
			const attrs = raw.replace(/\s+/g, ' ').trim();
			const el: XNode & { kind: 'el' } = { kind: 'el', name, attrs, children: [], selfClose };
			top.children.push(el);
			if (!selfClose) stack.push(el);
			i = j + 1;
		} else {
			const end = src.indexOf('<', i);
			const text = src.slice(i, end < 0 ? src.length : end);
			if (check) {
				if (top === root && nonSpace.test(text)) fail('Text must be inside the root element.', i + text.search(nonSpace));
				if (text.includes(']]>')) fail('Unexpected ]]> outside CDATA.', i + text.indexOf(']]>'));
				checkReferences(text, i, fail);
			}
			if (text.trim()) top.children.push({ kind: 'text', value: text });
			i = end < 0 ? src.length : end;
		}
	}
	if (stack.length > 1) fail(phrase('<{value}> is never closed.', { value: stack[stack.length - 1]!.name }), src.length);
	if (check && !seenRoot) fail('An XML document needs a root element.', src.length);
	return root.children;
}

const open = (el: { name: string; attrs: string }, close = '') => `<${el.name}${el.attrs ? ` ${el.attrs}` : ''}${close}>`;

export function formatXml(src: string, indent = '  '): string {
	const nodes = parseXml(src);
	const lines: string[] = [];
	const walk = (n: XNode, depth: number) => {
		const pad = indent.repeat(depth);
		if (n.kind !== 'el') {
			const v = n.kind === 'text' ? n.value.trim().replace(/\s+/g, ' ') : n.value;
			lines.push(pad + v);
			return;
		}
		if (n.selfClose || !n.children.length) {
			lines.push(pad + (n.selfClose ? open(n, '/') : `${open(n)}</${n.name}>`));
			return;
		}
		const only = n.children.length === 1 ? n.children[0]! : null;
		if (only && only.kind === 'text' && !only.value.includes('\n') && only.value.trim().length <= 80) {
			lines.push(`${pad}${open(n)}${only.value.trim()}</${n.name}>`);
			return;
		}
		lines.push(pad + open(n));
		for (const c of n.children) walk(c, depth + 1);
		lines.push(`${pad}</${n.name}>`);
	};
	for (const n of nodes) walk(n, 0);
	return lines.join('\n') + '\n';
}

export function minifyXml(src: string): string {
	const nodes = parseXml(src);
	const out: string[] = [];
	const walk = (n: XNode) => {
		if (n.kind === 'comment') return;
		if (n.kind === 'text') out.push(n.value.replace(/\s+/g, ' '));
		else if (n.kind !== 'el') out.push(n.value);
		else if (n.selfClose) out.push(open(n, '/'));
		else {
			out.push(open(n));
			n.children.forEach(walk);
			out.push(`</${n.name}>`);
		}
	};
	nodes.forEach(walk);
	return out.join('');
}

// ── HTML minify (conservative: never changes what the page shows) ──

const BLOCK = new Set(
	'html head body title meta link base style script noscript div p ul ol li dl dt dd table thead tbody tfoot tr td th caption colgroup col section article header footer nav main aside h1 h2 h3 h4 h5 h6 hr br form fieldset legend figure figcaption blockquote pre address details summary dialog option optgroup select template iframe video audio source track picture canvas svg'.split(
		' '
	)
);
const RAW = new Set(['script', 'style', 'pre', 'textarea']);

export async function minifyHtml(html: string): Promise<string> {
	type Part = { s: string; kind: 'tag' | 'text' | 'raw' };
	const parts: Part[] = [];
	let i = 0;
	const lower = html.toLowerCase();
	while (i < html.length) {
		if (html.startsWith('<!--', i)) {
			const end = html.indexOf('-->', i + 4);
			const stop = end < 0 ? html.length : end + 3;
			const c = html.slice(i, stop);
			// Keep IE conditional comments; drop the rest.
			if (/^<!--\[if|^<!--<!\[endif|<!\[endif\]-->$/i.test(c)) parts.push({ s: c, kind: 'raw' });
			i = stop;
		} else if (html[i] === '<' && /[a-zA-Z!/?]/.test(html[i + 1] ?? '')) {
			let j = i + 1;
			let quote = '';
			for (; j < html.length; j++) {
				const ch = html[j]!;
				if (quote) {
					if (ch === quote) quote = '';
				} else if (ch === '"' || ch === "'") quote = ch;
				else if (ch === '>') break;
			}
			const tag = html.slice(i, j + 1);
			parts.push({ s: compactTag(tag), kind: 'tag' });
			const name = /^<([a-zA-Z][\w-]*)/.exec(tag)?.[1]?.toLowerCase();
			i = j + 1;
			if (name && RAW.has(name) && !tag.endsWith('/>')) {
				const close = lower.indexOf(`</${name}`, i);
				const end = close < 0 ? html.length : close;
				let body = html.slice(i, end);
				if (name === 'style' && body.trim()) body = await minifyCss(body).catch(() => body);
				else if (name === 'script' && body.trim()) {
					const type = /\stype\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? '';
					if (!type || /javascript|ecmascript|^module$/.test(type)) body = await minifyJs(body, type === 'module').catch(() => body);
					else if (/json/.test(type)) {
						try {
							body = JSON.stringify(JSON.parse(body));
						} catch {
							/* keep as is */
						}
					}
				}
				parts.push({ s: body, kind: 'raw' });
				i = end;
			}
		} else {
			const next = html.indexOf('<', i + 1);
			const end = next < 0 ? html.length : next;
			parts.push({ s: html.slice(i, end).replace(/\s+/g, ' '), kind: 'text' });
			i = end;
		}
	}
	// Browsers never render spaces next to block-level tags, so those can go.
	const isBlock = (p: Part | undefined) => {
		const m = p?.kind === 'tag' ? /^<\/?([a-zA-Z][\w-]*)/.exec(p.s) : null;
		return !!m && BLOCK.has(m[1]!.toLowerCase());
	};
	parts.forEach((p, k) => {
		if (p.kind !== 'text') return;
		const prev = parts[k - 1];
		const next = parts[k + 1];
		if (!prev || isBlock(prev)) p.s = p.s.trimStart();
		if (!next || isBlock(next)) p.s = p.s.trimEnd();
	});
	return parts
		.map((p) => p.s)
		.join('')
		.trim();
}

function compactTag(tag: string): string {
	if (/^<!/.test(tag)) return tag.replace(/\s+/g, ' ');
	let out = '';
	let quote = '';
	let afterEq = false;
	for (const ch of tag) {
		if (quote) {
			out += ch;
			if (ch === quote) quote = '';
			continue;
		}
		if (/\s/.test(ch)) {
			if (!afterEq && !out.endsWith(' ')) out += ' ';
			continue;
		}
		if (ch === '=') {
			if (out.endsWith(' ')) out = out.slice(0, -1);
			out += '=';
			afterEq = true;
			continue;
		}
		afterEq = false;
		if (ch === '"' || ch === "'") quote = ch;
		out += ch;
	}
	return out.replace(/ (\/?>)$/, '$1');
}
