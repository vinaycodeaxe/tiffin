import { phrase, renderMessage } from '@tiffin/core';
import { expect, it } from 'vitest';
import { clock, parts, timeLeftText, took } from './texts';

it('writes times the way a clock does, with hours only when there are any', () => {
	expect([0, 900, 59_999, 452_000, 3_599_999, 4_100_000].map(clock)).toEqual([
		'0:00',
		'0:00',
		'0:59',
		'7:32',
		'59:59',
		'1:08:20'
	]);
});

it('says how long it still takes, and how long it took', () => {
	expect([0, 1, 60, 65, 120, 150].map((minutes) => renderMessage(timeLeftText(minutes)))).toEqual([
		'Less than a minute left',
		'About 1 min left',
		'About 60 min left',
		'About 1 h 5 min left',
		'About 2 h left',
		'About 2 h 30 min left'
	]);
	expect([200, 45_400, 59_700, 1_080_000, 5_400_000].map((ms) => renderMessage(took(ms)))).toEqual([
		'1 s',
		'45 s',
		'1 min',
		'18 min',
		'1 h 30 min'
	]);
});

it('takes apart what a tool does and where it is, if it says both', () => {
	const [what, where] = [phrase('Listening'), phrase('{count} of {total}', { count: 1, total: 2 })];
	expect(parts(phrase('{what} · {where}', { what, where }))).toEqual({ what, where });
	for (const message of [undefined, 'Saving', phrase('Reading {what}', { what: 'a.pdf' })])
		expect(parts(message)).toEqual({ what: message });
});
