import { idb } from './idb';
import { tabs } from './tabs';

/** What the Invoice generator keeps beside its drafts. The drafts are in the shared database. */
export const PROFILE = 'tiffin:invoice-profile';
export const COUNTERS = 'tiffin:invoice-numbers';

/** Drafts saved or erased in one tab, for the others. */
export const { tell: tellInvoices, onChange: onInvoices } = tabs('tiffin-invoices');

/** What there is to erase. Fails when that can't be read. */
export async function savedInvoices(): Promise<{ drafts: number; details: boolean }> {
	const details = [PROFILE, COUNTERS].some((key) => localStorage.getItem(key) !== null);
	return { drafts: await idb.count('invoices'), details };
}

/** Other tabs stop saving theirs before `erase` runs. Then they look again: at nothing, or at what couldn't be erased. */
export async function eraseInvoices(erase: () => Promise<unknown>): Promise<void> {
	tellInvoices('erased');
	try {
		await erase();
	} finally {
		tellInvoices('changed');
	}
}

export function clearDetails(): void {
	for (const key of [PROFILE, COUNTERS]) localStorage.removeItem(key);
}

export const clearInvoices = () =>
	eraseInvoices(() => {
		clearDetails();
		return idb.clear('invoices');
	});
