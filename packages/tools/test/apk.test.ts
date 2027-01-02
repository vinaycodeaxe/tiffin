import { strFromU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError, type TFile } from '@tiffin/core';
import { Addresses, defanged } from '../src/security/addresses';
import { describe as about, openApp, type Component } from '../src/security/apk/app';
import { viewOf } from '../src/security/archive';
import { lookThrough } from '../src/security/apk/contents';
import { readClasses } from '../src/security/apk/dex';
import { abilitiesOf, androidVersion, isBotHost, isUsual, signsOf } from '../src/security/apk/meaning';
import { Resources } from '../src/security/apk/resources';
import { pack, sampleApp, signApk, writeCode, writeResources, writeXml, type Tag } from '../src/security/apk/sample';
import { isIntact, isTestKey } from '../src/security/apk/signing';
import { nameLine } from '../src/security/certificate';
import { signedV1, signedV2V3 } from './apk-files';

const nothing = () => undefined;
const apk = (data: Uint8Array | Blob, name = 'app.apk'): TFile => ({ name, type: '', blob: data instanceof Blob ? data : new Blob([data as BlobPart]) });
/** All that the page learns about an app. */
async function read(data: Uint8Array | Blob, name?: string) {
	const apks = await openApp(apk(data, name));
	const app = await about(apks);
	const { archive, signatures } = apks[0]!;
	const intact = await isIntact(archive, signatures, nothing);
	const contents = await lookThrough(apks, app.runs, nothing);
	const testKey = signatures.certificates.some(isTestKey);
	return { apks, app, signatures, intact, contents, signs: signsOf({ app, intact, testKey, contents }) };
}
const uses = (targetSdkVersion: number): Tag => ({ tag: 'uses-sdk', attributes: { minSdkVersion: 21, targetSdkVersion } });
const manifest = (permissions: string[], application: Tag[] = [], attributes: Tag['attributes'] = {}, others: Tag[] = [uses(35)]): Uint8Array => writeXml({
	tag: 'manifest', attributes: { package: 'com.example.app' },
	children: [...others, ...permissions.map((name) => ({ tag: 'uses-permission', attributes: { name } })), { tag: 'application', attributes, children: application }]
});
const launcher: Tag = { tag: 'intent-filter', children: [{ tag: 'action', attributes: { name: 'android.intent.action.MAIN' } }, { tag: 'category', attributes: { name: 'android.intent.category.LAUNCHER' } }] };
/** As Android packs an app again after something in it changed, but without signing it again. */
const again = (data: Uint8Array, change: (parts: Zippable & Record<string, Uint8Array>) => void) => {
	const parts = unzipSync(data);
	change(parts);
	return zipSync(parts);
};

