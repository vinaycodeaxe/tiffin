/** The headers of a mail: split without changing a byte, because signatures count them all, and read for people. */
import { ToolError, uiLabel } from '@tiffin/core';
import { getDomain } from 'tldts';

export interface Header {
	name: string;
	/** In one line. */
	value: string;
	/** As it is in the mail, with its line breaks as CR LF. One character is one byte. */
	raw: string;
}
export interface Mail {
	headers: Header[];
	/** As it is in the mail. Null when there are only headers. */
	body: Uint8Array | null;
	/** There were more headers than this reads. */
	cut?: boolean;
}

export const bytesFrom = (binary: string): Uint8Array<ArrayBuffer> => {
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
};
/** One character for each byte. */
export function binaryOf(bytes: Uint8Array): string {
	let out = '';
	for (let at = 0; at < bytes.length; at += 8192) out += String.fromCharCode(...bytes.subarray(at, at + 8192));
	return out;
}
/** Headers can have UTF-8 in them. Where it isn't, every byte is a letter of its own. */
const readable = (binary: string): string => {
	if (!/[\x80-\xff]/.test(binary)) return binary;
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytesFrom(binary));
	} catch {
		return new TextDecoder('windows-1252').decode(bytesFrom(binary));
	}
};

/** Without a =, which is in the lists of a signature: h=from:to:subject */
const NAME = /^([!-9;<>-~]{1,100})[ \t]*:/;
/** More than any mail has. */
const MAX_HEADERS = 2000;
const MAX_HEAD = 2 * 1024 * 1024;
/** Gmail shows these on the same page, above the headers. Mails don't have headers with such names. */
const SUMMARY = /^(?:spf|dkim|dmarc)$/i;
/** What servers write into every mail. */
const FROM_SERVERS = /^(?:received|return-path|delivered-to|arc-seal|x-received|authentication-results|message-id)$/i;

/** Takes a mail apart. Text from a page can have something else before its headers, and lines without their spaces. */
export function splitMail(bytes: Uint8Array): Mail {
	// A byte order mark comes before the first letter. A mailbox's "From " line, or a length in Apple's .emlx, is no header.
	let start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
	const size = /^(\d{1,10})[ \t]*\r?\n/.exec(binaryOf(bytes.subarray(0, 40)));
	// Apple writes its own notes after the mail.
	if (size) bytes = bytes.subarray(0, size[0].length + Number(size[1]));
	const head = binaryOf(bytes.subarray(start, start + MAX_HEAD));
	let at = 0;
	let end: number | null = null;
	let cut = false;
	let headers: { lines: string[]; name: string }[] = [];
	for (const line of head.split('\n')) {
		const next = at + line.length + 1;
		const text = line.replace(/\r$/, '');
		const name = NAME.exec(text)?.[1];
		const last = headers.at(-1);
		// A line with only spaces goes on with the one before.
		if (!text.trim() && !(text && last)) {
			// The first empty line ends the headers, unless it comes before them.
			if (!headers.some((header) => SUMMARY.test(header.name)) && (headers.some((header) => FROM_SERVERS.test(header.name)) || (headers.length > 2 && headers.some((header) => /^from$/i.test(header.name))))) {
				end = Math.min(next, head.length);
				break;
			}
			headers = [];
		} else if (/^[ \t]/.test(text) && last) last.lines.push(text);
		else if (name) {
			if (headers.length >= MAX_HEADERS) {
				cut = true;
				break;
			}
			if (last && SUMMARY.test(last.name) && !SUMMARY.test(name)) headers = [];
			headers.push({ name, lines: [text] });
		} else if (last && !SUMMARY.test(last.name)) last.lines.push(` ${text}`);
		at = next;
	}
	start += end ?? 0;
	const body = bytes.subarray(start);
	return {
		headers: headers.filter(({ name }) => !SUMMARY.test(name)).map(({ name, lines }) => {
			const raw = lines.join('\r\n');
			return { name, raw, value: readable(raw.slice(raw.indexOf(':') + 1).replace(/\r\n(?=[ \t])/g, '')).replace(/[ \t]+/g, ' ').trim() };
		}),
		body: end === null || body.every((byte) => byte === 13 || byte === 10) ? null : body,
		...(cut || (end === null && bytes.length > MAX_HEAD) ? { cut: true } : {})
	};
}

