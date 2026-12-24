/**
 * Calendar events and the .ics files (iCalendar, RFC 5545) that carry them. An event keeps its clock time and time
 * zone, never a fixed instant, so a 9:00 meeting stays at 9:00 when the clocks change. The zone's rules go into the
 * file too, for apps that don't know it by name.
 */
import { phrase, ToolError, uiLabel, type Phrase, type UiMessage } from '@tiffin/core';
import { addDays, addMonths, dayNumber, daysInMonth, MONTHS, parseISODate, toISODate, weekday, WEEKDAYS, type YMD } from './dates';
import { isValidZone, wallTime, wallToInstant, zoneOffset } from './datetime';

export const MAX_EVENTS = 2000;
const DAY = 86_400_000;

export interface Repeat {
	every: 'day' | 'week' | 'month' | 'year';
	interval: number;
	/** Weekly: 0 = Sunday … 6 = Saturday. Always includes the day of the first event. */
	days: number[];
	/** Monthly and yearly: the same date, the last day, or the same weekday counted from the start or the end of the month. */
	on: 'date' | 'last-day' | 'nth' | 'last';
	count?: number;
	/** Last possible date, YYYY-MM-DD. */
	until?: string;
}

export interface CalendarEvent {
	/** The same event keeps it, so opening a newer file updates the event instead of adding another. */
	uid: string;
	title: string;
	allDay: boolean;
	/** YYYY-MM-DD and HH:MM on the clock in `zone`. All-day events end on `endDate`, which is included. */
	startDate: string;
	startTime: string;
	endDate: string;
	endTime: string;
	/** An IANA name, 'UTC', or '' for the same clock time everywhere. */
	zone: string;
	location: string;
	description: string;
	url: string;
	repeat: Repeat | null;
	/** Minutes before the start (or, for all-day events, before midnight as the day begins). Negative is after. */
	reminders: number[];
}

export function newEvent(part: Partial<CalendarEvent> = {}): CalendarEvent {
	return {
		uid: crypto.randomUUID(), title: '', allDay: false, startDate: '', startTime: '09:00', endDate: '', endTime: '10:00', zone: 'UTC', location: '', description: '', url: '', repeat: null, reminders: [], ...part
	};
}

/**
 * A zone by its full name. Browsers also take IST and EST, but IST is India, Ireland or Israel, and EST never
 * changes to daylight time, which hardly anyone who writes it means.
 */
export const isNamedZone = (zone: string) => /^(?:UTC|GMT|[a-z]\w*\/[\w+/-]+)$/i.test(zone) && isValidZone(zone);

/** Browsers keep some names that the time zone database has since changed. Calendar apps know the new ones best. */
const RENAMED: Record<string, string> = {
	'Africa/Asmera': 'Africa/Asmara', 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'America/Catamarca': 'America/Argentina/Catamarca', 'America/Coral_Harbour': 'America/Atikokan', 'America/Cordoba': 'America/Argentina/Cordoba',
	'America/Godthab': 'America/Nuuk', 'America/Indianapolis': 'America/Indiana/Indianapolis', 'America/Jujuy': 'America/Argentina/Jujuy', 'America/Louisville': 'America/Kentucky/Louisville', 'America/Mendoza': 'America/Argentina/Mendoza',
	'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Rangoon': 'Asia/Yangon', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Atlantic/Faeroe': 'Atlantic/Faroe', 'Europe/Kiev': 'Europe/Kyiv',
	'Pacific/Enderbury': 'Pacific/Kanton', 'Pacific/Ponape': 'Pacific/Pohnpei', 'Pacific/Truk': 'Pacific/Chuuk'
};
export const currentZone = (zone: string): string => {
	const name = RENAMED[zone];
	return name && isValidZone(name) ? name : zone;
};

