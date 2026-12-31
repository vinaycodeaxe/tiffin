import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { parseSubtitles } from '../src/lib/subtitles';
import {
	changeRate, decodeSubtitles, findIssues, fixOverlaps, matchEnds, mergeCues, newCue, openSubtitles, readStamp, SAMPLE_SRT, saveSubtitles,
	shiftCues, showingAt, splitCue, stamp, visibleText, type EditCue
} from '../src/lib/subtitle-edit';

const cue = (id: number, start: number, end: number, text = `line ${id}`): EditCue => ({ id, start, end, text });
const times = (cues: EditCue[]) => cues.map((c) => [c.start, c.end]);
const open = (text: string) => {
	const file = openSubtitles(text);
	return { ...file, notes: file.notes.map((n) => renderMessage(n)) };
};

describe('reading odd subtitle files', () => {
	it('reads SRT with tags kept, Windows line ends and a byte-order mark', () => {
		const file = open('\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Namaste</i> & welcome\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nTwo\r\nrows\r\n');
		expect(file).toMatchObject({ format: 'srt', notes: [] });
		expect(file.cues).toEqual([{ id: 1, start: 1000, end: 2500, text: '<i>Namaste</i> & welcome' }, { id: 2, start: 3000, end: 4000, text: 'Two\nrows' }]);
	});

	it('copes with missing blank lines, missing numbers, loose times and blank lines inside the text', () => {
		const file = open(
			['1', '0:1:2,5 --> 0:1:4.25', 'No gap after me', '2', '00:01:05,000 -> 00:01:06,000', 'Then a gap', '', 'inside', '', '01:07.000 --> 01:08', 'No number', '', '4', '00:01:09:500 --> 00:01:10:000', '42'].join('\n')
		);
		expect(times(file.cues)).toEqual([[62_500, 64_250], [65_000, 66_000], [67_000, 68_000], [69_500, 70_000]]);
		expect(file.cues.map((c) => c.text)).toEqual(['No gap after me', 'Then a gap\ninside', 'No number', '42']);
	});

	it('reads files whose line ends were doubled, without taking numbers for text', () => {
		const plain = '1\n00:00:01,000 --> 00:00:02,000\nTwo\nrows\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n\n3\nsoon --> later\nLost\n';
		for (const doubled of ['\r\r\n', '\n\n']) {
			const file = open(plain.replaceAll('\n', doubled));
			expect(file.cues).toEqual(open(plain).cues);
			expect(file.cues.map((c) => c.text)).toEqual(['Two\nrows', 'Bye']);
			expect(file.notes).toEqual(['1 time(s) could not be read, so that text was left out. The first is on line 21 of the file.']);
		}
	});

	it('keeps broken timings for fixing, sorts by time and reports times it cannot read', () => {
		const file = open('1\n00:00:05,000 --> 00:00:04,000\nBackwards\n\n2\n00:00:01,000 --> 00:00:02,000\nEarly\n\n3\nsoon --> later\nLost\n\n4\n00:00:08,000 --> 00:00:09,000\n\n');
		expect(file.cues.map((c) => c.text)).toEqual(['Early', 'Backwards', '']);
		expect(file.notes).toEqual([
			'1 time(s) could not be read, so that text was left out. The first is on line 10 of the file.',
			'Some lines were out of order. They are now sorted by time.'
		]);
		expect([...findIssues(file.cues).entries()]).toEqual([[1, ['reversed']], [3, ['empty']]]);
	});

	it('keeps WebVTT styles, settings and names apart from the text', () => {
		const file = open('WEBVTT - my film\nKind: captions\n\nSTYLE\n::cue { color: red }\n\nNOTE by hand\n\nintro\n00:01.500 --> 00:03.000 align:start position:10%\nTom &amp; Jerry &lt;3\n\nNOTE later\n\n00:04.000 --> 00:05.000\n- A\n- B\n');
		expect(file.format).toBe('vtt');
		expect(file.header).toBe('STYLE\n::cue { color: red }\n\nNOTE by hand');
		expect(file.cues).toEqual([{ id: 1, start: 1500, end: 3000, text: 'Tom & Jerry <3', settings: 'align:start position:10%', name: 'intro', coded: true }, { id: 2, start: 4000, end: 5000, text: '- A\n- B', coded: true }]);
		expect(file.notes).toEqual(['Comments between the subtitles are not kept.']);
	});

	it('knows a time by what it is, and an arrow, a number or a new file by where it stands', () => {
		const next = '00:00:03,000 --> 00:00:04,000\nBye\n';
		const joined = ['Hello', 'Bye'].map((text, i) => `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000\n\n00:0${i * 2 + 1}.000 --> 00:0${i * 2 + 2}.000\n${text}\n\n`).join('\ufeff');
		for (const [file, first] of [
			[`1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n\n${next}`], [`1 00:00:01,000 --> 00:00:02,000\nHello\n\n${next}`], [`00:00:01.0000000 --> 00:00:02.0000000\nHello\n\n${next}\n3\n`], [`\u200e00:00:01,000 --> \u202b00:00:02,000\nHello\n\n${next}`],
			[joined], [`\nWEBVTT\n\nNOTE by hand\n00:01.000 --> 00:02.000\nHello\n\n${next}`],
			...['1\n', 'WEBVTT\n\n'].map((start) => [`${start}00:00:01,000 --> 00:00:02,000\nClick File --> Save as\n\nthen A --> B\n\n${next}`, 'Click File --> Save as\nthen A --> B'])
		] as [string, string?][]) {
			const { cues, notes } = open(file);
			expect([times(cues), cues.map((c) => c.text), notes], file).toEqual([[[1000, 2000], [3000, 4000]], [first ?? 'Hello', 'Bye'], []]);
		}
		// A time that can't be read is no text.
		for (const time of ['00:00:0l,000 --> 00:00:07,000', '00.00.05.000 --> 00.00.07.000', '00:00:05.000 --> 7.5'])
			expect(open(`${next}\n${time}\nLost\n`), time).toMatchObject({ cues: [{ text: 'Bye' }], notes: [expect.stringMatching(/^1 time.*line 4 of/)] });
		// But a ratio, a score or a year is one, unless the file has short times itself.
		for (const row of ['16:9 -> 9:16', '1:0 --> 2:0', '1: Open --> 2: Save', '1.2.3 --> 1.3.0', '10.0.0.1 --> 10.0.0.2', '1:02:03 --> 1:05:00']) expect(open(`${next.trim()}\n${row}\nand more\n`), row).toMatchObject({ cues: [{ text: `Bye\n${row}\nand more` }], notes: [] });
		for (const start of ['', '11\n']) expect(open(`${start}${next}\n2024\n\n00:00:05,000 --> 00:00:06,000\nThe end\n\n1999\n`).cues.map((c) => c.text)).toEqual(['Bye\n2024', 'The end\n1999']);
		expect(times(open('0:03 --> 0:04\nHello\n0:05 --> 0:06\nBye').cues)).toEqual([[3000, 4000], [5000, 6000]]);
		expect(open('1\n0:01.500 --> 0:02.000\nHello\n2\n0:03 --> 0:04\nBye').cues.map((c) => c.text)).toEqual(['Hello', 'Bye']);
		// Numbers don't always start at 1.
		for (const first of [0, 501]) expect(open(`${first}\n\n00:00:01,000 --> 00:00:02,000\nHello\n\n${first + 1}\n\n${next}`).cues.map((c) => c.text)).toEqual(['Hello', 'Bye']);
	});

	it('finds nothing in text that is not subtitles', () => {
		expect(open('Just a note.\nNothing timed.').cues).toEqual([]);
		expect(open('').cues).toEqual([]);
	});

	it('works out the text encoding, and says when it is guessing', () => {
		const utf16 = (big: boolean) => Uint8Array.from([...'1\n00:01 --> 00:02\nहैलो'].flatMap((ch) => [ch.charCodeAt(0) & 255, ch.charCodeAt(0) >> 8]).flatMap((v, i, all) => (big ? all[i ^ 1]! : v)));
		expect(decodeSubtitles(new TextEncoder().encode('नमस्ते'))).toEqual({ text: 'नमस्ते', encoding: 'utf-8', sure: true });
		expect(decodeSubtitles(utf16(false)).text).toContain('हैलो');
		expect(decodeSubtitles(utf16(true))).toMatchObject({ encoding: 'utf-16be', sure: true });
		expect(decodeSubtitles(Uint8Array.from([0xff, 0xfe, 0x41, 0]))).toMatchObject({ text: 'A', sure: true });
		// One damaged character among many good ones, or a file that ends in the middle of one.
		const bytes = new TextEncoder().encode('नमस्ते दोस्त');
		expect(decodeSubtitles(Uint8Array.from([...bytes, 0x92]))).toEqual({ text: 'नमस्ते दोस्त\ufffd', encoding: 'utf-8', sure: false });
		expect(decodeSubtitles(bytes.slice(0, -1))).toMatchObject({ text: 'नमस्ते दोस्\ufffd', encoding: 'utf-8', sure: false });
		expect(decodeSubtitles(Uint8Array.from([0x44, 0x6f, 0x6e, 0x92, 0x74])).text).toBe('Don’t');
		const russian = Uint8Array.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
		expect(decodeSubtitles(russian)).toMatchObject({ encoding: 'windows-1252', sure: false });
		expect(decodeSubtitles(russian, 'windows-1251').text).toBe('Привет');
	});
});

