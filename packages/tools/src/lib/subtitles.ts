/** SRT and WebVTT subtitles for drawing: what shows when, and line wrapping. */
import type { UiMessage } from '@tiffin/core';
import { decodeEntities } from './entities';
import { openSubtitles, visibleText } from './subtitle-edit';

export interface Cue {
	start: number;
	end: number;
	text: string;
}

/** Cues from SRT or WebVTT text, sorted by start time, with the words that players show. `log` hears of text that's missing. */
export function parseSubtitles(text: string, log?: (message: UiMessage) => void): Cue[] {
	const { cues, lost } = openSubtitles(text, Infinity);
	if (lost) log?.(lost);
	return cues.flatMap((cue) => {
		const shown = visibleText(cue);
		// SRT has no codes of its own, but files made from web pages often have those of HTML.
		const words = (cue.coded ? shown : decodeEntities(shown)).trim();
		return words && cue.end > cue.start ? [{ start: cue.start / 1000, end: cue.end / 1000, text: words }] : [];
	});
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
