import type { WorkGroup } from '../work.js';

/** Jobs that run in the tool worker, which has the spreadsheet, PDF and ZIP code already. SQLite has its own. */
export const jobs: Record<string, () => Promise<WorkGroup>> = {
	apk: () => import('./apk.js'),
	calendar: () => import('./calendar.js'),
	capture: () => import('./capture.js'),
	contacts: () => import('./contacts.js'),
	email: () => import('./email.js'),
	events: () => import('./events.js'),
	headers: () => import('./headers.js'),
	krutidev: () => import('./krutidev.js'),
	logs: () => import('./logs.js'),
	macros: () => import('./macros.js'),
	'mail-headers': () => import('./mail-headers.js'),
	parquet: () => import('./parquet.js'),
	password: () => import('./password.js'),
	passwords: () => import('./passwords.js'),
	scans: () => import('./scans.js'),
	sheets: () => import('./sheets.js')
};
