import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { CANT_DECRYPT, encryptedZip, friendly, gunzippedName, gzipName, isTar, prepareArchive } from '../src/lib/archive';
import { extractFiles, listEntries, TOO_LARGE } from '../src/archive/libarchive-engine';
// The engine's worker loads this with import(); tests may import it directly.
import { extract as libarchive } from 'archive-wasm';
import { buildTree, filesUnder, parseSelection, selectionParam } from '../src/lib/archive-tree';
import { run as extract } from '../src/archive/extract.run';
import { listZip, openZip, readProtectedZip, scanZip, writeProtectedZip } from '../src/lib/zip';
import { run as zipEncrypt } from '../src/archive/zip-encrypt.run';
import { run as unzip } from '../src/archive/unzip.run';
import { run as zip } from '../src/archive/zip.run';
import { bytes, ctx, file } from './helpers';

const limits = { maxEntries: 100, maxTotal: 10_000_000, maxRatio: 200 };

/** A minimal one-file ustar archive. */
function tar(name: string, body: string): Uint8Array {
	const enc = new TextEncoder();
	const data = enc.encode(body);
	const header = new Uint8Array(512);
	header.set(enc.encode(name), 0);
	header.set(enc.encode('0000644\0'), 100);
	header.set(enc.encode(`${data.length.toString(8).padStart(11, '0')}\0`), 124);
	header.set(enc.encode('ustar\0' + '00'), 257);
	const out = new Uint8Array(512 + Math.ceil(data.length / 512) * 512 + 1024);
	out.set(header, 0);
	out.set(data, 512);
	return out;
}

