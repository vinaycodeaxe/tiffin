/** A calendar date with no time or zone. Months are 1–12. */
export interface YMD {
	y: number;
	m: number;
	d: number;
}

const DAY_MS = 86_400_000;

export function isLeapYear(y: number): boolean {
	return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
	return m === 2 ? (isLeapYear(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/** Strict `YYYY-MM-DD` (what `<input type="date">` produces); rejects impossible dates like 2023-02-29. */
export function parseISODate(s: string): YMD | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
	if (!m) return null;
	const y = Number(m[1]);
	const mo = Number(m[2]);
	const d = Number(m[3]);
	if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
	return { y, m: mo, d };
}

export function toISODate(d: YMD): string {
	return `${String(d.y).padStart(4, '0')}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
}

/** Days since 1970-01-01. Calendar arithmetic in UTC, so time zones and DST never shift a day. */
export function dayNumber(d: YMD): number {
	const t = new Date(0);
	t.setUTCFullYear(d.y, d.m - 1, d.d);
	return Math.round(t.getTime() / DAY_MS);
}

export function fromDayNumber(n: number): YMD {
	const t = new Date(n * DAY_MS);
	return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function compareDates(a: YMD, b: YMD): number {
	return a.y - b.y || a.m - b.m || a.d - b.d;
}

export function addDays(d: YMD, days: number): YMD {
	return fromDayNumber(dayNumber(d) + days);
}

/** Add calendar months; a day that doesn't exist in the target month becomes that month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d: YMD, months: number): YMD {
	const index = d.y * 12 + (d.m - 1) + months;
	const y = Math.floor(index / 12);
	const m = index - y * 12 + 1;
	return { y, m, d: Math.min(d.d, daysInMonth(y, m)) };
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(d: YMD): number {
	return (((dayNumber(d) + 4) % 7) + 7) % 7;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export type DateOrder = 'dmy' | 'mdy';

const WEEKDAY = /^(?:mon|tues?|wed(?:s|nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\.?,?\s+/i;
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/;

/** "Wed 3/4/2026 9:00" in one cell is a date and a time. */
export function splitDateTime(text: string): [date: string, time: string] {
	const m = /^(.*\d)(?:T|,?\s+(?:at\s+)?)(\d{1,2}[:.]\d\d(?:[:.]\d\d(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?|\d{1,2}\s*[ap]\.?m\.?)$/i.exec(text.trim());
	return m ? [m[1]!, m[2]!] : [text.trim(), ''];
}

/** What a column's dates give away. 03/04/2026 alone could be either, and guessing would put it in the wrong month. */
export function dateOrder(values: readonly string[]): DateOrder | 'clear' | 'unclear' | 'mixed' {
	let [day, month, either] = [false, false, false];
	for (const value of values) {
		const m = SLASHED.exec(splitDateTime(value)[0].replace(WEEKDAY, ''));
		if (!m) continue;
		const [first, second] = [Number(m[1]), Number(m[2])];
		if (first > 12) day = true;
		if (second > 12) month = true;
		// 5/5/2026 is the same day either way.
		if (first !== second) either = true;
	}
	if (day && month) return 'mixed';
	return day ? 'dmy' : month ? 'mdy' : either ? 'unclear' : 'clear';
}

export interface TypedDate {
	/** Four digits, two, or '' when there's no year. */
	year: string;
	month: number;
	day: number;
}

/** A date in one of the ways people type it. The calendar may not have it: that's for the caller to check. */
export function typedDate(text: string, order: DateOrder): TypedDate | null {
	const value = text.trim().replace(WEEKDAY, '');
	const made = (year: string | undefined, month: number, day: string | undefined) => (month ? { year: year ?? '', month, day: Number(day) } : null);
	const named = (name: string | undefined) => MONTHS.findIndex((month) => month.slice(0, 3).toLowerCase() === name?.slice(0, 3).toLowerCase()) + 1;
	// The last of these is --03-15, as contacts have it. The empty group is the year that isn't there.
	const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value) ?? /^(\d{4})(\d\d)(\d\d)$/.exec(value) ?? /^-()-(\d\d)-?(\d\d)$/.exec(value);
	if (iso) return made(iso[1], Number(iso[2]), iso[3]);
	const slashed = SLASHED.exec(value);
	if (slashed) return order === 'dmy' ? made(slashed[3], Number(slashed[2]), slashed[1]) : made(slashed[3], Number(slashed[1]), slashed[2]);
	const spoken = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?(?:[\s-]+(\d{4}|\d{2}))?$/i.exec(value);
	if (spoken) return made(spoken[3], named(spoken[2]), spoken[1]);
	const american = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i.exec(value);
	return american ? made(american[3], named(american[1]), american[2]) : null;
}

/** "15 August 1995" */
export function formatLongDate(d: YMD, translate: (month: string) => string = (s) => s): string {
	return `${d.d} ${translate(MONTHS[d.m - 1]!)} ${d.y}`;
}

export interface Age {
	years: number;
	months: number;
	days: number;
	totalMonths: number;
	totalWeeks: number;
	/** Days left over after whole weeks. */
	weekDays: number;
	totalDays: number;
	birthWeekday: number;
	/** The date of the next birthday (the `on` date itself when it is the birthday). */
	nextBirthday: YMD;
	daysToBirthday: number;
	/** The age reached on `nextBirthday`. */
	turning: number;
	isBirthday: boolean;
}

/** Whole months from `birth` to `on`, using month-end clamping for anniversaries. */
function wholeMonths(birth: YMD, on: YMD): number {
	let months = (on.y - birth.y) * 12 + (on.m - birth.m);
	if (compareDates(addMonths(birth, months), on) > 0) months--;
	return months;
}

/**
 * Exact age in years, months and days on a date, as counted on forms and certificates.
 * Someone born on 29 February has their birthday on 28 February in non-leap years.
 */
export function age(birth: YMD, on: YMD): Age | null {
	if (compareDates(on, birth) < 0) return null;
	const totalMonths = wholeMonths(birth, on);
	const anchor = addMonths(birth, totalMonths);
	const totalDays = dayNumber(on) - dayNumber(birth);
	const years = Math.floor(totalMonths / 12);
	const months = totalMonths % 12;
	const days = dayNumber(on) - dayNumber(anchor);
	const isBirthday = months === 0 && days === 0;
	const nextBirthday = isBirthday ? on : addMonths(birth, (years + 1) * 12);
	return {
		years,
		months,
		days,
		totalMonths,
		totalWeeks: Math.floor(totalDays / 7),
		weekDays: totalDays % 7,
		totalDays,
		birthWeekday: weekday(birth),
		nextBirthday,
		daysToBirthday: dayNumber(nextBirthday) - dayNumber(on),
		turning: isBirthday ? years : years + 1,
		isBirthday
	};
}

export interface Eligibility {
	eligible: boolean;
	tooYoung: boolean;
	tooOld: boolean;
	/** Born on or after this date (from the upper age limit). */
	bornOnOrAfter: YMD | null;
	/** Born on or before this date (from the lower age limit). */
	bornOnOrBefore: YMD | null;
	/** Days until the minimum age is reached (when too young). */
	daysShort: number;
}

const completedYears = (birth: YMD, on: YMD) => age(birth, on)?.years ?? -1;

/**
 * Age-limit check "as on" a cut-off date: at least `minYears` and at most `maxYears` completed years
 * (e.g. 21 to 32 as on 1 August). Either limit may be left out; returns null when both are.
 */
export function eligibility(birth: YMD, on: YMD, minYears?: number | null, maxYears?: number | null): Eligibility | null {
	const min = typeof minYears === 'number' && Number.isFinite(minYears) ? minYears : null;
	const max = typeof maxYears === 'number' && Number.isFinite(maxYears) ? maxYears : null;
	if (min === null && max === null) return null;
	const years = completedYears(birth, on);
	const tooYoung = min !== null && years < min;
	const tooOld = max !== null && years > max;

	// Latest birth date that has completed `min` years by the cut-off.
	let bornOnOrBefore: YMD | null = null;
	if (min !== null) {
		let c = addMonths(on, -12 * min);
		while (completedYears(addDays(c, 1), on) >= min) c = addDays(c, 1);
		while (completedYears(c, on) < min) c = addDays(c, -1);
		bornOnOrBefore = c;
	}
	// Earliest birth date that is still within `max` completed years on the cut-off.
	let bornOnOrAfter: YMD | null = null;
	if (max !== null) {
		let c = addDays(addMonths(on, -12 * (max + 1)), 1);
		while (completedYears(addDays(c, -1), on) <= max) c = addDays(c, -1);
		while (completedYears(c, on) > max) c = addDays(c, 1);
		bornOnOrAfter = c;
	}
	const daysShort = tooYoung && min !== null ? dayNumber(addMonths(birth, 12 * min)) - dayNumber(on) : 0;
	return { eligible: !tooYoung && !tooOld, tooYoung, tooOld, bornOnOrAfter, bornOnOrBefore, daysShort };
}

/** Today's date in the user's own time zone. */
export function today(now: Date = new Date()): YMD {
	return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}
