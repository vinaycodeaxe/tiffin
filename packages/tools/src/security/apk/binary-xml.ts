/**
 * Android's binary XML, the way Android itself reads it (ResXMLTree): chunks it doesn't know are skipped, sizes come from
 * the file, and an attribute is known by its number. The names beside the numbers can say anything.
 */
import { Unreadable, viewOf } from '../archive';
import { visible } from '../certificate';

export interface Attribute {
	name: string;
	/** In Android's own namespace, so it's written android:name. */
	android: boolean;
	type: number;
	data: number;
	/** Its text, when it is one. */
	text: string | null;
	/** Where Android looks for it: under its number, or under its name alone if it has none. */
	found: boolean;
}
export interface Element {
	name: string;
	attributes: Attribute[];
	children: Element[];
}

/** What a value is. */
export const [REFERENCE, ATTRIBUTE, STRING, FLOAT, DIMENSION, FRACTION, DYNAMIC, DECIMAL, BOOLEAN] = [1, 2, 3, 4, 5, 6, 7, 0x10, 0x12] as const;

export const ANDROID = 'http://schemas.android.com/apk/res/android';
/** From the list of public resources of Android. */
export const NAMES: Record<number, string> = {
	0x01010001: 'label', 0x01010002: 'icon', 0x01010003: 'name', 0x01010006: 'permission', 0x01010009: 'protectionLevel', 0x0101000b: 'sharedUserId', 0x0101000c: 'hasCode',
	0x0101000e: 'enabled', 0x0101000f: 'debuggable', 0x01010010: 'exported', 0x01010018: 'authorities', 0x01010024: 'value', 0x01010025: 'resource', 0x01010026: 'mimeType',
	0x01010027: 'scheme', 0x01010028: 'host', 0x01010029: 'port', 0x0101002a: 'path', 0x0101002b: 'pathPrefix', 0x0101002c: 'pathPattern', 0x01010202: 'targetActivity',
	0x0101020c: 'minSdkVersion', 0x0101021b: 'versionCode', 0x0101021c: 'versionName', 0x01010270: 'targetSdkVersion', 0x01010271: 'maxSdkVersion', 0x01010272: 'testOnly',
	0x0101052c: 'roundIcon',
	// Pictures.
	0x010100d4: 'background', 0x01010109: 'foreground', 0x01010119: 'src', 0x01010155: 'height', 0x01010159: 'width', 0x01010199: 'drawable', 0x0101019a: 'shape',
	0x0101019d: 'startColor', 0x0101019e: 'endColor', 0x010101a0: 'angle', 0x010101a1: 'type', 0x010101a2: 'centerX', 0x010101a3: 'centerY', 0x010101a4: 'gradientRadius',
	0x010101a5: 'color', 0x010101ad: 'left', 0x010101ae: 'top', 0x010101af: 'right', 0x010101b0: 'bottom', 0x010101b5: 'pivotX', 0x010101b6: 'pivotY', 0x010101b7: 'insetLeft',
	0x010101b8: 'insetRight', 0x010101b9: 'insetTop', 0x010101ba: 'insetBottom', 0x0101020b: 'centerColor', 0x0101031f: 'alpha', 0x01010324: 'scaleX', 0x01010325: 'scaleY',
	0x01010326: 'rotation', 0x01010402: 'viewportWidth', 0x01010403: 'viewportHeight', 0x01010404: 'fillColor', 0x01010405: 'pathData', 0x01010406: 'strokeColor',
	0x01010407: 'strokeWidth', 0x0101040b: 'strokeLineCap', 0x0101040c: 'strokeLineJoin', 0x0101045a: 'translateX', 0x0101045b: 'translateY', 0x010104b5: 'inset',
	0x010104cb: 'strokeAlpha', 0x010104cc: 'fillAlpha', 0x01010510: 'startX', 0x01010511: 'startY', 0x01010512: 'endX', 0x01010513: 'endY', 0x01010514: 'offset', 0x0101051e: 'fillType'
};
const NUMBERED = new Set(Object.values(NAMES));
/** No text, and so no namespace. */
const NONE = 0xffffffff;
/** Far more than any real app has. A small file could claim billions. */
const MAX_ATTRIBUTES = 200_000;
const MAX_DEPTH = 100;
/** Letters of all texts together. Thousands of them can share the same place in the file. */
const MAX_TEXT = 40_000_000;