describe('apps built with Google’s tools', () => {
	it('reads what they say about themselves, as aapt2 does', async () => {
		for (const data of [signedV1(), signedV2V3()]) {
			const { app } = await read(data);
			expect(app).toMatchObject({
				name: 'Test app', homeName: 'Home name', package: 'tools.tiffin.test', version: '1.0 <test>', code: '7', min: 21, target: 35, odd: false, test: false, starts: 'tools.tiffin.test.App',
				permissions: ['android.permission.INTERNET', 'android.permission.READ_SMS', 'tools.tiffin.test.OWN', 'com.example.OTHER']
			});
			expect(app.components.map(({ kind, name, open, off, launcher }) => [kind, name, open, off, launcher])).toEqual([
				['activity', 'tools.tiffin.test.Main', true, false, true], ['service', 'tools.tiffin.test.Listener', false, false, false],
				['receiver', 'org.other.Boot', false, true, false], ['provider', 'tools.tiffin.test.Files', false, false, false]
			]);
			expect(app.xml).toContain('android:versionName="1.0 &lt;test&gt;"');
			expect(app.xml).toContain('<application android:label="@string/name" android:icon="@mipmap/icon"');
			// The icon is a drawing on a green ground. Phones show two thirds of it.
			expect(app.icon?.type).toBe('image/svg+xml');
			const icon = await app.icon!.text();
			expect(icon).toContain('viewBox="18 18 72 72"');
			expect(icon).toContain('fill="#1b7f3b"');
			expect(icon).toContain('<path d="M4,4h16v16h-16z" fill="#ffffff"');
		}
	});

	it('tells from a v1 signature whether anything was changed', async () => {
		const original = signedV1();
		const { signatures, intact } = await read(original);
		expect([signatures.schemes, intact]).toEqual([['v1'], true]);
		expect(signatures.certificates.map((c) => nameLine(c.subject))).toEqual(['CN=Tiffin test, C=IN']);
		expect((await read(again(original, nothing))).intact).toBe(true);
		const changes: ((parts: Record<string, Uint8Array>) => void)[] = [
			(parts) => (parts['resources.arsc']![900]! ^= 1),
			(parts) => (parts['assets/new.bin'] = new Uint8Array(9)),
			(parts) => delete parts['res/drawable/front.xml'],
			(parts) => (parts['META-INF/MANIFEST.MF'] = new Uint8Array([...parts['META-INF/MANIFEST.MF']!, 65, 58, 32, 66, 13, 10])),
			(parts) => (parts['META-INF/K.SF'] = new Uint8Array([...parts['META-INF/K.SF']!, 13, 10])),
			(parts) => delete parts['META-INF/MANIFEST.MF'],
			(parts) => (parts['META-INF/K.RSA'] = parts['META-INF/K.RSA']!.subarray(0, 300))
		];
		for (const change of changes) expect((await read(again(original, change))).intact).toBe(false);
	});

	it('checks v2 and v3 signatures over the whole file', async () => {
		const original = signedV2V3();
		const { signatures, intact } = await read(original);
		expect([signatures.schemes, intact]).toEqual([['v3', 'v2'], true]);
		const text = strFromU8(original, true);
		for (const at of [40, text.indexOf('resources.arsc') + 100, text.lastIndexOf('resources.arsc') + 1, original.length - 1]) {
			const changed = original.slice();
			changed[at]! ^= 1;
			expect(await read(changed).then(({ intact }) => intact, (error: unknown) => (error instanceof ToolError ? false : error)), String(at)).toBe(false);
		}
		// Packed again, it has no signature at all.
		const bare = await read(again(original, nothing));
		expect([bare.signatures.schemes, bare.signatures.certificates, bare.intact]).toEqual([[], [], null]);
	});

	it('opens bundles, with the app itself first and the permissions of every part', async () => {
		const part = await signApk(pack({ 'AndroidManifest.xml': writeXml({ tag: 'manifest', attributes: { package: 'tools.tiffin.test', split: 'config.hi' }, children: [{ tag: 'uses-permission', attributes: { name: 'android.permission.CAMERA' } }] }) }), 'v3');
		const files = { 'manifest.json': new Uint8Array(20), 'config.hi.apk': part, 'tools.tiffin.test.apk': signedV2V3() };
		for (const level of [0, 9] as const) {
			const { apks, app, intact } = await read(zipSync(files, { level }), 'app.xapk');
			expect(apks.map(({ name }) => name)).toEqual(['tools.tiffin.test.apk', 'config.hi.apk']);
			expect(app.name).toBe('Test app');
			expect(app.permissions).toContain('android.permission.CAMERA');
			expect(intact).toBe(true);
		}
		// Two with the same name are both read. But nobody knows which of them a phone gets.
		const twins = Uint8Array.from(strFromU8(pack({ 'base.apk': signedV2V3(), 'bas_.apk': part }), true).replaceAll('bas_.apk', 'base.apk'), (c) => c.charCodeAt(0));
		const { app, signs } = await read(twins, 'app.xapk');
		expect([app.permissions.includes('android.permission.CAMERA'), signs.map(({ id }) => id)]).toEqual([true, expect.arrayContaining(['odd'])]);
		const google = { 'toc.pb': new Uint8Array(9), 'splits/base-hi.apk': part, 'splits/base-master.apk': signedV2V3(), 'standalones/standalone-hdpi.apk': signedV1() };
		expect((await openApp(apk(pack(google)))).map(({ name }) => name)).toEqual(['splits/base-master.apk', 'splits/base-hi.apk', 'standalones/standalone-hdpi.apk']);
	});
});

