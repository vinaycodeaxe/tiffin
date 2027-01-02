/**
 * Windows keeps its events as a binary form of XML. A template has everything that's the same in all events of a kind,
 * and each event only brings the values for it. Templates and names are shared within a chunk of 64 KB, so a chunk can
 * be read without the rest of the file. Nothing here trusts a length or a place that the file names.
 */

export const CHUNK = 65_536;

const u16 = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number): number => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const big = (b: Uint8Array, at: number): bigint => (BigInt(u32(b, at + 4)) << 32n) | BigInt(u32(b, at));
const two = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();

/** A value as it lies in the chunk. */
export interface Value {
	type: number;
	at: number;
	end: number;
}
export interface Element {
	kind: 'element';
	name: string;
	attributes: { name: string; parts: Part[] }[];
	inside: Part[];
}
export type Part =
	| Element
	| { kind: 'text'; text: string }
	/** Where a value goes. An optional one takes its element with it when there's no value. */
	| { kind: 'slot'; index: number; optional: boolean }
	| { kind: 'filled'; parts: Part[]; values: Value[] };

/** More than any event has. */
const MOST = { depth: 60, parts: 20_000, values: 4096 };
/** Bytes that one event may unfold to. Values can hold others and be used many times, so a small file could ask for gigabytes. */
const ROOM = 4_000_000;
/** What writing out one part counts as, so that templates inside templates come to an end, too. */
const STEP = 200;
const ENTITIES = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]]);
const wide = new TextDecoder('utf-16le');
const narrow = new TextDecoder('windows-1252');

class Broken extends Error {}

/** One chunk, and the templates that were found in it. */
export class Chunk {
	private readonly names = new Map<number, string>();
	private readonly templates = new Map<number, Part[]>();
	private readonly nested = new Map<number, Part[] | undefined>();
	private left = 0;
	private room = ROOM;
	constructor(readonly b: Uint8Array) {}

	u32(at: number): number {
		return u32(this.b, at);
	}
	big(at: number): bigint {
		return big(this.b, at);
	}
	/** How long the event is that starts here, or 0 when none does. */
	size(at: number): number {
		const { b } = this;
		if (b[at] !== 0x2a || b[at + 1] !== 0x2a || b[at + 2] || b[at + 3]) return 0;
		const size = u32(b, at + 4);
		return size >= 28 && at + size <= b.length ? size : 0;
	}
	/** Its length is at its end once more, unless the file was copied while Windows was writing it. */
	ended(at: number, size: number): boolean {
		return u32(this.b, at + size - 4) === size;
	}

	/** What's between `at` and `end`, or undefined when it can't be read. Starts an event. */
	fragment(at: number, end: number): Part[] | undefined {
		this.room = ROOM;
		this.nested.clear();
		return this.whole(at, end);
	}
	/** Whether there's room for one more part of the event. */
	step(): boolean {
		return (this.room -= STEP) >= 0;
	}
	/** The event had more in it than was read. */
	get cut(): boolean {
		return this.room < 0;
	}
	/** What a value brings along. */
	inner({ at, end }: Value): Part[] {
		this.room -= end - at + 64;
		if (this.room < 0) return [];
		if (!this.nested.has(at)) this.nested.set(at, this.whole(at, end));
		return this.nested.get(at) ?? [];
	}
	private whole(at: number, end: number): Part[] | undefined {
		this.left = MOST.parts;
		try {
			return this.parse(at, Math.min(end, this.b.length), 0, false).parts;
		} catch (error) {
			if (error instanceof Broken || error instanceof RangeError) return undefined;
			throw error;
		}
	}

	private name(at: number): string {
		let name = this.names.get(at);
		if (name === undefined) {
			const size = u16(this.b, at + 6);
			if (at < 128 || at + 8 + size * 2 > this.b.length) throw new Broken();
			name = wide.decode(this.b.subarray(at + 8, at + 8 + size * 2));
			this.names.set(at, name);
		}
		return name;
	}
	/** A name is stored where it's used first, and afterwards only its place is. Returns it and how long it was here. */
	private named(at: number): [name: string, next: number] {
		const where = u32(this.b, at);
		const next = at + 4;
		return [this.name(where), where === next ? next + 8 + u16(this.b, where + 6) * 2 + 2 : next];
	}