describe('a WebVTT file saved again', () => {
	afterEach(() => vi.unstubAllGlobals());
	const vtt = (text: string) => `WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n${text}\n`;
	/** What the editor lists, and the text in the saved file. */
	const again = (text: string) => {
		const { cues } = open(vtt(text));
		return [visibleText(cues[0]!), saveSubtitles(cues, 'vtt').split('.000\n')[1]!.slice(0, -1)];
	};

	it('reads the same to viewers, whatever is written as a code', () => {
		expect(again('Use the &lt;b&gt; <b>tag</b>, not &lt;00:00:02.000&gt;')).toEqual(['Use the <b> tag, not <00:00:02.000>', 'Use the &lt;b&gt; <b>tag</b>, not &lt;00:00:02.000&gt;']);
		expect(again('Write &amp;lt;b&amp;gt; for it')).toEqual(['Write &lt;b&gt; for it', 'Write &amp;lt;b&amp;gt; for it']);
		expect(again('Don&apos;t wait&hellip; It&#8217;s &#x1F35B; &#150; &#xD800;')).toEqual(["Don't wait… It’s 🍛 – \ufffd", "Don't wait… It’s 🍛 – \ufffd"]);
		expect(again('<v A &gt; B>AT&T</v> <em>and</em> R&amp;B')).toEqual(['AT&T and R&B', '<v A &gt; B>AT&amp;T</v> and R&amp;B']);
		expect(again('Up here\n&nbsp;')[1]).toBe('Up here\n&nbsp;');
	});

	it('keeps words in braces, which only SRT players take for codes', () => {
		for (const words of ['Type {\\bf hello} to make it bold', 'printf("{\\n}")']) expect(again(words)).toEqual([words, words]);
		const { cues } = open(vtt('{\\an8}Up'));
		expect(visibleText(cues[0]!)).toBe('Up');
		expect(saveSubtitles(cues, 'vtt')).toContain('00:00:04.000 line:0\nUp\n');
		const srt = cue(1, 0, 1000, '{\\i1}Hello{\\i0}');
		expect(visibleText(srt)).toBe('Hello');
		expect(saveSubtitles([srt], 'vtt')).toContain('00:00:01.000\nHello\n');
	});

	it('asks the browser for the names it does not know', () => {
		const names: Record<string, string> = { '&eacute;': 'é', '&notit;': '¬it;' };
		vi.stubGlobal('VTTCue', class {
			constructor(_start: number, _end: number, readonly text: string) {}
			getCueAsHTML = () => ({ textContent: names[this.text] ?? this.text });
		});
		expect(again('Caf&eacute; &notit; &constructor;')[1]).toBe('Café ¬it; &amp;constructor;');
	});

	it('keeps the names that its styles refer to, each on one line', () => {
		const source = 'WEBVTT\n\nSTYLE\n::cue(#intro) { color: red }\n\nintro\n00:00:01.000 --> 00:00:02.000 line:0\nHi there\n\n7\n00:00:03.000 --> 00:00:04.000\nBye\n';
		const { cues, header } = open(source);
		expect(saveSubtitles(cues, 'vtt', header)).toBe(source);
		expect(saveSubtitles(splitCue(cues[0]!, 9), 'vtt').match(/intro/g)).toHaveLength(1);
		expect(saveSubtitles(cues, 'srt')).not.toContain('intro');
		expect(open('WEBVTT\n00:01.000 --> 00:02.000\n00:02.000 --> 00:03.000\nHi\n').cues.map((c) => c.name)).toEqual([undefined, undefined]);
	});

	it('moves the times of single words with their line', () => {
		const { cues } = open(vtt('One <00:02.000>two <00:00:03.250>three'));
		expect(shiftCues(cues, 1500)[0]!.text).toBe('One <00:00:03.500>two <00:00:04.750>three');
		expect(changeRate(cues, 25, 50)[0]!.text).toBe('One <00:00:01.000>two <00:00:01.625>three');
	});
});

