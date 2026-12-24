import { ToolError } from '@tiffin/core';
import { CAVEAT, KALAM } from '@tiffin/tools/lib/handwriting';
// Kalam's WOFF files are smaller than its WOFF2 ones: the same glyphs and shaping rules, without screen hinting.
import kalam from '@fontsource/kalam/files/kalam-latin-400-normal.woff?url';
import kalamDevanagari from '@fontsource/kalam/files/kalam-devanagari-400-normal.woff?url';
import kalamExtended from '@fontsource/kalam/files/kalam-latin-ext-400-normal.woff?url';
import caveat from '@fontsource/caveat/files/caveat-latin-400-normal.woff2?url';
import caveatExtended from '@fontsource/caveat/files/caveat-latin-ext-400-normal.woff2?url';

// The ranges these packages publish for each file (unicode.json).
const LATIN =
	'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const EXTENDED =
	'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const DEVANAGARI =
	'U+0900-097F,U+1CD0-1CF9,U+200C-200D,U+20A8,U+20B9,U+20F0,U+25CC,U+A830-A839,U+A8E0-A8FF,U+11B00-11B09';

let loading: Promise<void> | undefined;

/**
 * Adds both handwriting fonts to the page, about 170 KB in all. They load together when the tool opens, not one at a
 * time as they're picked, so every style and script works offline afterwards.
 */
export function loadHandwritingFonts(): Promise<void> {
	loading ??= (async () => {
		const faces = (
			[
				[KALAM, kalam, LATIN],
				[KALAM, kalamExtended, EXTENDED],
				[KALAM, kalamDevanagari, DEVANAGARI],
				[CAVEAT, caveat, LATIN],
				[CAVEAT, caveatExtended, EXTENDED]
			] as const
		).map(([family, url, unicodeRange]) => new FontFace(family, `url("${url}")`, { unicodeRange }));
		await Promise.all(faces.map((face) => face.load()));
		for (const face of faces) document.fonts.add(face);
	})().catch(() => {
		loading = undefined;
		throw new ToolError(
			'The handwriting styles couldn’t load. Open this tool once while online to use it offline.'
		);
	});
	return loading;
}