	private parse(at: number, end: number, depth: number, template: boolean): { parts: Part[]; next: number } {
		const { b } = this;
		if (depth > MOST.depth) throw new Broken();
		const parts: Part[] = [];
		const open: Element[] = [];
		let attribute: Part[] | undefined;
		const add = (part: Part) => {
			if (--this.left < 0) throw new Broken();
			(attribute ?? open.at(-1)?.inside ?? parts).push(part);
		};
		let p = at;
		while (p < end) {
			const token = b[p]!;
			p++;
			switch (token & 0xbf) {
				case 0x00:
					if (!open.length) return { parts, next: p };
					throw new Broken();
				case 0x01: {
					// In what a value brings along, elements have no number of their own.
					if (!template || u16(b, p) === 0xffff || u16(b, p) < 0x1000) p += this.numbered(p) ? 2 : 0;
					p += 4;
					const [name, next] = this.named(p);
					p = next + (token & 0x40 ? 4 : 0);
					const element: Element = { kind: 'element', name, attributes: [], inside: [] };
					attribute = undefined;
					add(element);
					open.push(element);
					if (open.length > MOST.depth) throw new Broken();
					break;
				}
				case 0x02:
					attribute = undefined;
					break;
				case 0x03:
				case 0x04:
					attribute = undefined;
					if (!open.pop()) throw new Broken();
					break;
				case 0x05: {
					const size = u16(b, p + 1) * 2;
					if (p + 3 + size > end) throw new Broken();
					add({ kind: 'text', text: wide.decode(b.subarray(p + 3, p + 3 + size)) });
					p += 3 + size;
					break;
				}
				case 0x06: {
					const [name, next] = this.named(p);
					p = next;
					attribute = [];
					const element = open.at(-1);
					if (!element) throw new Broken();
					element.attributes.push({ name, parts: attribute });
					break;
				}
				case 0x07:
				case 0x0b: {
					const size = u16(b, p) * 2;
					if (p + 2 + size > end) throw new Broken();
					add({ kind: 'text', text: wide.decode(b.subarray(p + 2, p + 2 + size)) });
					p += 2 + size;
					break;
				}
				case 0x08:
					add({ kind: 'text', text: String.fromCharCode(u16(b, p)) });
					p += 2;
					break;
				case 0x09: {
					const [name, next] = this.named(p);
					p = next;
					add({ kind: 'text', text: ENTITIES.get(name) ?? '' });
					break;
				}
				case 0x0a:
					p = this.named(p)[1];
					break;
				case 0x0c: {
					const [filled, next] = this.instance(p, end, depth);
					add(filled);
					p = next;
					break;
				}
				case 0x0d:
				case 0x0e:
					add({ kind: 'slot', index: u16(b, p), optional: (token & 0xbf) === 0x0e });
					p += 3;
					break;
				case 0x0f:
					p += 3;
					break;
				default:
					throw new Broken();
			}
		}
		// The end of a fragment isn't always marked.
		if (open.length) throw new Broken();
		return { parts, next: p };
	}
	/**
	 * Elements start with a number of two bytes, except in some nested fragments. What follows is a length and the place
	 * of a name, which only fit for one of both.
	 */
	private numbered(at: number): boolean {
		const fits = (p: number) => {
			const where = u32(this.b, p + 4);
			const size = u32(this.b, p);
			return where >= 128 && where + 8 < this.b.length && size < CHUNK && (where === p + 8 || where < p) && u16(this.b, where + 6) > 0 && u16(this.b, where + 6) < 512;
		};
		return fits(at + 2) || !fits(at);
	}

	private instance(at: number, end: number, depth: number): [Part, number] {
		const { b } = this;
		const where = u32(b, at + 5);
		let p = at + 9;
		let parts = this.templates.get(where);
		const size = u32(b, where + 20);
		if (!parts) {
			if (where < 128 || where + 24 + size > b.length) throw new Broken();
			parts = this.parse(where + 24, where + 24 + size, depth + 1, true).parts;
			this.templates.set(where, parts);
		}
		if (where === p) p += 24 + size;
		const count = u32(b, p);
		if (count > MOST.values || p + 4 + count * 4 > end) throw new Broken();
		p += 4;
		let from = p + count * 4;
		const values: Value[] = [];
		for (let i = 0; i < count; i++) {
			const stop = from + u16(b, p + i * 4);
			if (stop > end) throw new Broken();
			values.push({ type: b[p + i * 4 + 2]!, at: from, end: stop });
			from = stop;
		}
		return [{ kind: 'filled', parts, values }, from];
	}