/** A complete ustar archive (checksummed headers), as tar(1) writes it. */
function tarball(files: [name: string, body: string][]): Uint8Array {
	const enc = new TextEncoder();
	const parts: Uint8Array[] = [];
	for (const [name, body] of files) {
		const data = enc.encode(body);
		const h = new Uint8Array(512);
		const put = (text: string, at: number) => h.set(enc.encode(text), at);
		put(name, 0);
		put('0000644\0', 100);
		put('0000000\0', 108);
		put('0000000\0', 116);
		put(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
		put('14707167000\0', 136);
		h.fill(0x20, 148, 156);
		put('0', 156);
		put('ustar\u000000', 257);
		put(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
		const body512 = new Uint8Array(Math.ceil(data.length / 512) * 512);
		body512.set(data);
		parts.push(h, body512);
	}
	parts.push(new Uint8Array(1024));
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/** A ZIP with these files, in which several can have the same name. `mark` is what a file says about itself: a link, a folder. */
function zipOf(files: [name: string, text: string, mark?: number][]): Uint8Array {
	const raw = Buffer.from(zipSync(Object.fromEntries(files.map(([name, text], i) => [String(i).padStart(name.length, '~'), strToU8(text)])), { level: 0 }));
	// Each name is there twice: in front of the file, and in the list at the end.
	for (const [sign, start] of [['PK\x03\x04', 30], ['PK\x01\x02', 46]] as const) {
		let at = -1;
		for (const [name, , mark] of files) {
			at = raw.indexOf(sign, at + 1, 'latin1');
			raw.write(name, at + start);
			if (mark && start === 46) raw.writeUInt32LE(mark, at + 38);
		}
	}
	return raw;
}

describe('password-protected ZIP', () => {
	it('creates AES-256 archives that open only with the password', { timeout: 30_000 }, async () => {
		const files = [file('notes.txt', 'text/plain', 'top secret'), file('notes.txt', 'text/plain', 'second'), file('pic.png', 'image/png', new Uint8Array([137, 80, 78, 71, 1, 2, 3]))];
		const logs: string[] = [];
		const [zip] = await zipEncrypt(files, { password: 'correct horse battery', name: 'secret', encryption: 'aes256', level: 'auto' }, ctx(logs));
		expect(zip!.name).toBe('secret.zip');
		expect(logs[0]).toMatch(/AES-256/);
		const raw = await bytes(zip!);
		const entries = scanZip(raw)!;
		expect(entries.map((e) => e.name)).toEqual(['notes.txt', 'notes (2).txt', 'pic.png']);
		expect(entries.every((e) => e.encrypted && e.method === 99)).toBe(true);
		// Plain text never appears in the archive.
		expect(new TextDecoder('latin1').decode(raw)).not.toContain('top secret');

		await expect(unzip([zip!], { skipHidden: true }, ctx())).rejects.toThrow(/password-protected/);
		await expect(unzip([zip!], { password: 'wrong password', skipHidden: true }, ctx())).rejects.toThrow(/Wrong password/);
		const out = await unzip([zip!], { password: 'correct horse battery', skipHidden: true }, ctx());
		expect(out.map((f) => f.name)).toEqual(['notes.txt', 'notes (2).txt', 'pic.png']);
		expect(await out[0]!.blob.text()).toBe('top secret');
		expect(await out[1]!.blob.text()).toBe('second');
		expect(out[2]!.type).toBe('image/png');
	});

	it('supports legacy ZipCrypto with a warning, and refuses short passwords', async () => {
		const logs: string[] = [];
		const [zip] = await zipEncrypt([file('a.txt', 'text/plain', 'legacy')], { password: 'old-style-pass', encryption: 'zipcrypto' }, ctx(logs));
		expect(logs.join(' ')).toMatch(/ZipCrypto/);
		const entries = scanZip(await bytes(zip!))!;
		expect(entries[0]!.encrypted).toBe(true);
		expect(entries[0]!.method).not.toBe(99);
		const [a] = await readProtectedZip(zip!.blob, 'z.zip', 'old-style-pass', limits);
		expect(new TextDecoder().decode(a!.data)).toBe('legacy');
		await expect(zipEncrypt([file('a.txt', 'text/plain', 'x')], { password: 'short' }, ctx())).rejects.toThrow(/at least 8/);
		await expect(zipEncrypt([file('a.txt', 'text/plain', 'x')], {}, ctx())).rejects.toThrow(/Enter a password/);
	});

	it('still opens ordinary ZIPs the fast way', async () => {
		const plain = zipSync({ 'docs/readme.md': new TextEncoder().encode('# hi'), '__MACOSX/._x': new Uint8Array([1]) });
		expect(scanZip(plain)!.some((e) => e.encrypted)).toBe(false);
		const out = await unzip([file('p.zip', 'application/zip', plain as BlobPart)], { skipHidden: true }, ctx());
		expect(out.map((f) => f.name)).toEqual(['docs/readme.md']);
		expect(scanZip(new Uint8Array([1, 2, 3]))).toBeNull();
	});

	it('writes archives zip.js and the scanner agree on', async () => {
		const blob = await writeProtectedZip([file('x.csv', 'text/csv', 'a,b\n1,2\n')], { password: 'passphrase-123', level: 'max' });
		const entries = scanZip(new Uint8Array(await blob.arrayBuffer()))!;
		expect(entries).toHaveLength(1);
		expect(entries[0]!.size).toBe(8);
	});
});

describe('archive extraction helpers', () => {
	it('builds a folder tree with counts and sizes', () => {
		const tree = buildTree([
			{ path: 'a/b.txt', size: 3 },
			{ path: 'a/c/d.txt', size: 4 },
			{ path: 'e.txt', size: 1 },
			{ path: 'a/file10.txt', size: 1 },
			{ path: 'a/file9.txt', size: 1 }
		]);
		expect(tree.files).toBe(5);
		expect(tree.size).toBe(10);
		expect(tree.children!.map((c) => c.path)).toEqual(['a/', 'e.txt']);
		const a = tree.children![0]!;
		expect(a.children!.map((c) => c.name)).toEqual(['c', 'b.txt', 'file9.txt', 'file10.txt']);
		expect(a.files).toBe(4);
		expect(filesUnder(tree)).toEqual(['a/c/d.txt', 'a/b.txt', 'a/file9.txt', 'a/file10.txt', 'e.txt']);
	});

	it('round-trips the selection param', () => {
		const s = { name: 'x.rar', paths: ['a/b.txt'] };
		expect(parseSelection(selectionParam(s))).toEqual(s);
		expect(selectionParam(null)).toBe('');
		expect(parseSelection('')).toBeNull();
		expect(parseSelection('{"n":1}')).toBeNull();
	});

	it('peels gzip: one file, or a tarball for libarchive', async () => {
		expect(gunzippedName('logs.json.gz')).toBe('logs.json');
		expect(gunzippedName('site.tgz')).toBe('site.tar');
		const single = gzipSync(new TextEncoder().encode('hello'), { filename: 'notes.txt' });
		expect(gzipName(single)).toBe('notes.txt');
		const p1 = await prepareArchive(new Blob([single as BlobPart]), 'n.gz', 'application/gzip', 1e9);
		expect(p1).toMatchObject({ kind: 'single', name: 'notes.txt' });
		expect(new TextDecoder().decode((p1 as { data: Uint8Array }).data)).toBe('hello');

		const t = tar('hello.txt', 'from tar');
		expect(isTar(t)).toBe(true);
		const p2 = await prepareArchive(new Blob([gzipSync(t) as BlobPart]), 'site.tar.gz', 'application/gzip', 1e9);
		expect(p2).toMatchObject({ kind: 'archive', name: 'site.tar' });
		const p3 = await prepareArchive(new Blob(['x']), 'a.rar', 'application/vnd.rar', 1e9);
		expect(p3).toMatchObject({ kind: 'archive', name: 'a.rar' });
		await expect(prepareArchive(new Blob(['not gzip at all, really']), 'bad.gz', 'application/gzip', 1e10)).rejects.toThrow(/Couldn't decompress/);
	});
});

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/archives/${name}`, import.meta.url)));
const sha = (b: ArrayBuffer) => createHash('sha256').update(new Uint8Array(b)).digest('hex').slice(0, 16);
const text = (b: ArrayBuffer) => new TextDecoder().decode(b);
/** Every file in an archive, through the engine the worker runs. */
const readAll = (data: Uint8Array) => {
	const files = listEntries(libarchive, data).filter((e) => !e.path.endsWith('/'));
	return extractFiles(libarchive, data, files.map((e) => e.path), 1e9);
};

describe('archive engine (libarchive)', () => {
	it('reads RAR 5, RAR 4, 7z, TAR.XZ and TAR.BZ2', { timeout: 30_000 }, () => {
		const rar5 = fixture('rar5.rar');
		expect(listEntries(libarchive, rar5)).toEqual(['test1.bin', 'test2.bin', 'test3.bin', 'test4.bin'].map((path) => ({ path, size: 4096 })));
		expect(readAll(rar5).map((e) => [e.path, sha(e.data)])).toEqual([
			['test1.bin', '7d89f86f9f69d744'],
			['test2.bin', 'f81e6fceeeab3663'],
			['test3.bin', '5e621f2b6ce8fed7'],
			['test4.bin', '2627f40180217252']
		]);
		// Folders get a trailing slash; the symbolic link is left out.
		const rar4 = fixture('rar4.rar');
		expect(listEntries(libarchive, rar4).map((e) => e.path)).toEqual(['test.txt', 'testdir/test.txt', 'testdir/', 'testemptydir/']);
		expect(readAll(rar4).map((e) => [e.path, text(e.data)])).toEqual([
			['test.txt', 'test text document\r\n'],
			['testdir/test.txt', 'test text document\r\n']
		]);
		expect(readAll(fixture('lzma2.7z')).map((e) => [e.path, e.data.byteLength, sha(e.data)])).toEqual([['file1', 2844, 'ea4bf20fca5f0768']]);
		for (const name of ['sample.tar.xz', 'sample.tar.bz2']) {
			expect(readAll(fixture(name)).map((e) => [e.path, text(e.data)])).toEqual([
				['notes/hello.txt', 'Hello from Tiffin\n'],
				['data/numbers.csv', 'n\n1\n2\n3\n']
			]);
		}
	});

	it('keeps non-Latin file names in ZIP, 7z and TAR', () => {
		const expected = [
			['café.txt', 'cafe\n'],
			['फ़ोल्डर/नमस्ते.txt', 'namaste\n'],
			['日本語.txt', 'konnichiwa\n']
		];
		for (const name of ['names.zip', 'names.7z']) expect(readAll(fixture(name)).map((e) => [e.path, text(e.data)]).sort()).toEqual(expected);
		expect(readAll(tarball([['दस्तावेज़/रसीद.txt', 'paid\n']])).map((e) => [e.path, text(e.data)])).toEqual([['दस्तावेज़/रसीद.txt', 'paid\n']]);
	});

	it('reads Zstandard tarballs', () => {
		const zst = new Uint8Array(zstdCompressSync(tarball([['logs/app.log', 'ok\n']])));
		expect(readAll(zst).map((e) => [e.path, text(e.data)])).toEqual([['logs/app.log', 'ok\n']]);
	});

	it('extracts only what is wanted, within the size limit', () => {
		const rar5 = fixture('rar5.rar');
		expect(extractFiles(libarchive, rar5, ['test3.bin'], 1e9).map((e) => e.path)).toEqual(['test3.bin']);
		expect(() => extractFiles(libarchive, rar5, ['test1.bin', 'test2.bin', 'test3.bin'], 10_000)).toThrow(TOO_LARGE);
	});

	it('reports encrypted, damaged and unknown files in words people can act on', () => {
		const message = (data: Uint8Array) => {
			try {
				listEntries(libarchive, data);
			} catch (e) {
				return (e as Error).message;
			}
			return 'no error';
		};
		expect(friendly(message(fixture('encrypted.rar')), 'secret.rar')).toMatchObject({ message: '“secret.rar” is password-protected.', hint: CANT_DECRYPT });
		expect(friendly(message(fixture('rar5.rar').subarray(0, 900)), 'cut.rar').message).toBe('“cut.rar” is incomplete.');
		expect(friendly(message(new TextEncoder().encode('just some text\n')), 'notes.rar').message).toBe("“notes.rar” isn't an archive format this tool can read.");
		expect(friendly(message(new TextEncoder().encode('Rar!\u001a\u0007\u0000 not really')), 'broken.rar').message).toBe('Couldn\'t read “broken.rar” — it may be damaged.');
	});

	it('stays a separate program: only its worker loads archive-wasm, with import(), apart from the app', () => {
		const root = fileURLToPath(new URL('../../../', import.meta.url));
		const sources = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
				d.name === 'node_modules' || d.name.startsWith('.') ? [] : d.isDirectory() ? sources(join(dir, d.name)) : /\.(ts|svelte)$/.test(d.name) ? [join(dir, d.name)] : []
			);
		const imports = (file: string) =>
			[...readFileSync(file, 'utf8').matchAll(/\bimport\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|(?<!typeof\s+)\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => ({
				type: !!m[1],
				dynamic: !!m[3],
				from: m[2] ?? m[3]!
			}));
		const engine = join(root, 'packages/tools/src/archive/libarchive-engine.ts');
		const worker = join(root, 'packages/tools/src/archive/libarchive.worker.ts');
		// Tiffin's adapter only takes archive-wasm's types; the worker loads the package itself, on demand.
		expect(imports(engine).filter((i) => !i.type)).toEqual([]);
		expect(imports(worker).filter((i) => !i.type)).toEqual([
			{ type: false, dynamic: false, from: './libarchive-engine' },
			{ type: false, dynamic: true, from: 'archive-wasm' }
		]);
		const offenders = [...sources(join(root, 'packages/tools/src')), ...sources(join(root, 'apps/web/src'))]
			.filter((f) => f !== engine && f !== worker)
			.flatMap((f) => imports(f).filter((i) => !i.type && /archive-wasm|libarchive-engine|libarchive\.worker/.test(i.from)).map((i) => `${f}: ${i.from}`));
		expect(offenders).toEqual([]);
	});
});

describe('ZIP names', () => {
	it('lists paths and extracts only checked bytes, including zero-length files in encrypted or ordinary ZIPs', async () => {
		const inputs = [file('east/notes.txt', 'text/plain', 'alpha'), file('west/notes.txt', 'text/plain', 'beta'), file('blank', 'text/plain', '')];
		for (const protectedFile of [false, true]) {
			const password = protectedFile ? 'test-only-pass' : '';
			const data = protectedFile
				? await writeProtectedZip(inputs, { password, level: 'store' })
				: (await zip(inputs, { level: 'store' }, ctx()))[0]!.blob;
			const input = { name: 'sample.zip', type: 'application/zip', blob: data };
			const listing = await listZip(input, ctx().signal);
			expect(listing.map(({ path, size }) => [path, size])).toEqual([['east/notes.txt', 5], ['west/notes.txt', 4], ['blank', 0]]);
			expect(listing.every((e) => e.encrypted === protectedFile)).toBe(true);
			const only = selectionParam({ name: input.name, paths: ['west/notes.txt', 'blank'] });
			const out = await unzip([input], { password, only }, ctx());
			expect(await Promise.all(out.map(async (f) => [f.name, await f.blob.text()]))).toEqual([['west/notes.txt', 'beta'], ['blank', '']]);
			for (const sel of ['bad', selectionParam({ name: input.name, paths: [] }), selectionParam({ name: input.name, paths: ['missing'] })])
				await expect(unzip([input], { only: sel, password }, ctx())).rejects.toThrow(/select/i);
		}
	});

	it('checks unsafe paths, collisions, limits and CRCs even when selecting individual ZIP members', async () => {
		const value = new Uint8Array([10, 20, 30, 40]);
		const make = (names: string[]) => file('test.zip', 'application/zip', zipSync(Object.fromEntries(names.map((n) => [n, value])), { level: 0 }) as BlobPart);
		for (const names of [['../bad'], ['C:\\bad'], ['a', 'A'], ['a', 'a/b'], ['x\\..\\bad'], ['x/CON.txt']]) {
			await expect(listZip(make(names), ctx().signal)).rejects.toThrow();
			await expect(unzip([make(names)], {}, ctx())).rejects.toThrow();
		}
		const safe = make(['a', 'b']);
		const only = new Set(['b']);
		await expect(readProtectedZip(safe.blob, safe.name, '', { ...limits, only, maxTotal: 6 })).rejects.toThrow(/unsafe size/);
		await expect(readProtectedZip(safe.blob, safe.name, '', { ...limits, only, maxEntries: 1 })).rejects.toThrow(/too many/);
		const bytes = new Uint8Array(await safe.blob.arrayBuffer());
		bytes[31] = 77;
		const damaged = file(safe.name, safe.type, bytes);
		await expect(unzip([damaged], {}, ctx())).rejects.toThrow(/integrity/);
		const selected = await unzip([damaged], { only: selectionParam({ name: safe.name, paths: ['b'] }) }, ctx());
		expect(new Uint8Array(await selected[0]!.blob.arrayBuffer())).toEqual(value);
	});

	it('reads files in memory whatever they’re called, but never extracts under such names', async () => {
		const names = ['WhatsApp Chat with \u202a+91 98765 43210\u202c.txt', '00000005-Agenda 10:30.pdf', 'a/../b.txt', 'con.txt'];
		const source = file('chat.zip', 'application/zip', zipSync(Object.fromEntries(names.map((name) => [name, new TextEncoder().encode(name)]))) as BlobPart);
		const open = await openZip(source, limits);
		expect(open.files.map((f) => f.path)).toEqual(names);
		expect(new TextDecoder().decode(await open.read(names[1]!))).toBe(names[1]);
		await open.close();
		await expect(listZip(source, new AbortController().signal)).rejects.toThrow(/unsafe/);
	});

	it('reads each file in memory, also if another one has its name or it’s marked as something else', async () => {
		const files: Parameters<typeof zipOf>[0] = [
			['docs/a.b.txt', 'first'], ['docs/a.b.txt', 'second'], ['docs/a.b (2).txt', 'a name of its own'], ['docs/a.b.txt', 'third'], ['docs/.env', 'x'], ['docs/.env', 'y'],
			['link.exe', 'a file marked as a link', 0xa1ed0000], ['folder.exe', 'a file marked as a folder', 0x10], ['folder/', '', 0x10]
		];
		const open = await openZip(file('a.zip', 'application/zip', zipOf(files) as BlobPart), limits);
		const read = async ({ path, name }: (typeof open.files)[number]) => [path, name, new TextDecoder().decode(await open.read(path))];
		expect(await Promise.all(open.files.map(read))).toEqual([
			['docs/a.b.txt', undefined, 'first'], ['docs/a.b (3).txt', 'docs/a.b.txt', 'second'], ['docs/a.b (2).txt', undefined, 'a name of its own'], ['docs/a.b (4).txt', 'docs/a.b.txt', 'third'],
			['docs/.env', undefined, 'x'], ['docs/.env (2)', 'docs/.env', 'y'], ['link.exe', undefined, 'a file marked as a link'], ['folder.exe', undefined, 'a file marked as a folder']
		]);
		await open.close();
		await expect(listZip(file('a.zip', 'application/zip', zipOf(files.slice(0, 2)) as BlobPart), ctx().signal)).rejects.toThrow('Two ZIP paths would collide');
	});

	it('doesn’t take long when thousands have the same name', { timeout: 20_000 }, async () => {
		const open = await openZip(file('a.zip', 'application/zip', zipOf(Array.from({ length: 10_000 }, () => ['a.txt', ''])) as BlobPart), { ...limits, maxEntries: 10_000 });
		expect([open.files.length, open.files.at(-1)!.path]).toEqual([10_000, 'a (10000).txt']);
		await open.close();
	});

	it('keeps non-Latin file names in the ZIPs it writes (also "Download all")', async () => {
		const names = ['café.txt', 'फ़ोल्डर/नमस्ते.txt', '日本語.txt'];
		const [archive] = await zip(names.map((n) => file(n, 'text/plain', n)), { name: 'all', level: 'auto' }, ctx());
		const raw = await bytes(archive!);
		// General-purpose flag bit 11: the name is UTF-8, so other unzip tools read it right.
		expect(((raw[7]! << 8) | raw[6]!) & 0x0800).toBe(0x0800);
		const out = await unzip([archive!], { skipHidden: true }, ctx());
		expect(await Promise.all(out.map(async (f) => [f.name, await f.blob.text()]))).toEqual(names.map((n) => [n, n]));
	});
});

describe('extract tool', () => {
	it('handles a plain .gz, an empty selection, and encrypted ZIPs through zip.js', { timeout: 30_000 }, async () => {
		const rar = file('bins.rar', 'application/vnd.rar', fixture('rar5.rar'));
		await expect(extract([rar], { skipHidden: true, password: '', only: selectionParam({ name: 'bins.rar', paths: [] }) }, ctx())).rejects.toThrow('No files are selected.');

		const gz = file('orders.json.gz', 'application/gzip', gzipSync(new TextEncoder().encode('{"a":1}\n'), { filename: 'orders.json' }));
		const [single] = await extract([gz], { skipHidden: true, password: '', only: '' }, ctx());
		expect([single!.name, await single!.blob.text()]).toEqual(['orders.json', '{"a":1}\n']);

		const locked = await writeProtectedZip([file('a.txt', 'text/plain', 'alpha'), file('b.txt', 'text/plain', 'beta')], { password: 'correct horse battery', zipCrypto: false, level: 'auto' });
		const zip = file('locked.zip', 'application/zip', locked);
		expect(encryptedZip(await bytes(zip))).toBe(true);
		await expect(extract([zip], { skipHidden: true, password: '', only: '' }, ctx())).rejects.toThrow('password-protected');
		const out = await extract([zip], { skipHidden: true, password: 'correct horse battery', only: selectionParam({ name: 'locked.zip', paths: ['b.txt'] }) }, ctx());
		expect(await Promise.all(out.map(async (f) => [f.name, await f.blob.text()]))).toEqual([['b.txt', 'beta']]);
	});
});