describe('signs of a fake app', () => {
	it('finds all of them in the sample, which is signed on the spot', async () => {
		const sample = await sampleApp();
		const { app, intact, contents, signs, signatures } = await read(sample);
		expect(app).toMatchObject({ name: 'Wedding invitation', package: 'com.example.invitation', target: 30 });
		expect([signatures.schemes, intact]).toEqual([['v2'], true]);
		expect(signs.map(({ id }) => id)).toEqual(['sms', 'control', 'inside', 'icon', 'test']);
		expect(abilitiesOf(app).first.map(({ id }) => id)).toEqual(['sms', 'screen', 'over', 'install', 'contacts', 'boot', 'always']);
		expect(contents).toMatchObject({ inside: ['assets/update.apk'], missing: [], unread: [], cut: false });
		expect(contents.hosts.filter(({ host }) => !isUsual(host)).map(({ host, number, plain, hidden }) => [host, number, plain, hidden])).toEqual([['203.0.113.9', true, true, true], ['cards.invitation.example', false, false, false]]);
		const changed = new Uint8Array(await sample.arrayBuffer());
		changed[200]! ^= 1;
		expect(signsOf({ app, intact: await isIntact((await openApp(apk(changed)))[0]!.archive, signatures, nothing), testKey: false })[0]!.id).toBe('changed');
	});

	it('finds none in an ordinary app, and says which code is missing', async () => {
		const main: Tag = { tag: 'activity', attributes: { name: '.Main' }, children: [launcher] };
		const parts = { 'AndroidManifest.xml': manifest(['android.permission.INTERNET'], [main], { name: 'com.example.App' }), 'classes.dex': writeCode(['com.example.app.Main', 'com.example.App'], ['2.5.29.46']) };
		expect((await read(await signApk(pack(parts), 'v3', 'Example'))).signs).toEqual([]);
		const packed = await read(await signApk(pack({ ...parts, 'classes.dex': writeCode(['com.example.App'], []) }), 'v2', 'Example'));
		expect(packed.signs.map(({ text }) => renderMessage(text))).toEqual(['Code that it needs to start isn’t there: com.example.app.Main. It may be hidden, or come from the internet later.']);
	});

	it('reads files that are built to confuse programs, as Android does', async () => {
		const parts = { 'AndroidManifest.xml': manifest(['android.permission.SEND_SMS']), 'classes.dex': writeCode(['com.example.app.Main'], []) };
		const plain = pack(parts);
		const list = strFromU8(plain, true).indexOf('PK\x01\x02');
		const edits: [what: string, edit: (data: Uint8Array) => void][] = [
			['an unknown way of packing', (data) => viewOf(data).setUint16(list + 10, 0x2345, true)],
			['a password that isn’t there', (data) => viewOf(data).setUint16(list + 8, 1, true)],
			['a manifest that says it’s something else', (data) => viewOf(data).setUint16(strFromU8(data, true).indexOf('\x03\0\x08\0'), 0, true)]
		];
		for (const [what, edit] of edits) {
			const data = plain.slice();
			edit(data);
			const { app, signs } = await read(data);
			expect(app.permissions, what).toEqual(['android.permission.SEND_SMS']);
			expect(signs.map(({ id }) => id), what).toContain('odd');
		}
		// The numbers of attributes count, and not the names beside them.
		const renamed = Uint8Array.from(strFromU8(manifest(['android.permission.SEND_SMS']), true).replace('n\0a\0m\0e\0', 'x\0x\0x\0x\0'), (c) => c.charCodeAt(0));
		expect((await read(pack({ 'AndroidManifest.xml': renamed }))).app.permissions).toEqual(['android.permission.SEND_SMS']);
	});

	it('explains powers that an app offers itself for, and doesn’t trust names that only look official', () => {
		const component: Omit<Component, 'permission'> = { kind: 'service', name: 'a.B', open: true, actions: [], launcher: false, home: false, off: false };
		const { first, others, unknown } = abilitiesOf({
			package: 'com.example', permissions: ['android.permission.INTERNET', 'com.fake.READ_SMS', 'com.example.OWN', 'com.huawei.android.launcher.permission.CHANGE_BADGE', 'org.x.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'],
			components: [
				{ ...component, permission: 'android.permission.BIND_ACCESSIBILITY_SERVICE' }, { ...component, permission: 'android.permission.BIND_VPN_SERVICE' },
				// This one only keeps others out.
				{ ...component, permission: 'android.permission.READ_CONTACTS' }, { ...component, kind: 'activity', permission: '', home: true }
			]
		});
		expect(first.map(({ id, names }) => [id, names])).toEqual([['screen', ['BIND_ACCESSIBILITY_SERVICE']], ['vpn', ['BIND_VPN_SERVICE']], ['home', ['android.intent.category.HOME']]]);
		expect(others.map(({ id }) => id)).toEqual(['internet', 'small']);
		expect(unknown).toEqual(['com.fake.READ_SMS']);
		expect([1, 22, 23, 32, 37, 60].map(androidVersion)).toEqual(['1.0', '5.1', '6.0', '12L', '17', 'API 60']);
	});
});

