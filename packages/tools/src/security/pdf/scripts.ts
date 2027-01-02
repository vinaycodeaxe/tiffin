/** What the scripts in a PDF can do, by the functions that they call. Nothing here runs them. See actions.ts. */
import { uiLabel, type UiMessage } from '@tiffin/core';
import { Addresses } from '../addresses';

export type Ability = 'net' | 'file' | 'hidden' | 'print' | 'look' | 'show' | 'fields' | 'message';

/** Without the ~, which only keeps antivirus programs from taking these lists for a harmful PDF. */
export const parts = (list: string): RegExp => new RegExp(list.replaceAll('~', ''), 'i');

const CAN: [Ability, RegExp, UiMessage][] = [
	['net', parts('launch~URL|get~URL|goto~URL|submit~Form|mail~(?:Msg|Doc|Form)|\\bSO~AP\\b|\\bNet\\.H~TTP|\\bAD~BC\\b|Collab\\.(?:get|store|collect)|XML~Http~Request'), uiLabel('Contact the internet, or send something')],
	['file', parts('(?:export|open)Data~Object|open~Doc\\s*\\(|import~(?:Data~Object|An~FDF|AnX~FDF|Text~Data|XFA~Data)|save~As\\s*\\(|n~Launch'), uiLabel('Open or save a file')],
	['hidden', parts('\\bun~esc~ape\\s*\\(|\\bev~al\\s*\\(|from~Char~Code|(?:%u[\\da-f]{4}){8}|(?:\\\\x[\\da-f]{2}){20}'), uiLabel('Hide what it does: part of its code is encoded')],
	['print', /\bprint\s*\(|execMenuItem\s*\(\s*["']Print/i, uiLabel('Print the PDF')],
	['look', /\bapp\.(?:viewerVersion|viewerType|viewerVariation|platform|language|plugIns)|\bidentity\.|\bsecurity\./i, uiLabel('Find out which program and computer you use')],
	['show', /\.display\s*=|\.hidden\s*=|getOCGs|\.pageNum\s*=|gotoNamedDest|\.fullScreen/i, uiLabel('Show or hide parts of a page')],
	['fields', /getField|event\.(?:value|rc|change)|resetForm|calculateNow|\bAF[A-Z]\w+\s*\(|\brawValue\b/, uiLabel('Read, check or fill in fields')],
	['message', /\bapp\.(?:alert|response|beep|execDialog|popUpMenu)|xfa\.host\.messageBox/i, uiLabel('Show a message, or ask you something')]
];
export const ABILITIES = Object.fromEntries(CAN.map(([id, , text]) => [id, text])) as Record<Ability, UiMessage>;

const char = (code: number) => (code > 8 && code < 0x110000 ? String.fromCodePoint(code) : '');

/** The code with its numbers as letters, as in \x68, %u0068 and String.fromCharCode(104), and with pieces of text in one. */
function spelled(code: string): string {
	return code
		.replace(/(?:\\x|%(?!u))([\da-f]{2})|(?:\\u|%u)([\da-f]{4})/gi, (_, two?: string, four?: string) => char(parseInt((two ?? four)!, 16)))
		.replace(/(?:String\s*\.\s*)?fromCharCode\s*\(([\s\da-fx,]{1,20000})\)/gi, (all: string, list: string) => {
			const numbers = list.split(',').map((item) => Number(item.trim()));
			return numbers.every((item) => Number.isInteger(item)) ? `"${numbers.map(char).join('')}"` : all;
		})
		.replace(/(["'])\s*\+\s*\1/g, '');
}

export interface Meaning {
	can: Ability[];
	/** The code again, with its encoded parts as letters. Empty when there are none. */
	plain: string;
	addresses: string[];
}

export function meaning(code: string): Meaning {
	const letters = spelled(code);
	const can = CAN.flatMap(([id, words]) => (words.test(code) || words.test(letters) ? [id] : []));
	const found = new Addresses();
	found.scan(new TextEncoder().encode(letters));
	return {
		can, addresses: found.list().flatMap(({ addresses }) => addresses).slice(0, 20),
		plain: can.includes('hidden') && letters !== code ? letters.replace(/[\0-\x08\x0b-\x1f\x7f-\x9f]/g, '·') : ''
	};
}
