/** Timestamps and time zones: nanosecond-exact epoch values, ISO/RFC formats and calendar maths (Intl only). */
import { english, phrase, ToolError, uiLabel, type Translator } from '@tiffin/core';
import { addDays, dayNumber, parseISODate, toISODate, weekday } from './dates';

export type EpochUnit = 's' | 'ms' | 'us' | 'ns';

const NS: Record<EpochUnit, bigint> = { s: 1_000_000_000n, ms: 1_000_000n, us: 1_000n, ns: 1n };
const MAX_MS = 8.64e15;

/** Pick the unit from the size of the number (like most epoch converters). */
export function guessUnit(intDigits: string): EpochUnit {
	const n = intDigits.replace(/^0+/, '').length;
	if (n <= 11) return 's';
	if (n <= 14) return 'ms';
	if (n <= 17) return 'us';
	return 'ns';
}

/** Exact decimal epoch → nanoseconds (no floating point). */
export function epochToNs(text: string, unit: EpochUnit): bigint | null {
	const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text.trim().replace(/[_\s,]/g, ''));
	if (!m) return null;
	const scale = NS[unit];
	const digits = scale.toString().length - 1;
	const frac = (m[3] ?? '').slice(0, digits).padEnd(digits, '0');
	const v = BigInt(m[2]!) * scale + (digits ? BigInt(frac || '0') : 0n);
	return m[1] === '-' ? -v : v;
}

export function nsToEpoch(ns: bigint, unit: EpochUnit): string {
	const scale = NS[unit];
	const neg = ns < 0n;
	const abs = neg ? -ns : ns;
	const digits = scale.toString().length - 1;
	const rest = abs % scale;
	const frac = rest === 0n ? '' : `.${rest.toString().padStart(digits, '0').replace(/0+$/, '')}`;
	return `${neg ? '-' : ''}${(abs / scale).toString()}${frac}`;
}

export const nsToMs = (ns: bigint) => Number(ns / 1_000_000n) - (ns % 1_000_000n < 0n ? 1 : 0);

// ── Time zones ────────────────────────────────────────────────────

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(zone: string): Intl.DateTimeFormat {
	let f = fmtCache.get(zone);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {
			timeZone: zone,
			hourCycle: 'h23',
			era: 'short',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric'
		});
		fmtCache.set(zone, f);
	}
	return f;
}

export function isValidZone(zone: string): boolean {
	try {
		partsFormatter(zone);
		return true;
	} catch {
		return false;
	}
}

export interface Wall {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
}

/** Wall-clock fields of an instant in a zone. */
export function wallTime(ms: number, zone: string): Wall {
	const p: Record<string, string> = {};
	for (const part of partsFormatter(zone).formatToParts(new Date(ms))) p[part.type] = part.value;
	let year = Number(p.year);
	if (p.era === 'BC' || p.era === 'B') year = 1 - year;
	return { year, month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second) };
}

const wallUtc = (w: Wall) => {
	const d = new Date(0);
	d.setUTCFullYear(w.year, w.month - 1, w.day);
	d.setUTCHours(w.hour, w.minute, w.second, 0);
	return d.getTime();
};

/** Offset of a zone from UTC at an instant, in milliseconds (positive east of Greenwich). */
export function zoneOffset(ms: number, zone: string): number {
	if (zone === 'UTC') return 0;
	const whole = Math.floor(ms / 1000) * 1000;
	return wallUtc(wallTime(whole, zone)) - whole;
}

/**
 * The instant at which `wall` (expressed as a UTC timestamp of the wall-clock fields) happens in
 * `zone`. Ambiguous times (clocks going back) give the earlier instant; times skipped by a clock
 * change return `gap: true` and the instant just after the change.
 */
export function wallToInstant(wallMs: number, zone: string): { ms: number; gap: boolean } {
	const offsets = new Set([zoneOffset(wallMs - 86_400_000, zone), zoneOffset(wallMs, zone), zoneOffset(wallMs + 86_400_000, zone)]);
	const hits: number[] = [];
	for (const o of offsets) {
		const t = wallMs - o;
		if (zoneOffset(t, zone) === o) hits.push(t);
	}
	if (hits.length) return { ms: Math.min(...hits), gap: false };
	return { ms: wallMs - zoneOffset(wallMs - 86_400_000, zone), gap: true };
}

export function formatOffset(ms: number, colon = true): string {
	const sign = ms < 0 ? '-' : '+';
	const total = Math.round(Math.abs(ms) / 60000);
	const h = String(Math.floor(total / 60)).padStart(2, '0');
	const m = String(total % 60).padStart(2, '0');
	return `${sign}${h}${colon ? ':' : ''}${m}`;
}

