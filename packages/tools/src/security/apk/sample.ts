/**
 * An invented app for “Try a sample”, made in memory when somebody asks for it. There's no such file in Tiffin, and this one
 * has no code that could run: only the parts that say what an app is and may do. Tests make their own apps with this, too.
 */
import { zipSync } from 'fflate';
import { openArchive, viewOf } from '../archive';
import { ANDROID, BOOLEAN, DECIMAL, NAMES, REFERENCE, STRING } from './binary-xml';
import { contentDigest } from './signing';

/** `@` before a number makes it the number of a resource, and `#` a colour. */
export type Written = string | number | boolean | { resource: number } | { colour: number };
export interface Tag {
	tag: string;
	/** Those that Android knows get its prefix by themselves. */
	attributes?: Record<string, Written>;
	children?: Tag[];
}

const join = (...parts: (Uint8Array | number[])[]): Uint8Array => {
	const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};
const u16 = (...values: number[]) => new Uint8Array(new Uint16Array(values).buffer);
const u32 = (...values: number[]) => new Uint8Array(new Uint32Array(values).buffer);
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
/** A chunk: what it is, how long its header is and how long all of it is. */
const chunk = (type: number, header: Uint8Array, body: Uint8Array) => join(u16(type, 8 + header.length), u32(8 + header.length + body.length), header, body);

function strings(list: readonly string[]): Uint8Array {
	const texts = list.map((text) => join(u16(text.length), u16(...Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))), [0, 0]));
	let at = 0;
	const places = texts.map((text) => (at += text.length) - text.length);
	const body = join(...texts, new Uint8Array(-at & 3));
	return chunk(1, u32(list.length, 0, 0, 28 + list.length * 4, 0), join(u32(...places), body));
}

const IDS = new Map(Object.entries(NAMES).map(([id, name]) => [name, Number(id)]));

/** Android's binary XML. */
export function writeXml(root: Tag): Uint8Array {
	const known = new Set<string>();
	const others = new Set([ANDROID, 'android']);
	const visit = ({ tag, attributes = {}, children = [] }: Tag) => {
		others.add(tag);
		for (const [name, value] of Object.entries(attributes)) {
			(IDS.has(name) ? known : others).add(name);
			if (typeof value === 'string') others.add(value);
		}
		children.forEach(visit);
	};
	visit(root);
	// The numbers of attributes belong to the texts at the start of the list, in the same order.
	const list = [...known, ...[...others].filter((text) => !known.has(text))];
	const at = new Map(list.map((text, i) => [text, i]));
	const none = 0xffffffff;
	const node = (type: number, ...body: (Uint8Array | number[])[]) => chunk(type, u32(1, none), join(...body));
	const write = ({ tag, attributes = {}, children = [] }: Tag): Uint8Array => {
		const values = Object.entries(attributes).map(([name, value]) => {
			const [type, data] = typeof value === 'string' ? [STRING, at.get(value)!] : typeof value === 'number' ? [DECIMAL, value] : typeof value === 'boolean' ? [BOOLEAN, value ? none : 0]
				: 'resource' in value ? [REFERENCE, value.resource] : [0x1c, value.colour];
			return join(u32(IDS.has(name) ? at.get(ANDROID)! : none, at.get(name)!, typeof value === 'string' ? data : none), u16(8), [0, type], u32(data));
		});
		return join(node(0x102, u32(none, at.get(tag)!), u16(20, 20, values.length, 0, 0, 0), ...values), ...children.map(write), node(0x103, u32(none, at.get(tag)!)));
	};
	const space = u32(at.get('android')!, at.get(ANDROID)!);
	return chunk(3, new Uint8Array(), join(strings(list), chunk(0x180, new Uint8Array(), u32(...[...known].map((name) => IDS.get(name)!))), node(0x100, space), write(root), node(0x101, space)));
}

