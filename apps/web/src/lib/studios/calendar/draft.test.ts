import { describe, expect, it } from 'vitest';
import { renderMessage } from '@tiffin/core';
import { eventProblem } from '@tiffin/tools/lib/ics';
import { blank, moveEnd, repeatChoices, toDraft, toEvent, type Draft } from './draft';

const draft = (part: Partial<Draft>): Draft => ({
	...blank(),
	title: 'Call',
	startDate: '2026-03-02',
	endDate: '2026-03-02',
	zone: 'Asia/Kolkata',
	...part
});

describe('the event form', () => {
	it('keeps an event’s length when its start moves, also past midnight and the end of a month', () => {
		expect(moveEnd(draft({}), { startTime: '11:30' })).toEqual({
			endDate: '2026-03-02',
			endTime: '12:30'
		});
		expect(moveEnd(draft({}), { startTime: '23:30' })).toEqual({
			endDate: '2026-03-03',
			endTime: '00:30'
		});
		const trip = draft({ allDay: true, startDate: '2026-02-26', endDate: '2026-02-28' });
		expect(moveEnd(trip, { startDate: '2026-02-27' })).toMatchObject({ endDate: '2026-03-01' });
	});

	it('leaves the end alone while a date or time is being typed, or is already wrong', () => {
		expect(moveEnd(draft({}), { startDate: '' })).toEqual({});
		expect(moveEnd(draft({}), { startTime: '' })).toEqual({});
		expect(moveEnd(draft({ endTime: '08:00' }), { startTime: '07:00' })).toEqual({});
		expect(moveEnd(draft({ endDate: '' }), { startDate: '2026-04-01' })).toEqual({
			endDate: '2026-04-01'
		});
	});

	it('offers the ways a date can repeat, and no others', () => {
		const on = (startDate: string, every: Draft['every'] = 'month') =>
			repeatChoices(draft({ startDate, every })).map((choice) => choice.on);
		expect(on('2026-03-09')).toEqual(['date', 'nth']);
		expect(on('2026-03-25')).toEqual(['date', 'nth', 'last']);
		// Most months have no fifth Monday, so it would be skipped without a word.
		expect(on('2026-03-30')).toEqual(['date', 'last']);
		expect(on('2026-02-28')).toEqual(['date', 'nth', 'last', 'last-day']);
		expect(on('2026-03-09', 'week')).toEqual([]);
		const [, second] = repeatChoices(draft({ startDate: '2026-03-09', every: 'year' }));
		expect(renderMessage(second!.label)).toBe('Every year on the second Monday of March');
	});

	it('always repeats on the first event’s own day, and drops a choice the new date can’t have', () => {
		const weekly = toEvent(draft({ every: 'week', days: [3], ends: 'count', count: 4 }));
		expect(weekly.repeat).toEqual({
			every: 'week',
			interval: 1,
			days: [1, 3],
			on: 'date',
			count: 4
		});
		expect(eventProblem(weekly)).toBeNull();
		expect(toEvent(draft({ every: 'month', on: 'last-day' })).repeat?.on).toBe('date');
	});

	it('takes the first event’s own day along when a weekly event moves', () => {
		const moved = (days: number[]) => {
			const event = toEvent(draft({ every: 'week', days }));
			return toEvent({ ...toDraft(event), startDate: '2026-03-03', endDate: '2026-03-03' }).repeat
				?.days;
		};
		expect(moved([])).toEqual([2]);
		expect(moved([4])).toEqual([2, 4]);
	});

	it('comes back the same after an event is opened for changes', () => {
		const event = toEvent(
			draft({
				every: 'month',
				on: 'nth',
				interval: 2,
				ends: 'until',
				until: '2026-12-31',
				reminders: [60, 15],
				location: 'Pune'
			})
		);
		expect(toEvent(toDraft(event))).toEqual(event);
		const weekly = toEvent(draft({ every: 'week', days: [4] }));
		expect(toEvent(toDraft(weekly))).toEqual(weekly);
		const floating = toEvent(draft({ anywhere: true }));
		expect(floating.zone).toBe('');
		expect(toEvent(toDraft(floating))).toEqual(floating);
	});
});
