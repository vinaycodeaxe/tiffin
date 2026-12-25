import { describe, expect, it, vi } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { wallToInstant, zoneOffset } from '../src/lib/datetime';
import { checkCalendar } from '../src/lib/ics-check';
import { dateOrder, eventsFromTable, guessEventColumns, readTime, sampleEventsCsv } from '../src/lib/ics-table';
import { clockChanges, clockText, eventProblem, newEvent, occurrences, repeatRule, repeatText, writeCalendar, zoneClock, zoneLines, type CalendarEvent, type Repeat } from '../src/lib/ics';
import { parseISODate } from '../src/lib/dates';
import { cellText, readBook, tableOf } from '../src/lib/sheets';
import { file } from './helpers';

const NOW = Date.UTC(2026, 0, 1);
const event = (part: Partial<CalendarEvent>) => newEvent({ uid: 'u1', title: 'Call', startDate: '2026-03-02', endDate: '2026-03-02', zone: 'America/New_York', ...part });
const weekly: Repeat = { every: 'week', interval: 1, days: [1], on: 'date' };
const check = (text: string) => {
	const report = checkCalendar(new Uint8Array(Buffer.from(text)));
	return { ...report, said: report.problems.map((p) => `${p.level} ${p.line}: ${renderMessage(p.message)}`) };
};
const starts = (e: CalendarEvent, n: number) => occurrences(e, n).map((o) => o.start);

