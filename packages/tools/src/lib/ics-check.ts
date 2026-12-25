/**
 * Checks an existing .ics file: what it holds, when that really happens, and what calendar apps will trip over.
 * Times are worked out twice, from the zone rules in the file and from the device's own, because an event that
 * moves by an hour after a clock change is the mistake nobody sees until it's too late.
 */
import { phrase, ToolError, uiLabel, type Phrase, type UiMessage } from '@tiffin/core';
import { addDays, dayNumber, daysInMonth, parseISODate, toISODate, weekday, type YMD } from './dates';
import { formatOffset } from './datetime';
import { clockText, isNamedZone, occurrences, repeatDates, repeatText, zoneClock, type CalendarEvent, type Repeat } from './ics';

export const MAX_ICS_BYTES = 20 * 1024 * 1024;

export interface IcsProblem {
	line: number;
	/** 'error': apps may refuse it or get it wrong. 'warning': some will. 'note': allowed, but worth knowing. */
	level: 'error' | 'warning' | 'note';
	message: Phrase;
}

export interface IcsEvent {
	line: number;
	title: string;
	location: string;
	allDay: boolean;
	/** On the clock where the event is. Empty when it can't be read. */
	start: string;
	end: string;
	/** As the file names it. 'UTC', or '' for none. */
	zone: string;
	from: number | null;
	to: number | null;
	repeats: UiMessage;
	/** The first dates of a repeating event, when its rule is one that can be worked out here. */
	next: { start: string; from: number | null }[];
}

export interface IcsReport {
	events: IcsEvent[];
	problems: IcsProblem[];
	/** To-dos, journal entries and free/busy blocks. */
	others: number;
	name: string;
}

interface Prop {
	name: string;
	params: Map<string, string>;
	value: string;
	line: number;
}
interface Component {
	name: string;
	line: number;
	props: Prop[];
	children: Component[];
}

const get = (component: Component, name: string) => component.props.find((prop) => prop.name === name);
const unescape = (text: string) => text.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

class Problems {
	readonly list: IcsProblem[] = [];
	/** Lines that hold an error. */
	readonly wrong = new Set<number>();
	private readonly once = new Set<string>();
	add(level: IcsProblem['level'], line: number, message: Phrase, key?: string): void {
		if (key !== undefined) {
			if (this.once.has(key)) return;
			this.once.add(key);
		}
		this.list.push({ line, level, message });
		if (level === 'error') this.wrong.add(line);
	}
}

function parse(bytes: Uint8Array, problems: Problems): Component[] {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		text = new TextDecoder('windows-1252').decode(bytes);
		problems.add('warning', 1, phrase('The file isn’t UTF-8 text, so letters such as é or अ may come out wrong.'));
	}
	if (!/BEGIN:VCALENDAR/i.test(text)) throw new ToolError('This isn’t a calendar file.', 'An .ics file starts with BEGIN:VCALENDAR.');
	if (!text.includes('\r\n')) problems.add('note', 1, phrase('Lines end the Unix way. The standard asks for CRLF, though most apps don’t mind.'));
	const lines: { text: string; line: number }[] = [];
	const encoder = new TextEncoder();
	let long = 0;
	text.split(/\r\n|\n|\r/).forEach((line, i) => {
		if (line.length > 75 || (line.length > 25 && encoder.encode(line).length > 75)) long ||= i + 1;
		if (/^[ \t]/.test(line) && lines.length) lines.at(-1)!.text += line.slice(1);
		else if (line) lines.push({ text: line, line: i + 1 });
	});
	if (long) problems.add('note', long, phrase('Some lines are longer than 75 bytes. The standard asks for them to be folded.'));

	const roots: Component[] = [];
	const open: Component[] = [];
	for (const { text: line, line: number } of lines) {
		const match = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^":;]*))*):(.*)$/s.exec(line);
		if (!match) {
			problems.add('error', number, phrase('This line isn’t a property: “{text}”.', { text: line.slice(0, 60) }));
			continue;
		}
		const name = match[1]!.toUpperCase();
		const value = match[3]!;
		if (name === 'BEGIN') {
			const component: Component = { name: value.trim().toUpperCase(), line: number, props: [], children: [] };
			(open.at(-1)?.children ?? roots).push(component);
			open.push(component);
		} else if (name === 'END') {
			const at = open.findLastIndex((component) => component.name === value.trim().toUpperCase());
			if (at < 0) problems.add('error', number, phrase('END:{name} has no matching BEGIN.', { name: value.trim() }));
			else {
				for (const left of open.slice(at + 1)) problems.add('error', left.line, phrase('BEGIN:{name} is never closed.', { name: left.name }));
				open.length = at;
			}
		} else if (!open.length) problems.add('error', number, phrase('{name} is outside the calendar.', { name }));
		else {
			const params = new Map([...match[2]!.matchAll(/;([\w-]+)=("[^"]*"|[^":;]*)/g)].map(([, key, text]) => [key!.toUpperCase(), text!.replace(/^"|"$/g, '')]));
			open.at(-1)!.props.push({ name, params, value, line: number });
		}
	}
	for (const left of open) problems.add('error', left.line, phrase('BEGIN:{name} is never closed.', { name: left.name }));
	return roots;
}

