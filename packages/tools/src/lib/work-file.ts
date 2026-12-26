/**
 * Work that people save as a file or keep as a draft, and open again. Anyone may have made or changed such a file, so
 * each value is read for what it should be: the right kind, no longer than its form takes, and nothing else.
 */
import { phrase, ToolError } from '@tiffin/core';
import { base64ToBytes, bytesToBase64 } from './codec';
import { imageSizeFromHeader } from './imagesize';

export type WorkKind = 'resume' | 'biodata';

const NAMES: Record<WorkKind, string> = { resume: 'Resume and CV maker', biodata: 'Marriage biodata maker' };
const VERSION = 1;
export const WORK_MB = 4;

/** Every photo is cut to this shape and size, 35 × 45 mm at about 450 dots per inch. */
export const PHOTO = { width: 630, height: 810 };
/** Characters of a photo's data URL. A JPEG of that size needs far fewer. */
const PHOTO_LENGTH = 1_500_000;
const JPEG = 'data:image/jpeg;base64,';

/** Text without control characters, and without those that only change its direction or can't be seen. */
export function tidy(text: string): string {
	return text
		.normalize('NFC')
		.replace(/\r\n?/g, '\n')
		.replace(/[\t\u2028\u2029]/g, ' ')
		.replace(/[^\P{Cc}\n]|[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/gu, '');
}

export const readText = (value: unknown, most: number): string =>
	typeof value === 'string' ? tidy(value.slice(0, most * 2)).slice(0, most) : '';

export const readChoice = <T extends string>(value: unknown, choices: readonly T[], usual: T): T =>
	choices.find((choice) => choice === value) ?? usual;

/** Items that are objects, up to a number of them. */
export const readList = <T>(value: unknown, most: number, read: (item: Record<string, unknown>) => T): T[] =>
	Array.isArray(value)
		? value.slice(0, most).flatMap((item: unknown) => (item && typeof item === 'object' && !Array.isArray(item) ? [read(item as Record<string, unknown>)] : []))
		: [];

export const photoUrl = (jpeg: Uint8Array) => JPEG + bytesToBase64(jpeg);
export const photoBytes = (src: string) => base64ToBytes(src.slice(JPEG.length));

/** A JPEG of the size this app makes, as a data URL. Anything else isn't a photo from here. */
export function readPhoto(value: unknown): string {
	if (typeof value !== 'string' || value.length > PHOTO_LENGTH || !value.startsWith(JPEG)) return '';
	try {
		const jpeg = photoBytes(value);
		const size = imageSizeFromHeader(jpeg);
		return size?.width === PHOTO.width && size.height === PHOTO.height ? photoUrl(jpeg) : '';
	} catch {
		return '';
	}
}

let serial = 0;
/** Tells sections and fields apart while they're edited. It isn't saved. */
export const newId = () => `i${++serial}`;

/** The work as a file's text. Ids are only for the screen. */
export function saveWork(kind: WorkKind, work: object): string {
	return JSON.stringify({ tiffin: kind, version: VERSION, work }, (key, value: unknown) => (key === 'id' ? undefined : value));
}

/** What a file says its work is. The tool's own reader checks each part of it. */
export function openWork(kind: WorkKind, text: string): Record<string, unknown> {
	const other = () => new ToolError('This file isn’t work saved here, or it’s damaged.', phrase('Choose a file you saved with “{tool}”.', { tool: phrase(NAMES[kind]) }));
	let file: unknown;
	try {
		file = JSON.parse(text);
	} catch {
		throw other();
	}
	if (!file || typeof file !== 'object' || Array.isArray(file)) throw other();
	const { tiffin, version, work } = file as Record<string, unknown>;
	const from = Object.keys(NAMES).find((name) => name === tiffin) as WorkKind | undefined;
	if (from && from !== kind) throw new ToolError(phrase('This file belongs to “{tool}”. Open it there.', { tool: phrase(NAMES[from]) }));
	if (!from || !work || typeof work !== 'object' || Array.isArray(work)) throw other();
	if (typeof version !== 'number' || version > VERSION) throw new ToolError('A newer version of Tiffin saved this file. Refresh this page and try again.');
	return work as Record<string, unknown>;
}
