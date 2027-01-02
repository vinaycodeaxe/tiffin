/** The text of an old Word file (.doc, since Word 97) in its right order, and where its template is (MS-DOC). */
import { viewOf } from '../archive';

const wide = new TextDecoder('utf-16le');
const narrow = new TextDecoder('windows-1252');

/** Where something starts in the table stream, and how long it is. The places stand at the start of the document's own stream. */
const placeOf = (main: Uint8Array, at: number): [from: number, size: number] => [viewOf(main).getUint32(at, true), viewOf(main).getUint32(at + 4, true)];

/**
 * Word keeps the text in pieces, in any order and with one or two bytes for a letter. Null when their list can't be read.
 */
function inOrder(main: Uint8Array, table: Uint8Array): string | null {
	const [start, size] = placeOf(main, 0x1a2);
	const list = table.subarray(start, start + size);
	const view = viewOf(list);
	let at = 0;
	// Changes that were saved quickly come first.
	while (list[at] === 1) at += 3 + view.getUint16(at + 1, true);
	if (list[at] !== 2) return null;
	const count = Math.floor((view.getUint32(at + 1, true) - 4) / 12);
	const [places, pieces] = [at + 5, at + 5 + (count + 1) * 4];
	let out = '';
	// Pieces can lie at the same place, so a small file could have a text without an end.
	let left = main.length * 2;
	for (let i = 0; i < count; i++) {
		const letters = view.getUint32(places + (i + 1) * 4, true) - view.getUint32(places + i * 4, true);
		const own = view.getUint32(pieces + i * 8 + 2, true);
		const isNarrow = (own & 0x40000000) !== 0;
		const from = isNarrow ? (own & 0x3fffffff) / 2 : own & 0x3fffffff;
		if (letters < 0 || (left -= letters) < 0) return null;
		out += (isNarrow ? narrow : wide).decode(main.subarray(from, from + letters * (isNarrow ? 1 : 2)));
	}
	return out;
}

/** The second of some names that belong to the document. */
function templateOf(main: Uint8Array, table: Uint8Array): string {
	const [start, size] = placeOf(main, 0x19a);
	const list = table.subarray(start, start + size);
	const view = viewOf(list);
	if (size < 8 || view.getUint16(0, true) !== 0xffff) return '';
	let at = 6;
	at += 2 + view.getUint16(at, true) * 2;
	return wide.decode(list.subarray(at + 2, at + 2 + view.getUint16(at, true) * 2));
}

const safely = <T>(read: () => T): T | null => {
	try {
		return read();
	} catch {
		return null;
	}
};
/** A template on another computer, wherever it stands. */
const TEMPLATE = /(?:https?:\/\/|\\\\)[^\s\0"<>]{4,300}\.dot[mx]?\b/gi;

/** The text, and everything else that looks like one in case the lists are damaged or say something wrong. */
export function oldWord(main: Uint8Array, tables: readonly { name: string; bytes: Uint8Array }[]): { texts: string[]; templates: string[] } {
	// Two tables can be there. A bit says which one counts.
	const own = `${((main[11] ?? 0) >> 1) & 1}table`;
	const table = tables.find(({ name }) => name.toLowerCase() === own)?.bytes;
	const text = table && safely(() => inOrder(main, table));
	const template = table && safely(() => templateOf(main, table));
	const twice = (bytes: Uint8Array) => [wide.decode(bytes), wide.decode(bytes.subarray(1))];
	return {
		texts: [...(text ? [text] : []), narrow.decode(main), ...twice(main)],
		templates: [...(template ? [template] : []), ...tables.flatMap(({ bytes }) => twice(bytes)).flatMap((names) => names.match(TEMPLATE) ?? [])]
	};
}