const minutesOf = (time: string): number | null => {
	const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** The clock on a day, as if it were UTC: something to do arithmetic with before a time zone comes in. */
const wallMs = (day: YMD, minutes: number) => dayNumber(day) * DAY + minutes * 60_000;

/** What stops the event from being saved, or null. */
export function eventProblem(event: CalendarEvent): UiMessage | null {
	if (!event.title.trim()) return uiLabel('Give the event a title.');
	const start = parseISODate(event.startDate);
	const end = parseISODate(event.endDate || event.startDate);
	if (!start || start.y < 1900) return uiLabel('Choose a start date.');
	if (!end) return uiLabel('Choose an end date.');
	if (event.zone && !isNamedZone(event.zone)) return phrase('“{zone}” isn’t a time zone. Choose one from the list, such as Asia/Kolkata.', { zone: event.zone });
	if (event.allDay) {
		if (dayNumber(end) < dayNumber(start)) return uiLabel('The event ends before it starts.');
	} else {
		const [from, to] = [minutesOf(event.startTime), minutesOf(event.endTime)];
		if (from === null) return uiLabel('Choose a start time.');
		if (to === null) return uiLabel('Choose an end time.');
		if (wallMs(end, to) < wallMs(start, from)) return uiLabel('The event ends before it starts.');
	}
	if (event.url && !/^[a-z][a-z0-9+.-]*:\S+$/i.test(event.url.trim())) return uiLabel('Start the link with https://.');
	const { repeat } = event;
	if (!repeat) return null;
	if (!Number.isInteger(repeat.interval) || repeat.interval < 1 || repeat.interval > 999) return uiLabel('Repeat every 1 to 999 days, weeks, months or years.');
	if (repeat.every === 'week' && !repeat.days.includes(weekday(start)))
		return phrase('The first event is on a {day}, so {day} must be one of the days it repeats on.', { day: phrase(WEEKDAYS[weekday(start)]!) });
	if (repeat.count !== undefined && (!Number.isInteger(repeat.count) || repeat.count < 1 || repeat.count > 9999)) return uiLabel('Use 1 to 9,999 times.');
	if (repeat.until !== undefined) {
		const until = parseISODate(repeat.until);
		if (!until) return uiLabel('Choose the last date.');
		if (dayNumber(until) < dayNumber(start)) return uiLabel('The last date is before the event starts.');
	}
	return null;
}

const nthOf = (day: YMD) => Math.ceil(day.d / 7);
const isLastOf = (day: YMD) => day.d + 7 > daysInMonth(day.y, day.m);

/** The nth weekday of a month, or the last one, or null where a month has no fifth. */
function weekdayOf(year: number, month: number, day: number, nth: number | 'last'): YMD | null {
	const first = { y: year, m: month, d: 1 };
	const d = 1 + ((day - weekday(first) + 7) % 7) + (nth === 'last' ? 0 : (nth - 1) * 7);
	if (nth !== 'last') return d <= daysInMonth(year, month) ? { y: year, m: month, d } : null;
	return { y: year, m: month, d: d + 7 * Math.floor((daysInMonth(year, month) - d) / 7) };
}

/** Every date the event falls on, in order. Dates a month doesn't have are skipped, as calendars do. */
export function* repeatDates(start: YMD, repeat: Repeat | null): Generator<YMD> {
	if (!repeat) return void (yield start);
	const last = repeat.until ? dayNumber(parseISODate(repeat.until)!) : Infinity;
	let left = repeat.count ?? Infinity;
	const first = dayNumber(start);
	const { interval, every, on } = repeat;
	for (let step = 0; step < 100_000 && left > 0; step++) {
		let dates: (YMD | null)[];
		if (every === 'day') dates = [addDays(start, step * interval)];
		else if (every === 'week') {
			// Weeks start on Monday, which matters when every second one counts.
			const monday = addDays(start, -((weekday(start) + 6) % 7) + step * interval * 7);
			dates = [...repeat.days].map((day) => (day + 6) % 7).sort((a, b) => a - b).map((day) => addDays(monday, day));
		} else {
			const month = addMonths({ ...start, d: 1 }, step * interval * (every === 'year' ? 12 : 1));
			if (month.y > 9999) return;
			if (on === 'last-day') dates = [{ ...month, d: daysInMonth(month.y, month.m) }];
			else if (on === 'date') dates = [start.d <= daysInMonth(month.y, month.m) ? { ...month, d: start.d } : null];
			else dates = [weekdayOf(month.y, month.m, weekday(start), on === 'last' ? 'last' : nthOf(start))];
		}
		for (const date of dates) {
			if (!date || dayNumber(date) < first) continue;
			if (dayNumber(date) > last || date.y > 9999) return;
			yield date;
			if (--left === 0) return;
		}
	}
}

interface Moment {
	ms: number;
	/** Added to UTC to get the clock. */
	offset: number;
	gap: boolean;
	twice: boolean;
}

const clocks = new Map<string, (wall: number) => Moment>();

/** The first moment between two others when a zone's offset is no longer `offset`. */
function changeBetween(zone: string, low: number, high: number, offset: number): number {
	while (high - low > 1000) {
		const middle = Math.floor((low + high) / 2000) * 1000;
		if (zoneOffset(middle, zone) === offset) low = middle;
		else high = middle;
	}
	return high;
}

/**
 * When a clock time happens in a zone, as `wallToInstant` says, but quickly for thousands of events: each day's
 * offset and each clock change is looked up once. Clocks never change twice in three days.
 */
export function zoneClock(zone: string): (wall: number) => Moment {
	const known = clocks.get(zone);
	if (known) return known;
	const days = new Map<number, number>();
	const offsetOn = (day: number) => {
		let offset = days.get(day);
		if (offset === undefined) {
			if (days.size > 50_000) days.clear();
			days.set(day, (offset = zoneOffset(day * DAY, zone)));
		}
		return offset;
	};
	const changes = new Map<number, number>();
	const clock = (wall: number): Moment => {
		const day = Math.floor(wall / DAY);
		const from = offsetOn(day - 1);
		const to = offsetOn(day + 2);
		if (from === to) return { ms: wall - from, offset: from, gap: false, twice: false };
		let at = changes.get(day);
		if (at === undefined) changes.set(day, (at = changeBetween(zone, (day - 1) * DAY, (day + 2) * DAY, from)));
		if (wall < at + Math.min(from, to)) return { ms: wall - from, offset: from, gap: false, twice: false };
		if (wall >= at + Math.max(from, to)) return { ms: wall - to, offset: to, gap: false, twice: false };
		// The clocks jump over this time, or show it twice. Either way it's read by the offset before the change.
		return { ms: wall - from, offset: to > from ? to : from, gap: to > from, twice: to < from };
	};
	clocks.set(zone, clock);
	return clock;
}

export interface Occurrence {
	/** Clock time at the event, as YYYY-MM-DD HH:MM, or just the date. */
	start: string;
	/** The instants, or null for all-day events and ones without a zone. */
	from: number | null;
	to: number | null;
	/** The clocks skip this time on that day: calendars put it an hour later. */
	skipped: boolean;
	/** This clock time happens twice on that day: calendars take the first. */
	twice: boolean;
}

export function occurrences(event: CalendarEvent, limit: number): Occurrence[] {
	const first = parseISODate(event.startDate);
	if (!first) return [];
	const out: Occurrence[] = [];
	const minutes = event.allDay ? 0 : (minutesOf(event.startTime) ?? 0);
	const fixed = event.allDay || !event.zone;
	const at = zoneClock(event.zone || 'UTC');
	const end = parseISODate(event.endDate || event.startDate)!;
	// One length for the whole series, measured on its first day.
	const length = fixed ? 0 : at(wallMs(end, minutesOf(event.endTime) ?? minutes)).ms - at(wallMs(first, minutes)).ms;
	for (const date of repeatDates(first, event.repeat)) {
		if (out.length === limit) break;
		const start = event.allDay ? toISODate(date) : `${toISODate(date)} ${event.startTime.padStart(5, '0')}`;
		if (fixed) {
			out.push({ start, from: null, to: null, skipped: false, twice: false });
			continue;
		}
		const { ms, gap, twice } = at(wallMs(date, minutes));
		out.push({ start, from: ms, to: ms + length, skipped: gap, twice });
	}
	return out;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const dateValue = (day: YMD) => pad(day.y, 4) + pad(day.m) + pad(day.d);
const wallValue = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '');
const utcValue = (ms: number) => `${wallValue(ms)}Z`;

export function repeatRule(event: CalendarEvent): string {
	const { repeat } = event;
	const start = parseISODate(event.startDate)!;
	if (!repeat) return '';
	const parts = [`FREQ=${{ day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' }[repeat.every]}`];
	if (repeat.interval > 1) parts.push(`INTERVAL=${repeat.interval}`);
	if (repeat.every === 'week') parts.push(`BYDAY=${[...repeat.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => DAYS[day]).join(',')}`);
	else if (repeat.every !== 'day') {
		if (repeat.every === 'year') parts.push(`BYMONTH=${start.m}`);
		if (repeat.on === 'date') parts.push(`BYMONTHDAY=${start.d}`);
		else if (repeat.on === 'last-day') parts.push('BYMONTHDAY=-1');
		else parts.push(`BYDAY=${repeat.on === 'last' ? -1 : nthOf(start)}${DAYS[weekday(start)]}`);
	}
	if (repeat.count !== undefined) parts.push(`COUNT=${repeat.count}`);
	else if (repeat.until !== undefined) {
		const until = parseISODate(repeat.until)!;
		// With a time zone, the end must be in UTC: the last second of that day where the event is.
		const last = wallMs(until, 1440) - 1000;
		parts.push(`UNTIL=${event.allDay ? dateValue(until) : event.zone ? utcValue(wallToInstant(last, event.zone).ms) : wallValue(last)}`);
	}
	return parts.join(';');
}

/** "Every 2 weeks on Monday and Thursday, until 30 June 2026", for a person. */
export function repeatText(repeat: Repeat, start: YMD): Phrase {
	const { interval, every } = repeat;
	const unit = { day: [uiLabel('Every day'), uiLabel('Every {count} days')], week: [uiLabel('Every week'), uiLabel('Every {count} weeks')], month: [uiLabel('Every month'), uiLabel('Every {count} months')], year: [uiLabel('Every year'), uiLabel('Every {count} years')] }[every];
	let text = phrase(unit[interval === 1 ? 0 : 1]!, { count: interval });
	const day = phrase(WEEKDAYS[weekday(start)]!);
	if (every === 'week') {
		const names = [...repeat.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => phrase(WEEKDAYS[d]!));
		text = phrase('{text} on {days}', { text, days: names.reduce((all, name) => phrase('{all}, {name}', { all, name })) });
	} else if (every !== 'day') {
		const nth = [uiLabel('on the first {day}'), uiLabel('on the second {day}'), uiLabel('on the third {day}'), uiLabel('on the fourth {day}'), uiLabel('on the fifth {day}')][nthOf(start) - 1]!;
		const on = repeat.on === 'date' ? phrase('on day {day}', { day: start.d }) : repeat.on === 'last-day' ? phrase('on the last day') : phrase(repeat.on === 'last' ? 'on the last {day}' : nth, { day });
		text = phrase(every === 'year' ? '{text} {on} of {month}' : '{text} {on}', { text, on, month: phrase(MONTHS[start.m - 1]!) });
	}
	if (repeat.count !== undefined) return phrase(repeat.count === 1 ? '{text}, once' : '{text}, {count} times', { text, count: repeat.count });
	const until = repeat.until && parseISODate(repeat.until);
	return until ? phrase('{text}, until {day} {month} {year}', { text, day: until.d, month: phrase(MONTHS[until.m - 1]!), year: until.y }) : text;
}

const encoder = new TextEncoder();

/** Lines of at most 75 bytes, never cut inside a letter. */
export function foldLine(line: string): string {
	if (encoder.encode(line).length <= 75) return line;
	const lines: string[] = [];
	let part = '';
	let size = 0;
	for (const ch of line) {
		const bytes = encoder.encode(ch).length;
		if (size + bytes > 75) {
			lines.push(part);
			part = ' ';
			size = 1;
		}
		part += ch;
		size += bytes;
	}
	return [...lines, part].join('\r\n');
}

const escapeText = (text: string) => text.trim().replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/([,;])/g, '\\$1').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '');