// ── Parsing ───────────────────────────────────────────────────────

export interface Parsed {
	ns: bigint;
	/** How the input was understood, e.g. "Unix seconds" or "ISO 8601 (Asia/Kolkata)". */
	as: string;
	gap?: boolean;
}

const ISO = /^([+-]?\d{4,6})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?$/;

const UNIT_NAMES: Record<EpochUnit, string> = { s: 'Unix seconds', ms: 'Unix milliseconds', us: 'Unix microseconds', ns: 'Unix nanoseconds' };

/** Understand epoch numbers, ISO 8601 / RFC 3339, RFC 2822 and "now". Times without an offset use `zone`. */
export function parseInstant(input: string, opts: { unit?: EpochUnit | 'auto'; zone: string; now?: number }, tr: Translator = english): Parsed | null {
	const s = input.trim();
	const now = opts.now ?? Date.now();
	if (!s || /^now$/i.test(s)) return { ns: BigInt(now) * 1_000_000n, as: 'Now' };
	if (/^[+-]?[\d_,\s]+(\.\d+)?$/.test(s) && /\d/.test(s)) {
		const intPart = s.replace(/[_\s,]/g, '').replace(/^[+-]/, '').split('.')[0]!;
		const unit = !opts.unit || opts.unit === 'auto' ? guessUnit(intPart) : opts.unit;
		const ns = epochToNs(s, unit);
		if (ns === null || ns / 1_000_000n > BigInt(MAX_MS) || ns / 1_000_000n < -BigInt(MAX_MS)) return null;
		return { ns, as: UNIT_NAMES[unit] };
	}
	const m = ISO.exec(s);
	if (m) {
		const [, y, mo, d, h = '0', mi = '0', sec = '0', frac = '', off] = m;
		const wall: Wall = { year: Number(y), month: Number(mo), day: Number(d), hour: Number(h), minute: Number(mi), second: Number(sec) };
		if (wall.month < 1 || wall.month > 12 || wall.day < 1 || wall.day > 31 || wall.hour > 24 || wall.minute > 59 || wall.second > 60) return null;
		const base = wallUtc(wall);
		const check = new Date(base);
		if (check.getUTCDate() !== wall.day && wall.hour < 24) return null;
		const fracNs = BigInt((frac || '0').padEnd(9, '0'));
		let ms: number;
		let gap = false;
		let as: string;
		if (off) {
			const offMs = /^(z|utc|gmt)$/i.test(off) ? 0 : (off[0] === '-' ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.replace(':', '').slice(3, 5) || 0)) * 60000;
			ms = base - offMs;
			as = uiLabel('ISO 8601 with offset');
		} else {
			({ ms, gap } = wallToInstant(base, opts.zone));
			as = tr(m[4] ? 'Date and time in {zone}' : 'Date in {zone}', { zone: opts.zone });
		}
		return { ns: BigInt(ms) * 1_000_000n + fracNs, as, gap };
	}
	const t = Date.parse(s);
	if (Number.isFinite(t)) return { ns: BigInt(t) * 1_000_000n, as: /^[a-z]{3},/i.test(s) ? 'RFC 2822' : uiLabel('Date text') };
	return null;
}

// ── Formatting ────────────────────────────────────────────────────

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');
const yearText = (y: number) => (y >= 0 && y <= 9999 ? pad(y, 4) : `${y < 0 ? '-' : '+'}${pad(y, 6)}`);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fraction(ns: bigint): string {
	const sub = ((ns % 1_000_000_000n) + 1_000_000_000n) % 1_000_000_000n;
	if (sub === 0n) return '.000';
	const t = sub.toString().padStart(9, '0');
	return `.${t.length && t.endsWith('000000') ? t.slice(0, 3) : t.endsWith('000') ? t.slice(0, 6) : t}`;
}

/** ISO 8601 in a zone, e.g. 2023-11-15T03:43:20.000+05:30 (Z for UTC). */
export function toIso(ns: bigint, zone = 'UTC'): string {
	const ms = nsToMs(ns);
	const off = zoneOffset(ms, zone);
	const w = wallTime(ms, zone);
	return `${yearText(w.year)}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}${fraction(ns)}${zone === 'UTC' ? 'Z' : formatOffset(off)}`;
}

