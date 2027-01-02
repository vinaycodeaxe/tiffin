/** What an Android app's file says about the app: its name, what it may do and which parts it has. Nothing in it runs. */
import { phrase, ToolError, uiLabel, type TFile } from '@tiffin/core';
import { visible } from '../certificate';
import { openArchive, type Archive, type Part } from '../archive';
import { attribute, DYNAMIC, named, readXml, REFERENCE, STRING, xmlText, type Attribute, type Element } from './binary-xml';
import { drawIcon } from './icon';
import { Resources } from './resources';
import { readSignatures, type Signatures } from './signing';

export type Kind = 'activity' | 'service' | 'receiver' | 'provider';
export interface Component {
	kind: Kind;
	name: string;
	/** Other apps can start it or talk to it. */
	open: boolean;
	/** What another app needs for that. */
	permission: string;
	actions: string[];
	/** It's in the list of apps, so it has an icon. */
	launcher: boolean;
	/** It can be the home screen. */
	home: boolean;
	/** Switched off until the app itself switches it on. */
	off: boolean;
}
/** One .apk: the app itself, or a part of one that comes in several. */
export interface Apk {
	name: string;
	archive: Archive;
	manifest: Element;
	resources: Resources | null;
	signatures: Signatures;
	/** Built so that programs fail to read it. */
	odd: boolean;
}
export interface App {
	name: string;
	/** What it's called on the home screen, if that's something else. */
	homeName: string;
	package: string;
	version: string;
	code: string;
	min: number | null;
	target: number | null;
	icon: Blob | null;
	permissions: string[];
	components: Component[];
	/** Its own class that runs first, if it has one. */
	starts: string;
	libraries: string[];
	/** Made for trying things out. */
	test: boolean;
	xml: string;
	odd: boolean;
}

const MAX_MANIFEST = 16 * 1024 * 1024;
const MAX_TABLE = 256 * 1024 * 1024;
const MAX_TEXT = 300;

/** Marks that turn text around are dropped. Others matter in Hindi or in emoji. */
const readable = (text: string) => text.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, MAX_TEXT);
const code = (text: string) => visible(text.slice(0, MAX_TEXT));

/** A text, or what the resource it names says. */
function textOf(value: Attribute | undefined, resources: Resources | null): string {
	if (!value) return '';
	if (value.type === REFERENCE || value.type === DYNAMIC) return resources?.text(value.data) ?? '';
	return value.text ?? (value.type === STRING ? '' : String(value.data));
}
const numberIn = (value: Attribute | undefined, resources: Resources | null): number | null => {
	if (!value) return null;
	if (value.type === REFERENCE || value.type === DYNAMIC) return resources?.values(value.data)[0]?.data ?? null;
	if (value.type !== STRING) return value.data;
	const number = parseInt(value.text ?? '', 10);
	return Number.isNaN(number) ? null : number;
};
const isTrue = (value: Attribute | undefined, otherwise: boolean) => (value ? value.data !== 0 : otherwise);

/** .Main and Main are short for a class in the app's own package. */
const fullName = (name: string, own: string) => (name.startsWith('.') ? own + name : name.includes('.') || !name ? name : `${own}.${name}`);

async function readApk(name: string, archive: Archive, part: Part): Promise<Apk> {
	const packed = await archive.read(part, MAX_MANIFEST);
	let xml: ReturnType<typeof readXml>;
	try {
		xml = readXml(packed);
	} catch (error) {
		// Android takes an unknown way of packing for none. Older versions unpacked it anyway.
		if (part.method === 0 || part.method === 8) throw error;
		xml = readXml(await archive.read({ ...part, method: 8 }, MAX_MANIFEST));
	}
	const table = archive.byName.get('resources.arsc');
	const resources = table ? await archive.read(table, MAX_TABLE).then((bytes) => new Resources(bytes)).catch(() => null) : null;
	const manifest = archive.byName.get('AndroidManifest.xml')!;
	return { name, archive, manifest: xml.root, resources, signatures: await readSignatures(archive), odd: archive.odd.size > 0 || xml.odd || (manifest.method !== 0 && manifest.method !== 8) };
}