describe('repeating events', () => {
	it('stays at the same clock time when the clocks change, so the time elsewhere moves', () => {
		const list = occurrences(event({ repeat: weekly }), 3);
		expect(list.map((o) => o.start)).toEqual(['2026-03-02 09:00', '2026-03-09 09:00', '2026-03-16 09:00']);
		// New York changes on 8 March. India doesn't, so the call comes an hour earlier there.
		expect(list.map((o) => clockText(o.from!, 'Asia/Kolkata'))).toEqual(['2026-03-02 19:30', '2026-03-09 18:30', '2026-03-16 18:30']);
		expect(list.map((o) => (o.to! - o.from!) / 60_000)).toEqual([60, 60, 60]);
	});

	it('says when a clock time is skipped or comes twice', () => {
		const at = (startDate: string, startTime: string, zone: string) => occurrences(event({ startDate, startTime, endDate: startDate, endTime: startTime, zone }), 1)[0]!;
		expect(at('2026-03-29', '02:30', 'Europe/Berlin')).toMatchObject({ skipped: true, twice: false });
		expect(clockText(at('2026-03-29', '02:30', 'Europe/Berlin').from!, 'Europe/Berlin')).toBe('2026-03-29 03:30');
		expect(at('2026-10-25', '02:30', 'Europe/Berlin')).toMatchObject({ skipped: false, twice: true, from: Date.UTC(2026, 9, 25, 0, 30) });
		expect(at('2026-04-05', '01:45', 'Australia/Lord_Howe')).toMatchObject({ skipped: false, twice: true });
		expect(at('2026-07-01', '02:30', 'Europe/Berlin')).toMatchObject({ skipped: false, twice: false });
	});

	it('works out times near a clock change exactly as looking each one up does', () => {
		for (const zone of ['America/New_York', 'Europe/London', 'Africa/Casablanca', 'Australia/Lord_Howe', 'Pacific/Chatham', 'America/St_Johns', 'Africa/Cairo', 'Pacific/Apia'])
			for (const { wall } of clockChanges(zone, Date.UTC(zone === 'Pacific/Apia' ? 2011 : 2026, 0, 1), Date.UTC(zone === 'Pacific/Apia' ? 2012 : 2027, 0, 1)))
				for (let time = Math.floor(wall / 86_400_000 - 1) * 86_400_000; time < wall + 2 * 86_400_000; time += 1_500_000) {
					const slow = wallToInstant(time, zone);
					expect(zoneClock(zone)(time), `${zone} ${new Date(time).toISOString()}`).toMatchObject({ ...slow, offset: zoneOffset(slow.ms, zone) });
				}
	}, 60_000);

	it('follows the calendar: short months, last days, numbered weekdays, leap years and Monday weeks', () => {
		const from = (startDate: string, repeat: Partial<Repeat>) => event({ allDay: true, startDate, endDate: startDate, zone: '', repeat: { every: 'month', interval: 1, days: [], on: 'date', ...repeat } });
		expect(starts(from('2026-01-31', {}), 4)).toEqual(['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31']);
		expect(starts(from('2026-01-31', { on: 'last-day' }), 3)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
		expect(starts(from('2026-01-29', { on: 'nth' }), 3)).toEqual(['2026-01-29', '2026-04-30', '2026-07-30']);
		expect(starts(from('2026-01-29', { on: 'last' }), 3)).toEqual(['2026-01-29', '2026-02-26', '2026-03-26']);
		expect(starts(from('2024-02-29', { every: 'year' }), 3)).toEqual(['2024-02-29', '2028-02-29', '2032-02-29']);
		expect(starts(from('2026-01-07', { every: 'week', interval: 2, days: [3, 0], count: 4 }), 9)).toEqual(['2026-01-07', '2026-01-11', '2026-01-21', '2026-01-25']);
		expect(starts(from('2026-01-30', { every: 'day', interval: 2, until: '2026-02-03' }), 9)).toEqual(['2026-01-30', '2026-02-01', '2026-02-03']);
		expect(repeatRule(from('2026-01-07', { every: 'week', interval: 2, days: [0, 3], count: 4 }))).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,SU;COUNT=4');
		expect(repeatRule(from('2026-11-26', { every: 'year', on: 'nth' }))).toBe('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH');
		// The last day counts in full where the event is, whatever UTC says.
		expect(repeatRule(event({ repeat: { ...weekly, until: '2026-06-29' } }))).toBe('FREQ=WEEKLY;BYDAY=MO;UNTIL=20260630T035959Z');
		expect(renderMessage(repeatText({ ...weekly, interval: 2, days: [1, 4], until: '2026-06-30' }, parseISODate('2026-03-02')!))).toBe('Every 2 weeks on Monday, Thursday, until 30 June 2026');
		expect(renderMessage(repeatText({ every: 'year', interval: 1, days: [], on: 'last' }, parseISODate('2026-05-25')!))).toBe('Every year on the last Monday of May');
	});
});

describe('writing .ics', () => {
	it('writes times with their zone, all-day ends, reminders and safe text', () => {
		const text = writeCalendar([
			event({ title: 'Plan, review; next\\step', location: 'Café – पुणे '.repeat(8), description: 'line one\nline two', url: 'https://example.com/a', repeat: { ...weekly, count: 3 }, reminders: [15, 0] }),
			event({ uid: 'u2', title: 'Trip', allDay: true, startDate: '2026-02-27', endDate: '2026-03-01', reminders: [1440 - 540, -540] }),
			event({ uid: 'u3', zone: 'UTC' }), event({ uid: 'u4', zone: '' })
		], NOW);
		for (const line of text.split('\r\n')) expect(Buffer.byteLength(line), line).toBeLessThanOrEqual(75);
		expect(text).not.toMatch(/[^\r]\n/);
		const lines = text.replace(/\r\n /g, '').split('\r\n');
		for (const line of [
			'DTSTAMP:20260101T000000Z', 'DTSTART;TZID=America/New_York:20260302T090000', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3', 'SUMMARY:Plan\\, review\\; next\\\\step', 'DESCRIPTION:line one\\nline two', 'TRIGGER:-PT15M', 'TRIGGER:PT0M',
			'DTSTART;VALUE=DATE:20260227', 'DTEND;VALUE=DATE:20260302', 'TRIGGER:-PT15H', 'TRIGGER:PT9H', 'DTSTART:20260302T090000Z', 'DTSTART:20260302T090000'
		]) expect(lines, line).toContain(line);
		expect(lines.filter((line) => line === 'BEGIN:VTIMEZONE')).toHaveLength(1);
		expect(() => writeCalendar([])).toThrow(/at least one event/);
		expect(() => writeCalendar([event({ title: '' })])).toThrow(/title/);
	});

	it('names zones as calendars do now, not as browsers used to', () => {
		const text = writeCalendar([event({ zone: 'Asia/Calcutta' }), event({ uid: 'u2', zone: 'Asia/Kolkata' })], NOW);
		expect(text).not.toContain('Calcutta');
		expect(text.match(/TZID:Asia\/Kolkata/g)).toHaveLength(1);
		expect(text.match(/DTSTART;TZID=Asia\/Kolkata:20260302T090000/g)).toHaveLength(2);
	});

	it('describes each zone so that an app without its name gets every hour right', () => {
		const from = Date.UTC(2026, 0, 15);
		expect(zoneLines('America/New_York', from, from).join('\n')).toBe([
			'BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:DAYLIGHT', 'DTSTART:20250309T020000', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
			'BEGIN:STANDARD', 'DTSTART:20251102T020000', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD', 'END:VTIMEZONE'
		].join('\n'));
		expect(zoneLines('Europe/Berlin', from, from).join('\n')).toContain('RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU');
		expect(zoneLines('Asia/Kolkata', from, from)).toEqual(['BEGIN:VTIMEZONE', 'TZID:Asia/Kolkata', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0530', 'TZOFFSETTO:+0530', 'TZNAME:GMT+5:30', 'END:STANDARD', 'END:VTIMEZONE']);
		// Mexico stopped changing its clocks in 2022: a rule from then must not run on for ever.
		expect(zoneLines('America/Mexico_City', Date.UTC(2023, 0, 5), from).join('\n')).not.toContain('RRULE');
	});

	it.each(['America/New_York', 'Europe/London', 'Europe/Dublin', 'Australia/Sydney', 'Australia/Lord_Howe', 'America/St_Johns', 'Africa/Casablanca', 'Africa/Cairo', 'America/Santiago', 'Asia/Kathmandu', 'Asia/Jerusalem', 'Pacific/Chatham'])('reads its own file for %s back without a doubt', (zone) => {
		const text = writeCalendar([event({ zone, startTime: '12:00', endTime: '13:00', repeat: { every: 'day', interval: 9, days: [], on: 'date' } })], NOW);
		const report = check(text);
		expect(report.said).toEqual([]);
		const [first] = report.events;
		expect(first!.from).toBe(Date.UTC(2026, 2, 2, 12) - zoneOffset(first!.from!, zone));
		expect(first!.next).toHaveLength(12);
	});
});

describe('events with mistakes', () => {
	it('are refused with a reason', () => {
		const problem = (part: Partial<CalendarEvent>) => renderMessage(eventProblem(event(part)) ?? 'fine');
		expect(problem({})).toBe('fine');
		expect(problem({ endTime: '08:00' })).toMatch(/ends before/);
		expect(problem({ endDate: '2026-03-03', endTime: '01:00' })).toBe('fine');
		expect(problem({ startDate: '2026-02-30' })).toMatch(/start date/);
		expect(problem({ zone: 'Mars/Base' })).toMatch(/isn’t a time zone/);
		expect(problem({ url: 'example.com' })).toMatch(/https/);
		expect(problem({ repeat: { ...weekly, days: [2] } })).toMatch(/on a Monday/);
		expect(problem({ repeat: { ...weekly, until: '2026-03-01' } })).toMatch(/before the event starts/);
		expect(problem({ repeat: { ...weekly, interval: 0 } })).toMatch(/1 to 999/);
	});
});

const calendar = (...lines: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//y//EN', ...lines, 'END:VCALENDAR', ''].join('\r\n');
const block = (...lines: string[]) => ['BEGIN:VEVENT', 'UID:1', 'DTSTAMP:20260101T000000Z', 'SUMMARY:S', ...lines, 'END:VEVENT'];

describe('checking an .ics file', () => {
	it('finds the times that will be wrong', () => {
		// The rules of 2006, before the United States moved its clock changes: still common in old exports.
		const rules = ['BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:DAYLIGHT', 'DTSTART:19870405T020000', 'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT', 'BEGIN:STANDARD', 'DTSTART:19671029T020000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD', 'END:VTIMEZONE'];
		const old = check(calendar(...rules, ...block('DTSTART;TZID=America/New_York:20260302T090000', 'DTEND;TZID=America/New_York:20260302T100000', 'RRULE:FREQ=WEEKLY')));
		expect(old.said).toEqual(['error 4: The rules in the file put America/New_York at UTC-05:00 on 2026-03-09, but it’s UTC-04:00 then. Some apps will show the wrong time.']);
		const said = (...lines: string[]) => check(calendar(...block(...lines))).said.join('\n');
		expect(said('DTSTART;TZID=India Standard Time:20260302T090000', 'DURATION:PT1H')).toMatch(/error 8: The time zone “India Standard Time” isn’t defined/);
		expect(said('DTSTART;TZID=Asia/Kolkata:20260302T090000', 'DURATION:PT1H')).toMatch(/note 8: The rules for “Asia\/Kolkata” aren’t in the file/);
		expect(said('DTSTART;TZID=Europe/Berlin:20260329T023000', 'DURATION:PT1H')).toMatch(/02:30 doesn’t exist in Europe\/Berlin.*03:30/);
		expect(said('DTSTART:20260302T090000')).toMatch(/No time zone/);
	});

	it('uses the file’s own rules for a zone nobody else knows', () => {
		const report = check(calendar('BEGIN:VTIMEZONE', 'TZID:Office', 'BEGIN:STANDARD', 'DTSTART:20001029T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=SU;BYMONTHDAY=25,26,27,28,29,30,31', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:20000326T020000', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'END:DAYLIGHT', 'END:VTIMEZONE',
			...block('DTSTART;TZID=Office:20260701T090000', 'DTEND;TZID=Office:20260701T093000'), ...['BEGIN:VEVENT', 'UID:2', 'DTSTAMP:20260101T000000Z', 'SUMMARY:W', 'DTSTART;TZID=Office:20260101T090000', 'DTEND;TZID=Office:20260101T093000', 'END:VEVENT']));
		expect(report.said).toEqual([]);
		expect(report.events.map((e) => e.from)).toEqual([Date.UTC(2026, 6, 1, 7), Date.UTC(2026, 0, 1, 8)]);
	});

	it('reports what apps trip over, with the line it is on', () => {
		const said = (...lines: string[]) => check(calendar(...block(...lines))).said.join('\n');
		expect(said('DTSTART:20260302T090000Z', 'DTEND:20260302T080000Z')).toMatch(/error 9: The event ends before/);
		expect(said('DTSTART;VALUE=DATE:20260302', 'DTEND;VALUE=DATE:20260302')).toMatch(/warning 9: An all-day event ends on the day after/);
		expect(said('DTSTART:2026-03-02T09:00', 'DTEND:20260302T100000Z')).toMatch(/error 8: The date “2026-03-02T09:00” can’t be read/);
		expect(said('DTSTART:20260302T090000Z', 'RRULE:FREQ=WEEKLY;COUNT=2;UNTIL=20260401T000000Z')).toMatch(/both COUNT and UNTIL/);
		expect(said('DTSTART;TZID=Asia/Kolkata:20260302T090000', 'RRULE:FREQ=DAILY;UNTIL=20260401T000000')).toMatch(/UNTIL must be in UTC/);
		expect(said('DTSTART:20260302T090000Z', 'RRULE:FREQ=WEEKLY;BYDAY=TU')).toMatch(/first date isn’t one of the days/);
		expect(said('DTSTART:20260302T090000Z', 'RRULE:EVERY=WEEK')).toMatch(/no valid FREQ/);
		expect(said('DTSTART:20260302T090000Z', 'BEGIN:VALARM', 'TRIGGER:15 minutes', 'END:VALARM')).toMatch(/no ACTION[\s\S]*“15 minutes” can’t be read/);
		expect(said('LOCATION:x')).toMatch(/no DTSTART/);
		const twice = check(calendar(...block('DTSTART:20260302T090000Z', 'DURATION:PT1H'), ...block('DTSTART:20260303T090000Z', 'DURATION:PT1H')));
		expect(twice.said).toEqual(['error 11: It has the same UID as the event on line 4, so apps keep only one of them.']);
		const bare = check('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20260302T090000Z\nnonsense\n');
		expect(bare.said).toEqual(expect.arrayContaining(['error 1: The calendar has no VERSION:2.0 line.', 'error 2: The event has no UID. Opening the file twice would add it twice.', 'error 4: This line isn’t a property: “nonsense”.', 'error 1: BEGIN:VCALENDAR is never closed.']));
	});

	it('shows what repeats, without the dates that are skipped', () => {
		const report = check(calendar(...block('DTSTART:20260302T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1;COUNT=4', 'EXDATE:20260406T090000Z')));
		expect(renderMessage(report.events[0]!.repeats)).toBe('Every month on the first Monday, 4 times');
		expect(report.events[0]!.next.map((n) => n.start)).toEqual(['2026-03-02 09:00', '2026-05-04 09:00', '2026-06-01 09:00']);
		const [twice] = check(calendar(...block('DTSTART:20260302T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;BYDAY=MO,MO;COUNT=3'))).events;
		expect(renderMessage(twice!.repeats)).toBe('Every week on Monday, 3 times');
		expect(twice!.next.map((n) => n.start)).toEqual(['2026-03-02 09:00', '2026-03-09 09:00', '2026-03-16 09:00']);
		const complex = check(calendar(...block('DTSTART:20260302T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=YEARLY;BYWEEKNO=10;BYDAY=MO')));
		expect(complex.events[0]).toMatchObject({ repeats: 'FREQ=YEARLY;BYWEEKNO=10;BYDAY=MO', next: [] });
		expect(complex.said).toEqual([]);
	});

	it('checks thousands of daily events without looking every date up again', () => {
		const events = Array.from({ length: 2000 }, (_, i) => event({ uid: String(i), repeat: { every: 'day', interval: 1, days: [], on: 'date' } }));
		const text = writeCalendar(events, NOW);
		// Each lookup is slow, and there are 120,000 dates here on about 60 different days.
		const lookups = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
		const report = check(text);
		expect(lookups.mock.calls.length).toBeLessThan(1000);
		lookups.mockRestore();
		expect(report.said).toEqual([]);
		expect(report.events).toHaveLength(2000);
	}, 60_000);

	it('reads files that aren’t clean UTF-8, and says so', () => {
		const text = writeCalendar([event({ title: 'अनीता से मिलना' })], NOW);
		const cut = Buffer.from(text.replace('मिलना', 'मिलना#'));
		cut[cut.indexOf('#')] = 0xe0;
		for (const [bytes, title] of [[cut, 'अनीता से मिलना\ufffd'], [Buffer.from(`\ufeff${text}`, 'utf16le'), 'अनीता से मिलना']] as const) {
			const report = checkCalendar(new Uint8Array(bytes));
			expect(report.events.map((e) => e.title)).toEqual([title]);
			expect(report.problems.map((p) => renderMessage(p.message))).toEqual([expect.stringContaining('isn’t UTF-8')]);
		}
	});

	it('refuses other files', () => {
		expect(() => check('name,date\nx,1')).toThrow(/isn’t a calendar file/);
		expect(() => check('')).toThrow(/isn’t a calendar file/);
	});
});

describe('events from a table', () => {
	it('reads the sample, and every row becomes the event it describes', async () => {
		const table = tableOf((await readBook(file('events.csv', 'text/csv', sampleEventsCsv))).sheets[0]!);
		const fields = guessEventColumns(table.headers);
		expect(fields).toEqual(['title', 'startDate', 'startTime', 'endTime', 'zone', 'location', 'repeat', 'until', 'reminder']);
		const { events, problems } = eventsFromTable(table.rows.map((row) => row.map(cellText)), fields, { order: 'dmy', zone: 'Asia/Kolkata', numbers: table.numbers });
		expect(problems).toEqual([]);
		expect(events).toMatchObject([
			{ title: 'Team call', zone: 'America/New_York', startTime: '09:00', endTime: '09:30', repeat: { every: 'week', days: [1], until: '2026-06-29' }, reminders: [15] },
			{ title: 'Yoga class', location: 'Studio 4, Pune', repeat: { every: 'week', days: [2, 4] }, reminders: [60] }, { title: 'Rent due', allDay: true, repeat: { every: 'month' }, reminders: [900] }
		]);
		expect(check(writeCalendar(events, NOW)).said).toEqual([]);
	});

	it('takes Start and End for times when that’s what the cells hold', () => {
		const rows = [['Yoga', '3 March 2026', '7:00', '8:00 am'], ['Rent', '5 March 2026', '', '']];
		const fields = guessEventColumns(['Event', 'Date', 'Start', 'End'], rows);
		expect(fields).toEqual(['title', 'startDate', 'startTime', 'endTime']);
		const { events, problems } = eventsFromTable(rows, fields, { order: 'dmy', zone: '', numbers: [2, 3] });
		expect(problems).toEqual([]);
		expect(events).toMatchObject([{ startDate: '2026-03-03', startTime: '07:00', endTime: '08:00' }, { startDate: '2026-03-05', allDay: true }]);
		expect(guessEventColumns(['Event', 'From', 'To'], [['Trip', '3 March 2026', '5 March 2026 18:00']])).toEqual(['title', 'startDate', 'endDate']);
		// The day someone asked for leave, and the days they're away.
		expect(guessEventColumns(['Event', 'Date', 'From', 'To'], [['Leave', '1 March 2026', '3/25/2026', '3/27/2026']])).toEqual(['title', null, 'startDate', 'endDate']);
	});

	it.each(['All day', 'TBA', 'noon', '9'])('keeps the times of a timetable that has “%s” under Start', (odd) => {
		// After a start time, "All day" could mean either, so that's always reported.
		const rows = [['Maths', '3 March 2026', '9:00', '10:00'], ['Sports', '4 March 2026', odd, ''], ['Art', '5 March 2026', '11:00', '12:00'], ['Trip', '6 March 2026', '9:00', 'All day']];
		const { events, problems } = eventsFromTable(rows, guessEventColumns(['Event', 'Date', 'Start', 'End'], rows), { order: 'dmy', zone: '', numbers: [2, 3, 4, 5] });
		const sports = odd === 'All day' ? [{ title: 'Sports', allDay: true, startDate: '2026-03-04' }] : [];
		expect(events).toMatchObject([{ title: 'Maths', allDay: false, startTime: '09:00', endTime: '10:00' }, ...sports, { title: 'Art', allDay: false, startTime: '11:00', endTime: '12:00' }]);
		expect(problems.map(({ row, message }) => `${row} ${renderMessage(message)}`)).toEqual([...(sports.length ? [] : [`3 The time “${odd}” can’t be read.`]), '5 The time “All day” can’t be read.']);
	});

	it('works out the order of dates, or says that it can’t', () => {
		expect([['2026-03-04'], ['03/04/2026'], ['03/04/2026', '25/12/2026'], ['3/25/26', '03/04/2026'], ['25/12/2026', '12/25/2026']].map((v) => dateOrder(v))).toEqual(['clear', 'unclear', 'dmy', 'mdy', 'mixed']);
		expect([['Wed 3/4/2026'], ['Thursday, 3/5/2026 9:00 AM'], ['Wed 3/4/2026', 'Fri 12/25/2026'], ['5/5/2026']].map((v) => dateOrder(v))).toEqual(['unclear', 'unclear', 'mdy', 'clear']);
		const read = (date: string, order: 'dmy' | 'mdy' = 'dmy') => eventsFromTable([['x', date]], ['title', 'startDate'], { order, zone: '', numbers: [2] }).events[0]?.startDate;
		expect(['4/3/26', '04.03.2026', '4 Mar 2026', '4th March, 2026', 'Wed, 4-Mar-26', '20260304', '2026/3/4'].map((d) => read(d))).toEqual(Array(7).fill('2026-03-04'));
		expect([read('3/4/2026', 'mdy'), read('March 4, 2026'), read('31/02/2026'), read('soon')]).toEqual(['2026-03-04', '2026-03-04', undefined, undefined]);
		expect(['9:00', '9 AM', '09.30', '12:15 am', '12pm', '21:30:00', '25:00', '13 pm', '9'].map(readTime)).toEqual(['09:00', '09:00', '09:30', '00:15', '12:00', '21:30', null, null, null]);
	});

	it('reads yes and no in English, and reports other words instead of guessing', () => {
		const read = (allDay: string, time: string) => eventsFromTable([['Trip', '2026-03-02', time, allDay]], ['title', 'startDate', 'startTime', 'allDay'], { order: 'dmy', zone: '', numbers: [2] });
		const allDay = (value: string, time = '09:00') => read(value, time).events[0]?.allDay;
		expect([allDay('Yes'), allDay('No'), allDay(''), allDay('-')]).toEqual([true, false, false, false]);
		expect([allDay('', ''), allDay('-', '')]).toEqual([true, true]);
		const { events, problems } = read('sí', '09:00');
		expect(events).toEqual([]);
		expect(renderMessage(problems[0]!.message)).toBe('The all-day value “sí” can’t be read. Write yes or no in English.');
	});

	it('reports a row with an end time but no start time, unless it’s marked all day', () => {
		const read = (start: string, allDay: string) => {
			const { events, problems } = eventsFromTable([['Hand in', '2026-03-03', start, '17:00', allDay]], ['title', 'startDate', 'startTime', 'endTime', 'allDay'], { order: 'dmy', zone: '', numbers: [2] });
			return [...events.map((event) => event.allDay), ...problems.map(({ row, message }) => `${row} ${renderMessage(message)}`)];
		};
		expect(read('', '')).toEqual(['2 There is no start time.']);
		expect([read('', 'yes'), read('All day', '')]).toEqual([[true], [true]]);
	});

	it('ends an all-day event the day before, when it ends at midnight as in Outlook’s files', () => {
		const fields = guessEventColumns(['Subject', 'Start Date', 'Start Time', 'End Date', 'End Time', 'All day event']);
		const last = (...row: string[]) => eventsFromTable([['Trip', ...row]], fields, { order: 'mdy', zone: '', numbers: [2] }).events[0]!.endDate;
		expect(last('1/26/2026', '12:00:00 AM', '1/27/2026', '12:00:00 AM', 'True')).toBe('2026-01-26');
		expect(last('1/26/2026', '12:00:00 AM', '1/29/2026', '12:00:00 AM', 'True')).toBe('2026-01-28');
		expect(last('1/26/2026', '', '1/27/2026', '', 'True')).toBe('2026-01-27');
		expect(last('1/26/2026', '12:00:00 AM', '1/26/2026', '12:00:00 AM', 'True')).toBe('2026-01-26');
		expect(last('1/26/2026', '12:00:00 AM', '1/27/2026', '12:00:00 AM', 'False')).toBe('2026-01-27');
	});

	it('reports each row it cannot use and keeps the rest', () => {
		const fields = guessEventColumns(['Subject', 'Start Date', 'Start Time', 'End Date', 'End Time', 'All Day Event', 'Recurrence', 'Time Zone']);
		const { events, problems } = eventsFromTable([
			['Late', '2026-03-02', '23:30', '', '', '', '', ''], ['Party', '2026-03-02', '22:00', '', '01:00', '', '', ''], ['Holiday', '2026-03-02', '', '2026-03-04', '', 'TRUE', '', ''], ['Joined', '2026-03-02 9:15 am', '', '', '', '', 'Every 2 weeks', ''],
			['', '2026-03-02', '', '', '', '', '', ''], ['Bad date', '2026-13-02', '', '', '', '', '', ''], ['Bad zone', '2026-03-02', '9:00', '', '', '', '', 'IST'], ['Bad repeat', '2026-03-02', '9:00', '', '', '', 'sometimes', ''], ['', '', '', '', '', '', '', '']
		], fields, { order: 'dmy', zone: 'UTC', numbers: [2, 3, 4, 5, 6, 7, 8, 9, 10] });
		expect(events.map((e) => [e.title, e.startTime, e.endDate, e.endTime, e.allDay])).toEqual([['Late', '23:30', '2026-03-03', '00:30', false], ['Party', '22:00', '2026-03-03', '01:00', false], ['Holiday', '09:00', '2026-03-04', '10:00', true], ['Joined', '09:15', '2026-03-02', '10:15', false]]);
		expect(events[3]!.repeat).toMatchObject({ every: 'week', interval: 2 });
		expect(problems.map((p) => `${p.row} ${renderMessage(p.message)}`)).toEqual(['6 Give the event a title.', '7 The date “2026-13-02” can’t be read.', expect.stringMatching(/^8 “IST” isn’t a time zone/), expect.stringMatching(/^9 The repeat “sometimes” can’t be read/)]);
		expect(() => eventsFromTable([], [null, 'title'], { order: 'dmy', zone: '', numbers: [] })).toThrow(/title and the start date/);
	});
});
