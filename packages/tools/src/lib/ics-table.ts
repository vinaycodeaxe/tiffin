/** Events from a table: which column holds what, dates in the order the table uses, and one problem per row. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { addDays, parseISODate, splitDateTime, toISODate, typedDate, weekday, WEEKDAYS, type DateOrder } from './dates';
import { eventProblem, isNamedZone, MAX_EVENTS, newEvent, type CalendarEvent, type Repeat } from './ics';

export { dateOrder, type DateOrder } from './dates';

export const eventFields = [
	{ value: 'title', label: uiLabel('Title') },
	{ value: 'startDate', label: uiLabel('Start date') },
	{ value: 'startTime', label: uiLabel('Start time') },
	{ value: 'endDate', label: uiLabel('End date') },
	{ value: 'endTime', label: uiLabel('End time') },
	{ value: 'allDay', label: uiLabel('All day (yes or no in English)') },
	{ value: 'zone', label: uiLabel('Time zone') },
	{ value: 'location', label: uiLabel('Place') },
	{ value: 'description', label: uiLabel('Notes') },
	{ value: 'url', label: uiLabel('Link') },
	{ value: 'repeat', label: uiLabel('Repeats') },
	{ value: 'until', label: uiLabel('Repeats until') },
	{ value: 'reminder', label: uiLabel('Reminder') }
] as const;
export type EventField = (typeof eventFields)[number]['value'];

const HEADINGS: [RegExp, EventField][] = [
	[/^(?:title|subject|event|event name|event title|name|summary|what|topic|class|session)$/, 'title'],
	[/^(?:start ?date|date|day|start|starts|from|when|begin|start date time|starts at|event date)$/, 'startDate'],
	[/^(?:start ?time|time|from time|begin time)$/, 'startTime'],
	[/^(?:end ?date|end|ends|to|until date|end date time|ends at)$/, 'endDate'],
	[/^(?:end ?time|to time|finish time|finish)$/, 'endTime'],
	[/^(?:all ?day|all day event|full day)$/, 'allDay'],
	[/^(?:time ?zone|zone|tz|timezone id)$/, 'zone'],
	[/^(?:location|place|venue|where|room|address)$/, 'location'],
	[/^(?:description|notes?|details?|remarks?|comments?|about)$/, 'description'],
	[/^(?:url|link|web ?site|meeting link|join link)$/, 'url'],
	[/^(?:repeats?|recurrence|recurring|frequency|rrule)$/, 'repeat'],
	[/^(?:repeats? until|until|last date|recurrence end|end repeat)$/, 'until'],
	[/^(?:reminders?|alarm|alert|remind me|reminder minutes)$/, 'reminder']
];

/** What most of the cells are. One "TBA" doesn't change what the others say. */
function holds(cells: readonly string[]): 'times' | 'dates' | null {
	const times = cells.filter(readTime).length;
	const dates = cells.map((cell) => splitDateTime(cell)[0]).filter((text) => readDate(text, 'dmy') || readDate(text, 'mdy')).length;
	return times > dates ? 'times' : dates > times ? 'dates' : null;
}

/** `rows` settle headings such as Start and End, which can stand for dates or times. */
export function guessEventColumns(headers: readonly string[], rows: readonly (readonly string[])[] = []): (EventField | null)[] {
	const columns = headers.map((heading, i) => {
		const text = heading.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
		const field = HEADINGS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
		const open = (field === 'startDate' || field === 'endDate') && !/date|day/.test(text);
		return { field, open, cells: open ? holds(rows.map((row) => row[i] ?? '')) : null };
	});
	for (const column of columns) {
		if (!column.open || column.cells === 'dates') continue;
		const dated = columns.some((other) => other !== column && other.field === 'startDate' && (!other.open || other.cells === 'dates'));
		if (dated || column.cells === 'times') column.field = column.field === 'startDate' ? 'startTime' : 'endTime';
	}
	const taken = new Set<EventField>();
	// A Start with dates in it says more than a column that's only called Date, so it chooses first.
	for (const column of [...columns].sort((a, b) => Number(b.cells === 'dates') - Number(a.cells === 'dates'))) {
		if (column.field && taken.has(column.field)) column.field = null;
		if (column.field) taken.add(column.field);
	}
	return columns.map(({ field }) => field);
}

