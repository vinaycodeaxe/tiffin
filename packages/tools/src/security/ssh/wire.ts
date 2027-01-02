/** How SSH writes things down (RFC 4251, section 5): four bytes for a number, and everything else with its length before it. */
import { ToolError } from '@tiffin/core';
import { concat, type Bytes } from '../der';

export const utf8 = (text: string): Bytes => new TextEncoder().encode(text);
export const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
export const damaged = () => new ToolError('This key is damaged or cut short. Copy the whole key again.');

export class Reader {
	#at = 0;
	constructor(readonly bytes: Uint8Array) {}
	get at() {
		return this.#at;
	}
	get left() {
		return this.bytes.length - this.#at;
	}
	take(count: number): Bytes {
		if (!(count <= this.left)) throw damaged();
		this.#at += count;
		return this.bytes.slice(this.#at - count, this.#at);
	}
	number(): number {
		return this.take(4).reduce<number>((n, b) => n * 256 + b, 0);
	}
	string(): Bytes {
		return this.take(this.number());
	}
	text(): string {
		return text(this.string());
	}
	/** A number of any size, without the zeros before it. */
	big(): Bytes {
		return plain(this.string());
	}
}

/** Without zeros at the start. */
export function plain(bytes: Uint8Array): Bytes {
	const first = bytes.findIndex((b) => b > 0);
	return first < 0 ? new Uint8Array(0) : bytes.slice(first);
}
export const put = {
	number: (n: number): Bytes => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n),
	string(value: string | Uint8Array): Bytes {
		const bytes = typeof value === 'string' ? utf8(value) : value;
		return concat(put.number(bytes.length), bytes);
	},
	/** With a zero before it where it would look negative. */
	big(value: Uint8Array): Bytes {
		const bytes = plain(value);
		return put.string(bytes[0]! & 0x80 ? concat(Uint8Array.of(0), bytes) : bytes);
	}
};
