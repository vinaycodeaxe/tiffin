/** What's behind the links of pasted HTML, which plain text would lose. */
import { decodeEntities } from './entities';

const BLOCK = /^\/?(?:p|div|br|tr|li|ul|ol|h\d|table|blockquote|dl|dt|dd)\b/i;
/** Links that no address belongs to, which the text shows without one. */
const NO_ADDRESS = /^(?:mailto|tel|sms|cid):|^#/i;
/** A mail or part of a page as it's copied, as text in which each link's real address follows its words: "sbi.co.in <http://other.example>". */
export function textWithLinks(html: string, left = NO_ADDRESS): string {
	let out = '';
	let link = '';
	let from = 0;
	let hidden = '';
	for (let at = 0; at < html.length; ) {
		const open = html.indexOf('<', at);
		if (!hidden) out += decodeEntities(html.slice(at, open < 0 ? undefined : open).replace(/\s+/g, ' '));
		if (open < 0) break;
		const isComment = html.startsWith('<!--', open);
		const close = html.indexOf(isComment ? '-->' : '>', open);
		if (close < 0) break;
		at = close + (isComment ? 3 : 1);
		const tag = isComment ? '' : html.slice(open + 1, close);
		const name = /^\/?[a-z\d]+/i.exec(tag)?.[0].toLowerCase() ?? '';
		if (hidden) {
			if (name === `/${hidden}`) hidden = '';
		} else if (name === 'style' || name === 'script' || name === 'title') hidden = name;
		else if (name === 'a') {
			const [, , quoted, bare] = /\shref\s*=\s*(?:(["'])(.*?)\1|([^\s"'>]+))/is.exec(tag) ?? [];
			link = decodeEntities(quoted ?? bare ?? '').trim();
			from = out.length;
		} else if (name === '/a' && link) {
			const bare = (text: string) => text.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
			if (!left.test(link) && bare(out.slice(from)) !== bare(link)) out += ` <${link}> `;
			link = '';
		} else if (/^\/t[dh]$/.test(name)) out += '\t';
		else if (BLOCK.test(tag)) out += '\n';
	}
	return out.replace(/[ \t]*\n\s*/g, '\n').replace(/ {2,}/g, ' ').replace(/ ?\t ?/g, '\t').trim();
}
