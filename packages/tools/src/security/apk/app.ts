/** What an Android app's file says about the app: its name, what it may do and which parts it has. Nothing in it runs. */
import { phrase, ToolError, uiLabel, type TFile } from '@tiffin/core';
import { isGone } from '../../lib/gone';
import { visible } from '../certificate';
import { openArchive, Unreadable, type Archive, type Part } from '../archive';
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
	/** Its names and pictures were too large to read. */
	unseen: boolean;
	/** Other files of a bundle that couldn't be opened. Only the first one has them. */
	skipped: string[];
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
	unseen: boolean;
}

const MAX_MANIFEST = 16 * 1024 * 1024;
const MAX_TABLE = 256 * 1024 * 1024;
const MAX_APKS = 300;
/** What all files of a bundle may take together. */
const room = () => ({ manifests: 2 * MAX_MANIFEST, tables: MAX_TABLE, parts: 400_000 });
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
/** What it says, or what the resource says that it names. That can depend on the phone, so each of them counts. */
function choices(value: Attribute | undefined, resources: Resources | null, otherwise: boolean): boolean[] {
	if (!value) return [otherwise];
	if (value.type !== REFERENCE && value.type !== DYNAMIC) return [value.data !== 0];
	const all = resources?.values(value.data).map(({ data }) => data !== 0) ?? [];
	return all.length ? all : [otherwise];
}
const isTrue = (value: Attribute | undefined, resources: Resources | null, otherwise: boolean) => choices(value, resources, otherwise).some(Boolean);

/** .Main and Main are short for a class in the app's own package. */
const fullName = (name: string, own: string) => (name.startsWith('.') ? own + name : name.includes('.') || !name ? name : `${own}.${name}`);

async function readApk(name: string, archive: Archive, part: Part, left: ReturnType<typeof room>): Promise<Apk> {
	if ((left.manifests -= part.size) < 0 || (left.parts -= archive.parts.length) < 0) throw new Unreadable('There is too much in this file');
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
	const isSmall = !!table && (left.tables -= table.size) >= 0;
	const resources = isSmall ? await archive.read(table, MAX_TABLE).then((bytes) => new Resources(bytes)).catch(() => null) : null;
	const isOdd = archive.odd.size > 0 || xml.odd || (part.method !== 0 && part.method !== 8) || !(await archive.agrees(part));
	return { name, archive, manifest: xml.root, resources, signatures: await readSignatures(archive), odd: isOdd, unseen: !!table && !resources, skipped: [] };
}

