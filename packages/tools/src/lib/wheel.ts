/** Spin the wheel: entries, their chances, the fair pick and where the wheel has to stop. */
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { randomIndex } from './draw';
import { segmenter } from './text';

export const MAX_ENTRIES = 200;
export const MAX_NAME = 80;
export const MAX_WEIGHT = 1000;

export interface Entry {
	/** Stays the same while other lines change: the name, and which of its repeats this is. */
	key: string;
	name: string;
	/** Chances, compared with the other entries. */
	weight: number;
}

/**
 * One entry per line. Repeats are entries of their own. `weights` has the typed chances by key. With a chance that
 * makes no sense the entries still come back, so there is a list to correct it in.
 */
export function wheelEntries(text: string, weights: Record<string, string> = {}): { entries: Entry[]; error: UiMessage } {
	const seen = new Map<string, number>();
	const names = text.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
	const fail = (error: UiMessage) => ({ entries: [], error });
	if (names.length > MAX_ENTRIES) return fail(phrase('Use up to {max} entries. There are {count}.', { max: MAX_ENTRIES, count: names.length }));
	const long = names.findIndex((name) => name.length > MAX_NAME);
	if (long >= 0) return fail(phrase('Entry {number} is too long. Use up to {max} characters.', { number: long + 1, max: MAX_NAME }));
	const entries: Entry[] = [];
	let error: UiMessage = '';
	for (const name of names) {
		const repeat = seen.get(name) ?? 0;
		seen.set(name, repeat + 1);
		const key = JSON.stringify([name, repeat]);
		const typed = weights[key]?.trim();
		const weight = typed ? Number(typed) : 1;
		const valid = Number.isInteger(weight) && weight >= 1 && weight <= MAX_WEIGHT;
		if (!valid) error ||= phrase('Chances for “{name}” must be a whole number from 1 to {max}.', { name, max: MAX_WEIGHT });
		entries.push({ key, name, weight: valid ? weight : 1 });
	}
	return { entries, error };
}

/** Every chance is equally likely, so an entry with 3 chances wins three times as often as one with 1. */
export function pickEntry(entries: Entry[], random = randomIndex): number {
	if (!entries.length) throw new ToolError('Add at least one entry.');
	let ticket = random(entries.reduce((n, e) => n + e.weight, 0));
	return entries.findIndex((e) => (ticket -= e.weight) < 0);
}

export interface Slice extends Entry {
	/** Share of the wheel from the top, clockwise, 0–1. */
	from: number;
	to: number;
	/** One of `TINTS`, never the same as a neighbour's. */
	tint: number;
}

export const TINTS = 5;

export function wheelSlices(entries: Entry[]): Slice[] {
	const total = entries.reduce((n, e) => n + e.weight, 0);
	let at = 0;
	return entries.map((e, i) => {
		const from = at / total;
		at += e.weight;
		// The last slice also touches the first.
		const tint = i && i === entries.length - 1 && i % TINTS === 0 ? 2 : i % TINTS;
		return { ...e, from, to: at / total, tint };
	});
}

/**
 * The turn, in degrees clockwise, that brings a slice under the pointer at the top after `spins` more full
 * turns. `within` (0–1) is where in the slice it stops: anywhere but on a line.
 */
export function stopAngle(slice: Pick<Slice, 'from' | 'to'>, current: number, spins: number, within: number): number {
	const target = 360 * (slice.from + (slice.to - slice.from) * (0.08 + 0.84 * within));
	const ahead = (((-target - current) % 360) + 360) % 360;
	return current + spins * 360 + ahead;
}

/** A slice of the unit circle as an SVG path, clockwise from the top. */
export function slicePath({ from, to }: Pick<Slice, 'from' | 'to'>, radius: number): string {
	const at = (share: number) => {
		const a = 2 * Math.PI * share;
		return `${(Math.sin(a) * radius).toFixed(3)} ${(-Math.cos(a) * radius).toFixed(3)}`;
	};
	const arc = `A${radius} ${radius} 0`;
	// A whole circle starts and ends at one point, which a single arc can't draw.
	if (to - from > 0.9999) return `M${at(0)}${arc} 0 1 ${at(0.5)}${arc} 0 1 ${at(0)}Z`;
	return `M0 0L${at(from)}${arc} ${to - from > 0.5 ? 1 : 0} 1 ${at(to)}Z`;
}

const LARGEST = 11;
const SMALLEST = 3.4;
/** Labels run from just inside the rim towards the middle, stopping short of the hub. */
const RIM = 95;
const HUB = 14;
/** Han, kana, Hangul, full-width forms and emoji are about one em wide; other letters about 0.6. */
const WIDE = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\u{1f000}-\u{3ffff}]/u;

/** A name at the largest size its slice has room for, shortened if it must be, or nothing if the slice is too thin. */
export function sliceLabel({ name, from, to }: Pick<Slice, 'name' | 'from' | 'to'>): { text: string; size: number } | null {
	const seg = segmenter('grapheme');
	const letters = seg ? [...seg.segment(name)].map((s) => s.segment) : [...name];
	const widths = letters.map((l) => (WIDE.test(l) ? 1.05 : 0.6));
	const half = Math.min(Math.PI * (to - from), Math.PI / 2);
	// The narrow end of the slice is the inner one: a letter has to fit there too.
	const room = (size: number) => RIM - Math.max(HUB, size / 2 / Math.tan(half) || HUB);
	const total = widths.reduce((n, w) => n + w, 0);
	for (let size = LARGEST; size >= SMALLEST; size -= 0.4) if (total * size <= room(size)) return { text: name, size };
	const size = Math.max(SMALLEST, Math.min(LARGEST / 2, RIM * Math.tan(half)));
	let space = room(size) / size - 0.8;
	let count = 0;
	while (count < widths.length && (space -= widths[count]!) >= 0) count++;
	return count < 3 ? null : { text: `${letters.slice(0, count).join('').trimEnd()}…`, size };
}

/** Chance of winning as people say it: 25%, 3.3%, 0.5%. */
export function chance(entry: Entry, entries: Entry[]): string {
	const percent = (100 * entry.weight) / entries.reduce((n, e) => n + e.weight, 0);
	return `${Number(percent.toFixed(percent < 10 ? 1 : 0)) || '<0.1'}%`;
}