/** resources.arsc with texts, files and yes or no, each under its type and name. The first of the first type is 0x7f010000. */
export function writeResources(types: Record<string, Record<string, string | boolean>>): Uint8Array {
	const values = Object.values(types).flatMap((entries) => Object.values(entries).map(String));
	const keys = Object.values(types).flatMap((entries) => Object.keys(entries));
	const typeNames = strings(Object.keys(types));
	let key = 0;
	const groups = Object.values(types).map((entries, i) => {
		const count = Object.keys(entries).length;
		const config = join(u32(64), new Uint8Array(60));
		const items = Object.values(entries).map((value) => join(u16(8, 0), u32(key), u16(8), typeof value === 'boolean' ? join([0, BOOLEAN], u32(Number(value))) : join([0, STRING], u32(key)), new Uint8Array((key++, 0))));
		return join(chunk(0x202, u32(i + 1, count), u32(...Array<number>(count).fill(0))), chunk(0x201, join(u32(i + 1, count, 84 + count * 4), config), join(u32(...items.map((_, n) => n * 16)), ...items)));
	});
	const name = new Uint8Array(256);
	name.set(u16(...ascii('com.example.app')));
	const body = join(typeNames, strings(keys), ...groups);
	return chunk(2, u32(1), join(strings(values), chunk(0x200, join(u32(0x7f), name, u32(288, 0, 288 + typeNames.length, 0, 0)), body)));
}

/** classes.dex with these classes and texts, and nothing that runs. */
export function writeCode(classes: readonly string[], texts: readonly string[]): Uint8Array {
	const types = classes.map((name) => `L${name.replaceAll('.', '/')};`);
	const all = [...types, ...texts];
	const ids = 112;
	const typeIds = ids + all.length * 4;
	const definitions = typeIds + types.length * 4;
	let at = definitions + types.length * 32;
	const data = all.map((text) => join([text.length & 127], ascii(text), [0]));
	const places = data.map((text) => (at += text.length) - text.length);
	const header = new Uint8Array(ids);
	header.set(ascii('dex\n035\0'));
	const view = viewOf(header);
	for (const [place, value] of [[32, at], [36, 112], [40, 0x12345678], [56, all.length], [60, ids], [64, types.length], [68, typeIds], [96, types.length], [100, definitions]] as const) view.setUint32(place, value, true);
	return join(header, u32(...places), u32(...types.map((_, i) => i)), ...types.map((_, i) => u32(i, 1, 0xffffffff, 0, 0xffffffff, 0, 0, 0)), ...data);
}

// ── Signing ───────────────────────────────────────────────────────

const der = (tag: number, ...parts: (Uint8Array | number[])[]): Uint8Array => {
	const body = join(...parts);
	const { length } = body;
	return join([tag, ...(length < 128 ? [length] : length < 256 ? [0x81, length] : [0x82, length >> 8, length & 255])], body);
};
const ECDSA_SHA256 = der(0x30, der(6, [0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2]));
const KEY = { name: 'ECDSA', namedCurve: 'P-256' };
/** WebCrypto gives two numbers side by side. Everywhere else they're written one after another, each as short as it can be. */
function numbers(raw: Uint8Array): Uint8Array {
	const number = (bytes: Uint8Array) => {
		const start = Math.max(0, bytes.findIndex((b) => b !== 0));
		return der(2, bytes[start]! & 0x80 ? [0] : [], bytes.subarray(start));
	};
	return der(0x30, number(raw.subarray(0, 32)), number(raw.subarray(32)));
}
const sized = (...parts: Uint8Array[]) => {
	const body = join(...parts);
	return join(u32(body.length), body);
};

/** Signs a ZIP as an app, with a key that's made for it and then forgotten. */
export async function signApk(zip: Uint8Array, scheme: 'v2' | 'v3' = 'v2', name = 'Android Debug'): Promise<Uint8Array> {
	const archive = (await openArchive(new Blob([zip as BlobPart])))!;
	const { publicKey, privateKey } = await crypto.subtle.generateKey(KEY, true, ['sign', 'verify']);
	const key = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey));
	const sign = async (bytes: Uint8Array) => numbers(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, bytes as BufferSource)));
	const who = der(0x30, der(0x31, der(0x30, der(6, [0x55, 4, 3]), der(12, ascii(name)))));
	const signed = der(0x30, der(0xa0, der(2, [2])), der(2, [1]), ECDSA_SHA256, who, der(0x30, der(23, ascii('260101000000Z')), der(23, ascii('490101000000Z'))), who, key);
	const certificate = der(0x30, signed, ECDSA_SHA256, der(3, [0], await sign(signed)));

	const digest = await contentDigest(archive, archive.list, 'SHA-256', () => undefined);
	const range = scheme === 'v3' ? u32(28, 0x7fffffff) : new Uint8Array();
	const data = join(sized(sized(u32(0x0201), sized(digest))), sized(sized(certificate)), range, sized());
	const signer = join(sized(data), range, sized(sized(u32(0x0201), sized(await sign(data)))), sized(key));
	const value = sized(sized(signer));
	const pair = join(u32(value.length + 4, 0, scheme === 'v3' ? 0xf05368c0 : 0x7109871a), value);
	const size = u32(pair.length + 24, 0);
	const block = join(size, pair, size, ascii('APK Sig Block 42'));
	const end = zip.slice(archive.end);
	viewOf(end).setUint32(16, archive.list + block.length, true);
	return join(zip.subarray(0, archive.list), block, zip.subarray(archive.list, archive.end), end);
}