interface When {
	day: YMD;
	minutes: number;
	seconds: number;
	dateOnly: boolean;
	utc: boolean;
	zone: string;
}

const wallOf = (when: When) => dayNumber(when.day) * 86_400_000 + when.minutes * 60_000 + when.seconds * 1000;

function readWhen(value: string, zone = ''): When | null {
	const m = /^(\d{4})(\d\d)(\d\d)(?:T([01]\d|2[0-3])([0-5]\d)([0-5]\d|60)(Z)?)?$/.exec(value.trim());
	const day = m && parseISODate(`${m[1]}-${m[2]}-${m[3]}`);
	if (!m || !day) return null;
	return { day, minutes: Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0), seconds: Math.min(59, Number(m[6] ?? 0)), dateOnly: m[4] === undefined, utc: !!m[7], zone: m[7] ? 'UTC' : zone };
}

const timeText = (when: When) => (when.dateOnly ? toISODate(when.day) : `${toISODate(when.day)} ${String(Math.floor(when.minutes / 60)).padStart(2, '0')}:${String(when.minutes % 60).padStart(2, '0')}`);

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const RULE_PARTS = new Set(['FREQ', 'UNTIL', 'COUNT', 'INTERVAL', 'BYSECOND', 'BYMINUTE', 'BYHOUR', 'BYDAY', 'BYMONTHDAY', 'BYYEARDAY', 'BYWEEKNO', 'BYMONTH', 'BYSETPOS', 'WKST']);
const ruleParts = (value: string) => new Map(value.split(';').filter(Boolean).map((part) => {
	const at = part.indexOf('=');
	return [part.slice(0, at < 0 ? undefined : at).trim().toUpperCase(), at < 0 ? '' : part.slice(at + 1).trim().toUpperCase()] as const;
}));

const offsetOf = (value: string | undefined) => {
	const m = /^([+-])(\d\d)(\d\d)(\d\d)?$/.exec(value?.trim() ?? '');
	return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) * 1000 : null;
};

/** When a yearly rule falls in a year: "the second Sunday of March", or the days of the month it may be on. */
function ruleDay(rule: Map<string, string>, start: YMD, year: number): YMD | null {
	const month = Number(rule.get('BYMONTH') ?? start.m);
	if (!(month >= 1 && month <= 12)) return null;
	const by = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(rule.get('BYDAY') ?? '');
	const last = daysInMonth(year, month);
	const dates = (rule.get('BYMONTHDAY') ?? '').split(',').filter(Boolean).map((d) => (Number(d) < 0 ? last + 1 + Number(d) : Number(d)));
	const all = Array.from({ length: last }, (_, i): YMD => ({ y: year, m: month, d: i + 1 }));
	if (by) {
		const matching = all.filter((day) => weekday(day) === DAYS.indexOf(by[2]!) && (!dates.length || dates.includes(day.d)));
		const nth = Number(by[1] ?? rule.get('BYSETPOS') ?? 1);
		return (nth < 0 ? matching.at(nth) : matching[nth - 1]) ?? null;
	}
	return all[(dates[0] ?? start.d) - 1] ?? null;
}

