/** Spreadsheets run text that starts like a formula, also from a CSV file. Apart from table.ts, so that calculators can use it alone. */

// A signed number (-1e-7, -1,234.50, +5%) or a phone number (+44 (0)20 7946 0018). The worst a spreadsheet can do is
// add it up. Naming a function, a cell or another program takes a letter, and naming whole rows takes a colon.
const HARMLESS = /^(?:[+-][\p{Nd}\p{Sc}\s.,'’%]*(?:\de[+-]?\d+)?|\+[\p{Nd}\p{Pd}\s.()]*)$/iu;

/** Neutralise spreadsheet formula injection (=, +, -, @, tab, CR at the start of a cell). */
export function safeCell(v: unknown): string {
	const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
	return /^[=+\-@\t\r]/.test(s) && !HARMLESS.test(s) ? `'${s}` : s;
}
