/** The event form's fields, and the calendar event they describe. */
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import {
	addDays,
	dayNumber,
	daysInMonth,
	parseISODate,
	toISODate,
	weekday
} from '@tiffin/tools/lib/dates';
import { newEvent, repeatText, type CalendarEvent, type Repeat } from '@tiffin/tools/lib/ics';
import { here } from './times.js';

export interface Draft {
	uid: string;
	title: string;
	allDay: boolean;
	startDate: string;
	startTime: string;
	endDate: string;
	endTime: string;
	/** The same clock time wherever the device is, instead of a time zone. */
	anywhere: boolean;
	zone: string;
	location: string;
	description: string;
	url: string;
	every: Repeat['every'] | 'never';
	interval: number | null;
	days: number[];
	/** The weekday an opened event starts on. It's one of `days`, and goes where the start goes. */
	own: number | null;
	on: Repeat['on'];
	ends: 'never' | 'until' | 'count';
	until: string;
	count: number | null;
	reminders: number[];
}

/** 9:00, in minutes after midnight. */
const NINE = 540;
/** Minutes before the start. All-day events have no time, so theirs count from midnight as the day begins. */
export const reminders = {
	timed: [
		{ minutes: 0, label: uiLabel('When it starts') },
		{ minutes: 5, label: uiLabel('5 minutes before') },
		{ minutes: 10, label: uiLabel('10 minutes before') },
		{ minutes: 15, label: uiLabel('15 minutes before') },
		{ minutes: 30, label: uiLabel('30 minutes before') },
		{ minutes: 60, label: uiLabel('1 hour before') },
		{ minutes: 120, label: uiLabel('2 hours before') },
		{ minutes: 1440, label: uiLabel('1 day before') },
		{ minutes: 2880, label: uiLabel('2 days before') },
		{ minutes: 10_080, label: uiLabel('1 week before') }
	],
	allDay: [
		{ minutes: -NINE, label: uiLabel('At 9:00 that day') },
		{ minutes: 360, label: uiLabel('At 18:00 the day before') },
		{ minutes: 1440 - NINE, label: uiLabel('At 9:00 the day before') },
		{ minutes: 10_080 - NINE, label: uiLabel('At 9:00 a week before') }
	]
};

/** A reminder in words, also when it came from a table and isn't one of the choices. */
export function reminderWords(minutes: number, allDay: boolean): UiMessage {
	const known = reminders[allDay ? 'allDay' : 'timed'].find((choice) => choice.minutes === minutes);
	if (known) return known.label;
	if (minutes % 1440 === 0) return phrase('{count} days before', { count: minutes / 1440 });
	if (minutes % 60 === 0) return phrase('{count} hours before', { count: minutes / 60 });
	return phrase('{count} minutes before', { count: minutes });
}

export function blank(): Draft {
	const today = new Date();
	const tomorrow = toISODate(
		addDays({ y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() }, 1)
	);
	return {
		uid: crypto.randomUUID(),
		title: '',
		allDay: false,
		startDate: tomorrow,
		startTime: '09:00',
		endDate: tomorrow,
		endTime: '10:00',
		anywhere: false,
		zone: here,
		location: '',
		description: '',
		url: '',
		every: 'never',
		interval: 1,
		days: [],
		own: null,
		on: 'date',
		ends: 'never',
		until: '',
		count: 10,
		reminders: []
	};
}

/** How a monthly or yearly event can repeat from its first date: on the 9th, on the second Monday, … */
export function repeatChoices(draft: Draft): { on: Repeat['on']; label: UiMessage }[] {
	const start = parseISODate(draft.startDate);
	if (!start || (draft.every !== 'month' && draft.every !== 'year')) return [];
	const { every } = draft;
	const last = daysInMonth(start.y, start.m);
	const choices: Repeat['on'][] = ['date'];
	if (start.d <= 28) choices.push('nth');
	if (start.d + 7 > last) choices.push('last');
	if (start.d === last) choices.push('last-day');
	return choices.map((on) => ({
		on,
		label: repeatText({ every, interval: 1, days: [], on }, start)
	}));
}

