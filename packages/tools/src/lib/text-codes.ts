import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { base32Decode, base32Encode } from './totp';

export const textCodes = {
	hex: 'UTF-8 hex',
	binary: 'UTF-8 binary',
	octal: 'UTF-8 octal',
	ascii: 'ASCII values',
	base32: 'Base32',
	morse: uiLabel('Morse text'),
	rot13: 'ROT13'
};

export type TextCode = keyof typeof textCodes;
const bytesLimit = 16_384;
const tooLarge = uiLabel('Use at most 16,384 bytes of decoded text.');
const byteFormats = {
	hex: { radix: 16, width: 2, digits: /^[a-f0-9]+$/i },
	binary: { radix: 2, width: 8, digits: /^[01]+$/ },
	octal: { radix: 8, width: 3, digits: /^[0-7]+$/ }
};

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?/- ';
const signals = (
	'.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. ' +
	'----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----. .-.-.- --..-- ..--.. -..-. -....- /'
).split(' ');

function morse(input: string, encode: boolean) {
	if (encode) {
		if (/[^a-z0-9.,?/\- ]/i.test(input)) throw new ToolError('Morse supports A-Z, digits, spaces and . , ? / - only.');
		return [...input.toUpperCase()].map((c) => signals[letters.indexOf(c)]!).join(' ');
	}
	if (!input.trim()) return '';
	const parts = input.replaceAll('/', ' / ').trim().split(/\s+/);
	if (parts.length > bytesLimit) throw new ToolError(tooLarge);
	return parts.map((p, i) => {
		const letter = letters[signals.indexOf(p)];
		if (!letter) throw new ToolError(
			phrase('Unknown Morse signal at position {index}. Use spaces between letters and / between words.', {
				index: i + 1
			})
		);
		return letter;
	}).join('');
}

function decodeBytes(code: keyof typeof byteFormats | 'ascii' | 'base32', input: string) {
	if (code === 'base32') {
		const value = input.replace(/\s/g, '');
		if (!/^[a-z2-7]*={0,6}$/i.test(value)) throw new ToolError('Use Base32 letters A-Z, digits 2-7 and optional trailing padding.');
		const bytes = base32Decode(value);
		// A full round trip also checks incomplete groups and non-zero unused bits.
		if (base32Encode(bytes, value.endsWith('=')) !== value.toUpperCase())
			throw new ToolError('Invalid Base32 length, padding or trailing bits.');
		return bytes;
	}
	const bytes: number[] = [];
	for (const field of input.trim().split(/\s+/)) {
		if (!field) continue;
		if (code === 'ascii') {
			if (!/^\d{1,3}$/.test(field) || Number(field) > 127)
				throw new ToolError(phrase('ASCII value {value} must be a decimal number from 0 to 127.', { value: bytes.length + 1 }));
			bytes.push(Number(field));
		} else {
			const { radix, width, digits } = byteFormats[code];
			if (field.length % width || !digits.test(field))
				throw new ToolError(
					phrase('Use complete {width}-digit {code} bytes starting at byte {value}.', { width, code, value: bytes.length + 1 })
				);
			for (let i = 0; i < field.length; i += width) {
				const byte = parseInt(field.slice(i, i + width), radix);
				if (byte > 255) throw new ToolError(phrase('Octal byte {value} exceeds 377.', { value: bytes.length + 1 }));
				bytes.push(byte);
			}
		}
		if (bytes.length > bytesLimit) throw new ToolError(tooLarge);
	}
	return new Uint8Array(bytes);
}

export function convertText(code: TextCode, direction: 'encode' | 'decode', input: string): string {
	const encode = direction === 'encode';
	if (input.length > bytesLimit * 9) throw new ToolError('Use at most 147,456 input characters.');
	if (/\p{Cs}/u.test(input)) throw new ToolError('Replace the incomplete Unicode character.');
	const bytes = new TextEncoder().encode(input);
	if ((encode || code === 'rot13') && bytes.length > bytesLimit) throw new ToolError(tooLarge);
	if (code === 'rot13') return input.replace(/[a-z]/gi, (ch) => {
		const base = ch >= 'a' ? 97 : 65;
		return String.fromCharCode(base + (ch.charCodeAt(0) - base + 13) % 26);
	});
	if (code === 'morse') return morse(input, encode);
	if (encode) {
		if (code === 'base32') return base32Encode(bytes, true);
		if (code === 'ascii') {
			if (bytes.some((b) => b > 127)) throw new ToolError('ASCII only supports values 0 to 127. Choose a UTF-8 format for other text.');
			return bytes.join(' ');
		}
		const { radix, width } = byteFormats[code];
		return Array.from(bytes, (b) => b.toString(radix).padStart(width, '0')).join(' ');
	}
	const decoded = decodeBytes(code, input);
	if (decoded.length > bytesLimit) throw new ToolError(tooLarge);
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(decoded);
	} catch (error) {
		if (!(error instanceof TypeError)) throw error;
		throw new ToolError('These bytes are not valid UTF-8 text.');
	}
}