/** A zone as the file's own VTIMEZONE defines it: the offset at a time on the clock. */
function fileZone(component: Component): ((wall: number) => number) | null {
	const parts = component.children.filter((child) => child.name === 'STANDARD' || child.name === 'DAYLIGHT').flatMap((child) => {
		const start = readWhen(get(child, 'DTSTART')?.value ?? '');
		const [from, to] = [offsetOf(get(child, 'TZOFFSETFROM')?.value), offsetOf(get(child, 'TZOFFSETTO')?.value)];
		if (!start || to === null) return [];
		const rule = get(child, 'RRULE');
		const dates = child.props.filter((prop) => prop.name === 'RDATE').flatMap((prop) => prop.value.split(',')).map((value) => readWhen(value)).filter((when) => when !== null).map(wallOf);
		const until = rule ? readWhen(ruleParts(rule.value).get('UNTIL') ?? '') : null;
		return [{ start, wall: wallOf(start), from: from ?? to, to, rule: rule && ruleParts(rule.value), dates, until: until ? wallOf(until) + 86_400_000 : Infinity }];
	});
	if (!parts.length) return null;
	const before = parts.reduce((first, part) => (part.wall < first.wall ? part : first)).from;
	const fixed = parts.flatMap((part) => [part.wall, ...part.dates].map((at) => ({ at, to: part.to })));
	const years = new Map<number, { at: number; to: number }[]>();
	/** The changes that can still be in force in a year, the latest first. */
	const changesIn = (year: number) => {
		let changes = years.get(year);
		if (!changes) {
			const ruled = parts.flatMap((part) => (part.rule ? [year - 1, year] : []).flatMap((y) => {
				const day = y >= part.start.day.y ? ruleDay(part.rule!, part.start.day, y) : null;
				const at = day ? dayNumber(day) * 86_400_000 + part.start.minutes * 60_000 : NaN;
				return at >= part.wall && at <= part.until ? [{ at, to: part.to }] : [];
			}));
			years.set(year, (changes = [...fixed, ...ruled].sort((a, b) => b.at - a.at)));
		}
		return changes;
	};
	return (wall) => changesIn(new Date(wall).getUTCFullYear()).find((change) => change.at <= wall)?.to ?? before;
}

/** The rule as one of the repeats the maker knows, or null when it says more than that. */
function simpleRepeat(rule: Map<string, string>, start: YMD): Repeat | null {
	const extra = [...rule.keys()].filter((key) => !['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS'].includes(key));
	const every = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[rule.get('FREQ') ?? ''] as Repeat['every'] | undefined;
	if (!every || extra.length) return null;
	const until = readWhen(rule.get('UNTIL') ?? '');
	const repeat: Repeat = {
		every, interval: Number(rule.get('INTERVAL') ?? 1), days: [], on: 'date', ...(rule.has('COUNT') ? { count: Number(rule.get('COUNT')) } : {}), ...(until ? { until: toISODate(until.day) } : {})
	};
	const days = (rule.get('BYDAY') ?? '').split(',').filter(Boolean);
	const monthDay = rule.get('BYMONTHDAY');
	if (every === 'day' || every === 'week') {
		if (monthDay || rule.has('BYMONTH') || rule.has('BYSETPOS') || days.some((day) => !DAYS.includes(day))) return null;
		if (every === 'day' && days.length) {
			if (repeat.interval !== 1) return null;
			repeat.every = 'week';
		}
		repeat.days = days.length ? [...new Set(days.map((day) => DAYS.indexOf(day)))] : [weekday(start)];
		return repeat;
	}
	if (rule.has('BYMONTH') && (every === 'month' || rule.get('BYMONTH') !== String(start.m))) return null;
	if (days.length) {
		const by = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(days[0]!);
		const nth = Number(by?.[1] ?? rule.get('BYSETPOS') ?? NaN);
		if (days.length > 1 || monthDay || !by || DAYS.indexOf(by[2]!) !== weekday(start) || (every === 'year' && !rule.has('BYMONTH'))) return null;
		if (nth === -1 && start.d + 7 > daysInMonth(start.y, start.m)) return { ...repeat, on: 'last' };
		return nth === Math.ceil(start.d / 7) ? { ...repeat, on: 'nth' } : null;
	}
	if (monthDay === '-1' && start.d === daysInMonth(start.y, start.m)) return { ...repeat, on: 'last-day' };
	return monthDay === undefined || monthDay === String(start.d) ? repeat : null;
}

