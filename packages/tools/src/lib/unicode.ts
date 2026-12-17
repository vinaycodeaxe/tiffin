import { segmenter } from './text';

const scripts = (
	'Latin Common Inherited Han Devanagari Arabic Cyrillic Greek Hiragana Katakana Hangul Hebrew Bengali Tamil Telugu ' +
	'Gujarati Gurmukhi Kannada Malayalam Myanmar Oriya Sinhala Thai Khmer Lao Tibetan Armenian Georgian Ethiopic ' +
	'Syriac Thaana Nko Tifinagh Bopomofo Mongolian Cherokee Canadian_Aboriginal Braille Yi Balinese Javanese ' +
	'Meetei_Mayek Ol_Chiki Deseret Coptic Gothic Runic Ogham Egyptian_Hieroglyphs Unknown'
).split(' ').map((script) => ({ name: script.replaceAll('_', ' '), pattern: new RegExp(`\\p{Script=${script}}`, 'u') }));

const labels = new Map<number, string>([
	[0, 'Null'], [9, 'Tab'], [10, 'Line feed'], [13, 'Carriage return'], [32, 'Space'],
	[0xa0, 'No-break space'], [0xad, 'Soft hyphen'], [0x301, 'Combining acute accent'],
	[0x307, 'Combining dot above'], [0x34f, 'Combining grapheme joiner'], [0x61c, 'Arabic letter mark'],
	[0x2002, 'En space'], [0x2003, 'Em space'], [0x2009, 'Thin space'], [0x200a, 'Hair space'],
	[0x200b, 'Zero width space'], [0x200c, 'Zero width non-joiner'], [0x200d, 'Zero width joiner'],
	[0x200e, 'Left-to-right mark'], [0x200f, 'Right-to-left mark'],
	[0x2028, 'Line separator'], [0x2029, 'Paragraph separator'], [0x202a, 'Left-to-right embedding'],
	[0x202b, 'Right-to-left embedding'], [0x202c, 'Pop directional formatting'],
	[0x202d, 'Left-to-right override'], [0x202e, 'Right-to-left override'], [0x202f, 'Narrow no-break space'],
	[0x2060, 'Word joiner'], [0x2066, 'Left-to-right isolate'], [0x2067, 'Right-to-left isolate'],
	[0x2068, 'First strong isolate'], [0x2069, 'Pop directional isolate'],
	[0x3000, 'Ideographic space'], [0xfeff, 'BOM / zero width no-break space']
]);

function category(ch: string) {
	if (/\p{Lu}/u.test(ch)) return 'Uppercase letter';
	if (/\p{Ll}/u.test(ch)) return 'Lowercase letter';
	if (/\p{L}/u.test(ch)) return 'Letter';
	if (/\p{M}/u.test(ch)) return 'Combining mark';
	if (/\p{Nd}/u.test(ch)) return 'Decimal digit';
	if (/\p{N}/u.test(ch)) return 'Number';
	if (/\p{P}/u.test(ch)) return 'Punctuation';
	if (/\p{S}/u.test(ch)) return 'Symbol';
	if (/\p{Z}/u.test(ch)) return 'Separator';
	if (/\p{Cc}/u.test(ch)) return 'Control';
	if (/\p{Cf}/u.test(ch)) return 'Format control';
	if (/\p{Co}/u.test(ch)) return 'Private use';
	if (/\p{Cs}/u.test(ch)) return 'Unpaired surrogate';
	return 'Unassigned';
}

function pointInfo(ch: string) {
	const value = ch.codePointAt(0)!;
	const hex = value.toString(16).toUpperCase().padStart(4, '0');
	const hidden = /[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(ch);
	const mark = /\p{M}/u.test(ch);
	const label = labels.get(value) ?? (/\p{Variation_Selector}/u.test(ch) ? 'Variation selector' : category(ch));
	return {
		value,
		code: `U+${hex}`,
		escape: value > 0xffff ? `\\u{${hex}}` : `\\u${hex}`,
		script: scripts.find((s) => s.pattern.test(ch))?.name ?? 'Other',
		label,
		special: hidden || mark,
		glyph: hidden ? '' : mark ? `◌${ch}` : ch
	};
}

export function inspectUnicode(text: string) {
	const seg = segmenter('grapheme');
	const groups = [];
	let count = 0;
	let offset = 0;
	for (const part of seg ? seg.segment(text) : text) {
		const raw = typeof part === 'string' ? part : part.segment;
		const points = Array.from(raw, pointInfo);
		const glyph = points.every((p) => !p.glyph) ? '' : points.length === 1 ? points[0]!.glyph : raw;
		groups.push({ offset, glyph, points, special: points.some((p) => p.special) });
		count += points.length;
		offset += raw.length;
	}
	return { groups, count, segmented: !!seg };
}