/** RFC 2822 / email date, e.g. "Wed, 15 Nov 2023 03:43:20 +0530". */
export function toRfc2822(ms: number, zone = 'UTC'): string {
	const off = zoneOffset(ms, zone);
	const d = new Date(ms + off);
	return `${DAYS[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${yearText(d.getUTCFullYear())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${formatOffset(off, false)}`;
}

/** Long human form in a zone: "Wednesday, 15 November 2023 at 03:43:20 GMT+5:30". */
export function toHuman(ms: number, zone: string, locale?: string): string {
	return new Intl.DateTimeFormat(locale, { timeZone: zone, dateStyle: 'full', timeStyle: 'long' }).format(new Date(ms));
}

/** ISO week date: [ISO year, week 1–53, weekday 1 (Mon)–7 (Sun)]. */
export function isoWeek(year: number, month: number, day: number): [number, number, number] {
	const date = { y: year, m: month, d: day };
	const wd = weekday(date) || 7;
	const thursday = addDays(date, 4 - wd);
	const offset = dayNumber(thursday) - dayNumber({ y: thursday.y, m: 1, d: 1 });
	return [thursday.y, 1 + Math.floor(offset / 7), wd];
}

/** ISO week 1 always contains 4 January. Validate week 53 against the resulting ISO year. */
export function weekRange(input: string) {
	const s = input.trim();
	const match = /^(\d{4})-W(\d{2})$/i.exec(s);
	let date = parseISODate(s);
	if (match && Number(match[1]) && Number(match[2]) >= 1 && Number(match[2]) <= 53) {
		const jan4 = { y: Number(match[1]), m: 1, d: 4 };
		date = addDays(jan4, (Number(match[2]) - 1) * 7 + 1 - (weekday(jan4) || 7));
	}
	if (!date || input.length > 32) throw new ToolError('Use a valid YYYY-MM-DD date or ISO week like 2020-W53.');
	const [y, w, day] = isoWeek(date.y, date.m, date.d);
	if (match && y !== Number(match[1])) throw new ToolError('That ISO year has only 52 weeks.');
	const start = addDays(date, 1 - day);
	const end = addDays(start, 6);
	if (end.y > 9999) throw new ToolError('Choose a week ending by 9999-12-31.');
	return { week: `${pad(y, 4)}-W${pad(w)}`, start: toISODate(start), end: toISODate(end) };
}

function countWeekdays(days: number, first: number) {
	let result = Math.floor(days / 7) * 5;
	for (let i = 0; i < days % 7; i++) {
		const wd = (first + i) % 7;
		if (wd !== 0 && wd !== 6) result++;
	}
	return result;
}

/** Calendar days, independent of time zone. The start is inclusive; the user chooses the end. */
export function workingDays(start: string, end: string, includeEnd: boolean, holidays: string) {
	const a = parseISODate(start);
	const b = parseISODate(end);
	if (!a || !b || start.length > 32 || end.length > 32) throw new ToolError('Enter both dates as valid YYYY-MM-DD dates.');
	const first = dayNumber(a);
	const last = dayNumber(b);
	if (last < first) throw new ToolError('The end date must be on or after the start date.');
	const stop = last + Number(includeEnd);
	const weekdays = countWeekdays(stop - first, weekday(a));
	if (holidays.length > 16000) throw new ToolError('Limit the holiday list to 16000 characters.');
	const dates = holidays.split(/[\r\n,]/).map((date) => date.trim()).filter(Boolean);
	if (dates.length > 1000) throw new ToolError('Enter at most 1000 holiday dates.');
	const excluded = new Set<number>();
	for (const [i, text] of dates.entries()) {
		const date = parseISODate(text);
		if (!date) throw new ToolError(phrase('Holiday {index}: use a valid YYYY-MM-DD date.', { index: i + 1 }));
		const n = dayNumber(date);
		const wd = weekday(date);
		if (n >= first && n < stop && wd >= 1 && wd <= 5) excluded.add(n);
	}
	return { weekdays, excluded: excluded.size, working: weekdays - excluded.size };
}

export function dayOfYear(year: number, month: number, day: number): number {
	return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
}

/** Excel / Google Sheets serial date for an instant (days since 1899-12-30, in the given zone). */
export function excelSerial(ms: number, zone = 'UTC'): number {
	return (ms + zoneOffset(ms, zone)) / 86_400_000 + 25569;
}

const REL: [number, Intl.RelativeTimeFormatUnit][] = [
	[60, 'second'],
	[3600, 'minute'],
	[86_400, 'hour'],
	[86_400 * 7, 'day'],
	[86_400 * 30.4375, 'week'],
	[86_400 * 365.25, 'month'],
	[Infinity, 'year']
];
const SIZE: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86_400, week: 604_800, month: 2_629_800, year: 31_557_600 };