const ALL_DAY = /^(?:all|full|whole)[ -]?day$/i;

/** Events belong to this century, so 4/3/26 is in 2026. */
function readDate(text: string, order: DateOrder): string | null {
	const date = typedDate(text, order);
	if (!date?.year) return null;
	const iso = toISODate({ y: Number(date.year.length === 2 ? `20${date.year}` : date.year), m: date.month, d: date.day });
	return parseISODate(iso) ? iso : null;
}

export function readTime(text: string): string | null {
	const m = /^(\d{1,2})(?:[:.](\d\d))?(?:[:.]\d\d(?:\.\d+)?)?\s*(?:([ap])\.?\s*|\.\s*)?m?\.?$/i.exec(text.trim());
	if (!m || (m[2] === undefined && !m[3])) return null;
	let hour = Number(m[1]);
	if (m[3]) {
		if (hour < 1 || hour > 12) return null;
		hour = (hour % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
	}
	const minute = Number(m[2] ?? 0);
	return hour < 24 && minute < 60 ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : null;
}

function readRepeat(text: string, start: string): Repeat | null {
	const value = text.trim().toLowerCase();
	const day = weekday(parseISODate(start)!);
	const base: Repeat = { every: 'day', interval: 1, days: [day], on: 'date' };
	if (/^(?:every )?week ?days?$|^mon(?:day)?\s*(?:-|–|to)\s*fri(?:day)?$/.test(value)) return { ...base, every: 'week', days: [1, 2, 3, 4, 5] };
	const simple = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year', annually: 'year', annual: 'year' }[value] as Repeat['every'] | undefined;
	if (simple) return { ...base, every: simple };
	if (/^(?:fortnightly|biweekly|bi-weekly)$/.test(value)) return { ...base, every: 'week', interval: 2 };
	const every = /^every\s+(?:(\d{1,3}|other|second)\s+)?(day|week|month|year)s?$/.exec(value);
	if (every) return { ...base, every: every[2] as Repeat['every'], interval: every[1] ? Number(every[1]) || 2 : 1 };
	const names = value.replace(/^(?:every|weekly on|weekly)\s+/, '').split(/\s*(?:,|&|\/|\band\b|\s)\s*/).filter(Boolean).map((name) => (name.length > 2 ? WEEKDAYS.findIndex((full) => full.toLowerCase().startsWith(name.replace(/s$/, ''))) : -1));
	return names.length && names.every((n) => n >= 0) ? { ...base, every: 'week', days: [...new Set(names)] } : null;
}

function readReminder(text: string): number | null {
	const m = /^(\d{1,5})(?:\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?|w|weeks?))?(?:\s+before)?$/i.exec(text.trim());
	if (!m) return null;
	return Number(m[1]) * ({ h: 60, d: 1440, w: 10_080 }[(m[2] ?? 'm')[0]!.toLowerCase()] ?? 1);
}

const move = (iso: string, days: number) => toISODate(addDays(parseISODate(iso)!, days));

export interface TableEvents {
	events: CalendarEvent[];
	/** Sheet row numbers and why each was left out. */
	problems: { row: number; message: UiMessage }[];
}