describe('apps that hide something', () => {
	const ids = async (data: Uint8Array, name?: string) => (await read(data, name)).signs.map(({ id }) => id);
	const main: Tag = { tag: 'activity', attributes: { name: '.Main' }, children: [launcher] };
	const code = writeCode(['com.example.app.Main'], []);
	const app = (xml: Uint8Array, others: Record<string, Uint8Array> = {}) => pack({ 'AndroidManifest.xml': xml, 'classes.dex': code, ...others });
	const plain = app(manifest([], [main]));
	const wide = (text: string) => [...text].map((c) => `${c}\0`).join('');
	/** Changes texts in the file, without moving anything. */
	const swap = (data: Uint8Array, from: string, to: string) => {
		expect(to.length).toBe(from.length);
		const text = strFromU8(data, true);
		expect(text).toContain(from);
		return Uint8Array.from(text.replace(from, () => to), (c) => c.charCodeAt(0));
	};
	/** What the list of parts says about one of them. */
	const claim = (data: Uint8Array, name: string, packed: number, size: number) => {
		const at = strFromU8(data, true).lastIndexOf(name) - 46;
		viewOf(data).setUint32(at + 20, packed, true);
		viewOf(data).setUint32(at + 24, size, true);
	};

	it('has nothing to say about an ordinary one', async () => expect(await ids(plain)).toEqual([]));

	it('names the one who signed, and not a certificate that only lies beside it', async () => {
		const parts = unzipSync(signedV1());
		const block = parts['META-INF/K.RSA']!;
		const text = strFromU8(block, true);
		// The same number, and another name.
		const own = (await read(signedV1())).signatures.certificates[0]!.der;
		const other = Uint8Array.from(strFromU8(own, true).replaceAll('Tiffin test', 'Honest bank'), (c) => c.charCodeAt(0));
		const at = text.indexOf(strFromU8(own, true));
		const both = new Uint8Array(block.length + other.length);
		both.set(block.subarray(0, at));
		both.set(other, at);
		both.set(block.subarray(at), at + other.length);
		// Each list around it is longer now. All of them have a length of two bytes.
		const view = viewOf(both);
		for (const place of [0, 15, 19, at - 4]) {
			expect(both[place + 1], String(place)).toBe(0x82);
			view.setUint16(place + 2, view.getUint16(place + 2) + other.length);
		}
		const { signatures, intact } = await read(zipSync({ ...parts, 'META-INF/K.RSA': both }));
		expect([signatures.certificates.map((c) => nameLine(c.subject)), intact]).toEqual([['CN=Tiffin test, C=IN'], true]);
		// Without its certificate, nobody knows whose signature it is.
		const without = block.slice();
		without[at + text.slice(at).indexOf('\xa0\x03\x02\x01\x02\x02') + 8]! ^= 1;
		expect((await read(zipSync({ ...parts, 'META-INF/K.RSA': without }))).intact).toBe(false);
	});

	it('takes the first of two signatures, as Android does, and leaves out what stores add to an old one', async () => {
		const [honest, first] = [await signApk(plain, 'v2', 'Honest bank'), await signApk(plain, 'v2', 'Somebody else')];
		const list = strFromU8(plain, true).indexOf('PK\x01\x02');
		const pair = (data: Uint8Array) => data.subarray(list + 8, strFromU8(data, true).indexOf('APK Sig Block 42') - 8);
		const pairs = [...pair(first), ...pair(honest)];
		const size = [...new Uint8Array(new BigUint64Array([BigInt(pairs.length + 24)]).buffer)];
		const both = new Uint8Array([...plain.subarray(0, list), ...size, ...pairs, ...size, ...'APK Sig Block 42'].map((c) => (typeof c === 'string' ? c.charCodeAt(0) : c)).concat([...plain.subarray(list)]));
		viewOf(both).setUint32(both.length - 6, list + pairs.length + 32, true);
		const { signatures, intact } = await read(both);
		expect([signatures.certificates.map((c) => nameLine(c.subject)), intact]).toEqual([['CN=Somebody else'], true]);
		expect((await read(again(signedV1(), (parts) => (parts['META-INF/channel_play'] = new Uint8Array())))).intact).toBe(true);
	});

	it('doesn’t stop at a limit in the manifest as if nothing came after it', async () => {
		const values = Array.from({ length: 1300 }, (_, i) => `v${i}`);
		const junk: Tag = { tag: 'junk', attributes: { long: 'x'.repeat(32_000), ...Object.fromEntries(values.map((value) => [`a${value}`, value])) } };
		const xml = manifest(['android.permission.READ_SMS', 'android.permission.INTERNET'], [], {}, [uses(35), junk]);
		// All of these texts lie at the same place.
		const view = viewOf(xml);
		const count = view.getUint32(16, true);
		const from = 8 + view.getUint32(28, true);
		const texts = Array.from({ length: count }, (_, i) => {
			const at = from + view.getUint32(36 + i * 4, true);
			return new TextDecoder('utf-16le').decode(xml.subarray(at + 2, at + 2 + view.getUint16(at, true) * 2));
		});
		const long = view.getUint32(36 + texts.findIndex((text) => text.startsWith('xxx')) * 4, true);
		for (const [i, text] of texts.entries()) if (/^v\d+$/.test(text)) view.setUint32(36 + i * 4, long, true);
		const error = await openApp(apk(app(xml))).catch((e: ToolError) => e);
		expect(renderMessage((error as ToolError).detail)).toBe('The app in “app.apk” can’t be read.');
		expect(renderMessage((error as ToolError).advice!)).toContain('Don’t install it.');
	});

	it('goes by what Android reads, where the manifest says two things', async () => {
		// A name without its number, before the real one.
		const decoy = writeXml({ tag: 'manifest', attributes: { package: 'com.example.app' }, children: [uses(35), { tag: 'uses-permission', attributes: { nama: 'android.permission.VIBRATE', name: 'android.permission.READ_SMS' } }] });
		expect((await read(app(swap(decoy, wide('nama'), wide('name'))))).app.permissions).toEqual(['android.permission.READ_SMS']);
		// Texts that come after the first node.
		const real = manifest(['android.permission.READ_SMS']);
		const pool = real.subarray(8, 8 + viewOf(real).getUint32(12, true));
		const node = 8 + pool.length + viewOf(real).getUint32(8 + pool.length + 4, true);
		const two = new Uint8Array([...real.subarray(0, node + 24), ...swap(pool, wide('READ_SMS'), wide('VIBRATE_')), ...real.subarray(node + 24)]);
		viewOf(two).setUint32(4, two.length, true);
		expect((await read(app(two))).app.permissions).toEqual(['android.permission.READ_SMS']);
		// The part's own header has another name than the list.
		const other = plain.slice();
		other[strFromU8(other, true).indexOf('AndroidManifest.xml')] = 66;
		expect(await ids(other)).toEqual(['odd']);
		// Only numbers, where Android reads a list that ends early.
		const short = plain.slice();
		viewOf(short).setUint16(short.length - 12, 3, true);
		expect(await ids(short)).toEqual(['odd']);
	});

	it('says so when a part can’t be read, and still finds the others', async () => {
		const inner = app(manifest([]));
		const hide = { 'AndroidManifest.xml': manifest([], [main]), 'classes.dex': code, 'assets/a.bin': new Uint8Array(20), 'assets/update.apk': inner };
		const stored = pack(hide);
		claim(stored, 'assets/a.bin', 0x7fffffff, 0x7fffffff);
		const { signs, contents } = await read(stored);
		expect([signs.map(({ id }) => id), contents.unread, contents.inside]).toEqual([['inside', 'unseen'], ['assets/a.bin'], ['assets/update.apk']]);
		// Each claims four gigabytes, and would use up what may be read.
		const names = ['a', 'b', 'c', 'd', 'e'].map((name) => `assets/${name}.bin`);
		const packed = zipSync({ ...hide, ...Object.fromEntries(names.map((name) => [name, new Uint8Array(20)])), 'assets/update.apk': inner });
		for (const name of names) claim(packed, name, 20, 0xfffffff0);
		const many = await read(packed);
		expect([many.contents.unread, many.contents.inside]).toEqual([names, ['assets/update.apk']]);
		// There's more in it than the list says.
		const longer = zipSync({ ...hide, 'assets/a.bin': new Uint8Array(900) });
		claim(longer, 'assets/a.bin', viewOf(longer).getUint32(strFromU8(longer, true).lastIndexOf('assets/a.bin') - 26, true), 800);
		expect((await read(longer)).contents.unread).toEqual(['assets/a.bin']);
		// Code that can't be read isn't missing.
		const broken = zipSync({ ...hide, 'classes.dex': new Uint8Array(code.length).fill(7) }, { level: 0 });
		claim(broken, 'classes.dex', code.length, 0xfffffff0);
		expect((await read(broken)).contents).toMatchObject({ unread: ['classes.dex'], missing: [] });
	});

	it('looks at every app in a bundle, or says which it couldn’t', async () => {
		const bad = app(manifest(['android.permission.READ_SMS', 'android.permission.INTERNET'], [main]), { 'zero.bin': new Uint8Array(3_000_000) });
		const { signs, contents } = await read(zipSync({ 'base.apk': plain, 'com.bad.apk': bad }), 'app.xapk');
		expect([signs.map(({ id }) => id), contents.unread]).toEqual([['unseen'], ['com.bad.apk']]);
		const many = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`${String(i).padStart(3, '0')}.apk`, plain]));
		expect((await read(pack(many), 'app.xapk')).contents.unread).toEqual(['300.apk']);
		const google = pack({ 'splits/base-master.apk': plain, 'com.bad.apk': app(manifest(['android.permission.READ_SMS', 'android.permission.INTERNET'])), 'standalones/a.apk': app(manifest(['android.permission.CAMERA'])) });
		const all = await read(google, 'app.apks');
		expect([all.apks.map(({ name }) => name), all.signs.map(({ id }) => id), all.app.permissions.at(-1)]).toEqual([['splits/base-master.apk', 'com.bad.apk', 'standalones/a.apk'], ['sms'], 'android.permission.CAMERA']);
	});

	it('warns of every way to pass on a code from the bank', async () => {
		const service = (permission: string): Tag => ({ tag: 'service', attributes: { name: '.Helper', permission: `android.permission.BIND_${permission}_SERVICE` } });
		expect(await ids(app(manifest(['android.permission.READ_SMS', 'android.permission.SEND_SMS'], [main])))).toEqual(['sms']);
		expect(await ids(app(manifest(['android.permission.INTERNET'], [main, service('NOTIFICATION_LISTENER')])))).toEqual(['notices']);
		expect(await ids(app(manifest([], [main, service('ACCESSIBILITY')])))).toEqual(['control']);
	});

	it('sees that an icon only seems to be there', async () => {
		const resources = { 'resources.arsc': writeResources({ bool: { no: false, yes: true } }) };
		const second = writeXml({ tag: 'manifest', attributes: { package: 'com.example.app' }, children: [uses(35), { tag: 'application' }, { tag: 'application', children: [main] }] });
		const television: Tag = { tag: 'intent-filter', children: [launcher.children![0]!, { tag: 'category', attributes: { name: 'android.intent.category.LEANBACK_LAUNCHER' } }] };
		expect(await ids(app(second))).toEqual(['icon']);
		expect(await ids(app(manifest([], [{ ...main, children: [television] }])))).toEqual(['icon']);
		for (const [resource, signs] of [[0x7f010000, ['icon']], [0x7f010001, []]] as const)
			expect(await ids(app(manifest([], [{ ...main, attributes: { name: '.Main', enabled: { resource } } }]), resources))).toEqual(signs);
	});

	it('takes the last version that an app is made for, and the oldest when it says none', async () => {
		expect(await ids(app(manifest([], [main], {}, [uses(34), uses(22)])))).toEqual(['old']);
		expect(await ids(app(manifest([], [main], {}, [])))).toEqual(['old']);
		expect(await ids(app(manifest([], [main], {}, [uses(22), uses(34)])))).toEqual([]);
	});

	it('writes out marks that turn text around', async () => {
		const { app: shown, contents } = await read(app(manifest([], [{ ...main, attributes: { name: '.Main\u202ecod' } }]), { 'lib/arm64-v8a/lib\u202eabc.so': new Uint8Array(4), 'assets/\u202egnp.apk': plain }));
		expect([shown.libraries, contents.inside]).toEqual([['arm64-v8a/lib\\u{202e}abc.so'], ['assets/\\u{202e}gnp.apk']]);
		expect(shown.xml).toContain('.Main\\u{202e}cod"');
	});

	it('reads no list, table or drawing again and again', async () => {
		// A hundred pieces of code that share one list of classes, which is fine for a few.
		const own = writeCode(Array.from({ length: 200 }, (_, i) => `a.B${i}`), []);
		const heads = new Uint8Array(112 * 100 + own.length);
		heads.set(own, 112 * 100);
		const view = viewOf(heads);
		for (let i = 0; i < 100; i++) {
			heads.set(own.subarray(0, 112), i * 112);
			view.setUint32(i * 112 + 32, 112, true);
			view.setUint32(i * 112 + 36, 120, true);
			for (const place of [60, 68, 100]) view.setUint32(i * 112 + place, 112 * 100 + viewOf(own).getUint32(place, true), true);
		}
		const list = viewOf(heads).getUint32(60, true);
		for (let i = 0; i < 200; i++) view.setUint32(list + i * 4, 112 * 100 + viewOf(own).getUint32(112 + i * 4, true), true);
		let found = 0;
		expect(() => readClasses(heads, () => found++)).toThrow();
		expect(found).toBeGreaterThan(200);
		expect(found).toBeLessThan(15_000);
		// A table with thousands of sets for one name, asked for thousands of times.
		const table = writeResources({ string: { a: 'x' } });
		const set = strFromU8(table, true).indexOf('\x01\x02\x54\0');
		const [head, body] = [table.subarray(0, set), table.subarray(set)];
		const long = new Uint8Array(head.length + body.length * 3000);
		long.set(head);
		for (let i = 0; i < 3000; i++) long.set(body, head.length + i * body.length);
		viewOf(long).setUint32(4, long.length, true);
		const start = strFromU8(head, true).indexOf('\0\x02\x20\x01');
		viewOf(long).setUint32(start + 4, long.length - start, true);
		const resources = new Resources(long);
		for (let i = 0; i < 300; i++) resources.values(0x7f010000);
		expect(resources.cut).toBe(false);
		for (let i = 0; i < 100; i++) resources.values(0x7f010000);
		expect(resources.cut).toBe(true);
	});

	it('shows no icon that would fill the memory', async () => {
		const icon = (file: Uint8Array) => read(app(manifest([], [main], { icon: { resource: 0x7f010000 } }), { 'resources.arsc': writeResources({ drawable: { icon: 'res/icon' } }), 'res/icon': file })).then(({ app }) => app.icon?.size);
		const path: Tag = { tag: 'path', attributes: { pathData: `M0,0${'l1,1'.repeat(1000)}`, fillColor: { colour: 0xff000000 } } };
		const drawing = (count: number) => writeXml({ tag: 'vector', attributes: { viewportWidth: 24, viewportHeight: 24 }, children: Array<Tag>(count).fill(path) });
		expect(await icon(drawing(5))).toBeGreaterThan(20_000);
		expect(await icon(drawing(2000))).toBeUndefined();
		const picture = (width: number) => new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, width >> 8, width & 255, 0, 0, 0, 9, 8, 6, 0, 0, 0]);
		expect([await icon(picture(200)), await icon(picture(50_000))]).toEqual([29, undefined]);
	});
});

