/** Contacts from vCards or a table, and written back as either. */
import { ToolError, type TFile } from '@tiffin/core';
import {
	contactRows,
	contactsFromTable,
	contactTable,
	findDuplicateContacts,
	guessColumns,
	mergeContacts,
	safeContactCell,
	sampleVcf,
	type ColumnUse,
	type TableLayout
} from '@tiffin/tools/lib/contacts';
import { cellText, loadXlsx, writeCsv, writeWorkbook } from '@tiffin/tools/lib/sheets';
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

export function fromTable({ ref, uses }: { ref: SheetRef; uses: (ColumnUse | null)[] }) {
	const { rows, numbers } = tableAt(ref);
	return contactsFromTable(
		rows.map((row) => row.map(cellText)),
		uses,
		numbers
	);
}

export const duplicates = ({ contacts }: { contacts: Contact[] }) =>
	findDuplicateContacts(contacts);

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
	const table = contactTable(contacts, layout);
	const rows = contactRows(table);
	const blob =
		format === 'xlsx'
			? await writeWorkbook([{ name: 'Contacts', rows }])
			: writeCsv(
					rows.map((row) => row.map((cell) => safeContactCell(cellText(cell)))),
					{ safe: false }
				);
	return { blob, left: table.left };
}

export const saveVcards = ({
	contacts,
	version
}: {
	contacts: Contact[];
	version: VcardVersion;
}): Blob => writeVcards(contacts, version);