export function relative(ms: number, now: number, locale?: string): string {
	const s = (ms - now) / 1000;
	const [, unit] = REL.find(([limit]) => Math.abs(s) < limit)!;
	return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(s / SIZE[unit]!), unit);
}

// ── Differences & arithmetic ─────────────────────────────────────

export interface Difference {
	sign: 1 | -1;
	years: number;
	months: number;
	days: number;
	hours: number;
	minutes: number;
	seconds: number;
	totalDays: number;
	totalHours: number;
	totalMinutes: number;
	totalSeconds: number;
	/** Monday–Friday days from the earlier date up to (not including) the later one. */
	weekdays: number;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const daysInMonth = (y: number, m0: number) => (m0 === 1 && isLeap(y) ? 29 : DAYS_IN[m0]!);

/** `months` calendar months after a wall time, clamping the day (Jan 31 + 1 month = Feb 28/29). */
function addMonthsWall(w: Wall, months: number): number {
	const total = w.month - 1 + months;
	const y = w.year + Math.floor(total / 12);
	const m = ((total % 12) + 12) % 12;
	return wallUtc({ ...w, year: y, month: m + 1, day: Math.min(w.day, daysInMonth(y, m)) });
}

/**
 * Calendar difference between two instants on the wall clock of `zone`: whole months first
 * (Jan 31 → Mar 1 is 1 month and 1 day), then days and time.
 */
export function difference(aMs: number, bMs: number, zone = 'UTC'): Difference {
	const sign: 1 | -1 = bMs >= aMs ? 1 : -1;
	const [from, to] = sign === 1 ? [aMs, bMs] : [bMs, aMs];
	const A = wallTime(from, zone);
	const B = wallTime(to, zone);
	const end = wallUtc(B);
	let months = (B.year - A.year) * 12 + (B.month - A.month);
	while (months > 0 && addMonthsWall(A, months) > end) months--;
	const rest = Math.max(0, Math.round((end - addMonthsWall(A, months)) / 1000));
	const days = Math.floor(rest / 86_400);
	const secs = rest % 86_400;
	const total = (to - from) / 1000;
	const startDay = wallUtc({ ...A, hour: 0, minute: 0, second: 0 });
	const endDay = wallUtc({ ...B, hour: 0, minute: 0, second: 0 });
	const whole = Math.round((endDay - startDay) / 86_400_000);
	const weekdays = countWeekdays(whole, new Date(startDay).getUTCDay());
	return {
		sign,
		years: Math.floor(months / 12),
		months: months % 12,
		days,
		hours: Math.floor(secs / 3600),
		minutes: Math.floor((secs % 3600) / 60),
		seconds: secs % 60,
		totalDays: total / 86_400,
		totalHours: total / 3600,
		totalMinutes: total / 60,
		totalSeconds: total,
		weekdays
	};
}

export type DurationUnit = 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years';

/** Add an amount in wall-clock terms (so "1 day" across a DST change keeps the same time of day). */
export function addDuration(ms: number, amount: number, unit: DurationUnit, zone = 'UTC'): number {
	if (unit === 'seconds' || unit === 'minutes' || unit === 'hours') {
		return ms + amount * (unit === 'seconds' ? 1000 : unit === 'minutes' ? 60_000 : 3_600_000);
	}
	const w = wallTime(ms, zone);
	const sub = ((ms % 1000) + 1000) % 1000;
	if (unit === 'days' || unit === 'weeks') w.day += amount * (unit === 'weeks' ? 7 : 1);
	else {
		const months = w.month - 1 + amount * (unit === 'years' ? 12 : 1);
		const y = w.year + Math.floor(months / 12);
		const m = ((months % 12) + 12) % 12;
		const last = daysInMonth(y, m);
		w.year = y;
		w.month = m + 1;
		w.day = Math.min(w.day, last);
	}
	const d = new Date(Date.UTC(2000, 0, 1));
	d.setUTCFullYear(w.year, w.month - 1, w.day);
	d.setUTCHours(w.hour, w.minute, w.second, sub);
	return wallToInstant(d.getTime() - sub, zone).ms + sub;
}

/** Every IANA zone the browser knows (falls back to a short list). */
export function timeZones(): string[] {
	const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
	try {
		const list = intl.supportedValuesOf?.('timeZone');
		if (list?.length) return list.includes('UTC') ? list : ['UTC', ...list];
	} catch {
		/* older browsers */
	}
	return ['UTC', 'Asia/Kolkata', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney'];
}

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
