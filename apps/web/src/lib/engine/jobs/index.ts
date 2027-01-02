import type { WorkGroup } from '../work.js';

/** Jobs that run in the tool worker, which has the spreadsheet, PDF and ZIP code already. SQLite has its own. */
export const jobs: Record<string, () => Promise<WorkGroup>> = {
	apk: () => import('./apk.js'),
	calendar: () => import('./calendar.js'),
	contacts: () => import('./contacts.js'),
	email: () => import('./email.js'),
	krutidev: () => import('./krutidev.js'),
	macros: () => import('./macros.js'),
	'mail-headers': () => import('./mail-headers.js'),
	parquet: () => import('./parquet.js'),
	sheets: () => import('./sheets.js')
};
