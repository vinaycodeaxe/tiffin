/** Makes Outlook messages and workbooks for the unit and end-to-end tests, with SheetJS and none of our own code. */
import { CFB, utils, write } from 'xlsx';

/** An Excel file with these rows on each sheet. */
export function workbook(sheets: Record<string, unknown[][]>): Buffer {
	const book = utils.book_new();
	for (const [name, rows] of Object.entries(sheets)) utils.book_append_sheet(book, utils.aoa_to_sheet(rows, { cellDates: true }), name);
	return Buffer.from(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

export type Props = Record<string, string | Uint8Array | number | bigint>;
export const wide = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'));

/** The parts of an Outlook message, written by SheetJS's compound file code rather than ours. */
function addProps(cfb: ReturnType<typeof CFB.utils.cfb_new>, folder: string, props: Props, header: number) {
	const table: number[] = Array<number>(header).fill(0);
	for (const [tag, value] of Object.entries(props)) {
		const entry = new DataView(new ArrayBuffer(16));
		entry.setUint32(0, parseInt(tag, 16), true);
		if (typeof value === 'number') entry.setInt32(8, value, true);
		else if (typeof value === 'bigint') entry.setBigUint64(8, value, true);
		else {
			const data = typeof value === 'string' ? (tag.endsWith('001F') ? wide(value) : new Uint8Array(Buffer.from(value, 'latin1'))) : value;
			CFB.utils.cfb_add(cfb, `${folder}/__substg1.0_${tag}`, data);
			entry.setUint32(8, data.length, true);
		}
		table.push(...new Uint8Array(entry.buffer));
	}
	CFB.utils.cfb_add(cfb, `${folder}/__properties_version1.0`, new Uint8Array(table));
}

/** An Outlook message. Keys are property tags: '0037001F' is the subject as text. Of several nested ones, each is inside the last. */
export function msg(props: Props, { recipients = [], attachments = [], nested = [] }: { recipients?: Props[]; attachments?: Props[]; nested?: Props | Props[] } = {}) {
	const cfb = CFB.utils.cfb_new();
	addProps(cfb, '', props, 32);
	recipients.forEach((r, i) => addProps(cfb, `/__recip_version1.0_#0000000${i}`, r, 8));
	attachments.forEach((a, i) => addProps(cfb, `/__attach_version1.0_#0000000${i}`, a, 8));
	let folder = `/__attach_version1.0_#0000000${attachments.length}`;
	for (const inner of [nested].flat()) {
		addProps(cfb, folder, { '37050003': 5, '3001001F': 'ignored' }, 8);
		addProps(cfb, `${folder}/__substg1.0_3701000D`, inner, 24);
		folder += '/__substg1.0_3701000D/__attach_version1.0_#00000000';
	}
	return new Uint8Array(CFB.write(cfb, { type: 'array' }) as ArrayBuffer);
}
