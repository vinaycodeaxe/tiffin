/** Text statistics, case conversion and line clean-up (pure and unit-tested; used by the text tools). */
import { messageDetail, MessageError, phrase, ToolError } from '@tiffin/core';
import type { CaseMode } from './case-modes';
import { htmlDecode } from './codec';
import { escapeRegExp } from './regex';
import { bool, num } from './util';
export { CASE_MODES, type CaseMode } from './case-modes';

// ── Segmentation ───────────────────────────────────────────────────────────

const WORD_RE = /[\p{L}\p{N}\p{M}]+(?:['’.\-][\p{L}\p{N}\p{M}]+)*/gu;

export function segmenter(granularity: 'grapheme' | 'word' | 'sentence'): Intl.Segmenter | null {
	return typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity }) : null;
}

/** Words in any script (Intl.Segmenter handles languages without spaces, like Thai or Chinese). */
export function wordList(text: string): string[] {
	const seg = segmenter('word');
	if (!seg) return text.match(WORD_RE) ?? [];
	const out: string[] = [];
	for (const s of seg.segment(text)) if (s.isWordLike) out.push(s.segment);
	return out;
}

/** User-perceived characters: 👍🏽 and क्षि count once. */
export function graphemeCount(text: string): number {
	const seg = segmenter('grapheme');
	if (!seg) return [...text].length;
	let n = 0;
	for (const _ of seg.segment(text)) n++;
	return n;
}

export function sentenceCount(text: string): number {
	const t = text.trim();
	if (!t) return 0;
	const seg = segmenter('sentence');
	const parts = seg ? [...seg.segment(t)].map((s) => s.segment) : t.split(/(?<=[.!?।॥。！？])\s+|\n+/u);
	return parts.filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
}

/** Paragraphs as word processors count them: every non-empty line. */
export function paragraphCount(text: string): number {
	return text.split(/\r?\n/).filter((l) => l.trim()).length;
}

// ── Statistics ─────────────────────────────────────────────────────────────

const STOPWORDS = new Set(
	(
		'a about above after again against all also am an and any are as at be because been before being below between both but by can can’t can\'t cannot could did didn’t didn\'t do does doesn’t doesn\'t doing don’t don\'t down during each few for from further get got had has have having he her here hers herself him himself his how i i’m i\'m if in into is isn’t isn\'t it it’s it\'s its itself just let’s let\'s like may me might more most must my myself no nor not now of off on once one only or other our ours ourselves out over own really same shall she should so some such than that that’s that\'s the their theirs them themselves then there these they this those through to too two under until up upon us very was wasn’t wasn\'t we were what when where which while who whom why will with won’t won\'t would you your yours yourself yourselves ' +
		// Hindi function words, so Indian-language texts get useful keywords too.
		'और का की के को कि है हैं था थे थी में से पर यह वह एक भी लिए तो ही ने जो कर रहा रही रहे गया गई'
	).split(' ')
);

export interface Keyword {
	word: string;
	count: number;
	/** Share of all words, in percent. */
	density: number;
}

