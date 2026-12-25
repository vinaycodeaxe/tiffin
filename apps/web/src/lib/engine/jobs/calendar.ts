/** Checking a calendar file, and events from a table. Making a file is quick enough for the page. */
import type { TFile } from '@tiffin/core';
import { checkCalendar } from '@tiffin/tools/lib/ics-check';
import {
	dateOrder,
	eventsFromTable,
	guessEventColumns,
	type DateOrder,
	type EventField
} from '@tiffin/tools/lib/ics-table';
import { cellText, loadXlsx } from '@tiffin/tools/lib/sheets';
import { tableAt, type SheetRef } from './sheets.js';

export { close, look, open } from './sheets.js';
export { loadXlsx as rest };

/** Has the worker loaded before there's a file for it. */
export const ready = () => undefined;

export async function check({ file }: { file: TFile }) {
	return checkCalendar(new Uint8Array(await file.blob.arrayBuffer()));
}

/** What each column seems to hold, and an example of it. */
export function columns(ref: SheetRef) {
	const { headers, rows } = tableAt(ref);
	const fields = guessEventColumns(
		headers,
		rows.slice(0, 100).map((row) => row.map(cellText))
	);
	return headers.map((name, i) => ({
		name,
		field: fields[i]!,
		example: cellText(rows.find((row) => cellText(row[i]).trim())?.[i]).trim()
	}));
}
export type EventColumn = ReturnType<typeof columns>[number];

const DATES = new Set<EventField | null>(['startDate', 'endDate', 'until']);

/** Which way round the table writes its dates, from the columns that hold them. */
export function order({ ref, fields }: { ref: SheetRef; fields: (EventField | null)[] }) {
	const { rows } = tableAt(ref);
	return dateOrder(
		rows.flatMap((row) => row.filter((_, i) => DATES.has(fields[i] ?? null)).map(cellText))
	);
}

export function fromTable({
	ref,
	fields,
	order,
	zone
}: {
	ref: SheetRef;
	fields: (EventField | null)[];
	order: DateOrder;
	zone: string;
}) {
	const { rows, numbers } = tableAt(ref);
	return eventsFromTable(
		rows.map((row) => row.map(cellText)),
		fields,
		{ order, zone, numbers }
	);
}
