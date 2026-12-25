/** Contacts from vCards or a table, and written back as either. */
import { ToolError, type TFile } from '@tiffin/core';
import {
	contactRows,
	contactsFromTable,
	contactTable,
	findDuplicateContacts,
	guessColumns,
	mergeContacts,
	notedForOutlook,
	safeContactCell,
	sampleVcf,
	type ColumnUse,
	type TableLayout
} from '@tiffin/tools/lib/contacts';
import type { DateOrder } from '@tiffin/tools/lib/dates';
import { cellText, loadXlsx, writeCsv, writeWorkbook, type Cell } from '@tiffin/tools/lib/sheets';
import {
	MAX_CONTACTS,
	parseVcards,
	writeVcards,
	type Contact,
	type VcardFile,
	type VcardVersion
} from '@tiffin/tools/lib/vcard';
import { tableAt, type SheetRef } from './sheets.js';

export { close, look, open } from './sheets.js';
export { loadXlsx as rest };

const MAX_BYTES = 200 * 1024 * 1024;

/** Several .vcf files become one list: phones often export a file for each person. */
export async function read({ files }: { files: TFile[] }): Promise<VcardFile> {
	if (files.reduce((sum, file) => sum + file.blob.size, 0) > MAX_BYTES)
		throw new ToolError('Use up to 200 MB of contacts at a time.');
	const all: VcardFile = { contacts: [], versions: [], unread: [], cut: false };
	for (const file of files) {
		const part = parseVcards(new Uint8Array(await file.blob.arrayBuffer()));
		all.contacts = all.contacts.concat(part.contacts);
		all.versions = [...new Set([...all.versions, ...part.versions])].sort();
		all.unread.push(...part.unread);
		all.cut ||= part.cut;
		if (all.contacts.length > MAX_CONTACTS)
			throw new ToolError('Use up to 50,000 contacts at a time.');
	}
	return all;
}

/** What each column of a table seems to hold, with a few of its values to check that against. */
export function columns(ref: SheetRef) {
	const { headers, rows } = tableAt(ref);
	const uses = guessColumns(
		headers,
		rows.slice(0, 50).map((row) => row.map(cellText))
	);
	return headers.map((name, i) => {
		const values: string[] = [];
		for (const row of rows) {
			const text = cellText(row[i]).trim();
			if (text && !values.includes(text)) values.push(text);
			if (values.length === 3) break;
		}
		return { name, use: uses[i]!, values };
	});
}
export type TableColumn = ReturnType<typeof columns>[number];

/** How a date is shown, without any words in it. Empty for other cells. */
const dateFormat = (cell: Cell | undefined) =>
	typeof cell === 'object' && cell.z && /^\d{4}-\d\d-\d\d/.test(cell.t)
		? cell.z.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')
		: '';
const hidesYear = (cell: Cell | undefined) => /^[^ye]+$/i.test(dateFormat(cell));

/**
 * A column of birthdays, with only what someone typed. Excel adds this year to 15-Mar and the first of the month to
 * Mar-84, and leaves both out when it shows them. A hidden year is a real one if it's long past or differs by row.
 */
function typedDates(cells: (Cell | undefined)[]): string[] {
	const years = [
		...new Set(cells.filter(hidesYear).map((cell) => Number(cellText(cell).slice(0, 4))))
	];
	const added = Math.min(...years) >= 2000 && Math.max(...years) - Math.min(...years) < 2;
	return cells.map((cell) => {
		const text = cellText(cell);
		if (/^[^d]+$/i.test(dateFormat(cell))) return text.slice(0, 7);
		return added && hidesYear(cell) ? `-${text.slice(4)}` : text;
	});
}

export function fromTable({
	ref,
	uses,
	order
}: {
	ref: SheetRef;
	uses: (ColumnUse | null)[];
	/** For dates that could be either way round. */
	order: DateOrder;
}) {
	const { rows, numbers } = tableAt(ref);
	const texts = rows.map((row) => row.map(cellText));
	uses.forEach((use, c) => {
		if (use?.field !== 'birthday' && use?.field !== 'anniversary') return;
		typedDates(rows.map((row) => row[c])).forEach((text, r) => (texts[r]![c] = text));
	});
	return contactsFromTable(texts, uses, numbers, order);
}

/** What to look at before saving a list. */
export const review = ({ contacts }: { contacts: Contact[] }) => ({
	groups: findDuplicateContacts(contacts),
	/** Contacts with details that have no column in Outlook's layout. */
	noted: notedForOutlook(contacts)
});

export const merge = ({ contacts }: { contacts: Contact[] }) => mergeContacts(contacts);

export const sample = () => sampleVcf;

export async function saveTable({
	contacts,
	layout,
	format
}: {
	contacts: Contact[];
	layout: TableLayout;
	format: 'xlsx' | 'csv';
}) {
	const rows = contactRows(contactTable(contacts, layout));
	if (format === 'xlsx') return writeWorkbook([{ name: 'Contacts', rows }]);
	const cells = rows.map((row) =>
		row.map(cellText).map((text) =>
			// Google reads a birthday without a year only as it is. A spreadsheet would take it for a sum.
			layout === 'google' && /^--\d\d-\d\d$/.test(text) ? text : safeContactCell(text)
		)
	);
	const csv = writeCsv(cells, { safe: false });
	// Without the mark, Excel misreads any letter that isn't English. With it, Outlook for Windows doesn't know the first
	// heading, so a list that can do without goes without.
	return cells.some((row) => row.some((text) => /[\u0080-\uffff]/.test(text)))
		? new Blob(['\uFEFF', csv], { type: csv.type })
		: csv;
}

export const saveVcards = ({
	contacts,
	version
}: {
	contacts: Contact[];
	version: VcardVersion;
}): Blob => writeVcards(contacts, version);