export function topKeywords(words: string[], limit = 10): Keyword[] {
	const counts = new Map<string, number>();
	for (const w of words) {
		const k = w.toLocaleLowerCase();
		if (STOPWORDS.has(k) || /^[\p{N}.,'’-]+$/u.test(k) || graphemeCount(k) < 3) continue;
		counts.set(k, (counts.get(k) ?? 0) + 1);
	}
	const total = Math.max(1, words.length);
	return [...counts.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, limit)
		.map(([word, count]) => ({ word, count, density: Math.round((count / total) * 1000) / 10 }));
}

/** X counts most scripts as 1, CJK and emoji as 2, and every link as 23 (twitter-text v3 weights). */
export function xLength(text: string): number {
	let n = 0;
	const withoutLinks = text.replace(/https?:\/\/\S+/gi, () => {
		n += 23;
		return '';
	});
	const seg = segmenter('grapheme');
	const graphemes = seg ? [...seg.segment(withoutLinks)].map((s) => s.segment) : [...withoutLinks];
	for (const g of graphemes) {
		if (/\p{Extended_Pictographic}/u.test(g)) {
			n += 2;
			continue;
		}
		const cp = g.codePointAt(0)!;
		const light = cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037);
		n += light ? 1 : 2;
	}
	return n;
}

const GSM = new Set([...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà']);
const GSM_EXTENDED = new Set([...'\f^{}\\[~]|€']);

export interface SmsInfo {
	encoding: 'GSM-7' | 'Unicode';
	/** Length in the encoding's units. */
	length: number;
	/** Number of SMS messages needed. */
	segments: number;
	/** Characters available per message at this length. */
	perSegment: number;
}

/** GSM-7 texts fit 160 characters (153 per part); anything else is sent as UCS-2: 70 (67 per part). */
export function smsInfo(text: string): SmsInfo {
	let length = 0;
	let gsm = true;
	for (const ch of text) {
		if (GSM.has(ch)) length += 1;
		else if (GSM_EXTENDED.has(ch)) length += 2;
		else {
			gsm = false;
			break;
		}
	}
	if (gsm) {
		const single = length <= 160;
		return { encoding: 'GSM-7', length, segments: length === 0 ? 0 : single ? 1 : Math.ceil(length / 153), perSegment: single ? 160 : 153 };
	}
	const units = text.length;
	const single = units <= 70;
	return { encoding: 'Unicode', length: units, segments: single ? 1 : Math.ceil(units / 67), perSegment: single ? 70 : 67 };
}

export interface Limit {
	id: string;
	label: string;
	limit: number;
	used: number;
	note?: string;
}

export interface TextStats {
	words: number;
	characters: number;
	charactersNoSpaces: number;
	sentences: number;
	paragraphs: number;
	detail?: {
		lines: number;
		blank: number;
		rows: { paragraph: number | null; words: number; characters: number }[];
	};
	readingSeconds: number;
	speakingSeconds: number;
	keywords: Keyword[];
	limits: Limit[];
	sms: SmsInfo;
}

export interface CountOptions {
	readingWpm: number;
	speakingWpm: number;
	keywords: number;
	lineDetail: boolean;
	platforms: 'standard' | 'extended' | 'none';
}

export function countOptions(p: Record<string, unknown>): CountOptions {
	return {
		readingWpm: num(p.readingWpm, 238),
		speakingWpm: num(p.speakingWpm, 150),
		keywords: num(p.keywords, 10),
		lineDetail: bool(p.lineDetail),
		platforms: p.platforms === 'extended' || p.platforms === 'none' ? p.platforms : 'standard'
	};
}

function lineDetail(text: string, paragraphs: number) {
	const lines = text.split(/\r?\n/);
	if (lines.at(-1) === '') lines.pop();
	let paragraph = 0;
	const rows = lines.slice(0, 100).map((line) => ({
		paragraph: line.trim() ? ++paragraph : null,
		words: wordList(line).length,
		characters: graphemeCount(line)
	}));
	return { lines: lines.length, blank: lines.length - paragraphs, rows };
}

export function textStats(text: string, opts: Partial<CountOptions> = {}): TextStats {
	const words = wordList(text);
	const characters = graphemeCount(text.replace(/\r\n/g, '\n'));
	const sms = smsInfo(text);
	const paragraphs = paragraphCount(text);
	const limits: Limit[] = opts.platforms === 'none' ? [] : [
		{ id: 'x', label: 'X (Twitter) post', limit: 280, used: xLength(text), note: 'Links count as 23, emoji and CJK as 2' },
		{ id: 'linkedin', label: 'LinkedIn post', limit: 3000, used: characters },
		{ id: 'instagram', label: 'Instagram caption', limit: 2200, used: characters },
		{ id: 'meta', label: 'Meta description', limit: 160, used: characters, note: 'Google shows about 155–160 characters' },
		{ id: 'title', label: 'Page title (SEO)', limit: 60, used: characters },
		{ id: 'sms', label: 'One SMS', limit: sms.encoding === 'GSM-7' ? 160 : 70, used: sms.length, note: `${sms.encoding}: ${sms.segments} message${sms.segments === 1 ? '' : 's'}` }
	];
	if (opts.platforms === 'extended') limits.push(
		{ id: 'bluesky', label: 'Bluesky post', limit: 300, used: characters, note: 'Both the character and byte limits apply' },
		{ id: 'bluesky-bytes', label: 'Bluesky UTF-8 bytes', limit: 3000, used: new TextEncoder().encode(text).length },
		{ id: 'threads', label: 'Threads post', limit: 500, used: characters, note: 'Estimated using visible characters' }
	);
	return {
		words: words.length,
		characters,
		charactersNoSpaces: graphemeCount(text.replace(/\s+/g, '')),
		sentences: sentenceCount(text),
		paragraphs,
		...(opts.lineDetail ? { detail: lineDetail(text, paragraphs) } : {}),
		readingSeconds: Math.round((words.length / Math.max(50, opts.readingWpm ?? 238)) * 60),
		speakingSeconds: Math.round((words.length / Math.max(50, opts.speakingWpm ?? 150)) * 60),
		keywords: topKeywords(words, opts.keywords ?? 10),
		sms,
		limits
	};
}

/** 312 → "5 min 12 s". */
export function formatSeconds(s: number): string {
	if (s < 60) return `${s} s`;
	const m = Math.floor(s / 60);
	const r = s % 60;
	if (m < 60) return r ? `${m} min ${r} s` : `${m} min`;
	return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Plain-text report used by the counter's output file. */
export function statsReport(name: string, st: TextStats, readingWpm: number, speakingWpm: number): string {
	const n = (v: number) => v.toLocaleString('en-US');
	const pad = (s: string, w: number) => s + ' '.repeat(Math.max(1, w - s.length));
	const lines = [
		`Text statistics — ${name}`,
		'',
		`${pad('Words', 18)}${n(st.words)}`,
		`${pad('Characters', 18)}${n(st.characters)} (${n(st.charactersNoSpaces)} without spaces)`,
		`${pad('Sentences', 18)}${n(st.sentences)}`,
		`${pad('Paragraphs', 18)}${n(st.paragraphs)}`,
		`${pad('Reading time', 18)}${formatSeconds(st.readingSeconds)} at ${readingWpm} words per minute`,
		`${pad('Speaking time', 18)}${formatSeconds(st.speakingSeconds)} at ${speakingWpm} words per minute`,
		'',
		'Top keywords',
		...(st.keywords.length ? st.keywords.map((k) => `  ${pad(k.word, 22)}${pad(n(k.count), 8)}${k.density.toFixed(1)}%`) : ['  (none)'])
	];
	if (st.detail) {
		const { lines: total, blank, rows } = st.detail;
		lines.push('', `Line detail — ${n(total)} ${total === 1 ? 'line' : 'lines'}, ${n(blank)} blank`, 'Line\tParagraph\tWords\tCharacters');
		rows.forEach((row, i) => lines.push(`${i + 1}\t${row.paragraph ?? '-'}\t${row.words}\t${row.characters}`));
		if (total > rows.length) lines.push(`First ${rows.length} lines shown.`);
	}
	if (st.limits.length) lines.push('', 'Limits',
		...st.limits.map((l) => `  ${pad(l.label, 22)}${n(l.used)} / ${n(l.limit)}  ${l.used <= l.limit ? 'fits' : `${n(l.used - l.limit)} over`}${l.note ? ` — ${l.note}` : ''}`)
	);
	return lines.join('\n') + '\n';
}

// ── Case conversion ────────────────────────────────────────────────────────

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'onto', 'or', 'over', 'per', 'the', 'to', 'up', 'via', 'vs', 'with']);

/** "XMLHttpRequest id_2" → ["XML", "Http", "Request", "id", "2"]. */
export function splitWords(s: string): string[] {
	return s
		.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
		.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
		.split(/[^\p{L}\p{N}\p{M}]+/u)
		.filter(Boolean);
}

const cap = (w: string) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w);

function titleWord(word: string, edge: boolean, keepCaps: boolean): string {
	return word
		.split('-')
		.map((part, i) => {
			const m = /^([^\p{L}\p{N}]*)([\s\S]*)$/u.exec(part)!;
			const lead = m[1]!;
			const core = m[2]!;
			if (!core) return part;
			const bare = /^(\p{L}+)[^\p{L}\p{N}'’]*$/u.exec(core)?.[1]!.toLowerCase() ?? '';
			// Keep acronyms and brand names typed with inner capitals (NASA, iPhone).
			if (keepCaps && /\p{Lu}/u.test(core.slice(1))) return part;
			if (!edge && i === 0 && SMALL_WORDS.has(bare)) return lead + core.toLowerCase();
			return lead + core.charAt(0).toUpperCase() + core.slice(1).toLowerCase();
		})
		.join('-');
}

function titleLine(line: string): string {
	// A line typed in ALL CAPS is lower-cased first; otherwise inner capitals are respected.
	const keepCaps = /\p{Ll}/u.test(line);
	const parts = line.split(/(\s+)/);
	const words = parts.map((p, i) => (/\S/.test(p) ? i : -1)).filter((i) => i >= 0);
	const first = words[0];
	const last = words[words.length - 1];
	let afterColon = false;
	return parts
		.map((p, i) => {
			if (!/\S/.test(p)) return p;
			const out = titleWord(p, i === first || i === last || afterColon, keepCaps);
			afterColon = /[:?!.]$/.test(p);
			return out;
		})
		.join('');
}

function sentenceCase(text: string): string {
	let out = '';
	let upper = true;
	let ended = false;
	for (const ch of text.toLowerCase()) {
		if (/\p{L}/u.test(ch)) {
			out += upper ? ch.toUpperCase() : ch;
			upper = false;
			ended = false;
			continue;
		}
		out += ch;
		if (/[.!?।॥]/u.test(ch)) ended = true;
		else if (ch === '\n') {
			upper = true;
			ended = false;
		} else if (/\s/.test(ch)) {
			if (ended) upper = true;
		} else if (!/["'”’)\]]/.test(ch)) ended = false;
	}
	// English "i" on its own is always a capital.
	return out.replace(/(^|[\s("“])i(?=[\s.,!?;:'’)]|$)/gm, '$1I');
}

function alternating(text: string): string {
	let up = false;
	let out = '';
	for (const ch of text) {
		if (/\p{L}/u.test(ch)) {
			out += up ? ch.toUpperCase() : ch.toLowerCase();
			up = !up;
		} else out += ch;
	}
	return out;
}

function identifier(line: string, mode: 'camel' | 'pascal' | 'snake' | 'kebab' | 'constant' | 'slug' | 'dot' | 'path'): string {
	if (mode === 'slug') {
		const folded = line.replace(/['’]/g, '').normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
		return splitWords(folded).join('-').toLowerCase();
	}
	const words = splitWords(line);
	if (mode === 'dot' || mode === 'path') return words.join(mode === 'dot' ? '.' : '/').toLowerCase();
	if (!words.length) return line.trim();
	switch (mode) {
		case 'camel':
			return words.map((w, i) => (i === 0 ? w.toLowerCase() : cap(w))).join('');
		case 'pascal':
			return words.map(cap).join('');
		case 'snake':
			return words.map((w) => w.toLowerCase()).join('_');
		case 'kebab':
			return words.map((w) => w.toLowerCase()).join('-');
		case 'constant':
			return words.map((w) => w.toUpperCase()).join('_');
	}
}

/** Convert text; identifier styles (camelCase etc.) apply line by line. */
export function convertCase(text: string, mode: CaseMode): string {
	switch (mode) {
		case 'upper':
			return text.toUpperCase();
		case 'lower':
			return text.toLowerCase();
		case 'title':
			return text.split('\n').map(titleLine).join('\n');
		case 'sentence':
			return sentenceCase(text);
		case 'alternating':
			return alternating(text);
		default:
			return text
				.split('\n')
				.map((l) => (l.trim() ? identifier(l, mode) : l))
				.join('\n');
	}
}

// ── Clean & sort ───────────────────────────────────────────────────────────

export type SortMode = 'none' | 'az' | 'za' | 'natural' | 'length' | 'length-desc' | 'reverse';

export interface CleanOptions {
	trim: boolean;
	stripTags: boolean;
	straightQuotes: boolean;
	simplePunctuation: boolean;
	stripNumbers: boolean;
	collapseSpaces: boolean;
	removeEmpty: boolean;
	dedupe: boolean;
	ignoreCase: boolean;
	sort: SortMode;
	find: string;
	replace: string;
	regex: boolean;
	matchCase: boolean;
	prefix: string;
	suffix: string;
	number: boolean;
	numberStart: number;
	lines: 'keep' | 'join' | 'split';
	separator: string;
}

export const CLEAN_DEFAULTS: CleanOptions = {
	trim: true,
	stripTags: false,
	straightQuotes: false,
	simplePunctuation: false,
	stripNumbers: false,
	collapseSpaces: false,
	removeEmpty: true,
	dedupe: false,
	ignoreCase: false,
	sort: 'none',
	find: '',
	replace: '',
	regex: false,
	matchCase: false,
	prefix: '',
	suffix: '',
	number: false,
	numberStart: 1,
	lines: 'keep',
	separator: ', '
};

export interface CleanResult {
	text: string;
	linesIn: number;
	linesOut: number;
	duplicates: number;
	empty: number;
	replacements: number;
}

/** "\n", "\t" and "\\" typed into option fields mean newline, tab and backslash. */
export function unescapeField(s: string): string {
	return s.replace(/\\(n|t|\\)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : '\\'));
}

/** Plain-text extraction only. Never interpret pasted markup as a document or load its resources. */
function withoutTags(input: string): string {
	const tags = /<!--|<(\/?)([a-z][\w:-]*|!doctype)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
	const block = /^(?:address|article|aside|blockquote|br|div|footer|h[1-6]|header|hr|li|main|ol|p|pre|section|table|tr|ul)$/;
	let from = 0;
	let out = '';
	let separator = '';
	function append(to: number) {
		if (to === from) return;
		if (out && !out.endsWith('\n') && input[from] !== '\n') out += separator;
		out += input.slice(from, to);
		separator = '';
	}
	for (let match; (match = tags.exec(input));) {
		append(match.index);
		const tag = match[2]?.toLowerCase();
		if (!tag) {
			const end = input.indexOf('-->', tags.lastIndex);
			tags.lastIndex = end < 0 ? input.length : end + 3;
		} else if (!match[1] && (tag === 'script' || tag === 'style')) {
			const close = tag === 'script' ? /<\/script\s*>/gi : /<\/style\s*>/gi;
			close.lastIndex = tags.lastIndex;
			tags.lastIndex = close.test(input) ? close.lastIndex : input.length;
		} else if (block.test(tag)) separator = '\n';
		else if ((tag === 'td' || tag === 'th') && !separator) separator = ' ';
		from = tags.lastIndex;
	}
	append(input.length);
	return htmlDecode(out);
}

export function cleanText(input: string, options: Partial<CleanOptions> = {}): CleanResult {
	const o = { ...CLEAN_DEFAULTS, ...options };
	if (o.number && (!Number.isInteger(o.numberStart) || o.numberStart < 0 || o.numberStart > 999999))
		throw new ToolError('Use a whole first line number from 0 to 999,999.');
	let text = (o.stripTags ? withoutTags(input) : input).replace(/\r\n?/g, '\n');
	if (o.straightQuotes) text = text.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"');
	if (o.simplePunctuation) text = text.replace(/[–—]/g, '-').replace(/…/g, '...');
	const trailingNewline = text.endsWith('\n');
	if (trailingNewline) text = text.slice(0, -1);
	const separator = unescapeField(o.separator);
	if (o.lines === 'split' && separator) text = text.split(separator).join('\n');
	let lines = text === '' ? [] : text.split('\n');
	const linesIn = lines.length;

	if (o.stripNumbers) lines = lines.map((l) => l.replace(/^([ \t]*)\d+[.)][ \t]+/, '$1'));
	if (o.trim) lines = lines.map((l) => l.trim());
	if (o.collapseSpaces) lines = lines.map((l) => l.replace(/[ \t\u00a0]+/g, ' '));

	let replacements = 0;
	if (o.find) {
		const joined = lines.join('\n');
		const replacement = unescapeField(o.replace);
		let re: RegExp;
		try {
			re = o.regex ? new RegExp(o.find, `gm${o.matchCase ? '' : 'i'}`) : new RegExp(escapeRegExp(unescapeField(o.find)), `g${o.matchCase ? '' : 'i'}`);
		} catch (e) {
			throw new MessageError(phrase("That search pattern isn't a valid regular expression: {value}", { value: phrase(messageDetail(e)) }));
		}
		let replaced: string;
		if (o.regex) {
			// Native replace keeps $1, $<name> and $& working; count matches separately.
			replacements = joined.match(re)?.length ?? 0;
			replaced = joined.replace(re, replacement);
		} else {
			replaced = joined.replace(re, () => {
				replacements++;
				return replacement;
			});
		}
		lines = replaced === '' ? [] : replaced.split('\n');
	}

	let empty = 0;
	if (o.removeEmpty) {
		const before = lines.length;
		lines = lines.filter((l) => l.trim() !== '');
		empty = before - lines.length;
	}

	let duplicates = 0;
	if (o.dedupe) {
		const seen = new Set<string>();
		const before = lines.length;
		lines = lines.filter((l) => {
			const key = o.ignoreCase ? l.toLocaleLowerCase() : l;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
		duplicates = before - lines.length;
	}

	if (o.sort !== 'none') {
		const collator = new Intl.Collator(undefined, { numeric: o.sort === 'natural', sensitivity: o.ignoreCase ? 'accent' : 'variant' });
		const len = (s: string) => graphemeCount(s);
		switch (o.sort) {
			case 'az':
			case 'natural':
				lines = [...lines].sort(collator.compare);
				break;
			case 'za':
				lines = [...lines].sort((a, b) => collator.compare(b, a));
				break;
			case 'length':
				lines = [...lines].sort((a, b) => len(a) - len(b));
				break;
			case 'length-desc':
				lines = [...lines].sort((a, b) => len(b) - len(a));
				break;
			case 'reverse':
				lines = [...lines].reverse();
				break;
		}
	}

	const prefix = unescapeField(o.prefix);
	const suffix = unescapeField(o.suffix);
	if (prefix || suffix || o.number) {
		let n = o.numberStart;
		lines = lines.map((l) => {
			if (!l.trim()) return l;
			return `${o.number ? `${n++}. ` : ''}${prefix}${l}${suffix}`;
		});
	}

	const linesOut = o.lines === 'join' ? (lines.length ? 1 : 0) : lines.length;
	const out = o.lines === 'join' ? lines.join(separator) : lines.join('\n') + (trailingNewline && lines.length ? '\n' : '');
	return { text: out, linesIn, linesOut, duplicates, empty, replacements };
}

/** Read a text file as a string (UTF-8, BOM removed). */
export async function readText(file: { blob: Blob }): Promise<string> {
	return (await file.blob.text()).replace(/^\uFEFF/, '');
}

const SORTS: SortMode[] = ['none', 'az', 'za', 'natural', 'length', 'length-desc', 'reverse'];

/** Tool params → clean-up options (shared by the tool and its live preview). */
export function cleanOptions(p: Record<string, unknown>): CleanOptions {
	const flag = (k: string) => p[k] === true || p[k] === 'true';
	const text = (k: string, d = ''): string => {
		const v = p[k];
		return typeof v === 'string' ? v : d;
	};
	const sort = text('sort', 'none') as SortMode;
	const lines = text('lines', 'keep');
	return {
		trim: flag('trim'),
		stripTags: flag('stripTags'),
		straightQuotes: flag('straightQuotes'),
		simplePunctuation: flag('simplePunctuation'),
		stripNumbers: flag('stripNumbers'),
		collapseSpaces: flag('collapseSpaces'),
		removeEmpty: flag('removeEmpty'),
		dedupe: flag('dedupe'),
		ignoreCase: flag('ignoreCase'),
		sort: SORTS.includes(sort) ? sort : 'none',
		find: text('find'),
		replace: text('replace'),
		regex: flag('regex'),
		matchCase: flag('matchCase'),
		prefix: text('prefix'),
		suffix: text('suffix'),
		number: flag('number'),
		numberStart: Number(p.numberStart ?? 1),
		lines: lines === 'join' || lines === 'split' ? lines : 'keep',
		separator: text('separator', ', ')
	};
}
