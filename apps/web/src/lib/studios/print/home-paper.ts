import { sheetPapers } from '@tiffin/tools/lib/page-art';
import { usualPaper } from '@tiffin/tools/lib/paper';

/** The paper most likely to be in this person's printer. */
export function homePaper() {
	return sheetPapers[usualPaper() === 'letter' ? 3 : 0]!;
}