function duration(minutes: number): string {
	const abs = Math.abs(minutes);
	const [days, hours, rest] = [Math.floor(abs / 1440), Math.floor((abs % 1440) / 60), abs % 60];
	const time = `${hours ? `${hours}H` : ''}${rest || !abs ? `${rest}M` : ''}`;
	return `${minutes > 0 ? '-' : ''}P${days ? `${days}D` : ''}${time ? `T${time}` : ''}`;
}

const offsetValue = (ms: number) => {
	const seconds = Math.round(Math.abs(ms) / 1000);
	return `${ms < 0 ? '-' : '+'}${pad(Math.floor(seconds / 3600))}${pad(Math.floor(seconds / 60) % 60)}${seconds % 60 ? pad(seconds % 60) : ''}`;
};

interface Change {
	/** The instant, and the clock just before it. */
	at: number;
	wall: number;
	from: number;
	to: number;
}

/** When a zone's clocks change in a period. */
export function clockChanges(zone: string, start: number, end: number): Change[] {
	const changes: Change[] = [];
	const step = 5 * DAY;
	let offset = zoneOffset(start, zone);
	for (let t = start; t < end; t += step) {
		const next = zoneOffset(t + step, zone);
		if (next === offset) continue;
		const at = changeBetween(zone, t, t + step, offset);
		changes.push({ at, wall: at + offset, from: offset, to: next });
		offset = next;
	}
	return changes;
}

