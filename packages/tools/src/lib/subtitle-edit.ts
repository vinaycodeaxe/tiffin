/**
 * Editing SRT and WebVTT: tolerant reading, timing repairs and writing either format. Times are whole milliseconds.
 * This runs on the page and a file can be one long line, so every expression here has to take linear time.
 */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { decodeEntities } from './entities';

export type SubtitleFormat = 'srt' | 'vtt';
export interface EditCue {
	id: number;
	start: number;
	end: number;
	text: string;
	/** WebVTT position settings, such as "line:0 align:start". */
	settings?: string;
	/** What a WebVTT file calls the line, for its styles to refer to. */
	name?: string;
	/** From a WebVTT file, where `&lt;`, `&gt;` and `&amp;` in the text are `<`, `>` and `&`. SRT has no such codes. */
	coded?: boolean;
}
export interface SubtitleFile {
	format: SubtitleFormat;
	cues: EditCue[];
	/** WebVTT styles, regions and notes above the first line, kept as they are. */
	header: string;
	notes: UiMessage[];
	/** The one of the notes that says which text is missing. */
	lost?: UiMessage;
}

export const MAX_CUES = 5000;
export const MAX_SUBTITLE_BYTES = 5_000_000;

export const encodings = [
	{ value: 'utf-8', label: 'Unicode (UTF-8)' },
	{ value: 'windows-1252', label: 'Western European' },
	{ value: 'windows-1250', label: 'Central European' },
	{ value: 'windows-1251', label: 'Cyrillic' },
	{ value: 'windows-1253', label: 'Greek' },
	{ value: 'windows-1254', label: 'Turkish' },
	{ value: 'windows-1255', label: 'Hebrew' },
	{ value: 'windows-1256', label: 'Arabic' },
	{ value: 'gb18030', label: 'Chinese (simplified)' },
	{ value: 'big5', label: 'Chinese (traditional)' },
	{ value: 'shift_jis', label: 'Japanese' },
	{ value: 'euc-kr', label: 'Korean' }
] as const;

/** `sure` is false when the bytes aren't Unicode, so the encoding is only a guess the user should check. */
export function decodeSubtitles(bytes: Uint8Array, encoding?: string): { text: string; encoding: string; sure: boolean } {
	const read = (label: string, fatal = false) => new TextDecoder(label, { fatal }).decode(bytes);
	if (encoding) return { text: read(encoding), encoding, sure: true };
	const [a, b] = bytes;
	if (a === 0xff && b === 0xfe) return { text: read('utf-16le'), encoding: 'utf-16le', sure: true };
	if (a === 0xfe && b === 0xff) return { text: read('utf-16be'), encoding: 'utf-16be', sure: true };
	// ASCII digits and arrows in UTF-16 leave every other byte empty.
	const head = bytes.subarray(0, 200);
	const zeros = head.reduce((n, v) => n + Number(v === 0), 0);
	if (zeros > head.length / 4) {
		const label = head.findIndex((v) => v === 0) % 2 ? 'utf-16le' : 'utf-16be';
		return { text: read(label), encoding: label, sure: true };
	}
	try {
		return { text: read('utf-8', true), encoding: 'utf-8', sure: true };
	} catch {
		// One damaged character doesn't change what the others are. In other encodings nearly every letter with an accent is one.
		const text = read('utf-8');
		const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
		if (count(/[^\0-\x7f\ufffd]/g) >= count(/\ufffd/g)) return { text, encoding: 'utf-8', sure: false };
	}
	return { text: read('windows-1252'), encoding: 'windows-1252', sure: false };
}