const utf8 = new TextDecoder();
const utf16 = new TextDecoder('utf-16le');

/** A list of texts, each read when it's needed. `spent`: what to do when there were more letters than any real app has. */
export function stringPool(bytes: Uint8Array, at: number, spent: () => string = () => ''): (index: number) => string {
	const view = viewOf(bytes);
	const first = at + view.getUint16(at + 2, true);
	const end = Math.min(bytes.length, at + view.getUint32(at + 4, true));
	const count = view.getUint32(at + 8, true);
	const narrow = (view.getUint32(at + 16, true) & 0x100) !== 0;
	const start = at + view.getUint32(at + 20, true);
	const known = new Map<number, string>();
	let left = MAX_TEXT;
	const read = (index: number) => {
		let p = start + view.getUint32(first + index * 4, true);
		if (narrow) {
			const length = () => {
				const high = view.getUint8(p++);
				return high & 0x80 ? ((high & 0x7f) << 8) | view.getUint8(p++) : high;
			};
			length(); // In letters. The next one is in bytes.
			const size = length();
			return utf8.decode(bytes.subarray(p, Math.min(end, p + size)));
		}
		let length = view.getUint16(p, true);
		p += 2;
		if (length & 0x8000) {
			length = ((length & 0x7fff) << 16) | view.getUint16(p, true);
			p += 2;
		}
		return utf16.decode(bytes.subarray(p, Math.min(end, p + length * 2)));
	};
	return (index) => {
		if (index >= count) return '';
		let text = known.get(index);
		if (text === undefined) {
			if (left <= 0) return spent();
			try {
				text = read(index);
			} catch {
				text = '';
			}
			left -= text.length;
			known.set(index, text);
		}
		return text;
	};
}

/** Throws when there's nothing to read. `odd` is for a file that only Android would take for XML. */
export function readXml(bytes: Uint8Array): { root: Element; odd: boolean } {
	const view = viewOf(bytes);
	const odd = view.getUint16(0, true) !== 3;
	const end = Math.min(bytes.length, view.getUint32(4, true));
	let strings = (_: number) => '';
	let ids: number[] = [];
	let root: Element | undefined;
	let total = 0;
	const open: Element[] = [];
	let started = false;
	for (let at = view.getUint16(2, true); at + 8 <= end; ) {
		const type = view.getUint16(at, true);
		const header = view.getUint16(at + 2, true);
		const size = view.getUint32(at + 4, true);
		if (size < 8 || at + size > end) {
			if (root && !open.length) break;
			throw new Unreadable('Cut off');
		}
		// The texts are those before the first node. Others after it are there for programs that don't know that.
		started ||= type >> 8 === 1 && type < 0x180;
		if (type === 1 && !started) strings = stringPool(bytes, at, () => {
			throw new Unreadable('Too much text');
		});
		else if (type === 0x180 && !started) ids = Array.from({ length: Math.min((size - header) >> 2, 0xffff) }, (_, i) => view.getUint32(at + header + i * 4, true));
		else if (type === 0x102) {
			const node = at + header;
			const element: Element = { name: strings(view.getUint32(node + 4, true)), attributes: [], children: [] };
			const first = node + view.getUint16(node + 8, true);
			const step = view.getUint16(node + 10, true);
			const count = view.getUint16(node + 12, true);
			if ((total += count) > MAX_ATTRIBUTES) throw new Unreadable('Too many attributes');
			for (let i = 0; i < count; i++) {
				const p = first + i * step;
				const index = view.getUint32(p + 4, true);
				const kind = view.getUint8(p + 15);
				const data = view.getUint32(p + 16, true);
				const id = ids[index] ?? 0;
				const name = NAMES[id] ?? strings(index);
				element.attributes.push({
					name,
					android: id >>> 24 === 1 || strings(view.getUint32(p, true)) === ANDROID,
					// The file can have a second text for each value. Android doesn't read it, so neither does this.
					type: kind, data, text: kind === STRING ? strings(data) : null, found: id in NAMES || (!NUMBERED.has(name) && view.getUint32(p, true) === NONE)
				});
			}
			if (open.length >= MAX_DEPTH) throw new Unreadable('Too deep');
			open.at(-1)?.children.push(element);
			root ??= element;
			open.push(element);
		} else if (type === 0x103) open.pop();
		at += size;
	}
	if (!root) throw new Unreadable('No XML');
	return { root, odd };
}