/** A ZIP whose files aren't packed, as fast phones like them. */
export const pack = (files: Record<string, Uint8Array>): Uint8Array => zipSync(files, { level: 0, mtime: new Date(2026, 0, 1) });

const permission = (name: string): Tag => ({ tag: 'uses-permission', attributes: { name: `android.permission.${name.toUpperCase().replaceAll(' ', '_')}` } });
const answers = (action: string): Tag => ({ tag: 'intent-filter', children: [{ tag: 'action', attributes: { name: action } }] });

/** What CERT-In warned about in June 2025: an invitation to a wedding that wants to read SMS and control the screen. */
export async function sampleApp(): Promise<Blob> {
	const own = 'com.example.invitation';
	const manifest: Tag = {
		tag: 'manifest', attributes: { versionCode: 3, versionName: '1.3', package: own },
		children: [
			{ tag: 'uses-sdk', attributes: { minSdkVersion: 24, targetSdkVersion: 30 } },
			...['read sms', 'receive sms', 'internet', 'system alert window', 'request install packages', 'read contacts', 'receive boot completed', 'request ignore battery optimizations', 'access network state', 'post notifications'].map(permission),
			{
				tag: 'application', attributes: { label: { resource: 0x7f010000 }, icon: { resource: 0x7f020000 } },
				children: [
					{ tag: 'activity', attributes: { name: '.MainActivity', exported: true }, children: [answers('android.intent.action.VIEW')] },
					{ tag: 'service', attributes: { name: '.Helper', permission: 'android.permission.BIND_ACCESSIBILITY_SERVICE', exported: true }, children: [answers('android.accessibilityservice.AccessibilityService')] },
					{ tag: 'receiver', attributes: { name: '.Starter', exported: true }, children: [answers('android.intent.action.BOOT_COMPLETED')] }
				]
			}
		]
	};
	const path = (pathData: string, fillColor: number): Tag => ({ tag: 'path', attributes: { pathData, fillColor: { colour: fillColor } } });
	const icon: Tag = {
		tag: 'vector', attributes: { viewportWidth: 48, viewportHeight: 48 },
		children: [
			path('M0,0h48v48h-48z', 0xffb3261e), path('M8,14h32v22h-32z', 0xfffff3d6), path('M8,14l16,13l16,-13z', 0xfff2c14e),
			path('M24,33c-5,-4 -7,-6 -7,-9c0,-4 5,-5 7,-1c2,-4 7,-3 7,1c0,3 -2,5 -7,9z', 0xffb3261e)
		]
	};
	const inner = pack({ 'AndroidManifest.xml': writeXml({ tag: 'manifest', attributes: { package: 'com.example.helper' } }) });
	const files = {
		'AndroidManifest.xml': writeXml(manifest), 'resources.arsc': writeResources({ string: { app_name: 'Wedding invitation' }, drawable: { icon: 'res/icon.xml' } }), 'res/icon.xml': writeXml(icon),
		'classes.dex': writeCode([`${own}.MainActivity`, `${own}.Helper`, `${own}.Starter`], ['https://cards.invitation.example/open?id=', btoa('http://203.0.113.9:8080/upload')]),
		'assets/update.apk': inner
	};
	return new Blob([(await signApk(pack(files))) as BlobPart], { type: 'application/vnd.android.package-archive' });
}