const CLOCK = String.raw`(?:(-)\s*)?(?:(\d{1,3})\s*:\s*)?(\d{1,3})\s*:\s*(\d{1,2})(?:\s*[.,:]\s*(\d{1,9}))?`;
const TIMING = new RegExp(String.raw`^\s*${CLOCK}\s*(?:-{1,3}|–|—)\s*>\s*${CLOCK}(?:\s+(.*))?$`, 's');
/** A time with parts of a second, which is one even with something else beside it. */
const WHOLE_CLOCK = /(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,9})/;
/** What was meant as a time, but can't be read, as in "00:00:0l,000 -->". A ratio such as 16:9 isn't one. */
const NEARLY_CLOCK = /^\D{0,3}\d{1,3}\s*[:;]\s*\d{1,2}\s*[:;.,]/;
/** The same where nothing else is likely: "00.00.03 -->" could be a version or a date elsewhere, and "0:05 -->" a score. */
const LIKELY_CLOCK = /^\D{0,3}\d{1,3}\s*[:;.]\s*\d{1,2}\s*[:;.,]/;
const PARTLY_CLOCK = /^\D{0,3}\d{1,3}\s*[:;]\s*\d/;
/** The first line of a WebVTT file. */
const PART = /^\uFEFF?WEBVTT(?:\s|$)/;
/** Invisible signs that say which way text goes. Some programs put them before a time. */
const DIRECTIONS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function clock(sign: string | undefined, hours = '0', minutes = '0', seconds = '0', fraction = ''): number {
	const ms = Number(hours) * 3_600_000 + Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3));
	return sign ? 0 : ms;
}

interface Times {
	start: number;
	end: number;
	settings?: string;
	/** It has parts of a second. Without them, "16:9 -> 9:16" could be either a time or a text. */
	exact: boolean;
}
/** The times on a line, and what follows them. */
function timesOn(line: string): Times | null {
	const plain = line.replace(DIRECTIONS, '');
	const m = TIMING.exec(plain);
	if (m) return { start: clock(m[1], m[2], m[3], m[4], m[5]), end: clock(m[6], m[7], m[8], m[9], m[10]), settings: m[11]?.trim(), exact: m[5] !== undefined || m[10] !== undefined };
	const [a, b] = plain.split('-->', 2).map((side) => WHOLE_CLOCK.exec(side));
	return a && b ? { start: clock(undefined, ...a.slice(1)), end: clock(undefined, ...b.slice(1)), exact: true } : null;
}

const NAMES = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' }));

/** Characters written as codes, such as "&hellip;" or "&#8217;". WebVTT takes its names from HTML. A page knows all 2,231, a worker the usual ones. */
function decode(text: string): string {
	return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z][a-z\d]*));?/gi, (code: string, decimal?: string, hex?: string, name?: string) => {
		if (name) {
			const known = code.endsWith(';') ? NAMES.get(name) : undefined;
			return known ?? (typeof VTTCue === 'undefined' ? decodeEntities(code) : new VTTCue(0, 1, code).getCueAsHTML().textContent || code);
		}
		const number = decimal ? Number(decimal) : parseInt(hex!, 16);
		// HTML reads these as the Windows characters that whoever wrote them had in mind.
		if (number >= 128 && number < 160) return new TextDecoder('windows-1252').decode(Uint8Array.of(number));
		if (number === 13) return '\n';
		return number > 0 && number < 0x110000 && !(number >= 0xd800 && number < 0xe000) ? String.fromCodePoint(number) : '\ufffd';
	});
}

const TAGS = /(<[^<>]*>)/;
/** A tag as WebVTT knows it, or nothing. SRT players take <I> for <i>, but WebVTT doesn't. */
function vttTag(tag: string): string {
	const small = tag.replace(/^<\/?[IBU](?=[.\s>])/, (start) => start.toLowerCase());
	return /^<(?:\/?(?:[ibucv]|lang|ruby|rt)(?:[.\s][^<>]*)?|(?:\d+:)?\d\d:\d\d\.\d{3})>$/.test(small) ? small : '';
}

/** Words that would read as a tag, or as a code, stay written as codes while they are edited: "&lt;b&gt;". */
function hold(words: string): string {
	const plain = words.replace(/&(?=(?:amp|lt|gt);)/g, '&amp;');
	return TAGS.test(plain) ? plain.replace(/</g, '&lt;').replace(/>/g, '&gt;') : plain;
}
const release = (words: string) => words.replace(/&(amp|lt|gt);/g, (_, name: string) => NAMES.get(name)!);

/** The text of a WebVTT file for editing. Tags that WebVTT doesn't know are left out, because no player shows them. */
function readVtt(source: string): string {
	let text = '';
	let words = '';
	source.split(TAGS).forEach((part, i) => {
		const tag = i % 2 ? vttTag(part) : '';
		if (tag) {
			text += hold(words) + tag;
			words = '';
		} else if (i % 2 === 0) words += decode(part);
	});
	return text + hold(words);
}

