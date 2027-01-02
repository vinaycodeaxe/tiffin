/** Events as a table or as JSON, with a column for each value when the events have much in common. */
import { ToolError } from '@tiffin/core';
import { rowWriter } from '../../lib/row-export';
import type { LogFacts } from './facts';
import { LEVELS } from './codes';
import { known, worded } from './known';
import { RESULT, UNREADABLE, type EventLog, type Field } from './log';

export type SavedAs = 'csv' | 'json' | 'xlsx';
interface Hooks {
	progress?(fraction: number): void;
	signal?: AbortSignal;
}
/** More kinds of values than this don't fit beside each other. */
const MOST_COLUMNS = 60;
/** Excel has room for more, but a workbook is made in memory as a whole. */
const MOST_ROWS = 200_000;
const CELL = 32_000;
const HEAD = ['Time (UTC)', 'Level', 'Event ID', 'Source', 'Log', 'Computer', 'User', 'Record', 'What happened'];

const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString().replace('T', ' ').replace('Z', '') : '');
export const levelText = (level: number, result: number): string => (result === RESULT.failure ? 'Audit failure' : result === RESULT.success ? 'Audit success' : (LEVELS[level] ?? LEVELS[4]!));

/** One value for each name. Old programs give theirs no names, so those are counted. */
export function named(fields: Field[]): Map<string, string> {
	const all = new Map<string, string>();
	const many = fields.filter(([name]) => !name).length > 1;
	let n = 0;
	for (const [name, value] of fields) {
		const key = name || (many ? `Data ${++n}` : 'Data');
		const before = all.get(key);
		all.set(key, before === undefined ? value : `${before}, ${value}`);
	}
	return all;
}

export async function saveEvents(log: EventLog, facts: LogFacts, rows: Uint32Array, as: SavedAs, safe: boolean, { progress, signal }: Hooks = {}): Promise<Blob> {
	if (as === 'xlsx' && rows.length > MOST_ROWS) throw new ToolError('These are too many events for an Excel file.', 'Filter them first, or save them as CSV.');
	const each = async (use: (row: number, fields: Map<string, string>, message: string, record: string) => void, from: number, part: number) => {
		for (let n = 0; n < rows.length; n++) {
			if (!(n & 511)) {
				signal?.throwIfAborted();
				progress?.(from + (part * n) / rows.length);
			}
			const row = rows[n]!;
			const event = log.id.get(row) === UNREADABLE ? undefined : await log.read(row);
			use(row, named(event?.fields ?? []), event?.message ?? '', event?.record ?? '');
		}
	};
	const base = (row: number, record: string) => {
		const source = log.words.text(log.source.get(row));
		const id = log.id.get(row);
		const user = log.words.text(log.user.get(row));
		return { time: iso(log.time.get(row)), level: levelText(log.level.get(row), log.result.get(row)), id: id === UNREADABLE ? null : id, source, log: log.words.text(log.channel.get(row)), computer: log.words.text(log.computer.get(row)), user: facts.nameOf(user) ?? user, record: Number(record) || null, means: known(source, id)?.means ?? '' };
	};
	if (as === 'json') {
		const parts: Blob[] = [];
		let buffer = '[';
		let first = true;
		await each(
			(row, fields, message, record) => {
				buffer += `${first ? '' : ','}\n\t${JSON.stringify({ ...base(row, record), ...(message ? { message } : {}), values: Object.fromEntries(fields) })}`;
				first = false;
				if (buffer.length > 1 << 20) {
					parts.push(new Blob([buffer]));
					buffer = '';
				}
			},
			0,
			1
		);
		return new Blob([...parts, `${buffer}${first ? '' : '\n'}]\n`], { type: 'application/json' });
	}

	const names = new Set<string>();
	let told = false;
	await each(
		(_, fields, message) => {
			if (names.size <= MOST_COLUMNS) for (const name of fields.keys()) names.add(name);
			told ||= !!message;
		},
		0,
		0.5
	);
	const apart = names.size <= MOST_COLUMNS;
	const columns = [...HEAD, ...(told ? ['Message'] : []), ...(apart ? names : ['Values'])];
	const values = (fields: Map<string, string>, message: string) => [...(told ? [message] : []), ...(apart ? [...names].map((name) => worded(fields.get(name) ?? '')) : [[...fields].map(([name, value]) => `${name}: ${worded(value)}`).join('\n')])];
	if (as === 'csv') {
		const writer = rowWriter('csv', { safe });
		writer.head(columns);
		await each(
			(row, fields, message, record) => {
				const { time, level, id, source, log: channel, computer, user, record: number, means } = base(row, record);
				writer.row([time, level, id, source, channel, computer, user, number, means, ...values(fields, message)]);
			},
			0.5,
			0.5
		);
		return writer.end();
	}
	const { writeWorkbook } = await import('../../lib/sheets');
	type Cells = Parameters<typeof writeWorkbook>[0][number]['rows'][number];
	const sheet: Cells[] = [columns];
	const number = (v: number | null) => (v === null ? '' : { v, t: String(v) });
	await each(
		(row, fields, message, record) => {
			const { time, level, id, source, log: channel, computer, user, record: n, means } = base(row, record);
			// A real date, so that Excel can sort and group by it. It counts days since 1900.
			const day = { v: log.time.get(row) / 86_400_000 + 25_569, t: time, z: 'yyyy-mm-dd hh:mm:ss' };
			sheet.push([time ? day : '', level, number(id), source, channel, computer, user, number(n), means, ...values(fields, message).map((text) => (text.length > CELL ? `${text.slice(0, CELL)}…` : text))]);
		},
		0.5,
		0.4
	);
	return writeWorkbook([{ name: 'Log entries', rows: sheet }]);
}
