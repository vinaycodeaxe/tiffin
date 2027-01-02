import { strFromU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { renderMessage, ToolError, type TFile } from '@tiffin/core';
import { Addresses, defanged } from '../src/security/apk/addresses';
import { describe as about, openApp, type Component } from '../src/security/apk/app';
import { viewOf } from '../src/security/apk/archive';
import { lookThrough } from '../src/security/apk/contents';
import { abilitiesOf, androidVersion, isUsual, signsOf } from '../src/security/apk/meaning';
import { pack, sampleApp, signApk, writeCode, writeXml, type Tag } from '../src/security/apk/sample';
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
const manifest = (permissions: string[], application: Tag[] = [], attributes: Tag['attributes'] = {}): Uint8Array => writeXml({
	tag: 'manifest', attributes: { package: 'com.example.app' },
	children: [...permissions.map((name) => ({ tag: 'uses-permission', attributes: { name } })), { tag: 'application', attributes, children: application }]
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
		const google = { 'toc.pb': new Uint8Array(9), 'splits/base-hi.apk': part, 'splits/base-master.apk': signedV2V3(), 'standalones/standalone-hdpi.apk': signedV1() };
		expect((await openApp(apk(pack(google)))).map(({ name }) => name)).toEqual(['splits/base-master.apk', 'splits/base-hi.apk']);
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

	it('keeps to its limits with millions of them', () => {
		const found = new Addresses();
		for (let i = 0; i < 60; i++) found.scan(new TextEncoder().encode(Array.from({ length: 200 }, (_, n) => `https://h${i % 50}-${n % 150}.example/${i}`).join(' ')));
		expect(found.cut).toBe(true);
		expect(found.list().reduce((n, { addresses }) => n + addresses.length, 0)).toBeLessThanOrEqual(5000);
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