export const attribute = (element: Element, name: string): Attribute | undefined => element.attributes.find((a) => a.found && a.name === name);
export const named = (element: Element, ...names: string[]): Element[] => element.children.filter((child) => names.includes(child.name));

const toFloat = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;
/** A number with a unit: 24 bits of value and 8 that say where its point is and what it counts. */
const complex = (data: number) => ((data & 0xffffff00) * [1 / 256, 1 / 2 ** 15, 1 / 2 ** 23, 1 / 2 ** 31][(data >> 4) & 3]!);

/** A number that a picture uses: its unit doesn't matter, as it's the same for all. */
export function numberOf(value: Attribute | undefined): number | undefined {
	if (!value) return undefined;
	if (value.type === FLOAT) return toFloat(value.data);
	if (value.type === DIMENSION || value.type === FRACTION) return complex(value.data);
	if (value.type >= DECIMAL && value.type <= 0x1f) return value.data | 0;
	return undefined;
}

/** As the developer may have written it. `name` turns the number of a resource into its name, if the app kept it. */
function shown({ type, data, text }: Attribute, name: (id: number) => string): string {
	if (text !== null) return text;
	switch (type) {
		case REFERENCE: case DYNAMIC: return data ? `@${name(data)}` : '@null';
		case ATTRIBUTE: return `?${name(data)}`;
		case FLOAT: return String(toFloat(data));
		case DIMENSION: return `${+complex(data).toFixed(3)}${['px', 'dp', 'sp', 'pt', 'in', 'mm'][data & 15] ?? ''}`;
		case FRACTION: return `${+(complex(data) * 100).toFixed(3)}%${data & 15 ? 'p' : ''}`;
		case DECIMAL: return String(data | 0);
		case BOOLEAN: return data ? 'true' : 'false';
		case 0x1c: case 0x1d: case 0x1e: case 0x1f: return `#${data.toString(16).padStart(8, '0')}`;
		default: return type ? `0x${data.toString(16)}` : '';
	}
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** The XML as text, up to a length. */
export function xmlText(root: Element, name: (id: number) => string, limit = 2_000_000): string {
	let out = '<?xml version="1.0" encoding="utf-8"?>\n';
	const write = (element: Element, indent: string) => {
		if (out.length > limit) return;
		const tag = visible(element.name.slice(0, 200));
		out += `${indent}<${tag}`;
		if (!indent) out += ` xmlns:android="${ANDROID}"`;
		const attributes = element.attributes.slice(0, 200).map((a) => `${a.android ? 'android:' : ''}${visible(a.name.slice(0, 200))}="${visible(shown(a, name).slice(0, 2000)).replace(/[&<>"]/g, (c) => ESCAPES[c]!)}"`);
		const line = attributes.join(' ');
		if (line.length > 100) for (const a of attributes) out += `\n${indent}    ${a}`;
		else if (line) out += ` ${line}`;
		if (!element.children.length) {
			out += ' />\n';
			return;
		}
		out += '>\n';
		for (const child of element.children) write(child, `${indent}  `);
		out += `${indent}</${tag}>\n`;
	};
	write(root, '');
	return out.length > limit ? `${out.slice(0, limit)}\n…` : out;
}