export function eventsFromTable(rows: readonly (readonly string[])[], fields: readonly (EventField | null)[], options: { order: DateOrder; zone: string; numbers: readonly number[] }): TableEvents {
	const at = new Map(fields.flatMap((field, i) => (field ? [[field, i] as const] : [])));
	if (!at.has('title') || !at.has('startDate')) throw new ToolError('Choose the columns with the title and the start date.');
	if (rows.length > MAX_EVENTS) throw new ToolError(phrase('This table has more than {count} rows. Split it first.', { count: MAX_EVENTS.toLocaleString('en-US') }));
	const result: TableEvents = { events: [], problems: [] };
	rows.forEach((row, r) => {
		const get = (field: EventField) => (at.has(field) ? (row[at.get(field)!] ?? '').trim() : '');
		if (![...at.values()].some((i) => (row[i] ?? '').trim())) return;
		const fail = (message: UiMessage) => result.problems.push({ row: options.numbers[r] ?? r + 1, message });
		const [startText, startInside] = splitDateTime(get('startDate'));
		const [endText, endInside] = splitDateTime(get('endDate'));
		if (!startText) return void fail(uiLabel('There is no start date.'));
		const startDate = readDate(startText, options.order);
		if (!startDate) return void fail(phrase('The date “{value}” can’t be read.', { value: startText }));
		const endDate = endText ? readDate(endText, options.order) : startDate;
		if (!endDate) return void fail(phrase('The date “{value}” can’t be read.', { value: endText }));
		const times: Record<'start' | 'end', string | null> = { start: null, end: null };
		for (const [side, text] of [['start', get('startTime') || startInside], ['end', get('endTime') || endInside]] as const) {
			// "All day" under Start is an event without times. After a start time, there's no telling what it means.
			if (!text || (ALL_DAY.test(text) && !times.start)) continue;
			times[side] = readTime(text);
			if (!times[side]) return void fail(phrase('The time “{value}” can’t be read.', { value: text }));
		}
		const flag = get('allDay').replace(/^-$/, '');
		const yes = /^(?:yes|y|true|1|all day|✓|x)$/i.test(flag);
		if (flag && !yes && !/^(?:no|n|false|0)$/i.test(flag)) return void fail(phrase('The all-day value “{value}” can’t be read. Write yes or no in English.', { value: flag }));
		// A lone end time doesn't make it an all-day event. "All day" under Start does.
		const allDay = yes || (!flag && !times.start && (!times.end || ALL_DAY.test(get('startTime'))));
		if (!allDay && !times.start) return void fail(uiLabel('There is no start time.'));
		let [end, day] = [times.end ?? '', endDate];
		if (!allDay && !end) {
			// No end given: an hour, which may run past midnight.
			const hour = (Number(times.start!.slice(0, 2)) + 1) % 24;
			end = `${String(hour).padStart(2, '0')}${times.start!.slice(2)}`;
			if (hour === 0 && !endText) day = move(startDate, 1);
		} else if (!allDay && !endText && end < times.start!) day = move(startDate, 1);
		// Outlook ends an all-day event at midnight, when its last day is already over.
		else if (allDay && end === '00:00' && day > startDate) day = move(day, -1);
		const zone = get('zone') || options.zone;
		if (zone && !isNamedZone(zone)) return void fail(phrase('“{zone}” isn’t a time zone. Use a name such as Asia/Kolkata.', { zone }));
		const event = newEvent({ title: get('title'), allDay, startDate, startTime: times.start ?? '09:00', endDate: day, endTime: end || '10:00', zone, location: get('location'), description: get('description'), url: get('url') });
		if (get('repeat') && !/^(?:no|none|never|once|-)$/i.test(get('repeat'))) {
			event.repeat = readRepeat(get('repeat'), startDate);
			if (!event.repeat) return void fail(phrase('The repeat “{value}” can’t be read. Use English words such as weekly, every 2 weeks or Mon, Wed.', { value: get('repeat') }));
			if (get('until')) {
				const until = readDate(splitDateTime(get('until'))[0], options.order);
				if (!until) return void fail(phrase('The date “{value}” can’t be read.', { value: get('until') }));
				event.repeat.until = until;
			}
		}
		if (get('reminder') && !/^(?:no|none|-)$/i.test(get('reminder'))) {
			const minutes = readReminder(get('reminder'));
			if (minutes === null) return void fail(phrase('The reminder “{value}” can’t be read. Use a number of minutes, or English words such as 1 hour or 2 days.', { value: get('reminder') }));
			// "1 day before" an all-day event would be at midnight. Nine in the morning is what people mean.
			event.reminders = [allDay && minutes % 1440 === 0 ? minutes - 540 : minutes];
		}
		const problem = eventProblem(event);
		if (problem) fail(problem);
		else result.events.push(event);
	});
	return result;
}

export const sampleEventsCsv = [
	'Title,Date,Start time,End time,Time zone,Place,Repeats,Until,Reminder',
	'Team call,2026-03-02,09:00,09:30,America/New_York,Online,Weekly,2026-06-29,15',
	'Yoga class,2026-03-03,06:30,07:30,Asia/Kolkata,"Studio 4, Pune","Tue, Thu",2026-05-28,1 hour',
	'Rent due,2026-03-05,,,,,Monthly,,1 day',
	''
].join('\r\n');
