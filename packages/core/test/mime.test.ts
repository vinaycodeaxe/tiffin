import { describe, expect, it } from 'vitest';
import { accepts, kindOf, overlaps, renameFile, sniffMime, uniqueNames } from '../src/mime';
import { formatBytes, formatDuration } from '../src/format';
import { formatPageRanges, parsePageRanges } from '../src/page-ranges';
import { detectDevice, engineOf } from '../src/device';
import { detectPlatform } from '../src/platform';

const bytes = (...xs: (number | string)[]) =>
	new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));

describe('sniffMime', () => {
	it('detects binary formats by magic bytes regardless of name', () => {
		expect(sniffMime(bytes('%PDF-1.7'), 'evil.png')).toBe('application/pdf');
		expect(sniffMime(bytes(0x89, 'PNG', 0x0d, 0x0a), 'x.jpg')).toBe('image/png');
		expect(sniffMime(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
		expect(sniffMime(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('image/webp');
		expect(sniffMime(bytes(0, 0, 0, 0x18, 'ftypheic'))).toBe('image/heic');
		expect(sniffMime(bytes(0, 0, 0, 0x18, 'ftypavif'))).toBe('image/avif');
		expect(sniffMime(bytes(0, 0, 0, 0x18, 'ftypisom'))).toBe('video/mp4');
		expect(sniffMime(bytes('PK', 3, 4))).toBe('application/zip');
		expect(sniffMime(bytes('PK', 3, 4), 'sheet.xlsx')).toContain('spreadsheetml');
		expect(sniffMime(bytes('PK', 3, 4), 'deck.pptx')).toContain('presentationml');
		expect(sniffMime(bytes(0, 0, 0, 0x18, 'ftypM4A '), 'tone.m4r')).toBe('audio/mp4');
		expect(sniffMime(bytes('age-encryption.org/v1\n'))).toBe('application/x-age-encrypted');
	});

	it('detects Office documents: OpenDocument by content, OOXML and legacy binary by extension', () => {
		const odt = bytes('PK', 3, 4, ...new Array(26).fill(0), 'mimetypeapplication/vnd.oasis.opendocument.textPK');
		expect(sniffMime(odt, 'renamed.zip')).toBe('application/vnd.oasis.opendocument.text');
		expect(sniffMime(bytes('PK', 3, 4), 'deck.pptx')).toBe(
			'application/vnd.openxmlformats-officedocument.presentationml.presentation'
		);
		expect(sniffMime(bytes('PK', 3, 4), 'old.doc')).toBe('application/zip');
		for (const name of ['app.apk', 'App.XAPK', 'app.apks', 'app.apkm']) expect(sniffMime(bytes('PK', 3, 4), name)).toBe('application/vnd.android.package-archive');
		const cfb = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
		expect(sniffMime(cfb, 'letter.doc')).toBe('application/msword');
		expect(sniffMime(cfb, 'budget.XLS')).toBe('application/vnd.ms-excel');
		expect(sniffMime(cfb, 'talk.pps')).toBe('application/vnd.ms-powerpoint');
		// Password-protected OOXML files are compound files too.
		expect(sniffMime(cfb, 'locked.docx')).toContain('wordprocessingml');
		expect(sniffMime(cfb, 'mail.msg')).toBe('application/vnd.ms-outlook');
		expect(sniffMime(cfb, 'Thumbs.db')).toBe('application/octet-stream');
		expect(sniffMime(bytes('{\\rtf1\\ansi'), 'notes.txt')).toBe('application/rtf');
		expect(kindOf('application/msword')).toBe('document');
		expect(kindOf('application/vnd.oasis.opendocument.spreadsheet')).toBe('data');
		expect(kindOf('application/vnd.ms-excel')).toBe('data');
	});

	it('handles text formats', () => {
		expect(sniffMime(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBe('image/svg+xml');
		expect(sniffMime(bytes('a,b\n1,2\n'), 'data.csv')).toBe('text/csv');
		expect(sniffMime(bytes('{"a":1}'))).toBe('application/json');
		expect(sniffMime(bytes('hello world'))).toBe('text/plain');
		expect(sniffMime(bytes(0, 1, 2, 3, 0))).toBe('application/octet-stream');
	});

	it('detects databases, Parquet, email, contacts and calendars', () => {
		expect(sniffMime(bytes('SQLite format 3', 0), 'backup.bin')).toBe('application/vnd.sqlite3');
		expect(sniffMime(bytes(0x37, 0x7f, 0x06, 0x82, 0, 0x2d), 'app.db-wal')).toBe('application/vnd.sqlite3');
		expect(sniffMime(bytes('PAR1', 0x15), 'part-0001')).toBe('application/vnd.apache.parquet');
		expect(sniffMime(bytes('Return-Path: <a@example.com>\r\n'), 'mail.eml')).toBe('message/rfc822');
		expect(sniffMime(bytes('BEGIN:VCARD\r\n'))).toBe('text/vcard');
		expect(sniffMime(bytes('BEGIN:VCALENDAR\r\n'), 'invite.ics')).toBe('text/calendar');
		// An encrypted database has no signature. Its name still leads to the tool that can say so.
		expect(sniffMime(bytes(0x9c, 0x11, 0xe7, 0), 'msgstore.db')).toBe('application/vnd.sqlite3');
	});
});

describe('mime helpers', () => {
	it('matches wildcards', () => {
		expect(accepts(['image/*'], 'image/heic')).toBe(true);
		expect(accepts(['application/pdf'], 'image/png')).toBe(false);
		expect(accepts(['*/*'], 'x/y')).toBe(true);
		expect(overlaps(['image/png'], ['image/*'])).toBe(true);
		expect(overlaps(['application/pdf'], ['image/*'])).toBe(false);
	});

	it('renames and de-duplicates', () => {
		expect(renameFile('scan.heic', { ext: 'jpg' })).toBe('scan.jpg');
		expect(renameFile('a.pdf', { suffix: 'small' })).toBe('a-small.pdf');
		const blob = new Blob(['x']);
		const unique = (...names: string[]) =>
			uniqueNames(names.map((name) => ({ name, type: 'application/pdf', blob }))).map((f) => f.name);
		expect(unique('a.pdf', 'A.pdf', 'b.pdf')).toEqual(['a.pdf', 'A (2).pdf', 'b.pdf']);
		// A name that another file has isn't given out, whether it comes before or after.
		expect(unique('a.pdf', 'a (2).pdf', 'a.pdf', 'a.pdf')).toEqual(['a.pdf', 'a (2).pdf', 'a (3).pdf', 'a (4).pdf']);
		expect(unique('a.pdf', 'a.pdf', 'A (2).pdf')).toEqual(['a.pdf', 'a (3).pdf', 'A (2).pdf']);
	});
});

describe('format', () => {
	it('formats bytes', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(1536)).toBe('1.5 KB');
		expect(formatBytes(18 * 1024 * 1024)).toBe('18 MB');
		expect(formatBytes(-1)).toBe('—');
	});

	it('formats durations, and never has 60 left over', () => {
		expect([0, 999.4, 999.6, 9949, 9960, 59_400, 59_700, 60_000, 479_700, 3_599_700, 7_260_000].map(formatDuration)).toEqual([
			'0 ms', '999 ms', '1.0 s', '9.9 s', '10 s', '59 s', '1 min', '1 min', '8 min', '1 h 0 min', '2 h 1 min'
		]);
	});
	it('parses page ranges', () => {
		expect(parsePageRanges('1-3, 5', 10)).toEqual([0, 1, 2, 4]);
		expect(parsePageRanges('8-', 10)).toEqual([7, 8, 9]);
		expect(parsePageRanges('3-', 2)).toEqual([]);
		expect(parsePageRanges('3-1', 5)).toEqual([2, 1, 0]);
		expect(parsePageRanges('odd', 5)).toEqual([0, 2, 4]);
		expect(parsePageRanges('', 3)).toEqual([0, 1, 2]);
		expect(parsePageRanges('2, 2, 99', 3)).toEqual([1]);
		expect(parsePageRanges('99999999999999999-2,1-99999999999999999', 3)).toEqual([2, 1, 0]);
		expect(() => parsePageRanges('abc', 3)).toThrow(/page range/);
		expect(formatPageRanges([6, 1, 4, 5, 5, 9])).toBe('2, 5-7, 10');
		expect(formatPageRanges([])).toBe('');
	});
});

describe('device', () => {
	it('detects platforms including iPadOS', () => {
		expect(detectPlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)' })).toBe('ios');
		expect(detectPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 })).toBe('ios');
		expect(detectPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 15)' })).toBe('android');
		expect(detectPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 })).toBe('desktop');
	});

	it('knows whose engine a browser has', () => {
		const engines = {
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0': 'chromium',
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36': 'chromium',
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15': 'webkit',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0.0.0 Mobile/15E148 Safari/604.1': 'webkit',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/162.0 Mobile/15E148 Safari/605.1.15': 'webkit',
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0': 'gecko'
		};
		expect(Object.keys(engines).map((userAgent) => engineOf({ userAgent }))).toEqual(Object.values(engines));
	});

	it('keeps iPhone budgets well under the tab kill limit', () => {
		const d = detectDevice({ userAgent: 'iPhone', hardwareConcurrency: 6 }, {});
		expect(d.memoryBudget).toBeLessThanOrEqual(700 * 1024 * 1024);
		expect(d.poolSize).toBe(2);
		expect(d.threads).toBe(false);
	});

	it('lets a good computer do two big tasks at once, and nothing else', () => {
		const tasks = (hardwareConcurrency?: number, deviceMemory?: number, userAgent = 'Macintosh') =>
			detectDevice({ userAgent, hardwareConcurrency, deviceMemory }, {}).bigTasks;
		expect([tasks(8, 8), tasks(16, 32), tasks(8)]).toEqual([2, 2, 2]);
		expect([tasks(8, 4), tasks(4, 8), tasks(), tasks(8, 8, 'Android'), tasks(8, undefined, 'iPhone')]).toEqual([1, 1, 1, 1, 1]);
	});
});