describe('addresses', () => {
	it('finds them however they’re written, and leaves out what isn’t one', () => {
		const found = new Addresses();
		const wide = (text: string) => Uint8Array.from([...text].flatMap((c) => [c.charCodeAt(0), 0]));
		found.scan(new TextEncoder().encode('xhttps://one.example/a?b=1" content://sms market://details ws://user:secret@Two.Example:8080/x, http://localhost/ http://192.168.1.2/ https://%s/api http://www.x http://schemas/'));
		found.scan(wide('"http://three.example/päth'));
		for (const text of ['198.51.100.7', '198.51.100.8:4444', '1.2.3.4', '2.5.29.99', '66.174.0.0', '999.1.1.1', btoa('http://203.0.113.5:7771/in'), btoa('203.0.113.6:80'), btoa('just some ordinary text')]) found.text(text);
		expect(found.list().map(({ host, number, plain, hidden, addresses }) => [host, number, plain, hidden, ...addresses])).toEqual([
			['203.0.113.5', true, true, true, 'http://203.0.113.5:7771/in'], ['203.0.113.6', true, false, true, 'tcp://203.0.113.6:80'],
			['198.51.100.7', true, false, false, 'tcp://198.51.100.7'], ['198.51.100.8', true, false, false, 'tcp://198.51.100.8:4444'],
			['one.example', false, false, false, 'https://one.example/a?b=1'], ['three.example', false, true, false, 'http://three.example/p'], ['two.example', false, true, false, 'ws://user:secret@Two.Example:8080/x']
		]);
		expect(['https://a.example.com/x.html', 'tcp://203.0.113.6:80', 'wss://b.example'].map(defanged)).toEqual(['hxxps://a[.]example[.]com/x.html', 'tcp[:]//203[.]0[.]113[.]6:80', 'wss[:]//b[.]example']);
	});

	it('reads one whole that lies across two pieces of a large file', async () => {
		const data = new Uint8Array(4 * 1024 * 1024 + 500).fill(32);
		// The first piece ends after .exa, which could be the end of a name.
		data.set(new TextEncoder().encode('https://files.evil.example/in'), 4 * 1024 * 1024 - 22);
		data.set(new TextEncoder().encode('https://end.example/last'), data.length - 24);
		const { contents } = await read(pack({ 'AndroidManifest.xml': manifest([]), 'assets/a.bin': data }));
		expect(contents.hosts.filter(({ host }) => !isUsual(host)).map(({ host, addresses }) => [host, ...addresses])).toEqual([['end.example', 'https://end.example/last'], ['files.evil.example', 'https://files.evil.example/in']]);
	});

	it('keeps to its limits with millions of them', () => {
		const found = new Addresses();
		for (let i = 0; i < 60; i++) found.scan(new TextEncoder().encode(Array.from({ length: 200 }, (_, n) => `https://h${i % 50}-${n % 150}.example/${i}`).join(' ')));
		expect(found.cut).toBe(true);
		expect(found.list().reduce((n, { addresses }) => n + addresses.length, 0)).toBeLessThanOrEqual(5000);
		// Somebody could add thousands, so that the one of a bot comes after the limit.
		const bot = ['https:/', 'api.telegram.org', 'bot123:abc'].join('/');
		const all = new Addresses(isBotHost);
		for (let i = 0; i < 5100; i++) all.add(`https://h${i}.example/`);
		all.add(bot);
		expect(all.list().map(({ host }) => host)).toContain(bot.split('/')[2]);
	});
});

