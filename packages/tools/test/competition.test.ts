import { describe, expect, it } from 'vitest';
import { scoreboard, standings } from '../src/data/standings';
import { grade } from '../src/security/practice';

describe('public scoreboard projection', () => {
	it('preserves supplied ranks, file order for ties, Unicode, quoted commas and zero without carrying other fields', () => {
		const input = scoreboard('\uFEFFPrivate,Points,Alias,Place\r\n"two\r\nlines",0,Last,4\r\nx,12.50,कमल,2\r\ny,13,"Cloud, West",1\r\nz,12.50,Sky,2\r\n');
		const rows = standings(input, 3, 2, 1);
		expect(rows).toEqual([
			{ rank: 1, alias: 'Cloud, West', score: '13' },
			{ rank: 2, alias: 'कमल', score: '12.50' },
			{ rank: 2, alias: 'Sky', score: '12.50' },
			{ rank: 4, alias: 'Last', score: '0' }
		]);
		expect(standings(input, 3, 2, 1, 2)).toEqual(rows.slice(0, 3));
		expect(() => standings(input, 3, 2, 3)).toThrow(/different columns/);
		expect(() => standings(input, -1, 2, 1)).toThrow(/different columns/);
	});

	it('rejects ambiguous CSV and invalid public values instead of quietly making a misleading card', () => {
		for (const text of ['a,b,a\n1,2,3', 'a,b,c', 'a,b,c\n1,2', 'a,b,c\n1,"oops,3', 'one,two\n1,2'])
			expect(() => scoreboard(text)).toThrow();
		for (const row of ['0,Z,10', '1.5,Z,10', '1, ,10', '1,Z,', '1,Z,1e3', '1,a@example.test,7',
			'1,https://example.test,7', '1,A\u202EB,7', '1,"two\nlines",0', `1,${'x'.repeat(81)},0`])
			expect(() => standings(scoreboard(`r,t,s\n${row}`), 0, 1, 2)).toThrow(/Record 2/);
	});

	it('limits card size without splitting ties or truncating a longer file', () => {
		const regular = scoreboard(`a,b,c\n${Array.from({ length: 30 }, (_, i) => `${i + 1},T${i},0`).join('\n')}`);
		expect(() => standings(regular, 0, 1, 2)).toThrow(/24 teams/);
		expect(standings(regular, 0, 1, 2, 5)).toHaveLength(5);
		const ties = scoreboard('a,b,c\n' + '1,A,2\n'.repeat(25));
		expect(() => standings(ties, 0, 1, 2, 3)).toThrow(/never split/);
	});
});

it('grades each practice choice once and does not reward checking everything', () => {
	const fields = [true, false, true, false].map((hide) => ({ hide }));
	expect(grade(fields, [0, 0, 2]).points).toBe(2);
	expect(grade(fields, [0, 1, 2, 3]).points).toBe(0);
	expect(grade(fields, [1])).toEqual({ points: 0, feedback: ['Missed', 'Can stay', 'Missed', 'Correct'] });
});
