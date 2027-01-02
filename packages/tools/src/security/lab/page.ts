import { htmlEncode } from '../../lib/codec';
import type { Run } from './comment';

/**
 * Pages of the made-up shop in the practice lab. They're lists of parts and never HTML, so nothing that somebody types into the
 * shop can run. `source` writes the HTML that a real shop would have sent.
 */
export type Part =
	| { is: 'heading' | 'words' | 'quiet' | 'good' | 'bad'; words: string }
	/** A note for the people who build the page. It's only in the source. */
	| { is: 'memo'; words: string }
	| { is: 'links'; links: { words: string; to: string }[] }
	| { is: 'facts'; facts: [name: string, value: string][] }
	| { is: 'table'; head: string[]; rows: string[][] }
	| { is: 'form'; to: string; send: 'get' | 'post'; boxes: Box[]; button: string }
	| { is: 'file'; words: string }
	| { is: 'comment'; by: string; written: string; escaped: boolean };

export interface Box {
	name: string;
	kind: 'text' | 'password' | 'search' | 'long' | 'hidden';
	/** What stands beside it. A hidden box has nothing. */
	beside?: string;
	value?: string;
}

export interface ShopPage {
	name: string;
	status: number;
	parts: Part[];
	/** Code from a visitor's comment that would have run in a real browser. */
	runs?: Run[];
	/** It began a script that never ends. */
	unfinished?: boolean;
}

export interface Request {
	path: string;
	/** What follows the “?” in the address. */
	query: Record<string, string>;
	/** What a form sent with the request. */
	form?: Record<string, string>;
}

export const HOST = 'kettle-lane.example';

const decode = (text: string) =>
	text
		.replace(/\+/g, ' ')
		.replace(/(?:%[\da-f]{2})+/gi, (codes) =>
			new TextDecoder().decode(Uint8Array.from(codes.slice(1).split('%'), (code) => parseInt(code, 16)))
		);

export function readAddress(address: string): Request {
	const [whole] = address.trim().replace(/^(?:https?:\/\/)?kettle-lane\.example/i, '').split('#') as [string];
	const at = whole.indexOf('?');
	const path = decode(at < 0 ? whole : whole.slice(0, at)).replace(/^\/*/, '/').replace(/(.)\/+$/, '$1');
	// Without a prototype, so that a name such as “constructor” is only a name.
	const query: Record<string, string> = Object.create(null);
	for (const pair of at < 0 ? [] : whole.slice(at + 1).split('&')) {
		const equals = pair.indexOf('=');
		if (pair) query[decode(equals < 0 ? pair : pair.slice(0, equals))] = equals < 0 ? '' : decode(pair.slice(equals + 1));
	}
	return { path, query };
}

/** Readable: only what would change the meaning of the address is written as a code. */
const encode = (text: string) =>
	text.replace(/[%&#+\n]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).replace(/ /g, '+');

export function writeAddress(path: string, query: Record<string, string>): string {
	const pairs = Object.entries(query).map(([name, value]) => `${encode(name)}=${encode(value)}`);
	return pairs.length ? `${path}?${pairs.join('&')}` : path;
}

/** Keyboards of phones turn straight quotes and two hyphens into signs that mean nothing in code. */
export const plainSigns = (text: string): string => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/—/g, '--');

export interface Ink {
	text: string;
	kind?: 'tag' | 'memo';
	/** The value of this hidden box, which can be changed in the source. */
	box?: string;
}

const tag = (text: string): Ink => ({ text, kind: 'tag' });
const wrap = (name: string, text: string, indent = ''): Ink[] => [tag(`${indent}<${name}>`), { text: htmlEncode(text) }, tag(`</${name.split(' ')[0]}>`)];

function boxSource(box: Box): Ink[] {
	if (box.kind === 'hidden')
		return [tag(`  <input type="hidden" name="${box.name}" value="`), { text: box.value ?? '', box: box.name }, tag('">')];
	const input = box.kind === 'long' ? `<textarea name="${box.name}"></textarea>` : `<input type="${box.kind}" name="${box.name}">`;
	return [tag('  <label>'), { text: `${htmlEncode(box.beside ?? '')} ` }, tag(`${input}</label>`)];
}

/** The page as a real shop would have sent it, line by line. */
export function source(page: ShopPage): Ink[][] {
	const lines: Ink[][] = [[tag('<!doctype html>')], wrap('title', `${page.name} · Kettle Lane`)];
	for (const part of page.parts)
		switch (part.is) {
			case 'heading':
				lines.push(wrap('h1', part.words));
				break;
			case 'memo':
				lines.push([{ text: `<!-- ${part.words} -->`, kind: 'memo' }]);
				break;
			case 'links':
				for (const { words, to } of part.links) lines.push(wrap(`a href="${htmlEncode(to)}"`, words));
				break;
			case 'facts':
				lines.push([tag('<dl>')]);
				for (const [name, value] of part.facts) lines.push([...wrap('dt', name, '  '), ...wrap('dd', value)]);
				lines.push([tag('</dl>')]);
				break;
			case 'table':
				lines.push([tag('<table>')]);
				for (const [i, row] of [part.head, ...part.rows].entries())
					lines.push([tag('  <tr>'), ...row.flatMap((cell) => wrap(i ? 'td' : 'th', cell)), tag('</tr>')]);
				lines.push([tag('</table>')]);
				break;
			case 'form':
				lines.push([tag(`<form action="${part.to}" method="${part.send}">`)]);
				for (const box of part.boxes) lines.push(boxSource(box));
				lines.push(wrap('button', part.button, '  '), [tag('</form>')]);
				break;
			case 'file':
				lines.push(wrap('pre', part.words));
				break;
			case 'comment':
				lines.push([
					...wrap('b', part.by),
					tag(' <p>'),
					{ text: part.escaped ? htmlEncode(part.written) : part.written },
					tag('</p>')
				]);
				break;
			default:
				lines.push(wrap(part.is === 'words' ? 'p' : `p class="${part.is}"`, part.words));
		}
	return lines;
}