describe('writing subtitles', () => {
	it('round-trips both formats, readable by the tool that burns them in', () => {
		for (const format of ['srt', 'vtt'] as const) {
			const cues = [cue(1, 1000, 2500, 'Tom & Jerry <3'), cue(2, 3_723_004, 3_724_000, '<i>Two</i>\nrows')];
			const text = saveSubtitles(cues, format);
			expect(open(text)).toMatchObject({ format, cues });
			expect(parseSubtitles(text).map((c) => c.start)).toEqual([1, 3723.004]);
		}
		expect(saveSubtitles([cue(1, 3_723_004, 3_724_000, 'Hi')], 'srt')).toBe('1\n01:02:03,004 --> 01:02:04,000\nHi\n');
	});

	it('converts what the other format cannot hold, keeps the header, and never lets text pose as a time', () => {
		const srt = [cue(1, 0, 1000, '{\\an8}<font color="red">Top</font> a --> b')];
		expect(saveSubtitles(srt, 'vtt', 'STYLE\n::cue { color: red }')).toBe('WEBVTT\n\nSTYLE\n::cue { color: red }\n\n00:00:00.000 --> 00:00:01.000 line:0\nTop a --&gt; b\n');
		const vtt = [{ ...cue(1, 0, 1000, '<v Asha>Hello</v> <c.big><b>there</b></c> a --> b ---> c'), settings: 'line:0' }];
		expect(saveSubtitles(vtt, 'srt')).toBe('1\n00:00:00,000 --> 00:00:01,000\nHello <b>there</b> a -> b -> c\n');
	});

	it('writes the tags of SRT players in small letters for WebVTT, and what is no tag as text', () => {
		const srt = [cue(1, 0, 1000, '<I>Hello</I> <laughs> &amp; <3>')];
		expect(saveSubtitles(srt, 'vtt')).toContain('\n<i>Hello</i> &lt;laughs&gt; &amp;amp; &lt;3&gt;\n');
		expect(saveSubtitles(srt, 'srt')).toContain('\n<I>Hello</I> <laughs> &amp; <3>\n');
	});

	it('stays quick with one very long line', () => {
		const spaces = ' '.repeat(60_000);
		const texts = [`a${spaces}b`, `00:00:03,000 --> ${spaces}x`, '<'.repeat(60_000), '{\\'.repeat(60_000), '<i '.repeat(60_000)];
		const started = performance.now();
		for (const text of texts) {
			const { cues } = open(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`);
			findIssues(cues);
			saveSubtitles(cues, 'vtt');
			saveSubtitles(cues, 'srt');
		}
		expect(performance.now() - started).toBeLessThan(2000);
	});

	it('sorts, renumbers and leaves out empty lines', () => {
		expect(saveSubtitles([cue(9, 5000, 6000), cue(3, 1000, 2000), cue(4, 3000, 4000, '  ')], 'srt')).toMatch(/^1\n00:00:01,000[^]*\n\n2\n00:00:05,000 --> 00:00:06,000\nline 9\n$/);
	});

	it('reads times as typed', () => {
		expect(['00:01:23,456', '1:23.4', '83.5', '1:02:03', '7', '0:00'].map(readStamp)).toEqual([83_456, 83_400, 83_500, 3_723_000, 7000, 0]);
		expect(['', 'soon', '1:75', '1:99:00', '-1', '1:2:3:4', '1,2,3'].map(readStamp)).toEqual(Array(7).fill(null));
		expect(readStamp(stamp(3_599_999))).toBe(3_599_999);
	});
});

describe('repairing timing', () => {
	const film = [cue(1, 1000, 2000), cue(2, 3000, 4000), cue(3, 5000, 6000)];

	it('shifts everything or everything from one line on, never before zero', () => {
		expect(times(shiftCues(film, -1000))).toEqual([[0, 1000], [2000, 3000], [4000, 5000]]);
		expect(times(shiftCues(film, 500, 1))).toEqual([[1000, 2000], [3500, 4500], [5500, 6500]]);
		expect(() => shiftCues(film, -1001)).toThrow(/up to 1 seconds/);
		expect(times(shiftCues(film, -2500, 2))).toEqual([[1000, 2000], [2500, 3500], [3000, 4000]]);
	});

	it('stretches between two known times and between frame rates', () => {
		expect(times(matchEnds(film, 2000, 10_000))).toEqual([[2000, 4000], [6000, 8000], [10_000, 12_000]]);
		expect(() => matchEnds(film, 5000, 5000)).toThrow(/after the first/);
		expect(() => matchEnds([film[0]!], 0, 9)).toThrow(/two lines/);
		expect(changeRate([cue(1, 3_600_000, 3_602_000)], 25, 23.976)[0]).toMatchObject({ start: 3_753_754, end: 3_755_839 });
	});

	it('ends lines where the next begins and joins those that start together', () => {
		const messy = [cue(1, 0, 5000), cue(2, 2000, 4000), cue(3, 2100, 6000), cue(4, 6000, 7000)];
		const { cues, ...counts } = fixOverlaps(messy);
		expect(times(cues)).toEqual([[0, 2000], [2000, 6000], [6000, 7000]]);
		expect(cues[1]!.text).toBe('line 2\nline 3');
		expect(counts).toEqual({ trimmed: 1, merged: 1 });
		expect(messy[0]!.end).toBe(5000);
		expect(findIssues(cues).size).toBe(0);
	});

	it('splits at the caret or the best natural break, sharing the time by length', () => {
		const long = cue(1, 0, 10_000, 'Short start. And then a rather longer second sentence.');
		expect(splitCue(long, 2)).toEqual([{ id: 1, start: 0, end: 2222, text: 'Short start.' }, { id: 2, start: 2222, end: 10_000, text: 'And then a rather longer second sentence.' }]);
		expect(splitCue(long, 2, 21).map((c) => c.text)).toEqual(['Short start. And then', 'a rather longer second sentence.']);
		expect(splitCue(cue(1, 0, 1000, 'one\ntwo three four'), 2).map((c) => c.text)).toEqual(['one', 'two three four']);
		expect(splitCue(cue(1, 0, 1000, '你好世界😀😀'), 2).map((c) => c.text)).toEqual(['你好世界', '😀😀']);
		expect(() => splitCue(cue(1, 0, 1000, 'a'), 2)).toThrow(/too little/);
	});

	it('splits a line with a very long gap at once', () => {
		const started = performance.now();
		expect(splitCue(cue(1, 0, 1000, `0${' '.repeat(80_000)}:`), 2).map((c) => c.text)).toEqual(['0', ':']);
		expect(performance.now() - started).toBeLessThan(1000);
	});

	it('merges neighbours onto two rows, or one when they already have several', () => {
		expect(mergeCues(cue(1, 0, 1000, 'A'), cue(2, 1500, 2500, 'B'))).toEqual({ id: 1, start: 0, end: 2500, text: 'A\nB' });
		expect(mergeCues(cue(1, 0, 1000, 'A\nB'), cue(2, 1500, 2500, 'C')).text).toBe('A\nB C');
	});

	it('adds a line in free time, never on top of one that is showing', () => {
		const cues = [cue(1, 0, 1000), cue(2, 900, 2000), cue(3, 3000, 4000)];
		const added = (ms: number) => times([newCue(cues, ms, 9)])[0];
		expect(added(950)).toEqual([2000, 3000]);
		expect(added(2200)).toEqual([2200, 3000]);
		expect(added(2800)).toEqual([2800, 3300]);
		expect(added(9000)).toEqual([9000, 11_000]);
		expect(times([newCue([], 0, 1)])).toEqual([[0, 2000]]);
	});

	it('shows overlapping lines together', () => {
		expect(showingAt([cue(1, 0, 3000), cue(2, 1000, 2000)], 1500).map((c) => c.id)).toEqual([1, 2]);
		expect(showingAt([cue(1, 0, 3000)], 3000)).toEqual([]);
	});

	it('comes with a sample whose faults it finds and can fix', () => {
		const { cues } = open(SAMPLE_SRT);
		expect([...findIssues(cues).values()].flat()).toEqual(['overlap', 'short']);
		expect(findIssues(fixOverlaps(cues).cues).size).toBe(1);
	});
});