/** A bundle is a ZIP with the app in several files: one for all phones, and more for a kind of screen or a language. */
async function apksIn(archive: Archive, progress: (fraction: number) => void): Promise<Apk[]> {
	const parts = archive.parts.filter((part) => /\.apk$/i.test(part.name));
	// Google's tool also adds whole apps for old phones. They're the same app again.
	const split = parts.filter((part) => part.name.startsWith('splits/'));
	const list = split.length ? split : parts.filter((part) => !/^(?:standalones|system|instant)\//.test(part.name));
	const apks: Apk[] = [];
	for (const [i, part] of list.slice(0, 200).entries()) {
		// Apps are packed already, so packing them again saves next to nothing.
		if (part.method === 8 && part.size > part.packed * 20 + 1_000_000) continue;
		const inner = await openArchive(part.method === 8 ? await unpacked(archive, part) : await archive.stored(part));
		const manifest = inner?.byName.get('AndroidManifest.xml');
		if (manifest) apks.push(await readApk(part.name, inner!, manifest));
		progress((i + 1) / list.length);
	}
	// The one that isn't a part of another comes first.
	const main = (apk: Apk) => (attribute(apk.manifest, 'split') ? 2 : /(?:^|\/)base(?:-master)?\.apk$/.test(apk.name) ? 0 : 1);
	return apks.sort((a, b) => main(a) - main(b));
}

/** Blobs in pieces, which the browser may keep on the disk. */
async function unpacked(archive: Archive, part: Part): Promise<Blob> {
	const blobs: Blob[] = [];
	let piecesOf: BlobPart[] = [];
	let size = 0;
	for await (const piece of archive.pieces(part)) {
		piecesOf.push(piece.slice());
		if ((size += piece.length) < 16 * 1024 * 1024) continue;
		blobs.push(new Blob(piecesOf));
		piecesOf = [];
		size = 0;
	}
	return new Blob([...blobs, ...piecesOf]);
}

/** Opens an .apk, or the files of a bundle with the app itself first. */
export async function openApp({ name, blob }: TFile, progress: (fraction: number) => void = () => undefined): Promise<Apk[]> {
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	const archive = await openArchive(blob);
	const manifest = archive?.byName.get('AndroidManifest.xml');
	if (!archive) throw new ToolError(phrase('“{name}” isn’t an Android app, or it’s damaged.', { name }), uiLabel('Choose an .apk, .xapk, .apks or .apkm file.'));
	try {
		const apks = manifest ? [await readApk(name, archive, manifest)] : await apksIn(archive, progress);
		if (apks.length) return apks;
	} catch (cause) {
		throw new ToolError(phrase('The app in “{name}” can’t be read.', { name }), uiLabel('It may be damaged, or made so that programs can’t look into it. Don’t install it.'), { cause });
	}
	throw new ToolError(phrase('“{name}” isn’t an Android app, or it’s damaged.', { name }), uiLabel('Choose an .apk, .xapk, .apks or .apkm file.'));
}

const iconOf = (element: Element | undefined): Attribute | undefined => element && (attribute(element, 'roundIcon') ?? attribute(element, 'icon'));
const KINDS: Record<string, Kind> = { activity: 'activity', 'activity-alias': 'activity', service: 'service', receiver: 'receiver', provider: 'provider' };

function componentsOf({ manifest, resources }: Apk, own: string, target: number): { component: Component; label: string; icon: Attribute | undefined; runs: string }[] {
	return named(manifest, 'application').flatMap((application) => named(application, ...Object.keys(KINDS)).map((element) => {
		const off = !isTrue(attribute(element, 'enabled'), true);
		const kind = KINDS[element.name]!;
		const text = (name: string) => textOf(attribute(element, name), resources);
		const filters = named(element, 'intent-filter');
		const said = filters.map((filter) => ({
			actions: named(filter, 'action').map((action) => textOf(attribute(action, 'name'), resources)),
			categories: named(filter, 'category').map((category) => textOf(attribute(category, 'name'), resources))
		}));
		const main = said.filter(({ actions }) => actions.includes('android.intent.action.MAIN')).flatMap(({ categories }) => categories);
		const name = fullName(text('name'), own);
		// Until Android 12, a part that answers to others was open to them unless it said otherwise.
		const open = isTrue(attribute(element, 'exported'), kind === 'provider' ? target < 17 : filters.length > 0);
		return {
			label: textOf(attribute(element, 'label'), resources), icon: iconOf(element),
			runs: element.name === 'activity-alias' ? fullName(text('targetActivity'), own) : name,
			component: {
				kind, name: code(name), open, permission: code(text('permission')), actions: [...new Set(said.flatMap(({ actions }) => actions).map(code))],
				off, launcher: !off && kind === 'activity' && main.some((c) => /\.(?:LEANBACK_)?LAUNCHER$/.test(c)), home: kind === 'activity' && main.includes('android.intent.category.HOME')
			}
		};
	}));
}

const PERMISSIONS = ['uses-permission', 'uses-permission-sdk-23', 'uses-permission-sdk-m'];

/** Everything a page shows about an app before its contents are looked through. */
export async function describe(apks: readonly Apk[]): Promise<App & { runs: string[] }> {
	const [base] = apks as [Apk];
	const { manifest, resources } = base;
	const [application] = named(manifest, 'application');
	const text = (element: Element | undefined, name: string) => textOf(element && attribute(element, name), resources);
	const sdk = named(manifest, 'uses-sdk');
	const min = sdk.map((s) => numberIn(attribute(s, 'minSdkVersion'), resources)).find((n) => n !== null) ?? null;
	const target = sdk.map((s) => numberIn(attribute(s, 'targetSdkVersion'), resources)).find((n) => n !== null) ?? min;
	const own = text(manifest, 'package');
	const components = apks.flatMap((apk) => componentsOf(apk, own, target ?? 1));
	const first = components.find(({ component }) => component.launcher);
	const name = readable(text(application, 'label'));
	const homeName = readable(first?.label ?? '');
	const permissions = apks.flatMap((apk) => named(apk.manifest, ...PERMISSIONS).map((element) => code(textOf(attribute(element, 'name'), apk.resources))));
	const starts = fullName(text(application, 'name'), own);
	return {
		name: name || homeName, homeName: homeName && name && homeName !== name ? homeName : '', package: code(own), version: readable(text(manifest, 'versionName')),
		code: text(manifest, 'versionCode'), min, target, icon: await drawIcon(first?.icon ?? iconOf(application), apks).catch(() => null),
		permissions: [...new Set(permissions.filter(Boolean))], components: components.map(({ component }) => component), starts,
		libraries: [...new Set(apks.flatMap(({ archive }) => archive.parts.flatMap(({ name }) => /^lib\/([^/]+\/[^/]+\.so)$/.exec(name)?.[1] ?? [])))].sort(),
		test: isTrue(application && attribute(application, 'debuggable'), false) || isTrue(application && attribute(application, 'testOnly'), false),
		xml: xmlText(manifest, (id) => resources?.name(id) ?? `0x${id.toString(16).padStart(8, '0')}`),
		odd: apks.some((apk) => apk.odd),
		// What has to be in the code for the app to start: its own first class and what the icon opens. Android has some of its own.
		runs: [...new Set([starts, first?.runs ?? ''])].filter((name) => name && !name.startsWith('android.app.'))
	};
}
