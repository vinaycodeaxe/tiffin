/**
 * Writes addresses so that nobody opens them by accident, as people do in security reports: hxxps://example[.]com. And back.
 */

const DOT = /\.|[。．｡]/g;
const URL_START = /\b(h)tt(ps?)(:\/\/)([^\s/?#<>"']*)/gi;
/** With an ending of letters, and not in the middle of something else. */
const NAME = /(?<![\p{L}\p{M}\p{N}_.@[\]/-])(?:[\p{L}\p{M}\p{N}_](?:[\p{L}\p{M}\p{N}_-]*[\p{L}\p{M}\p{N}_])?\.)+(?:xn--[a-z\d-]+|\p{L}[\p{L}\p{M}]+)(?![\w[])/giu;
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g;
const EMAIL = /(?<![\w.+%-])[\w.+%-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{M}]+/giu;

/** One address: a link, a domain, an IP address or an email address. */
export function defang(text: string): string {
	const dots = (part: string) => part.replace(DOT, '[.]');
	return text
		.replace(EMAIL, (email) => dots(email).replace('@', '[@]'))
		.replace(URL_START, (_, h: string, tps: string, colon: string, host: string) => `${h}xx${tps}${colon}${dots(host)}`)
		.replace(IPV4, dots)
		.replace(NAME, dots);
}

/** Any of the usual ways to write addresses like this, back to how they really are. */
export function refang(text: string): string {
	return text
		.replace(/\bh(?:xx|\*\*|\+\+|tt?x)p(s?)(?=\s?[:[])/gi, 'http$1')
		.replace(/\[:\/\/\]|\[:\]\/\/|(?<=\bhttps?|\bftp):\[\/\/\]/gi, '://')
		.replace(/\s?[[({]\s?(?:\.|dot|punkt)\s?[\])}]\s?/gi, '.')
		.replace(/(?<=[\p{L}\p{N}])(?:[[({]\.|\.[\])}])(?=[\p{L}\p{N}])/gu, '.')
		.replace(/\s?[[({]\s?(?:@|at)\s?[\])}]\s?/gi, '@')
		.replace(/[[({]:[\])}]/g, ':')
		.replace(/\[\/\]/g, '/');
}