export const all = (headers: readonly Header[], ...names: string[]): Header[] => headers.filter(({ name }) => names.includes(name.toLowerCase()));
export const first = (headers: readonly Header[], name: string): string => all(headers, name)[0]?.value ?? '';

/** Comments in brackets, which can be inside each other, and the text without them. */
export function withoutComments(text: string): { text: string; comments: string[] } {
	let out = '';
	const comments: string[] = [];
	let depth = 0;
	let quoted = false;
	let own = '';
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (c === '\\' && (quoted || depth)) {
			if (depth) own += text[i + 1] ?? '';
			else out += c + (text[i + 1] ?? '');
			i++;
		} else if (c === '"' && !depth) {
			quoted = !quoted;
			out += c;
		} else if (c === '(' && !quoted) {
			if (depth++) own += c;
			else own = '';
		} else if (c === ')' && depth) {
			if (--depth) own += c;
			else {
				comments.push(own);
				out += ' ';
			}
		} else if (depth) own += c;
		else out += c;
	}
	if (depth) comments.push(own);
	return { text: out.replace(/\s+/g, ' ').trim(), comments };
}

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';
/** Minutes from UTC. Others have no fixed meaning, and count as UTC (RFC 5322). */
const ZONES: Record<string, number> = { est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420 };
/** The time in a header, in milliseconds. Browsers don't agree on what Date.parse() takes. */
export function timeIn(text: string): number | null {
	const match = /(\d{1,2})[ -]+([a-z]{3})[a-z]*[ -]+(\d{2,4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(?:([+-])(\d{2}):?(\d{2})|([a-z]{1,5}))?/i.exec(withoutComments(text).text);
	const numbers = match ? null : /(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)(?:\.\d+)?\s*(?:([+-])(\d\d):?(\d\d))?/.exec(text);
	if (numbers) {
		const [year, month, day, hour, minute, second] = numbers.slice(1, 7).map(Number) as [number, number, number, number, number, number];
		return Date.UTC(year, month - 1, day, hour, minute, second) - (numbers[7] === '-' ? -1 : 1) * (Number(numbers[8] ?? 0) * 60 + Number(numbers[9] ?? 0)) * 60_000;
	}
	if (!match) return null;
	const [, day, month, year, hour, minute, second = '0', sign, zoneHours, zoneMinutes, zone = ''] = match;
	const index = MONTHS.indexOf(month!.toLowerCase());
	if (index < 0 || index % 3) return null;
	const full = year!.length === 4 ? Number(year) : Number(year) + (Number(year) < 50 ? 2000 : 1900);
	const offset = sign ? (sign === '-' ? -1 : 1) * (Number(zoneHours) * 60 + Number(zoneMinutes)) : (ZONES[zone.toLowerCase()] ?? 0);
	return Date.UTC(full, index / 3, Number(day), Number(hour), Number(minute), Number(second)) - offset * 60_000;
}

// ── Domains ───────────────────────────────────────────────────────

/** One owner has everything below this. Under endings such as uk.com, everybody can have a name of their own. */
export function organisation(domain: string): string {
	const own = domain.toLowerCase().replace(/\.$/, '');
	return getDomain(own, { allowPrivateDomains: true, validateHostname: false }) ?? own;
}
export const sameOwner = (a: string, b: string): boolean => a !== '' && organisation(a) === organisation(b);
/** Large providers have servers under several names. Without googleusercontent.com, where anybody can rent one. */
const COMPANIES = ['outlook.com office365.com exchangelabs.com microsoft.com hotmail.com live.com office.com', 'google.com gmail.com googlemail.com', 'yahoo.com yahoodns.net aol.com', 'icloud.com me.com mac.com apple.com', 'proton.me protonmail.com protonmail.ch', 'gmx.net gmx.com gmx.de web.de', 'zoho.com zoho.in zohomail.com zohomail.in'].map((names) => names.split(' '));
/** Whose server it is. */
export const companyOf = (host: string): string => {
	const own = organisation(host);
	return COMPANIES.find((names) => names.includes(own))?.[0] ?? own;
};
export const isLargeProvider = (company: string): boolean => COMPANIES.some(([name]) => name === company);
export const domainOf = (address: string): string => /@([^@\s>]+?)\.?>?$/.exec(address.trim())?.[1]?.toLowerCase() ?? '';

export const noHeaders = () => new ToolError(uiLabel('There are no email headers in this text.'), uiLabel('Copy all of them, from the first line on. They start with words such as “Received:” or “From:”.'));
