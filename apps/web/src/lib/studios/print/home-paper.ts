import { sheetPapers } from '@tiffin/tools/lib/page-art';
import { paperForLocale } from '@tiffin/tools/lib/paper';

/** The paper most likely to be in this person's printer. */
export function homePaper() {
	return sheetPapers[paperForLocale(navigator.language) === 'letter' ? 3 : 0]!;
}