/** The days a weekly event repeats on. The first event always counts, so its day is one of them. */
function repeatDays({ days, own, startDate }: Draft): number[] {
	const start = parseISODate(startDate);
	if (!start) return [];
	const day = weekday(start);
	// A Monday event moved to Tuesday is on Tuesdays. Monday to Friday stays as it is, because Tuesday is one of its days.
	const kept = days.includes(day) ? days : days.filter((other) => other !== own);
	return [...new Set([...kept, day])].sort();
}

/** Ticks or unticks a day. One that an event has moved away from stays when it's ticked again. */
export const tickDay = ({ days, own }: Draft, day: number, on: boolean): Partial<Draft> => ({
	days: on ? [...days, day] : days.filter((other) => other !== day),
	own: on && day === own ? null : own
});

export function toEvent(draft: Draft): CalendarEvent {
	const { every } = draft;
	const repeat: Repeat | null =
		every === 'never'
			? null
			: {
					every,
					interval: draft.interval ?? 0,
					days: every === 'week' ? repeatDays(draft) : [],
					on: repeatChoices(draft).some(({ on }) => on === draft.on) ? draft.on : 'date',
					...(draft.ends === 'until' ? { until: draft.until } : {}),
					...(draft.ends === 'count' ? { count: draft.count ?? 0 } : {})
				};
	return newEvent({
		uid: draft.uid,
		title: draft.title.trim(),
		allDay: draft.allDay,
		startDate: draft.startDate,
		startTime: draft.startTime,
		endDate: draft.endDate || draft.startDate,
		endTime: draft.endTime,
		zone: draft.anywhere || draft.allDay ? '' : draft.zone.trim(),
		location: draft.location.trim(),
		description: draft.description.trim(),
		url: draft.url.trim(),
		repeat,
		reminders: [...new Set(draft.reminders)].sort((a, b) => a - b)
	});
}

export function toDraft(event: CalendarEvent): Draft {
	const { repeat } = event;
	const start = parseISODate(event.startDate);
	return {
		...blank(),
		uid: event.uid,
		title: event.title,
		allDay: event.allDay,
		startDate: event.startDate,
		startTime: event.startTime,
		endDate: event.endDate,
		endTime: event.endTime,
		anywhere: !event.zone && !event.allDay,
		zone: event.zone || here,
		location: event.location,
		description: event.description,
		url: event.url,
		reminders: event.reminders,
		...(repeat
			? {
					every: repeat.every,
					interval: repeat.interval,
					days: repeat.days,
					own: start && weekday(start),
					on: repeat.on,
					ends:
						repeat.until !== undefined
							? ('until' as const)
							: repeat.count !== undefined
								? ('count' as const)
								: ('never' as const),
					until: repeat.until ?? '',
					count: repeat.count ?? 10
				}
			: {})
	};
}

/** NaN while the time is still being typed. */
const minutes = (time: string) =>
	/^\d\d:\d\d$/.test(time) ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : NaN;

/** The end after the start has moved, so that the event keeps its length. */
export function moveEnd(
	draft: Draft,
	to: Partial<Pick<Draft, 'startDate' | 'startTime'>>
): Partial<Draft> {
	const from = { ...draft, ...to };
	const [old, start, end] = [draft.startDate, from.startDate, draft.endDate].map(parseISODate);
	if (!start || !old || !end) return start && !end ? { endDate: from.startDate } : {};
	const length =
		(dayNumber(end) - dayNumber(old)) * 1440 + minutes(draft.endTime) - minutes(draft.startTime);
	if (Number.isNaN(length) || length < 0) return {};
	const finish = minutes(from.startTime) + length;
	if (Number.isNaN(finish)) return {};
	const clock = finish % 1440;
	return {
		endDate: toISODate(addDays(start, Math.floor(finish / 1440))),
		endTime: `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`
	};
}
