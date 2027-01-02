import { ipv4Text, ipv6Text, macText, u16, u32 } from './bytes';

/** An address as something a Map can look up fast: IPv4 as a number, MAC addresses as a negative one, IPv6 as eight letters. */
export type Key = number | string;
export const key4 = (b: Uint8Array, at: number): number => u32(b, at);
export const key6 = (b: Uint8Array, at: number): string => String.fromCharCode(u16(b, at), u16(b, at + 2), u16(b, at + 4), u16(b, at + 6), u16(b, at + 8), u16(b, at + 10), u16(b, at + 12), u16(b, at + 14));
export const keyMac = (b: Uint8Array, at: number): number => -1 - (u16(b, at) * 2 ** 32 + u32(b, at + 2));

export function keyBytes(key: Key): Uint8Array {
	if (typeof key === 'string') return Uint8Array.from({ length: 16 }, (_, i) => (i & 1 ? key.charCodeAt(i >> 1) & 255 : key.charCodeAt(i >> 1) >> 8));
	if (key >= 0) return Uint8Array.of(key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255);
	const mac = -1 - key;
	return Uint8Array.from({ length: 6 }, (_, i) => Math.floor(mac / 256 ** (5 - i)) % 256);
}
export const keyText = (key: Key): string => (typeof key === 'string' ? ipv6Text(keyBytes(key), 0) : key >= 0 ? ipv4Text(keyBytes(key), 0) : macText(keyBytes(key), 0));
export const isMac = (key: Key): boolean => typeof key === 'number' && key < 0;

/** An address somebody typed, or undefined. IPv6 in any of its forms. */
export function parseAddress(text: string): Key | undefined {
	const four = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
	if (four) {
		const parts = four.slice(1).map(Number);
		return parts.every((n) => n < 256) ? parts.reduce((sum, n) => sum * 256 + n, 0) : undefined;
	}
	if (/^[0-9a-f]{2}([:-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4}$/i.test(text)) return -1 - parseInt(text.replace(/[:-]/g, ''), 16);
	if (!/^[0-9a-f:]*:[0-9a-f:.]*$/i.test(text) || text.length < 2) return undefined;
	let rest = text;
	const tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
	if (tail) {
		const key = parseAddress(tail);
		if (typeof key !== 'number') return undefined;
		rest = `${text.slice(0, -tail.length)}${(key >>> 16).toString(16)}:${(key & 0xffff).toString(16)}`;
	}
	const halves = rest.split('::');
	if (halves.length > 2) return undefined;
	const [head = [], end = []] = halves.map((half) => (half ? half.split(':') : []));
	const missing = 8 - head.length - end.length;
	if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
	const all = [...head, ...Array.from({ length: missing }, () => '0'), ...end];
	return all.every((part) => /^[0-9a-f]{1,4}$/i.test(part)) ? String.fromCharCode(...all.map((part) => parseInt(part, 16))) : undefined;
}

/** What an address is for. */
export type Scope = 'local' | 'public' | 'group' | 'self';
export function scopeOf(key: Key): Scope {
	if (typeof key === 'string') {
		const first = key.charCodeAt(0);
		if (key.startsWith('\0\0\0\0\0\uffff')) return scopeOf(key.charCodeAt(6) * 65_536 + key.charCodeAt(7));
		if (first >> 8 === 0xff) return 'group';
		if (/^\0{7}[\0\x01]$/.test(key)) return 'self';
		return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 ? 'local' : 'public';
	}
	if (key < 0) return Math.floor((-1 - key) / 2 ** 40) & 1 ? 'group' : 'local';
	const top = key >>> 24;
	if (top === 127 || !key) return 'self';
	if (top >= 224) return 'group';
	return top === 10 || (key >>> 20 === 0xac1) || key >>> 16 === 0xc0a8 || key >>> 16 === 0xa9fe || (key >>> 22 === 0x191) ? 'local' : 'public';
}