function checkRule(prop: Prop, start: When | null, problems: Problems): { text: UiMessage; repeat: Repeat | null } {
	const rule = ruleParts(prop.value);
	const bad = (message: Phrase, level: IcsProblem['level'] = 'error') => problems.add(level, prop.line, message);
	const frequency = rule.get('FREQ') ?? '';
	if (!/^(?:SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(frequency)) {
		bad(phrase('The repeat has no valid FREQ, such as DAILY or WEEKLY.'));
		return { text: prop.value, repeat: null };
	}
	if (/^(?:SECOND|MINUTE|HOUR)LY$/.test(frequency)) bad(phrase('It repeats within a day, which many calendar apps don’t support.'), 'warning');
	for (const key of rule.keys()) if (!RULE_PARTS.has(key) && !key.startsWith('X-')) bad(phrase('“{part}” isn’t part of a repeat rule.', { part: key }));
	for (const key of ['INTERVAL', 'COUNT']) if (rule.has(key) && !/^[1-9]\d*$/.test(rule.get(key)!)) bad(phrase('{part} must be a whole number, 1 or more.', { part: key }));
	if (rule.has('COUNT') && rule.has('UNTIL')) bad(phrase('The repeat has both COUNT and UNTIL. Only one is allowed.'));
	if (frequency === 'WEEKLY' && /\d/.test(rule.get('BYDAY') ?? '')) bad(phrase('A weekly repeat can’t number its days, as in 2MO.'));
	const end = rule.get('UNTIL');
	if (end !== undefined && start) {
		const until = readWhen(end, start.zone);
		if (!until) bad(phrase('The date in UNTIL can’t be read.'));
		else {
			if (start.dateOnly !== until.dateOnly) bad(phrase(start.dateOnly ? 'UNTIL has a time, but the event is all day. It should be a date.' : 'UNTIL is only a date, but the event has a time. Some apps drop the last one.'), 'warning');
			else if (start.zone && !until.utc && !until.dateOnly) bad(phrase('UNTIL must be in UTC (ending in Z) when the event has a time zone.'), 'warning');
			if (dayNumber(until.day) < dayNumber(start.day)) bad(phrase('The repeat ends before the event starts.'));
		}
	}
	if (!start || problems.wrong.has(prop.line)) return { text: prop.value, repeat: null };
	const repeat = simpleRepeat(rule, start.day);
	if (repeat && repeat.every === 'week' && !repeat.days.includes(weekday(start.day))) {
		bad(phrase('The first date isn’t one of the days it repeats on. Apps disagree about whether it counts.'), 'warning');
		return { text: prop.value, repeat: null };
	}
	return { text: repeat ? repeatText(repeat, start.day) : prop.value, repeat };
}

const DURATION = /^([+-])?P(?:(\d+)W|(?=\dT?|T)(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/;

export function checkCalendar(bytes: Uint8Array): IcsReport {
	if (bytes.length > MAX_ICS_BYTES) throw new ToolError(phrase('This file is larger than {count} MB.', { count: MAX_ICS_BYTES / 1048576 }));
	const problems = new Problems();
	const roots = parse(bytes, problems);
	const report: IcsReport = { events: [], problems: problems.list, others: 0, name: '' };
	const ids = new Map<string, number>();
	for (const calendar of roots) {
		if (calendar.name !== 'VCALENDAR') {
			problems.add('error', calendar.line, phrase('{name} must be inside a VCALENDAR.', { name: calendar.name }));
			continue;
		}
		const version = get(calendar, 'VERSION');
		if (!version) problems.add('error', calendar.line, phrase('The calendar has no VERSION:2.0 line.'));
		else if (version.value.trim() !== '2.0') problems.add('error', version.line, phrase('The version is {version}. Calendar apps expect 2.0.', { version: version.value }));
		if (!get(calendar, 'PRODID')) problems.add('error', calendar.line, phrase('The calendar has no PRODID, which says what made it.'));
		const method = get(calendar, 'METHOD');
		if (method && /^(?:REQUEST|CANCEL|REPLY|COUNTER)$/i.test(method.value.trim())) problems.add('note', method.line, phrase('This is an invitation or a reply, not just an event. Apps may answer the organiser.'));
		report.name ||= unescape(get(calendar, 'X-WR-CALNAME')?.value ?? '');

		const zones = new Map(calendar.children.filter((child) => child.name === 'VTIMEZONE').map((child) => [get(child, 'TZID')?.value.trim() ?? '', { line: child.line, offset: fileZone(child) }]));
		for (const [name, zone] of zones) {
			if (!name) problems.add('error', zone.line, phrase('A time zone has no TZID, so no event can use it.'));
			else if (!zone.offset) problems.add('error', zone.line, phrase('The rules for “{zone}” can’t be read.', { zone: name }));
		}
		const names = new Map<string, string | undefined>();
		/** The IANA name in a TZID, also after a prefix as in /example.org/Europe/Berlin. */
		const known = (name: string) => {
			if (!names.has(name)) names.set(name, [name, name.replace(/^\/[^/]+\/(?:[^/]*\d[^/]*\/)?/, '')].find(isNamedZone));
			return names.get(name);
		};

		const resolve = (when: When, line: number): number | null => {
			if (when.dateOnly) return null;
			if (when.utc) return wallOf(when);
			if (!when.zone) return null;
			const defined = zones.get(when.zone);
			const iana = known(when.zone);
			const wall = wallOf(when);
			if (!defined && !iana) {
				problems.add('error', line, phrase('The time zone “{zone}” isn’t defined in the file and isn’t a standard name, so apps will guess the time.', { zone: when.zone }), `zone ${when.zone}`);
				return null;
			}
			if (!defined) problems.add('note', line, phrase('The rules for “{zone}” aren’t in the file. Apps that don’t know the name will get the time wrong.', { zone: when.zone }), `rules ${when.zone}`);
			const own = defined?.offset?.(wall);
			if (!iana) return own === undefined ? null : wall - own;
			const { ms, gap, offset } = zoneClock(iana)(wall);
			if (gap) problems.add('warning', line, phrase('{time} doesn’t exist in {zone}: the clocks skip it that day. Apps show {shown}.', { time: timeText(when), zone: iana, shown: clockText(ms, iana) }));
			else if (own !== undefined && own !== offset)
				problems.add('error', defined!.line, phrase('The rules in the file put {zone} at UTC{own} on {date}, but it’s UTC{real} then. Some apps will show the wrong time.', {
					zone: iana, own: formatOffset(own), date: toISODate(when.day), real: formatOffset(offset)
				}), `offset ${when.zone}`);
			return ms;
		};

		for (const component of calendar.children) {
			if (component.name !== 'VEVENT') {
				if (component.name !== 'VTIMEZONE') report.others++;
				continue;
			}
			const line = component.line;
			const title = unescape(get(component, 'SUMMARY')?.value ?? '');
			const event: IcsEvent = { line, title, location: unescape(get(component, 'LOCATION')?.value ?? ''), allDay: false, start: '', end: '', zone: '', from: null, to: null, repeats: '', next: [] };
			report.events.push(event);
			const id = get(component, 'UID')?.value.trim();
			if (!id) problems.add('error', line, phrase('The event has no UID. Opening the file twice would add it twice.'));
			else if (!get(component, 'RECURRENCE-ID')) {
				const first = ids.get(id);
				if (first !== undefined) problems.add('error', line, phrase('It has the same UID as the event on line {line}, so apps keep only one of them.', { line: first }));
				else ids.set(id, line);
			}
			if (!get(component, 'DTSTAMP')) problems.add('warning', line, phrase('The event has no DTSTAMP, which the standard requires.'));
			if (!title) problems.add('note', line, phrase('The event has no title.'));

			const startProp = get(component, 'DTSTART');
			const read = (prop: Prop) => {
				const when = readWhen(prop.value, prop.params.get('TZID') ?? '');
				if (!when) problems.add('error', prop.line, phrase('The date “{value}” can’t be read.', { value: prop.value.slice(0, 40) }));
				else if (prop.params.get('VALUE')?.toUpperCase() !== 'DATE' && when.dateOnly) problems.add('warning', prop.line, phrase('A date without a time needs VALUE=DATE.'));
				else if (when.utc && prop.params.has('TZID')) problems.add('warning', prop.line, phrase('It has both a time zone and a Z for UTC. Apps take one or the other.'));
				return when;
			};
			if (!startProp) {
				problems.add('error', line, phrase('The event has no DTSTART, so no app can place it.'));
				continue;
			}
			const start = read(startProp);
			if (!start) continue;
			event.allDay = start.dateOnly;
			event.start = timeText(start);
			event.zone = start.dateOnly ? '' : start.zone;
			event.from = resolve(start, startProp.line);
			if (!start.dateOnly && !start.zone) problems.add('note', startProp.line, phrase('No time zone: it happens at that clock time wherever the device is.'));

			const endProp = get(component, 'DTEND');
			const length = get(component, 'DURATION');
			if (endProp && length) problems.add('error', length.line, phrase('The event has both an end and a duration. Only one is allowed.'));
			if (endProp) {
				const end = read(endProp);
				if (end) {
					event.end = end.dateOnly && start.dateOnly ? toISODate(addDays(end.day, -1)) : timeText(end);
					event.to = resolve(end, endProp.line);
					if (end.dateOnly !== start.dateOnly) problems.add('error', endProp.line, phrase('The start and end must both have a time, or neither.'));
					else {
						const before = event.from !== null && event.to !== null ? event.to < event.from : wallOf(end) < wallOf(start);
						if (before) problems.add('error', endProp.line, phrase('The event ends before it starts.'));
						else if (start.dateOnly && wallOf(end) === wallOf(start)) {
							event.end = event.start;
							problems.add('warning', endProp.line, phrase('An all-day event ends on the day after its last day. This one ends on its first.'));
						}
					}
				}
			} else if (length) {
				const m = DURATION.exec(length.value.trim());
				if (!m || m[1] === '-') problems.add('error', length.line, phrase('The duration “{value}” can’t be read.', { value: length.value.slice(0, 40) }));
				else if (event.from !== null) event.to = event.from + ((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 86_400 + Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) * 1000;
			}

			const ruleProps = component.props.filter((prop) => prop.name === 'RRULE');
			if (ruleProps.length > 1) problems.add('warning', ruleProps[1]!.line, phrase('The event has more than one repeat rule. Apps use only one.'));
			if (ruleProps[0]) {
				const { text, repeat } = checkRule(ruleProps[0], start, problems);
				event.repeats = text;
				const skipped = new Set<string>();
				for (const prop of component.props.filter((p) => p.name === 'EXDATE'))
					for (const value of prop.value.split(',')) {
						const when = readWhen(value, prop.params.get('TZID') ?? '');
						if (!when) problems.add('error', prop.line, phrase('The date “{value}” can’t be read.', { value: value.slice(0, 40) }));
						else if (when.dateOnly !== start.dateOnly) problems.add('warning', prop.line, phrase('A skipped date is written differently from the start, so apps may not skip it.'));
						else skipped.add(when.utc && start.zone && !start.utc && known(start.zone) ? clockText(wallOf(when), known(start.zone)!) : timeText(when));
					}
				if (repeat) {
					const zone = start.utc ? 'UTC' : (known(start.zone) ?? '');
					const probe: CalendarEvent = { uid: '', title: '', allDay: start.dateOnly, startDate: toISODate(start.day), startTime: event.start.slice(11), endDate: toISODate(start.day), endTime: event.start.slice(11), zone, location: '', description: '', url: '', repeat, reminders: [] };
					event.next = occurrences(probe, 12 + skipped.size).filter(({ start: at }) => !skipped.has(at)).slice(0, 12).map(({ start: at, from }) => ({ start: at, from }));
					// The file's rules can be right in winter and wrong in summer, and a later date can fall in a skipped hour.
					if (zone && !start.utc) {
						let checked = 0;
						for (const day of repeatDates(start.day, repeat)) {
							if (checked++ === 60) break;
							resolve({ ...start, day }, startProp.line);
						}
					}
				}
			}

			for (const alarm of component.children.filter((child) => child.name === 'VALARM')) {
				const trigger = get(alarm, 'TRIGGER');
				if (!trigger) problems.add('error', alarm.line, phrase('A reminder doesn’t say when: it has no TRIGGER.'));
				else if (!DURATION.test(trigger.value.trim()) && !readWhen(trigger.value)?.utc) problems.add('error', trigger.line, phrase('The reminder time “{value}” can’t be read.', { value: trigger.value.slice(0, 40) }));
				if (!get(alarm, 'ACTION')) problems.add('error', alarm.line, phrase('A reminder has no ACTION, such as DISPLAY.'));
			}
		}
	}
	const rank = { error: 0, warning: 1, note: 2 };
	problems.list.sort((a, b) => rank[a.level] - rank[b.level] || a.line - b.line);
	return report;
}

/** A label for each level of problem, for the page. */
export const LEVELS: Record<IcsProblem['level'], string> = { error: uiLabel('Problem'), warning: uiLabel('Warning'), note: uiLabel('Note') };
