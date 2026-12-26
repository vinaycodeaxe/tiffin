/** The codes that web pages write characters with. */

/** Named characters from U+00A0 on, in order. */
const LATIN =
	'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const NAMED = new Map<string, string>([
	...LATIN.map((name, i): [string, string] => [name, String.fromCharCode(0xa0 + i)]),
	['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['ensp', ' '], ['emsp', ' '], ['thinsp', ' '],
	['ndash', '–'], ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['sbquo', '‚'], ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'], ['lsaquo', '‹'], ['rsaquo', '›'],
	['hellip', '…'], ['bull', '•'], ['euro', '€'], ['trade', '™'], ['dagger', '†'], ['Dagger', '‡'], ['permil', '‰'], ['minus', '−'], ['ne', '≠'], ['le', '≤'], ['ge', '≥'],
	['larr', '←'], ['uarr', '↑'], ['rarr', '→'], ['darr', '↓'], ['zwnj', '\u200c'], ['zwj', '\u200d'], ['lrm', '\u200e'], ['rlm', '\u200f']
]);

/** The oldest names work without their semicolon too. */
const BARE = new Set([...LATIN, 'amp', 'lt', 'gt', 'quot']);

/** Text with characters written as codes, such as "&hellip;", "&eacute;" and "&#8217;". Unknown names stay as they are. */
export const decodeEntities = (text: string) =>
	text.replace(/&(?:#(\d{1,7});?|#x([\da-f]{1,6});?|(\w+)(;?))/gi, (whole, decimal?: string, hex?: string, name?: string, end?: string) => {
		if (name) return (end || BARE.has(name) ? (NAMED.get(name) ?? (end && NAMED.get(name.toLowerCase()))) : '') || whole;
		const code = decimal ? Number(decimal) : parseInt(hex!, 16);
		// Browsers read 128 to 159 as the characters Windows has there, such as ’ and –.
		if (code >= 0x80 && code < 0xa0) return new TextDecoder('windows-1252').decode(Uint8Array.of(code));
		return !code || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '\ufffd' : String.fromCodePoint(code);
	});
