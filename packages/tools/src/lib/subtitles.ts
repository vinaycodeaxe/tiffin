/** SRT and WebVTT subtitles: parsing, lookup by time and line wrapping. */

export interface Cue {
	start: number;
	end: number;
	text: string;
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function seconds(m: RegExpExecArray): number {
	return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]!.padEnd(3, '0')) / 1000;
}

function plain(text: string): string {
	return text
		.replace(/<[^>]*>/g, '')
		.replace(/\{\\[^}]*\}/g, '')
		.replace(/&nbsp;/g, '\u00a0')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, '&')
		.trim();
}

/** Cues from SRT or WebVTT text, sorted by start time. */
export function parseSubtitles(text: string): Cue[] {
	const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
	const cues: Cue[] = [];
	for (const block of blocks) {
		const lines = block.split('\n');
		const at = lines.findIndex((l) => l.includes('-->'));
		if (at < 0) continue;
		const [a, b] = lines[at]!.split('-->');
		const s = TIME.exec(a ?? '');
		const e = TIME.exec(b ?? '');
		if (!s || !e) continue;
		const body = plain(lines.slice(at + 1).join('\n'));
		const start = seconds(s);
		const end = seconds(e);
		if (body && end > start) cues.push({ start, end, text: body });
	}
	return cues.sort((x, y) => x.start - y.start || x.end - y.end);
}

/** Text showing at `t` seconds (overlapping cues are stacked), or ''. */
export function cueAt(cues: Cue[], t: number): string {
	const out: string[] = [];
	for (const c of cues) {
		if (c.start > t) break;
		if (t < c.end) out.push(c.text);
	}
	return out.join('\n');
}

/** Break text into lines no wider than `max`, keeping its own line breaks; long words are split. */
export function wrapText(text: string, max: number, measure: (s: string) => number): string[] {
	const out: string[] = [];
	for (const para of text.split('\n')) {
		let line = '';
		for (const word of para.split(/\s+/).filter(Boolean)) {
			const next = line ? `${line} ${word}` : word;
			if (measure(next) <= max) {
				line = next;
				continue;
			}
			if (line) out.push(line);
			line = word;
			while (measure(line) > max && line.length > 1) {
				let cut = line.length - 1;
				while (cut > 1 && measure(line.slice(0, cut)) > max) cut--;
				out.push(line.slice(0, cut));
				line = line.slice(cut);
			}
		}
		if (line) out.push(line);
	}
	return out;
}

export function isSubtitleFile(f: { name: string; type: string }): boolean {
	return /^(text\/vtt|application\/x-subrip)$/.test(f.type) || /\.(srt|vtt)$/i.test(f.name);
}
