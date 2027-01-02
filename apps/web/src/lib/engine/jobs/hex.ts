// Looks through a whole file for the hex editor. Nothing is kept: each job gets the file as it is now.
import { compare as compareBlobs, realign as realignBlobs } from '@tiffin/tools/lib/hex-compare';
import { blobPages } from '@tiffin/tools/lib/file-pages';
import { fileParts } from '@tiffin/tools/lib/file-parts';
import { randomness as measure } from '@tiffin/tools/lib/hex-randomness';
import { search as searchAll, searchFrom, type Query } from '@tiffin/tools/lib/hex-search';
import { strings as findStrings } from '@tiffin/tools/lib/hex-strings';
import type { WorkContext } from '../work.js';

export const search = ({ blob, query }: { blob: Blob; query: Query }, ctx: WorkContext) =>
	searchAll(blob, query, (done) => ctx.progress(done));

export const next = (
	{ blob, query, start, back }: { blob: Blob; query: Query; start: number; back: boolean },
	ctx: WorkContext
) => searchFrom(blob, query, start, back, (done) => ctx.progress(done));

export const strings = ({ blob, least }: { blob: Blob; least: number }, ctx: WorkContext) =>
	findStrings(blob, least, (done) => ctx.progress(done));

export const randomness = ({ blob }: { blob: Blob }, ctx: WorkContext) =>
	measure(blob, (done) => ctx.progress(done));

export const parts = ({ blob }: { blob: Blob }, ctx: WorkContext) =>
	fileParts(blob, blobPages(blob), (done) => ctx.progress(done));

export const compare = (
	{ first, second, shift }: { first: Blob; second: Blob; shift: number },
	ctx: WorkContext
) => compareBlobs(first, second, shift, (done) => ctx.progress(done));

export const realign = ({
	first,
	second,
	shift,
	after
}: {
	first: Blob;
	second: Blob;
	shift: number;
	after: number;
}) => realignBlobs(first, second, shift, after);
