import { describe, expect, it } from 'vitest';
import { cueAt, isSubtitleFile, parseSubtitles, wrapText } from '../src/lib/subtitles';

const SRT = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Namaste</i> &amp; welcome\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\nSecond line\r\nwraps here\r\n\r\n';
const VTT = `WEBVTT

NOTE made by hand

intro
00:01.500 --> 00:03.000 align:start position:10%
<v Asha>Hello</v>

00:05.000 --> 00:04.000
Ends before it starts
`;

describe('subtitles', () => {
	it('reads SRT with tags, entities and Windows line ends', () => {
		expect(parseSubtitles(SRT)).toEqual([
			{ start: 1, end: 2.5, text: 'Namaste & welcome' },
			{ start: 2, end: 4, text: 'Second line\nwraps here' }
		]);
	});

	it('reads WebVTT with cue names, settings and short times, skipping broken cues', () => {
		expect(parseSubtitles(VTT)).toEqual([{ start: 1.5, end: 3, text: 'Hello' }]);
	});

	it('shows codes as their characters, and words in braces unless they are codes of SRT players', () => {
		const words = (start: string, text: string) => parseSubtitles(`${start}00:00:01.000 --> 00:00:02.000\n${text}\n`).map((cue) => cue.text);
		for (const start of ['WEBVTT\n\n', '1\n']) expect(words(start, 'Caf&eacute;, wait&hellip; it&#8217;s &lt;b&gt; &amp;amp; R&D')).toEqual(['Café, wait… it’s <b> &amp; R&D']);
		expect(words('WEBVTT\n\n', '{\\an8}Type {\\bf hello} in C:{\\temp}')).toEqual(['Type {\\bf hello} in C:{\\temp}']);
		expect(words('1\n', '{\\an8}{\\i1}Up{\\i0} {here}')).toEqual(['Up {here}']);
		// A blank line inside the text doesn't end it.
		expect(words('1\n', 'One\n\nTwo')).toEqual(['One\nTwo']);
	});

	it('says when it has to leave text out', () => {
		const heard: unknown[] = [];
		parseSubtitles(`${SRT}3\n00:00:0l,000 --> 00:00:07,000\nLost\n`, (message) => heard.push(message));
		expect(heard).toHaveLength(1);
	});

	it('finds what shows at a time, stacking overlaps', () => {
		const cues = parseSubtitles(SRT);
		expect(cueAt(cues, 0.5)).toBe('');
		expect(cueAt(cues, 1.2)).toBe('Namaste & welcome');
		expect(cueAt(cues, 2.2)).toBe('Namaste & welcome\nSecond line\nwraps here');
		expect(cueAt(cues, 4)).toBe('');
	});

	it('wraps to a width, keeping line breaks and splitting long words', () => {
		const len = (s: string) => s.length;
		expect(wrapText('the quick brown fox', 10, len)).toEqual(['the quick', 'brown fox']);
		expect(wrapText('one\ntwo three', 20, len)).toEqual(['one', 'two three']);
		expect(wrapText('abcdefghijkl', 5, len)).toEqual(['abcde', 'fghij', 'kl']);
	});

	it('recognises subtitle files by type or name', () => {
		expect(isSubtitleFile({ name: 'a.srt', type: '' })).toBe(true);
		expect(isSubtitleFile({ name: 'a', type: 'text/vtt' })).toBe(true);
		expect(isSubtitleFile({ name: 'a.txt', type: 'text/plain' })).toBe(false);
	});
});