/**
 * Reads what other programs choke on: missing blank lines or numbers, one-digit times, dots or commas in either
 * format, something else beside a time, an arrow or blank lines inside a text, doubled line ends, files joined into one,
 * and lines that end before they start (kept, so they can be fixed). More than `most` lines are refused.
 */
export function openSubtitles(source: string, most = MAX_CUES): SubtitleFile {
	const rows = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
	// Some Windows programs double every line end, which leaves an empty line after each real one.
	const spacing = rows.length > 3 && rows.every((row, i) => i % 2 === 0 || !row.trim()) ? 2 : 1;
	const lines = rows.filter((_, i) => i % spacing === 0);
	const blank = (at: number) => !lines[at]?.trim();
	/** Where the first line with something on it is. */
	const top = lines.findIndex((_, i) => !blank(i));
	const vtt = PART.test(lines[top] ?? '');
	const cues: EditCue[] = [];
	const header: string[] = [];
	const notes: UiMessage[] = [];
	let body: string[] | null = null;
	let exact = false;
	let unread = 0;
	let firstUnread = 0;
	let dropped = 0;

	function close() {
		const cue = cues.at(-1);
		if (!body || !cue) return;
		const text = body.map((row) => row.trimEnd()).filter(Boolean).join('\n').trim();
		cue.text = vtt ? readVtt(text) : text;
		body = null;
	}
	/** The number of the last line that had one, or how many lines there are when none has. */
	let count = 0;
	/** Whether a number on a line of its own could be that of the next line, and not text such as "2024". */
	const isNext = (text: string) => /^\d{1,6}$/.test(text) && (!cues.length || (Number(text) > count && Number(text) <= count + 10));
	/** Where the number or name above a time is, or -1. It belongs to that time, not to the text before it. */
	function nameAbove(at: number): number {
		let up = at - 1;
		while (up > 0 && blank(up)) up--;
		const name = lines[up]?.trim() ?? '';
		// Words only count right above. With a blank line between, a number does if there's one above it too.
		const isName = name && !PART.test(name) && !name.includes('-->') && (up < at - 1 ? isNext(name) && blank(up - 1) : /^\d+$/.test(name) || blank(up - 1));
		return isName && !(body && body.length < at - up) ? up : -1;
	}

	/** Whether a line is a time that can't be read. An arrow can also be part of a text: "Click File --> Save as". */
	function isBroken(line: string, above: number): boolean {
		if (!line.includes('-->')) return false;
		if (above >= 0 && blank(above - 1) && (vtt || /^\s*\d+\s*$/.test(lines[above]!))) return true;
		const sides = line.replace(DIRECTIONS, '').split('-->').filter((side) => side.trim());
		if (!sides.length) return false;
		// Below a blank line there's nothing that it could be a part of, so one side is enough.
		return sides.every((side) => NEARLY_CLOCK.test(side)) || (blank(at - 1) && (sides.some((side) => LIKELY_CLOCK.test(side)) || sides.every((side) => PARTLY_CLOCK.test(side))));
	}

	let at = Math.max(top, 0);
	// Anything on the lines right under "WEBVTT" is about the file, not a cue.
	if (vtt) while (at < lines.length && !blank(at) && !lines[at]!.includes('-->')) at++;
	for (; at < lines.length; at++) {
		const line = lines[at]!;
		// Files that were joined have a "WEBVTT" for each. Right above a time, "NOTE" is only a name.
		const isPart = PART.test(line);
		if (blank(at - 1) && (isPart || (vtt && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(line) && !lines[at + 1]?.includes('-->')))) {
			const from = at;
			while (at + 1 < lines.length && !blank(at + 1) && !lines[at + 1]!.includes('-->')) at++;
			if (!isPart && cues.length) dropped++;
			else if (!isPart) header.push(lines.slice(from, at + 1).join('\n'));
			close();
			continue;
		}
		const time = timesOn(line);
		const above = time || line.includes('-->') ? nameAbove(at) : -1;
		// Inside a text, a line without parts of a second is one of its rows when the file's times have them.
		const isRow = time && !time.exact && exact && body && !blank(at - 1) && !(above >= 0 && (blank(above - 1) || isNext(lines[above]!.trim())));
		if (isRow || (!time && !isBroken(line, above))) {
			body?.push(line);
			continue;
		}
		const name = above < 0 ? '' : lines[above]!.trim();
		if (name) body?.splice(above - at);
		close();
		if (/^\d{1,6}$/.test(name)) count = Number(name);
		else if (time) count++;
		if (time) {
			if (cues.length >= most) throw new ToolError(phrase('Use a file with up to {count} lines.', { count: most }));
			const { start, end, settings } = time;
			exact ||= time.exact;
			cues.push({ id: cues.length + 1, start, end, text: '', ...(vtt && settings ? { settings } : {}), ...(vtt && name ? { name } : {}), ...(vtt ? { coded: true } : {}) });
			body = [];
		} else {
			firstUnread ||= at * spacing + 1;
			unread++;
		}
	}
	// The next number at the very end was for a line that isn't there any more.
	const last = nameAbove(lines.length);
	if (last >= 0 && blank(last - 1) && isNext(lines[last]!.trim())) body?.splice(last - lines.length);
	close();

	const lost = unread ? phrase('{count} time(s) could not be read, so that text was left out. The first is on line {line} of the file.', { count: unread, line: firstUnread }) : undefined;
	if (lost) notes.push(lost);
	if (dropped) notes.push(uiLabel('Comments between the subtitles are not kept.'));
	const sorted = byTime(cues);
	if (sorted.some((cue, i) => cue !== cues[i])) notes.push(uiLabel('Some lines were out of order. They are now sorted by time.'));
	return { format: vtt ? 'vtt' : 'srt', cues: sorted, header: header.join('\n\n'), notes, ...(lost ? { lost } : {}) };
}

