import { fontPath, loadFont, scriptsIn, type IndicScript } from '@tiffin/tools/lib/fonts';
import { assetUrl } from '#lib/paths.js';

const ranges: Record<IndicScript, string> = {
	devanagari: 'U+0900-097F, U+1CD0-1CFF, U+A8E0-A8FF',
	bengali: 'U+0980-09FF',
	gurmukhi: 'U+0A00-0A7F',
	gujarati: 'U+0A80-0AFF',
	oriya: 'U+0B00-0B7F',
	tamil: 'U+0B80-0BFF',
	telugu: 'U+0C00-0C7F',
	kannada: 'U+0C80-0CFF',
	malayalam: 'U+0D00-0D7F'
};
const faces = new Map<string, Promise<void>>();

/**
 * Show Indian scripts in the fonts the PDF embeds, even on a device without its own. PageView asks for the
 * family by name. Latin text needs nothing: system fonts have the same widths as the PDF's.
 */
export async function showPrintFonts(texts: Iterable<string>, bold = false): Promise<void> {
	const scripts = scriptsIn([...texts].join(' ')).filter((s) => s !== 'latin');
	await Promise.all(
		scripts.flatMap((script) =>
			(bold ? (['regular', 'bold'] as const) : (['regular'] as const)).map((style) => {
				const path = fontPath(script, style);
				let ready = faces.get(path);
				if (!ready) {
					ready = loadFont({ assetUrl }, path).then(async (bytes) => {
						const face = new FontFace('Tiffin print', bytes.slice().buffer, {
							weight: style === 'bold' ? '700' : '400',
							unicodeRange: ranges[script]
						});
						document.fonts.add(await face.load());
					});
					faces.set(path, ready);
					ready.catch(() => faces.delete(path));
				}
				return ready;
			})
		)
	);
}
