/** Spreadsheets run text that starts like a formula, also from a CSV file. Apart from table.ts, so that calculators can use it alone. */

// A signed number (-1e-7, -1,234.50, +5%), or a phone number with only spaces or brackets between two of its digits
// (+91 98765-43210), which no spreadsheet can add up. With dashes alone it can: Excel shows -141884 for +91-98765-43210.
// Naming a function, a cell or another program takes a letter, and naming whole rows takes a colon.
const HARMLESS = /^(?:[+-][\p{Nd}\p{Sc}\s.,'’%]*(?:\de[+-]?\d+)?|\+(?=.*\p{Nd}[\s()]+\p{Nd})[\p{Nd}\p{Pd}\s.()]*)$/iu;

/** Neutralise spreadsheet formula injection (=, +, -, @, tab, CR at the start of a cell). */
export function safeCell(v: unknown): string {
	const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
	return /^[=+\-@\t\r]/.test(s) && !HARMLESS.test(s) ? `'${s}` : s;
}
