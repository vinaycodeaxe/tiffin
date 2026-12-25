/** What the spreadsheet tools open at most. Apart from sheets.ts, so that a page can say so without its code. */
export const MAX_SHEET_CELLS = 2_000_000;
export const MAX_SHEET_BYTES = 100 * 1024 * 1024;
/** What a sheet can hold in Excel. */
export const MAX_SHEET_ROWS = 1_048_576;
export const MAX_SHEET_COLUMNS = 16_384;
