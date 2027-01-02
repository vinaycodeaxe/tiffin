import type { WorkGroup } from '../work.js';

/** Jobs that run in the tool worker, which has the spreadsheet, PDF and ZIP code already. SQLite has its own. */
export const jobs: Record<string, () => Promise<WorkGroup>> = {
	calendar: () => import('./calendar.js'),
	contacts: () => import('./contacts.js'),
	email: () => import('./email.js'),
	headers: () => import('./headers.js'),
	krutidev: () => import('./krutidev.js'),
	parquet: () => import('./parquet.js'),
	passwords: () => import('./passwords.js'),
	sheets: () => import('./sheets.js')
};
