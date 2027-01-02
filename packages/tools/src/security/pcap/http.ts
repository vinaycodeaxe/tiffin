/** HTTP/1 messages: the lines at their start, and how long what follows is. */
import { startsWith, words } from './bytes';

export interface HttpHeader {
	name: string;
	value: string;
	at: number;
	end: number;
}
export interface HttpHead {
	request: boolean;
	method: string;
	target: string;
	version: string;
	status: number;
	reason: string;
	headers: HttpHeader[];
	/** After the empty line. */
	end: number;
}

/** A method in capital letters, and HTTP's name at the end of the line. Other protocols have taken over everything but that. */
export function looksLikeRequest(b: Uint8Array, at: number, end: number): boolean {
	let p = at;
	while (p < at + 24 && ((b[p]! >= 65 && b[p]! <= 90) || b[p] === 45 || b[p] === 95)) p++;
	if (p < at + 3 || b[p] !== 32) return false;
	const line = b.indexOf(10, p);
	if (line < 0 || line >= end) return ['GET ', 'POST ', 'PUT ', 'HEAD '].some((method) => startsWith(b, at, method));
	const stop = b[line - 1] === 13 ? line - 1 : line;
	return startsWith(b, stop - 8, 'HTTP/1.') || (stop - p < 2000 && startsWith(b, at, 'GET /') && b.indexOf(32, p + 1) < 0);
}
export const looksLikeResponse = (b: Uint8Array, at: number): boolean => startsWith(b, at, 'HTTP/1.') && b[at + 8] === 32;

/** Where the head ends, after its empty line. -1 when it goes on. */
export function headEnd(b: Uint8Array, at: number, end: number): number {
	for (let p = b.indexOf(10, at); p >= 0 && p < end; p = b.indexOf(10, p + 1)) {
		if (p + 1 < end && b[p + 1] === 10) return p + 2;
		if (p + 2 < end && b[p + 1] === 13 && b[p + 2] === 10) return p + 3;
	}
	return -1;
}

/** Headers that matter. Most lines are ruled out by their length and first letter, before they become text. */
export class Wanted {
	private readonly names: Set<string>;
	private readonly quick = new Set<number>();
	constructor(...names: string[]) {
		this.names = new Set(names);
		for (const name of names) this.quick.add(name.length * 256 + name.charCodeAt(0));
	}
	has(b: Uint8Array, at: number, end: number): boolean {
		return this.quick.has((end - at) * 256 + (b[at]! | 32)) && this.names.has(words(b, at, end).toLowerCase());
	}
}

/** Reads as many lines as there are, also when the head isn't complete. */
export function readHead(b: Uint8Array, at: number, end: number, only?: Wanted): HttpHead | undefined {
	const request = !looksLikeResponse(b, at);
	if (request && !looksLikeRequest(b, at, end)) return undefined;
	const head: HttpHead = { request, method: '', target: '', version: '', status: 0, reason: '', headers: [], end };
	for (let p = at; p < end; ) {
		const line = b.indexOf(10, p);
		const next = line < 0 || line >= end ? end : line + 1;
		const stop = next > p && b[next - 1] === 10 ? (b[next - 2] === 13 && next - 2 >= p ? next - 2 : next - 1) : next;
		if (p === at) {
			const parts = words(b, p, Math.min(stop, p + 65_536)).split(' ');
			if (request) {
				head.version = /^HTTP\/\d/.test(parts.at(-1)!) && parts.length > 2 ? parts.pop()! : '';
				head.method = parts[0]!;
				head.target = parts.slice(1).join(' ');
			} else {
				head.version = parts[0]!;
				head.status = Number(parts[1]) || 0;
				head.reason = parts.slice(2).join(' ');
			}
		} else if (stop === p) {
			head.end = next;
			break;
		} else {
			const colon = b.indexOf(58, p);
			if (colon > p && colon < stop) {
				if (!only || only.has(b, p, colon)) head.headers.push({ name: words(b, p, colon), value: words(b, colon + 1, stop).trim(), at: p, end: stop });
			}
			// A line that starts with a space belongs to the one before.
			else if (!only && head.headers.length && (b[p] === 32 || b[p] === 9)) head.headers.at(-1)!.value += ` ${words(b, p, stop).trim()}`;
			if (head.headers.length > 500) break;
		}
		p = next;
	}
	return head;
}

export const headerOf = (head: HttpHead, name: string): string => head.headers.find((h) => h.name.toLowerCase() === name)?.value ?? '';

/** How long what follows the head is: a number of bytes, in chunks, or until the connection closes. */
export function bodyOf(head: HttpHead, method: string): number | 'chunked' | 'close' {
	if (!head.request && (method === 'HEAD' || (head.status >= 100 && head.status < 200) || head.status === 204 || head.status === 304)) return 0;
	if (!head.request && method === 'CONNECT' && head.status === 200) return 0;
	if (/\bchunked\b/i.test(headerOf(head, 'transfer-encoding'))) return 'chunked';
	const length = headerOf(head, 'content-length');
	if (/^\d{1,15}$/.test(length)) return Number(length);
	return head.request ? 0 : 'close';
}

/** The name to save a file under: what the server says, or the end of the address. */
export function fileName(target: string, head: HttpHead | undefined): string {
	const said = head ? headerOf(head, 'content-disposition') : '';
	const star = /filename\*\s*=\s*[\w-]*'[^']*'([^;]+)/i.exec(said)?.[1];
	const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(said);
	const last = target.split(/[?#]/, 1)[0]!.split('/').at(-1) ?? '';
	const decoded = (text: string) => {
		try {
			return decodeURIComponent(text);
		} catch {
			return text;
		}
	};
	return decoded(star?.trim() ?? plain?.[1] ?? plain?.[2]?.trim() ?? last);
}
