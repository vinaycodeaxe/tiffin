/** What the bytes at one place can mean: numbers, dates, IDs and letters, read from either end. */
import { uiLabel } from '@tiffin/core';

export type Values = 'numbers' | 'decimals' | 'dates' | 'ids' | 'letters';

export interface Value {
	group: Values;
	/** Its name among programmers. But for “binary”, that's the same in every language. */
	name: string;
	/** With the lowest byte first, and with the highest byte first. Empty when there are too few bytes or it means nothing. */
	little: string;
	big: string;
	/** A single byte, or something that's only written one way. Then `little` is all there is. */
	single?: boolean;
}

/** As few digits as still name this number in its own precision: 0.1, not 0.10000000149011612. */
function shortest(value: number, round: (n: number) => number): string {
	if (Object.is(value, -0)) return '-0';
	if (!Number.isFinite(value)) return String(value);
	for (let digits = 1; digits < 17; digits++) {
		const text = Number(value.toPrecision(digits));
		if (round(text) === value) return String(text);
	}
	return String(value);
}

/** The size of the steps between 16-bit numbers around this one. */
const halfStep = (n: number) => 2 ** (Math.max(-14, Math.floor(Math.log2(Math.abs(n) || 1))) - 10);
const toHalf = (n: number) => Math.round(n / halfStep(n)) * halfStep(n);
function half(bits: number): number {
	const sign = bits & 0x8000 ? -1 : 1;
	const exponent = (bits >> 10) & 31;
	const rest = bits & 1023;
	if (exponent === 31) return rest ? NaN : sign * Infinity;
	return sign * (exponent ? 2 ** (exponent - 15) * (1 + rest / 1024) : 2 ** -24 * rest);
}

const two = (n: number) => String(n).padStart(2, '0');

/** A moment as 2027-01-02 09:11:50, if it's in the years 1 to 9999. */
function moment(ms: number, fraction = false): string {
	const date = new Date(ms);
	const year = date.getUTCFullYear();
	if (!(year >= 1 && year <= 9999)) return '';
	const text = date.toISOString();
	const rest = fraction && text.slice(19, 23) !== '.000' ? text.slice(19, 23) : '';
	return `${text.slice(0, 10)} ${text.slice(11, 19)}${rest} UTC`;
}

/** Between 1 January 1601, when Windows starts to count, and 1970. */
const WINDOWS_START = 11_644_473_600_000;

/** The date in ZIP files and on memory cards: seven bits for the year, and seconds in steps of two. It's in local time. */
function dos(date: number, time: number): string {
	const [year, month, day] = [1980 + (date >> 9), (date >> 5) & 15, date & 31];
	const [hour, minute, second] = [time >> 11, (time >> 5) & 63, (time & 31) * 2];
	if (!month || month > 12 || !day || day > new Date(Date.UTC(year, month, 0)).getUTCDate() || hour > 23 || minute > 59 || second > 59) return '';
	return `${year}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}:${two(second)}`;
}

/** A letter with its number. Those that can't be seen only have the number. */
function letter(code: number | undefined): string {
	if (code === undefined || (code >= 0xd800 && code <= 0xdfff)) return '';
	const char = String.fromCodePoint(code);
	const name = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
	return /[\p{C}\p{Z}]/u.test(char) ? name : `${/\p{M}/u.test(char) ? '◌' : ''}${char} ${name}`;
}

function utf8(bytes: Uint8Array): string {
	const length = bytes[0]! < 0x80 ? 1 : bytes[0]! < 0xe0 ? 2 : bytes[0]! < 0xf0 ? 3 : 4;
	try {
		return letter(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length)).codePointAt(0));
	} catch {
		return '';
	}
}