const zoneName = (zone: string, at: number) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? zone;

/** "The second Sunday of March" if every change in the list follows it, one for each year. */
function yearlyRule(changes: Change[], years: number): string | null {
	if (changes.length < 3 || changes.length < years) return null;
	const days = changes.map((change) => {
		const date = new Date(change.wall);
		return { day: { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() }, time: change.wall % DAY };
	});
	const [first] = days;
	if (!first || days.some(({ day, time }, i) => day.m !== first.day.m || weekday(day) !== weekday(first.day) || time !== first.time || (i > 0 && day.y !== days[i - 1]!.day.y + 1))) return null;
	const nth = days.every(({ day }) => nthOf(day) === nthOf(first.day)) ? String(nthOf(first.day)) : days.every(({ day }) => isLastOf(day)) ? '-1' : null;
	return nth && `RRULE:FREQ=YEARLY;BYMONTH=${first.day.m};BYDAY=${nth}${DAYS[weekday(first.day)]}`;
}

/** The zone's rules from the year before `start`, as long as they matter, for apps that don't know its name. */
export function zoneLines(zone: string, start: number, end: number): string[] {
	const year = new Date(start).getUTCFullYear();
	const from = Date.UTC(year - 1, 0, 1);
	const lastYear = Math.max(new Date(end).getUTCFullYear(), year) + 10;
	const changes = clockChanges(zone, from, Date.UTC(lastYear + 1, 0, 1));
	const lines = ['BEGIN:VTIMEZONE', `TZID:${zone}`];
	const part = (list: Change[], rule: string | null) => {
		const [first, ...rest] = list;
		if (!first) return;
		const kind = first.to > first.from ? 'DAYLIGHT' : 'STANDARD';
		lines.push(`BEGIN:${kind}`, `DTSTART:${wallValue(first.wall)}`, `TZOFFSETFROM:${offsetValue(first.from)}`, `TZOFFSETTO:${offsetValue(first.to)}`, `TZNAME:${zoneName(zone, first.at)}`);
		if (rule) lines.push(rule);
		else if (rest.length) lines.push(foldLine(`RDATE:${rest.map((change) => wallValue(change.wall)).join(',')}`));
		lines.push(`END:${kind}`);
	};
	if (!changes.length || changes[0]!.at > start) {
		const offset = zoneOffset(from, zone);
		part([{ at: from, wall: changes.length ? from + offset : 0, from: offset, to: offset }], null);
	}
	const kinds = new Map<string, Change[]>();
	for (const change of changes) {
		const key = `${change.from} ${change.to}`;
		kinds.set(key, [...(kinds.get(key) ?? []), change]);
	}
	for (const list of kinds.values()) part(list, yearlyRule(list, lastYear - year + 2));
	lines.push('END:VTIMEZONE');
	return lines;
}