	// ── Values ────────────────────────────────────────────────────

	/** A value as text. An array has one for each of its items. */
	texts(value: Value): string[] {
		const { b } = this;
		const { at, end } = value;
		this.room -= end - at;
		if (this.room < 0) return ['…'];
		if (value.type & 0x80) {
			const type = value.type & 0x7f;
			if (type === 1 || type === 2) {
				const text = type === 1 ? wide.decode(b.subarray(at, end)) : narrow.decode(b.subarray(at, end));
				return text.replace(/\0$/, '').split('\0');
			}
			const size = SIZES[type];
			if (!size) return [this.hex(at, end)];
			return Array.from({ length: Math.floor((end - at) / size) }, (_, i) => this.single(type, at + i * size, at + (i + 1) * size));
		}
		return [this.single(value.type, at, end)];
	}
	/** A whole number that JavaScript can count with, or 0. */
	number({ type, at, end }: Value): number {
		const size = end - at;
		if (type === 4 && size) return this.b[at]!;
		if (type === 6 && size >= 2) return u16(this.b, at);
		if ((type === 8 || type === 20) && size >= 4) return u32(this.b, at);
		return Number(this.texts({ type, at, end })[0]) || 0;
	}
	text(value: Value | undefined): string {
		return value ? this.texts(value).join(', ') : '';
	}
	private hex(at: number, end: number): string {
		let text = '';
		for (let i = at; i < end; i++) text += two(this.b[i]!);
		return text;
	}
	private single(type: number, at: number, end: number): string {
		const { b } = this;
		const size = end - at;
		if (type !== 1 && type !== 2 && type !== 14 && (!size || size < (SIZES[type] ?? 1))) return '';
		switch (type) {
			case 0:
				return '';
			case 1:
				return wide.decode(b.subarray(at, end)).replace(/\0+$/, '');
			case 2:
				return narrow.decode(b.subarray(at, end)).replace(/\0+$/, '');
			case 3:
				return String((b[at]! << 24) >> 24);
			case 4:
				return String(b[at]);
			case 5:
				return String((u16(b, at) << 16) >> 16);
			case 6:
				return String(u16(b, at));
			case 7:
				return String(u32(b, at) | 0);
			case 8:
				return String(u32(b, at));
			case 9:
				return String(BigInt.asIntN(64, big(b, at)));
			case 10:
				return String(big(b, at));
			case 11:
				return String(new DataView(b.buffer, b.byteOffset + at, 4).getFloat32(0, true));
			case 12:
				return String(new DataView(b.buffer, b.byteOffset + at, 8).getFloat64(0, true));
			case 13:
				return String(b.subarray(at, end).some((n) => n));
			case 14:
				return this.hex(at, end);
			case 15:
				return `{${[3, 2, 1, 0, -1, 5, 4, -1, 7, 6, -1, 8, 9, -1, 10, 11, 12, 13, 14, 15].map((i) => (i < 0 ? '-' : two(b[at + i]!))).join('')}}`;
			case 16:
				return `0x${(size >= 8 ? big(b, at) : BigInt(u32(b, at))).toString(16)}`;
			case 17:
				return fileTime(big(b, at));
			case 18: {
				const n = (i: number, length = 2) => String(u16(b, at + i * 2)).padStart(length, '0');
				return `${n(0, 4)}-${n(1)}-${n(3)}T${n(4)}:${n(5)}:${n(6)}.${n(7, 3)}Z`;
			}
			case 19: {
				const count = Math.min(b[at + 1]!, 15, (size - 8) >> 2);
				let who = 0;
				for (let i = 2; i < 8; i++) who = who * 256 + b[at + i]!;
				return ['S', b[at], who, ...Array.from({ length: count }, (_, i) => u32(b, at + 8 + 4 * i))].join('-');
			}
			case 20:
				return `0x${u32(b, at).toString(16)}`;
			case 21:
				return `0x${big(b, at).toString(16)}`;
			case 35:
				return wide.decode(b.subarray(at, end)).replace(/\0+$/, '');
		}
		return this.hex(at, end);
	}
}
/** Bytes of each kind of number. */
const SIZES: Record<number, number> = { 3: 1, 4: 1, 5: 2, 6: 2, 7: 4, 8: 4, 9: 8, 10: 8, 11: 4, 12: 8, 13: 4, 15: 16, 16: 4, 17: 8, 18: 16, 19: 8, 20: 4, 21: 8 };
/** 100 nanoseconds since 1601, as text with all of them. */
export function fileTime(ticks: bigint): string {
	const ms = Number(ticks / 10_000n) - 11_644_473_600_000;
	if (ms < -62_135_596_800_000 || ms > 253_402_300_799_999) return '';
	return `${new Date(ms).toISOString().slice(0, 19)}.${String(ticks % 10_000_000n).padStart(7, '0')}Z`;
}
/** The same as milliseconds since 1970. */
export const fileTimeMs = (b: Uint8Array, at: number): number => (u32(b, at + 4) * 2 ** 32 + u32(b, at)) / 10_000 - 11_644_473_600_000;

