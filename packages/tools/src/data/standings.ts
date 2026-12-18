import { phrase, ToolError } from '@tiffin/core';
import { checkCsv } from '../lib/csv-check';
import type { Table } from '../lib/table';

export interface Standing {
	rank: number;
	alias: string;
	score: string;
}

const controls = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u;

export function scoreboard(text: string): Table {
	const { headers, rows, problems } = checkCsv(text, ',');
	const issue = problems[0];
	if (issue) throw new ToolError(
		phrase('Record {record}: {message} Check the CSV before importing.', {
			record: issue.record,
			message: issue.detail
		})
	);
	if (!rows.length || headers.length < 3) throw new ToolError('Include at least three headings and one team in a comma-separated CSV.');
	if (headers.some((name) => name.length > 80 || controls.test(name)))
		throw new ToolError('Use single-line headings up to 80 characters.');
	return { headers, rows };
}

/** Project into a new public-only shape. Rank is authoritative; stable sorting keeps tied teams in file order. */
export function standings(table: Table, rank: number, alias: number, score: number, through = 0): Standing[] {
	const columns = [rank, alias, score];
	if (new Set(columns).size !== 3 || columns.some((i) => !Number.isInteger(i) || i < 0 || i >= table.headers.length))
		throw new ToolError('Choose three different columns for rank, team alias and score.');
	const selected: Standing[] = [];
	for (const [i, row] of table.rows.entries()) {
		const place = row[rank]!.trim();
		if (!/^[1-9]\d{0,5}$/.test(place)) throw new ToolError(
			phrase('Record {value}: use a positive whole rank up to 999999.', { value: i + 2 })
		);
		if (through && Number(place) > through) continue;
		const team = row[alias]!.trim();
		const points = row[score]!.trim();
		if (!team || team.length > 80 || controls.test(team) || !/[^ \p{Cf}]/u.test(team))
			throw new ToolError(phrase('Record {value}: use a visible, single-line team alias up to 80 characters.', { value: i + 2 }));
		if (/@|(?:https?|ftp|mailto|tel):|www\.|[^\s.]+\.[\p{L}]{2,}(?:[/?#]|\s|$)/iu.test(team))
			throw new ToolError(phrase('Record {value}: use a public alias without links or email addresses.', { value: i + 2 }));
		if (!/^-?\d{1,10}(?:\.\d{1,4})?$/.test(points))
			throw new ToolError(phrase('Record {value}: use a numeric score with up to 10 digits and 4 decimal places.', { value: i + 2 }));
		selected.push({ rank: Number(place), alias: team, score: points });
		if (selected.length > 24)
			throw new ToolError('A card fits 24 teams. Choose a smaller rank range or a shorter table. Ties are never split.');
	}
	if (!selected.length) throw new ToolError('No teams in that rank range. Choose a wider range.');
	return selected.sort((a, b) => a.rank - b.rank);
}
