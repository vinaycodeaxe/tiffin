const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin = new TextDecoder('latin1');

/** What was said, as text. Anything a screen can't show becomes a dot. */
export function readable(bytes: Uint8Array): string {
	let text: string;
	try {
		text = utf8.decode(bytes);
	} catch {
		// A letter can be cut in two at the end of what was read.
		text = latin.decode(bytes);
	}
	return text.replace(/\r\n/g, '\n').replace(/[^\P{C}\n\t]/gu, '·');
}

const two = (n: number) => n.toString(16).padStart(2, '0');
/** Rows of sixteen bytes: where they are, the bytes, and what they look like as text. */
export function hexRows(bytes: Uint8Array): string {
	let out = '';
	for (let at = 0; at < bytes.length; at += 16) {
		const row = [...bytes.subarray(at, at + 16)];
		const hex = row.map(two);
		const text = row.map((n) => (n > 31 && n < 127 ? String.fromCharCode(n) : '.')).join('');
		out += `${at.toString(16).padStart(6, '0')}  ${hex.slice(0, 8).join(' ').padEnd(23)}  ${hex.slice(8).join(' ').padEnd(23)}  ${text}\n`;
	}
	return out;
}