/** A bundle is a ZIP with the app in several files: one for all phones, and more for a kind of screen or a language. */
async function apksIn(archive: Archive, progress: (fraction: number) => void): Promise<Apk[]> {
	// Google's tool also adds whole apps for old phones. They should be the same app again, and come last.
	const place = (name: string) => (/^(?:standalones|system|instant)\//.test(name) ? 3 : /(?:^|\/)base(?:-master)?\.apk$/.test(name) ? 0 : 1);
	const list = archive.parts.filter((part) => /\.apk$/i.test(part.name)).sort((a, b) => place(a.name) - place(b.name));
	const apks: Apk[] = [];
	const skipped = list.slice(MAX_APKS).map(({ name }) => name);
	const left = room();
	for (const [i, part] of list.slice(0, MAX_APKS).entries()) {
		const inner = await archive.inside(part).catch((error: unknown) => {
			if (isGone(error)) throw error;
			return null;
		});
		const manifest = inner?.byName.get('AndroidManifest.xml');
		if (manifest) apks.push(await readApk(part.name, inner!, manifest, left));
		else skipped.push(part.name);
		progress((i + 1) / list.length);
	}
	// The one that isn't a part of another comes first.
	const main = (apk: Apk) => (attribute(apk.manifest, 'split') ? 2 : place(apk.name));
	apks.sort((a, b) => main(a) - main(b));
	if (apks[0]) [apks[0].skipped, apks[0].odd] = [skipped, apks[0].odd || archive.odd.size > 0];
	return apks;
}

/** Opens an .apk, or the files of a bundle with the app itself first. */
export async function openApp({ name, blob }: TFile, progress: (fraction: number) => void = () => undefined): Promise<Apk[]> {
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	const archive = await openArchive(blob);
	const manifest = archive?.byName.get('AndroidManifest.xml');
	if (!archive) throw new ToolError(phrase('“{name}” isn’t an Android app, or it’s damaged.', { name }), uiLabel('Choose an .apk, .xapk, .apks or .apkm file.'));
	try {
		const apks = manifest ? [await readApk(name, archive, manifest, room())] : await apksIn(archive, progress);
		if (apks.length) return apks;
	} catch (cause) {
		throw new ToolError(phrase('The app in “{name}” can’t be read.', { name }), uiLabel('It may be damaged, or made so that programs can’t look into it. Don’t install it.'), { cause });
	}
	throw new ToolError(phrase('“{name}” isn’t an Android app, or it’s damaged.', { name }), uiLabel('Choose an .apk, .xapk, .apks or .apkm file.'));
}

const iconOf = (element: Element | undefined): Attribute | undefined => element && (attribute(element, 'roundIcon') ?? attribute(element, 'icon'));
const KINDS: Record<string, Kind> = { activity: 'activity', 'activity-alias': 'activity', service: 'service', receiver: 'receiver', provider: 'provider' };

function componentsOf({ manifest, resources }: Apk, own: string, target: number): { component: Component; label: string; icon: Attribute | undefined; runs: string }[] {
	// Android passes over a second one.
	return named(manifest, 'application').slice(0, 1).flatMap((application) => named(application, ...Object.keys(KINDS)).map((element) => {
		const off = !choices(attribute(element, 'enabled'), resources, true).every(Boolean);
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
		const open = isTrue(attribute(element, 'exported'), resources, kind === 'provider' ? target < 17 : filters.length > 0);
		return {
			label: textOf(attribute(element, 'label'), resources), icon: iconOf(element),
			runs: element.name === 'activity-alias' ? fullName(text('targetActivity'), own) : name,
			component: {
				kind, name: code(name), open, permission: code(text('permission')), actions: [...new Set(said.flatMap(({ actions }) => actions).map(code))],
				off, launcher: !off && kind === 'activity' && main.includes('android.intent.category.LAUNCHER'), home: kind === 'activity' && main.includes('android.intent.category.HOME')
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
	// The last one counts.
	const sdk = named(manifest, 'uses-sdk').at(-1);
	const min = sdk ? numberIn(attribute(sdk, 'minSdkVersion'), resources) : null;
	const target = (sdk && numberIn(attribute(sdk, 'targetSdkVersion'), resources)) ?? min;
	const own = text(manifest, 'package');
	// A bundle can have the same part more than once.
	const components = [...new Map(apks.flatMap((apk) => componentsOf(apk, own, target ?? 1)).map((one) => [JSON.stringify(one.component), one])).values()];
	const first = components.find(({ component }) => component.launcher);
	const name = readable(text(application, 'label'));
	const homeName = readable(first?.label ?? '');
	const permissions = apks.flatMap((apk) => named(apk.manifest, ...PERMISSIONS).map((element) => code(textOf(attribute(element, 'name'), apk.resources))));
	const starts = fullName(text(application, 'name'), own);
	return {
		name: name || homeName, homeName: homeName && name && homeName !== name ? homeName : '', package: code(own), version: readable(text(manifest, 'versionName')),
		code: text(manifest, 'versionCode'), min, target, icon: await drawIcon(first?.icon ?? iconOf(application), apks).catch(() => null),
		permissions: [...new Set(permissions.filter(Boolean))], components: components.map(({ component }) => component), starts,
		libraries: [...new Set(apks.flatMap(({ archive }) => archive.parts.flatMap(({ name }) => /^lib\/([^/]+\/[^/]+\.so)$/.exec(name)?.[1] ?? [])).map(code))].sort(),
		test: ['debuggable', 'testOnly'].some((name) => isTrue(application && attribute(application, name), resources, false)),
		xml: xmlText(manifest, (id) => resources?.name(id) ?? `0x${id.toString(16).padStart(8, '0')}`),
		odd: apks.some((apk) => apk.odd), unseen: apks.some((apk) => apk.unseen || apk.resources?.cut),
		// What has to be in the code for the app to start: its own first class and what the icon opens. Android has some of its own.
		runs: [...new Set([starts, first?.runs ?? ''])].filter((name) => name && !name.startsWith('android.app.'))
	};
}
