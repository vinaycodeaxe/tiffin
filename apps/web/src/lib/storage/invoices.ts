import { idb } from './idb';

/** What the Invoice generator keeps beside its drafts. The drafts are in the shared database. */
export const PROFILE = 'tiffin:invoice-profile';
export const COUNTERS = 'tiffin:invoice-numbers';

/** What there is to erase. Fails when that can't be read. */
export async function savedInvoices(): Promise<{ drafts: number; details: boolean }> {
	const details = [PROFILE, COUNTERS].some((key) => localStorage.getItem(key) !== null);
	return { drafts: await idb.count('invoices'), details };
}

export async function clearInvoices(): Promise<void> {
	for (const key of [PROFILE, COUNTERS]) localStorage.removeItem(key);
	await idb.clear('invoices');
}
