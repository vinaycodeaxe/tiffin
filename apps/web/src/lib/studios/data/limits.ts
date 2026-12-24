import { MAX_SHEET_BYTES, MAX_SHEET_CELLS } from '@tiffin/tools/lib/sheet-limits';
import { getDevice } from '#lib/engine/executor.js';

/** What fits in memory at once. Phones close pages that use much more. */
export const sheetLimits = () =>
	getDevice().memoryBudget < 1024 * 1024 * 1024
		? { bytes: 40 * 1024 * 1024, cells: 500_000 }
		: { bytes: MAX_SHEET_BYTES, cells: MAX_SHEET_CELLS };
