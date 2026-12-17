import { tableToObjects } from '@tiffin/tools/lib/data';
import type { Table } from '@tiffin/tools/lib/table';
import { profileColumns } from '../profile';

/** Suggest a measure from a small preview. The actual calculation uses the original strings. */
export function numericColumn({ headers, rows }: Table) {
	const preview = tableToObjects({ headers, rows: rows.slice(0, 50) }, true);
	const profiles = profileColumns(headers, preview);
	const numeric = profiles.findIndex((p) => p.type === 'number');
	if (numeric !== -1) return numeric;
	const mixed = profiles.findIndex((p) => p.mean !== undefined);
	return mixed === -1 ? headers.length - 1 : mixed;
}
