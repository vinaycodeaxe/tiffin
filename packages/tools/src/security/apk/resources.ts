/** An app's resources.arsc: what @string/app_name says, and which files @mipmap/ic_launcher has. */
import { viewOf } from '../archive';
import { DYNAMIC, REFERENCE, STRING, stringPool } from './binary-xml';

export interface Value {
	type: number;
	data: number;
	/** The text, or a file's path. */
	text: string | null;
	language: string;
	/** Dots per inch that a picture is made for. 0 is for any. */
	density: number;
	/** From which version of Android. */
	since: number;
}
interface Chunk {
	at: number;
	language: string;
	density: number;
	since: number;
	/** For a dark screen, a car, a watch and so on. */
	special: boolean;
}
interface Group {
	name: string;
	chunks: Chunk[];
}

/** References to follow for one resource. They can lead to each other, or to thousands more. */
const MAX_STEPS = 500;
/** Places to look at for all of an app. A small table can have thousands of them for each name. */
const MAX_LOOKS = 1_000_000;
/** Sets of values. An app with every language and screen has some thousands. */
const MAX_CHUNKS = 200_000;

export class Resources {
	/** By the first half of a resource's number: its package and type. */
	private readonly groups = new Map<number, Group>();
	private readonly keys = new Map<number, (index: number) => string>();
	private readonly view: DataView;
	private strings = (_: number) => '';
	private left = MAX_LOOKS;
	private sets = 0;
	/** Not everything was looked up. */
	cut = false;

	constructor(bytes: Uint8Array) {
		const view = (this.view = viewOf(bytes));
		for (const [type, at, size] of this.chunks(view.getUint16(2, true), bytes.length)) {
			if (type === 1)
				this.strings = stringPool(bytes, at, () => {
					this.cut = true;
					return '';
				});
			else if (type === 0x200) this.package(bytes, at, size);
		}
	}

	private *chunks(from: number, to: number): Generator<[type: number, at: number, size: number]> {
		for (let at = from; at + 8 <= to; ) {
			const size = this.view.getUint32(at + 4, true);
			if (size < 8 || at + size > to) return;
			yield [this.view.getUint16(at, true), at, size];
			at += size;
		}
	}

	private package(bytes: Uint8Array, at: number, size: number): void {
		const { view } = this;
		const id = view.getUint32(at + 8, true) & 0xff;
		const types = stringPool(bytes, at + view.getUint32(at + 268, true));
		this.keys.set(id, stringPool(bytes, at + view.getUint32(at + 276, true)));
		for (const [type, chunk] of this.chunks(at + view.getUint16(at + 2, true), at + size)) {
			if (type !== 0x201) continue;
			if (++this.sets > MAX_CHUNKS) {
				this.cut = true;
				return;
			}
			const number = view.getUint8(chunk + 8);
			const key = (id << 8) | number;
			let group = this.groups.get(key);
			if (!group) this.groups.set(key, (group = { name: types(number - 1), chunks: [] }));
			group.chunks.push({ at: chunk, ...this.config(chunk + 20) });
		}
	}

	/** What a set of values is for. */
	private config(at: number): Omit<Chunk, 'at'> {
		const { view } = this;
		const size = view.getUint32(at, true);
		const [a, b] = [view.getUint8(at + 8), view.getUint8(at + 9)];
		// Languages with three letters are packed into the same two bytes.
		const language = !a ? '' : a & 0x80
			? String.fromCharCode(...[b & 0x1f, ((b & 0xe0) >> 5) | ((a & 3) << 3), (a & 0x7c) >> 2].map((n) => n + 0x61))
			: String.fromCharCode(a, b);
		return {
			language, density: view.getUint16(at + 14, true), since: size > 24 ? view.getUint16(at + 24, true) : 0,
			special: size > 29 && (view.getUint8(at + 29) & 0x3f) !== 0 && view.getUint8(at + 29) !== 0x11
		};
	}

	private entry(chunk: number, index: number): { key: number; type: number; data: number } | null {
		const { view } = this;
		const flags = view.getUint8(chunk + 9);
		const count = view.getUint32(chunk + 12, true);
		const list = chunk + view.getUint16(chunk + 2, true);
		let offset = -1;
		if (flags & 1) {
			// Only those that exist are listed, in order.
			let [low, high] = [0, count - 1];
			while (low <= high) {
				const middle = (low + high) >> 1;
				const found = view.getUint16(list + middle * 4, true);
				if (found === index) {
					offset = view.getUint16(list + middle * 4 + 2, true) * 4;
					break;
				}
				if (found < index) low = middle + 1;
				else high = middle - 1;
			}
		} else if (index < count) {
			const value = flags & 2 ? view.getUint16(list + index * 2, true) : view.getUint32(list + index * 4, true);
			if (value !== (flags & 2 ? 0xffff : 0xffffffff)) offset = flags & 2 ? value * 4 : value;
		}
		if (offset < 0) return null;
		const at = chunk + view.getUint32(chunk + 16, true) + offset;
		const kind = view.getUint16(at + 2, true);
		if (kind & 8) return { key: view.getUint16(at, true), type: kind >> 8, data: view.getUint32(at + 4, true) };
		// A style or a list has no value of its own.
		if (kind & 1) return null;
		const value = at + view.getUint16(at, true);
		return { key: view.getUint32(at + 4, true), type: view.getUint8(value + 3), data: view.getUint32(value + 4, true) };
	}

	/** Every version of a resource, for each language and screen. References are followed. */
	values(id: number, steps = { left: MAX_STEPS }): Value[] {
		const out: Value[] = [];
		const own: Omit<Value, 'text'>[] = [];
		for (const { at, special, ...config } of this.groups.get(id >>> 16)?.chunks ?? []) {
			if (this.left-- <= 0) {
				this.cut = true;
				break;
			}
			const entry = special ? null : this.safely(at, id & 0xffff);
			if (entry) own.push({ ...config, type: entry.type, data: entry.data });
		}
		for (const value of own) {
			if (value.type !== REFERENCE && value.type !== DYNAMIC) out.push({ ...value, text: value.type === STRING ? this.strings(value.data) : null });
			else if (value.data !== id && --steps.left > 0)
				// The outer one says what it's for, unless it leaves that open.
				for (const inner of this.values(value.data, steps)) out.push({ ...inner, language: value.language || inner.language, density: value.density || inner.density });
		}
		return out;
	}

	private safely(chunk: number, index: number) {
		try {
			return this.entry(chunk, index);
		} catch {
			return null;
		}
	}

	/** The text that most phones show: the one without a language, or else the English one. */
	text(id: number): string | null {
		const values = this.values(id).filter((value) => value.text !== null);
		return (values.find((v) => !v.language) ?? values.find((v) => v.language === 'en') ?? values[0])?.text ?? null;
	}

	/** string/app_name, as far as the app kept the names. Otherwise its number. */
	name(id: number): string {
		const number = `0x${id.toString(16).padStart(8, '0')}`;
		const group = this.groups.get(id >>> 16);
		for (const { at } of group?.chunks ?? []) {
			if (this.left-- <= 0) break;
			const entry = this.safely(at, id & 0xffff);
			const key = entry && this.keys.get(id >>> 24)?.(entry.key);
			if (key) return `${group!.name}/${key}`;
		}
		return id >>> 24 === 1 ? `android:${number}` : number;
	}
}
