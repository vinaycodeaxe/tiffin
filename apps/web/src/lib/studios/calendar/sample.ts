/** A made-up calendar file with mistakes that real ones have, for trying the checker. */
import type { TFile } from '@tiffin/core';
import { makeFile } from '@tiffin/tools/lib/util';

const lines = [
	'BEGIN:VCALENDAR',
	'VERSION:2.0',
	'PRODID:-//Example//Old exporter//EN',
	'X-WR-CALNAME:Team calendar',
	// New York changed its rules in 2007. Files with the old ones are an hour out for three weeks each March.
	'BEGIN:VTIMEZONE',
	'TZID:America/New_York',
	'BEGIN:DAYLIGHT',
	'DTSTART:19870405T020000',
	'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU',
	'TZOFFSETFROM:-0500',
	'TZOFFSETTO:-0400',
	'END:DAYLIGHT',
	'BEGIN:STANDARD',
	'DTSTART:19671029T020000',
	'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
	'TZOFFSETFROM:-0400',
	'TZOFFSETTO:-0500',
	'END:STANDARD',
	'END:VTIMEZONE',
	'BEGIN:VEVENT',
	'UID:standup@example.com',
	'DTSTAMP:20260201T090000Z',
	'SUMMARY:Stand-up',
	'DTSTART;TZID=America/New_York:20260302T090000',
	'DTEND;TZID=America/New_York:20260302T091500',
	'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=8',
	'END:VEVENT',
	'BEGIN:VEVENT',
	'UID:standup@example.com',
	'DTSTAMP:20260201T090000Z',
	'SUMMARY:Office closed',
	'DTSTART;VALUE=DATE:20260320',
	'DTEND;VALUE=DATE:20260320',
	'END:VEVENT',
	'BEGIN:VEVENT',
	'UID:review@example.com',
	'DTSTAMP:20260201T090000Z',
	'SUMMARY:Quarterly review',
	'DTSTART;TZID=India Standard Time:20260331T160000',
	'DTEND;TZID=India Standard Time:20260331T170000',
	'END:VEVENT',
	'END:VCALENDAR',
	''
];

export const calendarSample = (): TFile =>
	makeFile('team-calendar.ics', 'text/calendar', lines.join('\r\n'));
