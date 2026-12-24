import { sheetPapers } from '@tiffin/tools/lib/page-art';

// From Unicode CLDR: the regions where printers are loaded with US Letter. The rest of the world uses A4.
const letter = /-(BZ|CA|CL|CO|CR|GT|MX|NI|PA|PH|PR|SV|US|VE)\b/i;

/** The paper most likely to be in this person's printer. */
export function homePaper() {
	return sheetPapers[letter.test(navigator.language) ? 3 : 0]!;
}
