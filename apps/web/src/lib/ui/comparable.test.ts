import { OFFICE_TYPES } from '@tiffin/core';
import { expect, it } from 'vitest';
import { comparable } from './comparable';

const { docx, odt, xlsx } = OFFICE_TYPES;
const pdf = 'application/pdf';
const zip = 'application/zip';

it.each([
	[['image/heic'], ['image/jpeg']],
	[['video/quicktime'], ['video/mp4']],
	[['audio/wav'], ['audio/mpeg']],
	[[pdf, pdf], [pdf]],
	[[docx], [odt]],
	[['application/json'], ['application/json']],
	[['text/plain', 'image/png'], [zip]],
	// Subtitles that went into their video.
	[['video/mp4', 'application/x-subrip'], ['video/mp4']]
])('compares the sizes of %j and %j', (before, after) => {
	expect(comparable(before, after)).toBe(true);
});

it.each([
	[['video/mp4'], ['text/plain', 'application/x-subrip']],
	[['video/mp4'], ['video/mp4', 'text/vtt']],
	[['video/mp4'], ['audio/mpeg']],
	[[pdf], ['image/png']],
	[['text/csv'], [xlsx]],
	[[zip], ['text/plain']]
])('doesn’t compare the sizes of %j and %j', (before, after) => {
	expect(comparable(before, after)).toBe(false);
});