describe('files that lie', () => {
	it('says when a file isn’t an app, or is cut short', async () => {
		const error = (data: Uint8Array, name?: string) => openApp(apk(data, name)).then(() => '', (e: unknown) => (e instanceof ToolError ? renderMessage(e.detail) : String(e)));
		expect(await error(new Uint8Array())).toBe('“app.apk” is empty.');
		expect(await error(new Uint8Array(5000), 'photo.apk')).toBe('“photo.apk” isn’t an Android app, or it’s damaged.');
		expect(await error(pack({ 'word/document.xml': new Uint8Array(9) }))).toContain('isn’t an Android app');
		expect(await error(signedV1().subarray(0, 4000))).toContain('isn’t an Android app');
		expect(await error(pack({ 'AndroidManifest.xml': new Uint8Array(200) }))).toBe('The app in “app.apk” can’t be read.');
	});

	it('never hangs or fails in another way, whatever a byte says', async () => {
		const originals = [new Uint8Array(await (await sampleApp()).arrayBuffer()), signedV1(), signedV2V3()];
		let seed = 7;
		const random = (below: number) => (seed = (seed * 48271) % 0x7fffffff) % below;
		for (let i = 0; i < 400; i++) {
			const data = originals[i % originals.length]!.slice();
			for (let n = random(4) + 1; n; n--) data[random(data.length)] = [0, 0xff, random(256)][random(3)]!;
			await read(data).catch((error: unknown) => {
				if (!(error instanceof ToolError)) throw error;
			});
		}
	}, 60_000);

	it('stops at parts that share their bytes, claim impossible sizes or name each other forever', async () => {
		const data = pack({ 'AndroidManifest.xml': manifest([]), 'a.bin': new Uint8Array(50), 'b.bin': new Uint8Array(50) });
		const view = viewOf(data);
		const entries = [...strFromU8(data, true).matchAll(/PK\x01\x02/g)].map(({ index }) => index);
		view.setUint32(entries[2]! + 42, view.getUint32(entries[1]! + 42, true), true);
		expect((await read(data)).contents.unread).toEqual(['b.bin']);
		const huge = zipSync({ 'AndroidManifest.xml': manifest([]), 'a.bin': new Uint8Array(5000) });
		viewOf(huge).setUint32(strFromU8(huge, true).lastIndexOf('PK\x01\x02') + 24, 0xfffffff0, true);
		expect((await read(huge)).contents.unread).toEqual(['a.bin']);
	});
});