/** The whole file. `now` is when it's made, for DTSTAMP. */
export function writeCalendar(events: readonly CalendarEvent[], now = Date.now()): string {
	if (!events.length) throw new ToolError('Add at least one event first.');
	if (events.length > MAX_EVENTS) throw new ToolError(phrase('A file here can hold up to {count} events.', { count: MAX_EVENTS.toLocaleString('en-US') }));
	const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tiffin//Calendar file maker//EN', 'CALSCALE:GREGORIAN'];
	const zones = new Map<string, [number, number]>();
	const body: string[] = [];
	for (const event of events) {
		const problem = eventProblem(event);
		if (problem) throw new ToolError(phrase('“{title}”: {problem}', { title: event.title || '?', problem: phrase(problem) }));
		const start = parseISODate(event.startDate)!;
		const end = parseISODate(event.endDate || event.startDate)!;
		body.push('BEGIN:VEVENT', `UID:${event.uid}@tiffin`, `DTSTAMP:${utcValue(now)}`);
		if (event.allDay) body.push(`DTSTART;VALUE=DATE:${dateValue(start)}`, `DTEND;VALUE=DATE:${dateValue(addDays(end, 1))}`);
		else {
			const from = wallMs(start, minutesOf(event.startTime)!);
			const to = wallMs(end, minutesOf(event.endTime)!);
			const zone = currentZone(event.zone);
			if (zone && zone !== 'UTC') {
				const until = event.repeat?.until ? dayNumber(parseISODate(event.repeat.until)!) * DAY : event.repeat ? from + 10 * 365 * DAY : to;
				const [first, last] = zones.get(zone) ?? [Infinity, -Infinity];
				zones.set(zone, [Math.min(first, from), Math.max(last, to, Math.min(until, from + 50 * 365 * DAY))]);
				body.push(`DTSTART;TZID=${zone}:${wallValue(from)}`, `DTEND;TZID=${zone}:${wallValue(to)}`);
			} else {
				const z = zone ? 'Z' : '';
				body.push(`DTSTART:${wallValue(from)}${z}`, `DTEND:${wallValue(to)}${z}`);
			}
		}
		if (event.repeat) body.push(`RRULE:${repeatRule(event)}`);
		body.push(foldLine(`SUMMARY:${escapeText(event.title)}`));
		if (event.location.trim()) body.push(foldLine(`LOCATION:${escapeText(event.location)}`));
		if (event.description.trim()) body.push(foldLine(`DESCRIPTION:${escapeText(event.description)}`));
		if (event.url.trim()) body.push(foldLine(`URL:${event.url.trim()}`));
		if (event.allDay) body.push('TRANSP:TRANSPARENT');
		for (const minutes of event.reminders) body.push('BEGIN:VALARM', 'ACTION:DISPLAY', foldLine(`DESCRIPTION:${escapeText(event.title)}`), `TRIGGER:${duration(minutes)}`, 'END:VALARM');
		body.push('END:VEVENT');
	}
	for (const [zone, [first, last]] of zones) lines.push(...zoneLines(zone, first, last));
	return [...lines, ...body, 'END:VCALENDAR', ''].join('\r\n');
}

/** Clock time of an instant in a zone, as YYYY-MM-DD HH:MM. */
export function clockText(ms: number, zone: string): string {
	const wall = wallTime(ms, zone);
	return `${pad(wall.year, 4)}-${pad(wall.month)}-${pad(wall.day)} ${pad(wall.hour)}:${pad(wall.minute)}`;
}