/** A number that goes on in the next byte while the highest bit is set, as in WebAssembly and Protocol Buffers. */
function leb128(bytes: Uint8Array): string {
	let value = 0n;
	for (let i = 0; i < Math.min(10, bytes.length); i++) {
		value |= BigInt(bytes[i]! & 127) << BigInt(7 * i);
		if (bytes[i]! < 128) return String(value);
	}
	return '';
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function uuid(bytes: Uint8Array, little: boolean): string {
	// Microsoft stores the first three parts with their lowest byte first.
	const order = little ? [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15] : [...bytes.keys()];
	return hex(Uint8Array.from(order, (i) => bytes[i]!)).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

/** How many bytes `valuesAt` can use. */
export const VALUE_BYTES = 16;

export function valuesAt(bytes: Uint8Array): Value[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const both = (group: Values, name: string, size: number, read: (little: boolean) => string): Value => {
		const fits = bytes.length >= size;
		return { group, name, little: fits ? read(true) : '', big: fits ? read(false) : '' };
	};
	const one = (group: Values, name: string, value: string): Value => ({ group, name, little: value, big: '', single: true });
	const first = bytes[0];
	const ms = (value: bigint) => (value > 8_640_000_000_000_000n || value < -8_640_000_000_000_000n ? NaN : Number(value));
	return [
		one('numbers', uiLabel('binary'), first === undefined ? '' : first.toString(2).padStart(8, '0').replace(/^.{4}/, '$& ')),
		one('numbers', 'uint8', first === undefined ? '' : String(first)),
		one('numbers', 'int8', first === undefined ? '' : String(view.getInt8(0))),
		both('numbers', 'uint16', 2, (le) => String(view.getUint16(0, le))),
		both('numbers', 'int16', 2, (le) => String(view.getInt16(0, le))),
		both('numbers', 'uint32', 4, (le) => String(view.getUint32(0, le))),
		both('numbers', 'int32', 4, (le) => String(view.getInt32(0, le))),
		both('numbers', 'uint64', 8, (le) => String(view.getBigUint64(0, le))),
		both('numbers', 'int64', 8, (le) => String(view.getBigInt64(0, le))),
		one('numbers', 'LEB128', leb128(bytes)),
		both('decimals', 'float16', 2, (le) => shortest(half(view.getUint16(0, le)), toHalf)),
		both('decimals', 'float32', 4, (le) => shortest(view.getFloat32(0, le), Math.fround)),
		both('decimals', 'float64', 8, (le) => shortest(view.getFloat64(0, le), Number)),
		both('dates', 'Unix (s)', 4, (le) => moment(view.getUint32(0, le) * 1000)),
		both('dates', 'Unix (ms)', 8, (le) => moment(ms(view.getBigInt64(0, le)), true)),
		both('dates', 'FILETIME', 8, (le) => moment(ms(view.getBigUint64(0, le) / 10_000n) - WINDOWS_START, true)),
		one('dates', 'MS-DOS', bytes.length < 4 ? '' : dos(view.getUint16(2, true), view.getUint16(0, true))),
		both('ids', 'UUID', 16, (le) => uuid(bytes.subarray(0, 16), le)),
		one('letters', 'UTF-8', bytes.length ? utf8(bytes) : ''),
		both('letters', 'UTF-16', 2, (le) => {
			const [high, low] = [view.getUint16(0, le), bytes.length >= 4 ? view.getUint16(2, le) : 0];
			return letter(String.fromCharCode(high, low).codePointAt(0));
		})
	];
}

export const numberTypes = ['int8', 'int16', 'int32', 'int64', 'float32', 'float64'] as const;
export type NumberType = (typeof numberTypes)[number];

/** A typed number as bytes. Whole numbers can be with or without a sign, and in hex with 0x. Nothing when it doesn't fit. */
export function numberBytes(text: string, type: NumberType, little: boolean): Uint8Array<ArrayBuffer> | null {
	const clean = text.trim().replace(/[\s_]/g, '').replace(/^\+/, '').replace('−', '-');
	const size = Number(type.replace(/\D/g, '')) / 8;
	const bytes = new Uint8Array(size);
	const view = new DataView(bytes.buffer);
	if (type.startsWith('float')) {
		const value = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(clean) ? Number(clean) : ({ nan: NaN, infinity: Infinity, '-infinity': -Infinity } as Record<string, number>)[clean.toLowerCase()];
		if (value === undefined) return null;
		if (type === 'float32') view.setFloat32(0, value, little);
		else view.setFloat64(0, value, little);
		return bytes;
	}
	const [, minus, digits] = /^(-?)(\d+|0x[\da-f]+)$/i.exec(clean) ?? [];
	if (!digits) return null;
	const value = BigInt(digits) * (minus ? -1n : 1n);
	const bits = BigInt(size * 8);
	if (value >= 1n << bits || value < -(1n << (bits - 1n))) return null;
	const unsigned = BigInt.asUintN(size * 8, value);
	for (let i = 0; i < size; i++) bytes[little ? i : size - 1 - i] = Number((unsigned >> BigInt(8 * i)) & 255n);
	return bytes;
}