export function byTime(cues: EditCue[]): EditCue[] {
	return cues.slice().sort((a, b) => a.start - b.start || a.end - b.end);
}

/** 83456 → "00:01:23,456". */
export function stamp(ms: number, point = ','): string {
	const pad = (n: number, size = 2) => String(n).padStart(size, '0');
	const whole = Math.max(0, Math.round(ms));
	return `${pad(Math.floor(whole / 3_600_000))}:${pad(Math.floor(whole / 60_000) % 60)}:${pad(Math.floor(whole / 1000) % 60)}${point}${pad(whole % 1000, 3)}`;
}

/** Times as people type them: "00:01:23,456", "1:23.4" or plain seconds. Null when it isn't a time. */
export function readStamp(text: string): number | null {
	const m = /^(?:(?:(\d{1,3}):)?(\d{1,3}):)?(\d{1,6})(?:[.,](\d{1,6}))?$/.exec(text.trim());
	if (!m || (m[2] !== undefined && Number(m[3]) > 59) || (m[1] !== undefined && Number(m[2]) > 59)) return null;
	return clock(undefined, m[1], m[2], m[3], m[4]);
}

/** SubRip players hide codes such as {\an8} and {\i1}. In WebVTT, braces are only text, apart from positions left over from SubRip. */
const braces = (coded?: boolean) => (coded ? /\{\\an[1-9]\}/g : /\{\\[^{}]*\}/g);

function vttCue(cue: EditCue): { text: string; settings?: string } {
	// SubRip players put {\an7}–{\an9} at the top. WebVTT says so in its settings instead.
	const top = /\{\\an[789]\}/.test(cue.text);
	const plain = cue.text.replace(braces(cue.coded), '').replace(/<\/?font[^<>]*>/gi, '');
	const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	const text = plain
		.split(TAGS)
		.map((part, i) => (i % 2 && vttTag(part)) || escape(cue.coded ? release(part) : part))
		.join('')
		// Spaces that keep a row empty or indented. Unless they are codes, they get trimmed.
		.replace(/^\u00a0|\u00a0$/gm, '&nbsp;');
	return { text, settings: cue.settings ?? (top ? 'line:0' : undefined) };
}

function srtText({ text, coded }: EditCue): string {
	const plain = text.replace(/<[^<>]*>/g, (tag) => (vttTag(tag) && !/^<\/?[ibu]>$/i.test(tag) ? '' : tag));
	return (coded ? release(plain) : plain).replace(/-{2,}>?/g, (run) => (run.endsWith('>') ? '->' : run));
}