// ── As XML ────────────────────────────────────────────────────────

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
// What XML doesn't allow in any form.
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ESCAPES[c]!).replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd');

/** The event as Windows shows it, with an indent for each level. */
export function toXml(chunk: Chunk, parts: Part[], values: Value[] = [], deep = 0): string {
	const inline = (list: Part[]): string =>
		list
			.map((part) => {
				if (part.kind === 'text') return escape(part.text);
				if (part.kind === 'slot') return escape(chunk.text(values[part.index]));
				return '';
			})
			.join('');
	const pad = '\t'.repeat(deep);
	let out = '';
	for (const part of parts) {
		if (!chunk.step()) return out;
		if (part.kind === 'filled') {
			out += toXml(chunk, part.parts, part.values, deep);
			continue;
		}
		if (part.kind === 'slot') {
			const value = values[part.index];
			if (value?.type === 33) out += toXml(chunk, chunk.inner(value), [], deep);
			else if (value?.type) out += `${pad}${escape(chunk.text(value))}\n`;
			continue;
		}
		if (part.kind === 'text') {
			if (part.text.trim()) out += `${pad}${escape(part.text)}\n`;
			continue;
		}
		const only = part.inside.length === 1 && part.inside[0]!.kind === 'slot' ? values[(part.inside[0] as { index: number }).index] : undefined;
		const empty = part.inside.length === 1 && part.inside[0]!.kind === 'slot' && part.inside[0]!.optional && (!only || !only.type);
		const attributes = part.attributes
			.filter(({ parts: list }) => !list.every((one) => one.kind === 'slot' && one.optional && !values[one.index]?.type))
			.map(({ name, parts: list }) => ` ${name}="${inline(list)}"`)
			.join('');
		const head = `${pad}<${part.name}${attributes}`;
		if (empty && !part.attributes.length) continue;
		if (!part.inside.length || empty) {
			out += `${head}/>\n`;
			continue;
		}
		const nested = part.inside.some((one) => one.kind === 'element' || one.kind === 'filled' || (one.kind === 'slot' && values[one.index]?.type === 33));
		if (nested) out += `${head}>\n${toXml(chunk, part.inside, values, deep + 1)}${pad}</${part.name}>\n`;
		// Each item of a list gets an element of its own.
		else for (const text of only ? chunk.texts(only).map(escape) : [inline(part.inside)]) out += `${head}>${text}</${part.name}>\n`;
	}
	return out;
}

// ── As fields ─────────────────────────────────────────────────────

/** Follows a path of element names, through whatever values bring along. */
export function* elements(chunk: Chunk, parts: Part[], values: Value[] = []): Generator<{ element: Element; values: Value[] }> {
	for (const part of parts) {
		if (!chunk.step()) return;
		if (part.kind === 'element') yield { element: part, values };
		else if (part.kind === 'filled') yield* elements(chunk, part.parts, part.values);
		else if (part.kind === 'slot' && values[part.index]?.type === 33) yield* elements(chunk, chunk.inner(values[part.index]!));
	}
}
/** What's in an element or attribute, as text. */
export const partsText = (chunk: Chunk, parts: Part[], values: Value[]): string => parts.map((part) => (part.kind === 'text' ? part.text : part.kind === 'slot' ? chunk.text(values[part.index]) : '')).join('');