/** A finished file in time order. Lines without text are left out: they show nothing and confuse some players. */
export function saveSubtitles(cues: EditCue[], format: SubtitleFormat, header = ''): string {
	const kept = byTime(cues).filter((c) => c.text.trim());
	const clean = (text: string) => text.trim().replace(/\n\s*\n/g, '\n');
	if (format === 'srt') return kept.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${clean(srtText(c))}\n`).join('\n');
	return [
		'WEBVTT\n',
		...(header ? [`${header}\n`] : []),
		...kept.map((c) => {
			const { text, settings } = vttCue(c);
			return `${c.name ? `${c.name}\n` : ''}${stamp(c.start, '.')} --> ${stamp(c.end, '.')}${settings ? ` ${settings}` : ''}\n${clean(text)}\n`;
		})
	].join('\n');
}

/** One line at other times. The times of single words, such as <00:00:02.000>, go with it. */
function retime(cue: EditCue, map: (ms: number) => number): EditCue {
	const at = (ms: number) => Math.round(map(ms));
	const text = cue.text.replace(/<(?:(\d+):)?(\d\d):(\d\d)\.(\d{3})>/g, (_, hours: string | undefined, minutes: string, seconds: string, fraction: string) => `<${stamp(at(clock(undefined, hours, minutes, seconds, fraction)), '.')}>`);
	return { ...cue, start: at(cue.start), end: at(cue.end), text };
}

export const moveCue = (cue: EditCue, ms: number): EditCue => retime(cue, (time) => time + ms);

/** Moves every line, or those from `from` on, earlier or later. Never past the start of the video. */
export function shiftCues(cues: EditCue[], ms: number, from = 0): EditCue[] {
	const moved = cues.slice(from);
	const first = Math.min(...moved.map((c) => c.start));
	if (first + ms < 0)
		throw new ToolError(phrase('That would move a line before the start. Move by up to {seconds} seconds earlier.', { seconds: first / 1000 }));
	return byTime([...cues.slice(0, from), ...moved.map((c) => moveCue(c, ms))]);
}

/** Stretches the timing so the first and last lines start at the given times, and everything between follows. */
export function matchEnds(cues: EditCue[], first: number, last: number): EditCue[] {
	const from = cues[0];
	const to = cues.at(-1);
	if (!from || !to || to.start <= from.start) throw new ToolError('Use a file with at least two lines at different times.');
	if (!(first >= 0) || !(last > first)) throw new ToolError('The last line has to start after the first.');
	const scale = (last - first) / (to.start - from.start);
	return cues.map((c) => retime(c, (ms) => first + (ms - from.start) * scale));
}

export const frameRates = [23.976, 24, 25, 29.97, 30] as const;

/** Subtitles made for a film at one frame rate drift when the video runs at another. */
export function changeRate(cues: EditCue[], made: number, video: number): EditCue[] {
	if (!(made > 0) || !(video > 0)) throw new ToolError('Choose both frame rates.');
	return cues.map((c) => retime(c, (ms) => (ms * made) / video));
}

/** The shortest a line is cut to before its text joins the next one instead. */
const SHORTEST = 500;

/** Ends each line when the next begins. Lines that start together become one with both texts. */
export function fixOverlaps(cues: EditCue[]): { cues: EditCue[]; trimmed: number; merged: number } {
	const out: EditCue[] = [];
	let trimmed = 0;
	let merged = 0;
	for (const cue of byTime(cues)) {
		const last = out.at(-1);
		if (!last || last.end <= cue.start) out.push({ ...cue });
		else if (cue.start - last.start >= SHORTEST) {
			last.end = cue.start;
			trimmed++;
			out.push({ ...cue });
		} else {
			last.text = [last.text, cue.text].filter((t) => t.trim()).join('\n');
			last.end = Math.max(last.end, cue.end);
			merged++;
		}
	}
	return { cues: out, trimmed, merged };
}

/** Text without tags, as it appears on screen. */
export function visibleText({ text, coded }: Pick<EditCue, 'text' | 'coded'>): string {
	const words = text.replace(braces(coded), '').split(/<[^<>]*>/);
	return (coded ? words.map(release) : words).join('');
}

/** Splits at `caret` when it is inside the text, otherwise at the natural break nearest the middle. */
export function splitCue(cue: EditCue, id: number, caret?: number): [EditCue, EditCue] {
	const { text } = cue;
	// Both halves need words, so the cut falls between the first and the last one.
	const start = text.length - text.trimStart().length;
	const end = text.trimEnd().length;
	const inside = (at: number) => at > start && at < end;
	let at = caret ?? -1;
	if (at < 0 || !inside(at)) {
		const middle = text.length / 2;
		// A line break beats the end of a sentence, which beats a space.
		const breaks = [/\n/g, /[.!?…。！？]\s*/g, /[\s,;:、，]+/g].map((kind) => [...text.matchAll(kind)].map((m) => m.index + m[0].length).filter(inside));
		const options = breaks.find((list) => list.length) ?? [...text].reduce<number[]>((list, ch) => (list.push((list.at(-1) ?? 0) + ch.length), list), []).filter(inside);
		at = options.reduce((best, option) => (Math.abs(option - middle) < Math.abs(best - middle) ? option : best), options[0] ?? -1);
	}
	if (at < 0) throw new ToolError('This line has too little text to split.');
	const before = visibleText({ ...cue, text: text.slice(0, at) }).trim().length;
	const share = Math.min(0.9, Math.max(0.1, before / Math.max(1, visibleText(cue).trim().length)));
	const when = Math.round(cue.start + Math.max(0, cue.end - cue.start) * share);
	return [{ ...cue, end: when, text: text.slice(0, at).trim() }, { ...cue, id, name: undefined, start: when, text: text.slice(at).trim() }];
}

/** An empty line at `ms`, or right after whatever already shows then. It ends when the next line begins, if that is soon. */
export function newCue(cues: EditCue[], ms: number, id: number): EditCue {
	const start = Math.max(ms, ...showingAt(cues, ms).map((c) => c.end));
	const next = Math.min(...cues.filter((c) => c.start >= start).map((c) => c.start));
	return { id, start, end: Math.max(start + SHORTEST, Math.min(start + 2000, next)), text: '', ...(cues[0]?.coded ? { coded: true } : {}) };
}

export function mergeCues(a: EditCue, b: EditCue): EditCue {
	const texts = [a.text.trim(), b.text.trim()].filter(Boolean);
	return { ...a, start: Math.min(a.start, b.start), end: Math.max(a.end, b.end), text: texts.join(texts.some((t) => t.includes('\n')) ? ' ' : '\n') };
}

export type Issue = 'reversed' | 'overlap' | 'empty' | 'short' | 'fast' | 'tall';
export const issueLabels: Record<Issue, string> = {
	reversed: uiLabel('Ends before it starts'),
	overlap: uiLabel('Overlaps the next line'),
	empty: uiLabel('No text'),
	short: uiLabel('Shown for under half a second'),
	fast: uiLabel('Too fast to read'),
	tall: uiLabel('More than two rows')
};

/** Characters a viewer has to read each second. */
export function readingSpeed(cue: EditCue): number {
	return visibleText(cue).replace(/\s+/g, ' ').trim().length / Math.max(0.001, (cue.end - cue.start) / 1000);
}

/** Lines are never changed in place, so each one is checked once, however often the others change. */
const checked = new WeakMap<EditCue, Issue[]>();

function ownIssues(cue: EditCue): Issue[] {
	const known = checked.get(cue);
	if (known) return known;
	const issues: Issue[] = [];
	if (!visibleText(cue).trim()) issues.push('empty');
	if (cue.end <= cue.start) issues.push('reversed');
	else if (cue.end - cue.start < SHORTEST) issues.push('short');
	else if (readingSpeed(cue) > 25) issues.push('fast');
	if (cue.text.trim().split('\n').length > 2) issues.push('tall');
	checked.set(cue, issues);
	return issues;
}

export function findIssues(cues: EditCue[]): Map<number, Issue[]> {
	const found = new Map<number, Issue[]>();
	cues.forEach((cue, i) => {
		const next = cues[i + 1];
		const issues = ownIssues(cue);
		if (next && cue.end > cue.start && next.start < cue.end) found.set(cue.id, ['overlap', ...issues]);
		else if (issues.length) found.set(cue.id, issues);
	});
	return found;
}

/** What shows at a moment, stacked when lines overlap. */
export function showingAt(cues: EditCue[], ms: number): EditCue[] {
	return cues.filter((c) => c.start <= ms && ms < c.end);
}

/** Timed to the sample video, with the kinds of mistakes this editor fixes. */
export const SAMPLE_SRT = `1
00:00:00,500 --> 00:00:03,400
The sun comes up
over the hills.

2
00:00:02,900 --> 00:00:05,600
By midday it is high in the sky.

3
00:00:06,000 --> 00:00:08,500
Half the day is still to come.

4
00:00:09,000 --> 00:00:09,300
Then the colours turn and evening arrives.
`;
